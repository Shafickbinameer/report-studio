/**
 * pages.js is which pages of a built report to draw, and the pacing of drawing
 * a lot of them: progress, cancelling, and giving the browser its turn.
 *
 * Every renderer takes the same `pages`, `onProgress` and `signal`, so they are
 * worked out once, here, rather than four slightly different times. Nothing in
 * this file touches the document, so the engine-only entry points can use it.
 *
 * A range typed by a person names pages the way they are printed - 1 is the
 * first - because they are reading the numbers off the pages. "Print 3 to 5"
 * means the sheets that say Page 3, Page 4 and Page 5 at the bottom, and those
 * numbers were written into the page text when the report was built, so a
 * selection only picks pages out; it never renumbers them.
 *
 * An array is for code, and counts the way the report's own `pages` array
 * does - 0 is the first - as `pages` always has (1.4.0 took 0-based indexes,
 * and a caller that already passes them keeps getting the same pages).
 */


/**
 * A page range as a person types it, as the page numbers it names.
 *
 * Commas separate the parts; each part is a page (`5`), a run (`1-3`), a run to
 * the end (`8-`) or a run from the start (`-4`). Spaces are ignored, an en dash
 * reads as a hyphen, and a stray comma - left while the range is still being
 * typed - is skipped rather than refused. Nothing, or `all`, is every page.
 *
 * The result is sorted and has no repeats: `5, 1-3, 2` is pages 1, 2, 3 and 5.
 * A printer prints a range in page order whatever order it was typed in, and
 * printing page 2 twice because it was named twice is never what was meant.
 *
 * @param {string} text what was typed
 * @param {number} total how many pages the report has
 * @returns {number[]} 1-based page numbers
 * @throws {RangeError} naming the part that is wrong and the pages there are
 */
export function parsePageRange(text, total) {
    if (!Number.isInteger(total) || total < 0) {
        throw new TypeError(`parsePageRange needs the report's page count; got ${String(total)}.`);
    }

    const source = text == null ? '' : String(text).trim();
    const every = () => Array.from({ length: total }, (_, n) => n + 1);

    if (source === '' || source.toLowerCase() === 'all') return every();

    /** said the same way every time, so whoever reads it learns where the edges are */
    const allowed = total === 0
        ? 'the report has no pages'
        : total === 1 ? 'the report has only page 1' : `pages run from 1 to ${total}`;

    const chosen = new Set();
    const parts = source.split(',').map(part => part.trim()).filter(part => part !== '');

    if (parts.length === 0) {
        throw new RangeError(`"${source}" names no pages; ${allowed}.`);
    }

    for (const part of parts) {
        /** compact: "1 - 3" and "1–3" are the same run as "1-3" */
        const compact = part.replace(/\s+/g, '').replace(/[‒-―−]/g, '-');
        const match = /^(\d*)(-?)(\d*)$/.exec(compact);

        if (!match || compact === '-' || (!match[2] && !match[1])) {
            throw new RangeError(
                `"${part}" is not a page or a run of pages, such as 3 or 1-5; ${allowed}.`);
        }

        const [, a, dash, b] = match;
        const from = a === '' ? 1 : Number(a);
        const to = dash ? (b === '' ? total : Number(b)) : from;

        if (from < 1 || to < 1) {
            throw new RangeError(`"${part}": pages are counted from 1; ${allowed}.`);
        }

        if (from > total || to > total) {
            throw new RangeError(`"${part}" is past the last page; ${allowed}.`);
        }

        if (from > to) {
            throw new RangeError(`"${part}" runs backwards; write it as ${to}-${from}.`);
        }

        for (let n = from; n <= to; n++) chosen.add(n);
    }

    return [...chosen].sort((x, y) => x - y);
}


/**
 * The `pages` option every renderer takes, as 0-based indexes into the
 * report's page list.
 *
 * Absent, it is every page. A string is a range, read by parsePageRange, in
 * page numbers as printed. An array is indexes into report.pages, 0-based,
 * drawn in the order given - so a caller that wants the last page first, or a
 * page twice, can have it; a range string is for people, an array is for code
 * that already knows what it wants.
 *
 * @param {object} report a buildPages result
 * @param {number[]|string} [pages]
 * @returns {number[]}
 * @throws {RangeError} for a page the report does not have
 */
export function pageIndexes(report, pages) {
    const total = Array.isArray(report?.pages) ? report.pages.length : 0;

    if (pages === undefined || pages === null) {
        return Array.from({ length: total }, (_, n) => n);
    }

    if (typeof pages === 'string') return parsePageRange(pages, total).map(n => n - 1);

    if (!Array.isArray(pages)) {
        throw new TypeError(
            'pages takes page indexes counted from 0, such as [0, 1, 4], or a range of printed page numbers, such as "1-2, 5".');
    }

    return pages.map((n) => {
        if (!Number.isInteger(n) || n < 0 || n >= total) {
            throw new RangeError(
                `Page index ${String(n)} does not exist; the report's pages are 0 to ${total - 1}. ` +
                'An array counts pages from 0, as report.pages does; a range string such as "1-3" counts them as printed, from 1.');
        }

        return n;
    });
}


/**
 * Stops here if the work has been cancelled.
 *
 * What is thrown is the signal's reason - an AbortError DOMException when
 * abort() was called with nothing, which is what fetch rejects with too, so a
 * caller can tell "cancelled" from "failed" the way it already does.
 *
 * @param {AbortSignal} [signal]
 */
export function throwIfAborted(signal) {
    if (!signal?.aborted) return;
    throw signal.reason ?? new DOMException('The work was cancelled.', 'AbortError');
}


/** whether an error is a cancel rather than a failure */
export function isAbort(error) {
    return error?.name === 'AbortError';
}


/**
 * How long work runs before handing the browser a turn. Long enough that the
 * pause costs nothing next to it, short enough that a progress bar moves and a
 * Cancel button answers while a 300-page report is being written.
 */
const SLICE_MS = 40;

const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());


/**
 * The pacing of a run over many pages: onProgress after each one, a pause now
 * and then so the page stays responsive, and a check for a cancel at every
 * step between pages.
 *
 * The pause is a timer rather than a promise, because a promise's callback
 * runs before the browser paints: work that only ever awaits promises holds
 * the page as surely as work that awaits nothing, and the "page 12 of 340"
 * it reports is never seen.
 *
 * @param {object} options a renderer's options: `onProgress` and `signal`
 * @param {number} total how many pages the run draws
 * @param {string} [phase] what onProgress calls the steps
 */
export function pacer(options, total, phase = 'pages') {
    const { onProgress, signal } = options ?? {};
    let since = now();

    return {
        /** throws if the run has been cancelled */
        check: () => throwIfAborted(signal),

        /**
         * `done` pages are finished: said, then a breath if it has been a while,
         * then a check - a cancel pressed during the breath stops the run there.
         */
        async step(done) {
            if (typeof onProgress === 'function') onProgress({ done, total, phase });

            if (now() - since >= SLICE_MS) {
                await pause();
                since = now();
            }

            throwIfAborted(signal);
        }
    };
}


function pause() {
    return new Promise(resolve => setTimeout(resolve, 0));
}
