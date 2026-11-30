/**
 * Printing some of a report: the range a person types, and the `pages`,
 * `onProgress` and `signal` every renderer takes.
 *
 * The renderers run here in the plain node environment - the vector PDF needs
 * nothing a browser has, and the canvas ones are handed a canvas that records
 * rather than draws.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { parsePageRange, pageIndexes, pacer, throwIfAborted, isAbort } from '../src/render/pages.js';
import { reportToVectorPDF, reportToPDF } from '../src/render/pdf.js';
import { renderToCanvas } from '../src/render/canvas.js';
import { render } from '../src/render/render.js';
import { buildPages } from '../src/engine/index.js';
import { layout, text, table, band, rows } from './helpers/layout.js';
import * as entry from '../src/index.js';

beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => { });
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});


const ascii = (bytes) => Array.from(bytes, b => String.fromCharCode(b)).join('');

/** how many pages a PDF has, counted from its page objects rather than trusted from /Count */
const pdfPages = (pdf) => (ascii(pdf).match(/\/Type \/Page\b(?!s)/g) ?? []).length;

async function inflate(bytes) {
    const stream = new DecompressionStream('deflate');
    const writer = stream.writable.getWriter();
    writer.write(bytes).catch(() => { });
    writer.close().catch(() => { });
    return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

/** the streams that draw the pages, decompressed */
async function contents(pdf) {
    const found = [];

    for (const m of ascii(pdf).matchAll(/<<([^]*?)\/Length (\d+) >>\nstream\n/g)) {
        if (/\/Subtype \/Image/.test(m[1])) continue;
        const begin = m.index + m[0].length;
        const raw = pdf.slice(begin, begin + Number(m[2]));
        found.push(/FlateDecode/.test(m[1]) ? ascii(await inflate(raw)) : ascii(raw));
    }

    return found;
}

/** a report long enough to run over several pages, numbered at the foot of each */
function longReport(n = 160) {
    return buildPages(layout({
        bands: [
            band('detail', [table()], { height: 40 }),
            band('pageFooter', [text('pf', { value: 'Page {page} of {totalPages}' })])
        ]
    }), { items: rows(n) });
}

/** a canvas that records nothing and has pixels to give, for reportToPDF and renderToCanvas */
function fakeCanvas() {
    return {
        width: 0, height: 0,
        getContext: () => new Proxy({}, {
            get: (_, key) => key === 'getImageData'
                ? (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) })
                : key === 'measureText' ? () => ({ width: 1 }) : () => { },
            set: () => true
        })
    };
}


describe('parsePageRange', () => {
    it.each([
        ['1-3, 5, 8-', 10, [1, 2, 3, 5, 8, 9, 10]],
        ['5', 10, [5]],
        ['-3', 10, [1, 2, 3]],
        ['8-', 10, [8, 9, 10]],
        ['5, 1-3, 2', 10, [1, 2, 3, 5]],
        [' 2 - 4 ', 10, [2, 3, 4]],
        ['2–4', 10, [2, 3, 4]],
        ['1-3,', 10, [1, 2, 3]],
        ['3-3', 10, [3]],
        ['1-10', 10, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]]
    ])('reads %j of %i pages', (range, total, expected) => {
        expect(parsePageRange(range, total)).toEqual(expected);
    });

    it.each(['', '   ', 'all', 'ALL', ' All ', null, undefined])('takes %j as every page', (range) => {
        expect(parsePageRange(range, 4)).toEqual([1, 2, 3, 4]);
    });

    it('gives no pages for an empty report asked for all of them', () => {
        expect(parsePageRange('', 0)).toEqual([]);
    });

    it.each([
        ['abc', /"abc" is not a page/],
        ['1-3-5', /"1-3-5" is not a page/],
        ['2.5', /"2.5" is not a page/],
        ['-', /"-" is not a page/],
        ['0', /"0": pages are counted from 1/],
        ['12', /"12" is past the last page/],
        ['3-12', /"3-12" is past the last page/],
        ['5-2', /"5-2" runs backwards; write it as 2-5/],
        [',', /names no pages/],
        ['1, x', /"x" is not a page/]
    ])('refuses %j, naming it', (range, message) => {
        expect(() => parsePageRange(range, 10)).toThrow(RangeError);
        expect(() => parsePageRange(range, 10)).toThrow(message);
    });

    it('says what pages there are', () => {
        expect(() => parsePageRange('12', 10)).toThrow(/pages run from 1 to 10/);
        expect(() => parsePageRange('2', 1)).toThrow(/only page 1/);
        expect(() => parsePageRange('1', 0)).toThrow(/no pages/);
    });

    it('needs a page count', () => {
        expect(() => parsePageRange('1', undefined)).toThrow(TypeError);
        expect(() => parsePageRange('1', -1)).toThrow(TypeError);
        expect(() => parsePageRange('1', 2.5)).toThrow(TypeError);
    });

    it('is on the package entry', () => {
        expect(entry.parsePageRange).toBe(parsePageRange);
    });
});


describe('pageIndexes', () => {
    const report = { pages: [{}, {}, {}, {}] };

    it('is every page when none are asked for', () => {
        expect(pageIndexes(report)).toEqual([0, 1, 2, 3]);
        expect(pageIndexes(report, null)).toEqual([0, 1, 2, 3]);
    });

    it('reads a range string as page numbers', () => {
        expect(pageIndexes(report, '2-3')).toEqual([1, 2]);
    });

    /** an array counts from 0, as report.pages does and as 1.4.0 did */
    it('keeps an array of indexes in the order it was given', () => {
        expect(pageIndexes(report, [3, 0, 0])).toEqual([3, 0, 0]);
    });

    it('refuses an index that is not there, counted from 0', () => {
        expect(() => pageIndexes(report, [-1])).toThrow(RangeError);
        expect(() => pageIndexes(report, [4])).toThrow(/pages are 0 to 3/);
        expect(() => pageIndexes(report, [1.5])).toThrow(RangeError);
        expect(() => pageIndexes(report, 3)).toThrow(TypeError);
    });
});


describe('pacing', () => {
    it('throws the signal\'s AbortError once aborted', () => {
        const controller = new AbortController();
        expect(() => throwIfAborted(controller.signal)).not.toThrow();

        controller.abort();
        let thrown;
        try { throwIfAborted(controller.signal); } catch (error) { thrown = error; }

        expect(thrown).toBeInstanceOf(DOMException);
        expect(thrown.name).toBe('AbortError');
        expect(isAbort(thrown)).toBe(true);
        expect(isAbort(new Error('x'))).toBe(false);
    });

    it('tells onProgress each step, and stops at a cancel', async () => {
        const controller = new AbortController();
        const seen = [];
        const pace = pacer({ onProgress: p => seen.push(p), signal: controller.signal }, 3);

        await pace.step(1);
        controller.abort();
        await expect(pace.step(2)).rejects.toMatchObject({ name: 'AbortError' });

        expect(seen).toEqual([{ done: 1, total: 3, phase: 'pages' }, { done: 2, total: 3, phase: 'pages' }]);
    });
});


describe('render with pages', () => {
    it('draws only the pages asked for, each with its own number', () => {
        const report = longReport();
        expect(report.pages.length).toBeGreaterThan(3);

        const host = { html: render(report, { pages: '2, 4' }) };
        const ids = [...host.html.matchAll(/id="page-(\d+)"/g)].map(m => Number(m[1]));

        expect(ids).toEqual([2, 4]);
        expect(host.html).toContain(`Page 2 of ${report.pages.length}`);
        expect(host.html).toContain(`Page 4 of ${report.pages.length}`);
        expect(host.html).not.toContain(`Page 1 of ${report.pages.length}`);
    });

    it('draws every page when none are asked for', () => {
        const report = longReport();
        expect([...render(report).matchAll(/class="page"/g)]).toHaveLength(report.pages.length);
    });
});


describe('reportToVectorPDF with pages, progress and a signal', () => {
    it('writes only the pages in the range', async () => {
        const report = longReport();
        const pdf = await reportToVectorPDF(report, { pages: '1-2, 4' });

        expect(pdfPages(pdf)).toBe(3);
        expect(ascii(pdf)).toContain('/Count 3');
    });

    it('keeps the page numbers the pages were built with', async () => {
        const report = longReport();
        const total = report.pages.length;

        const pdf = await reportToVectorPDF(report, { pages: [2] });
        const drawn = (await contents(pdf)).join('\n');

        expect(pdfPages(pdf)).toBe(1);
        expect(drawn).toContain(`(Page 3 of ${total}) Tj`);
        expect(drawn).not.toContain(`(Page 1 of ${total}) Tj`);
    });

    it('tells onProgress after every page, in order', async () => {
        const report = longReport();
        const seen = [];

        await reportToVectorPDF(report, { pages: '2-4', onProgress: p => seen.push(p) });

        expect(seen).toEqual([1, 2, 3].map(done => ({ done, total: 3, phase: 'pages' })));
    });

    it('counts every page when there is no range', async () => {
        const report = longReport();
        const seen = [];

        await reportToVectorPDF(report, { onProgress: p => seen.push(p.done) });

        expect(seen).toEqual(report.pages.map((_, n) => n + 1));
    });

    it('rejects with an AbortError, drawing nothing, when already cancelled', async () => {
        const controller = new AbortController();
        controller.abort();
        const onProgress = vi.fn();

        await expect(reportToVectorPDF(longReport(), { signal: controller.signal, onProgress }))
            .rejects.toMatchObject({ name: 'AbortError' });
        expect(onProgress).not.toHaveBeenCalled();
    });

    it('stops between pages once cancelled', async () => {
        const report = longReport();
        const controller = new AbortController();
        const seen = [];

        const written = reportToVectorPDF(report, {
            signal: controller.signal,
            onProgress: ({ done }) => { seen.push(done); if (done === 2) controller.abort(); }
        });

        await expect(written).rejects.toBeInstanceOf(DOMException);
        expect(seen).toEqual([1, 2]);
    });

    it('refuses a range the report does not have', async () => {
        await expect(reportToVectorPDF(longReport(), { pages: '1-99' })).rejects.toThrow(/past the last page/);
    });
});


describe('reportToPDF with pages, progress and a signal', () => {
    beforeEach(() => {
        vi.stubGlobal('document', { createElement: () => fakeCanvas() });
    });

    it('draws only the pages in the range', async () => {
        const report = longReport();
        const seen = [];

        const pdf = await reportToPDF(report, { pages: [2, 0], scale: 0.1, onProgress: p => seen.push(p) });

        expect(pdfPages(pdf)).toBe(2);
        expect(seen).toEqual([{ done: 1, total: 2, phase: 'pages' }, { done: 2, total: 2, phase: 'pages' }]);
    });

    it('stops between pages once cancelled', async () => {
        const controller = new AbortController();
        const seen = [];

        await expect(reportToPDF(longReport(), {
            scale: 0.1, signal: controller.signal,
            onProgress: ({ done }) => { seen.push(done); controller.abort(); }
        })).rejects.toMatchObject({ name: 'AbortError' });

        expect(seen).toEqual([1]);
    });
});


describe('renderToCanvas with pages, progress and a signal', () => {
    beforeEach(() => {
        vi.stubGlobal('document', { createElement: () => fakeCanvas() });
    });

    it('draws each page asked for on a canvas of its own', async () => {
        const report = longReport();
        const seen = [];

        const canvases = await renderToCanvas(report, { pages: '1, 3-4', onProgress: p => seen.push(p) });

        expect(canvases).toHaveLength(3);
        expect(new Set(canvases).size).toBe(3);
        expect(seen.map(p => p.done)).toEqual([1, 2, 3]);
        expect(seen.every(p => p.total === 3 && p.phase === 'pages')).toBe(true);
    });

    it('still gives one canvas for one page', async () => {
        const out = await renderToCanvas(longReport(), { page: 1 });
        expect(Array.isArray(out)).toBe(false);
    });

    it('tells of each picture as it loads, then of the page', async () => {
        const report = buildPages(layout({
            bands: [band('detail', [
                { id: 'a', type: 'image', x: 0, y: 0, w: 10, h: 10, src: 'data:image/png;base64,AAAA' },
                { id: 'b', type: 'image', x: 0, y: 20, w: 10, h: 10, src: 'data:image/png;base64,BBBB' }
            ], { height: 40 })]
        }), {});

        const seen = [];
        await renderToCanvas(report, {
            loadImage: async () => ({ naturalWidth: 1, naturalHeight: 1 }),
            onProgress: p => seen.push(p)
        });

        expect(seen).toEqual([
            { done: 1, total: 2, phase: 'images' },
            { done: 2, total: 2, phase: 'images' },
            { done: 1, total: 1, phase: 'pages' }
        ]);
    });

    it('rejects with an AbortError once cancelled', async () => {
        const controller = new AbortController();
        controller.abort();

        await expect(renderToCanvas(longReport(), { signal: controller.signal }))
            .rejects.toMatchObject({ name: 'AbortError' });
        await expect(renderToCanvas(longReport(), { pages: 'all', signal: controller.signal }))
            .rejects.toMatchObject({ name: 'AbortError' });
    });

    it('takes page or pages, and its own canvas only for one', async () => {
        await expect(renderToCanvas(longReport(), { pages: [1], page: 0 })).rejects.toThrow(TypeError);
        await expect(renderToCanvas(longReport(), { pages: [1], canvas: fakeCanvas() })).rejects.toThrow(TypeError);
    });
});
