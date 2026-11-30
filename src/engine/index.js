/**
 * The engine's public surface.
 *
 * Spec 4: buildPages(layout, data) -> PageList, in four ordered stages, each a
 * pure function over plain objects. Nothing here imports React, and nothing
 * here touches the DOM beyond the offscreen canvas used for text measurement.
 */

import { resolve } from './resolve.js';
import { group } from './group.js';
import { measureInPlace, rowHeightsFor } from './measure.js';
import { paginateInPlace } from './paginate.js';
import { tablesOf } from './tables.js';
import { buildLabels, buildLetters } from './modes.js';
import { assertLayout } from './validate.js';

export { resolve } from './resolve.js';
export { group } from './group.js';
export { measure } from './measure.js';
export { paginate } from './paginate.js';
export { validateLayout, explainIssues, ReportError } from './validate.js';
export { search, searchPages } from './search.js';
export { pageRegions, bandZoneHeight, resolveHeight, DEFAULT_BAND_HEIGHTS } from './regions.js';
export { toCSV, toReportCSV, reportFilename, reportTables } from './csv.js';
export { toXLSX, toXLSXAsync, reportImageSources, XLSX_MIME } from './xlsx.js';
export {
    tablesOf, datasetOf, groupingOf, groupingsOf, groupBandsOf, levelsOf, isGrouped, normalizeGrouping,
    fragmentBandsOf, MAX_GROUP_LEVELS
} from './tables.js';
export {
    measureText, wrapLines, textHeight, LINE_HEIGHT_RATIO, fitText, graphemes, TEXT_OVERFLOWS
} from './text-metrics.js';
export { mm, toMM, pageSize, PAPER, PX_PER_MM, PT_PER_PX } from './units.js';
export { toPDF, pdfImage, PDF_MIME } from './pdf.js';
export {
    formatValue, describeFormat, excelNumberFormat, DEFAULT_FORMAT, INDIAN_DEFAULTS
} from './format.js';
export { highlightFor, cellHighlight, describeHighlight } from './highlight.js';


/**
 * Turns a layout file plus a data payload into a page list.
 * @param {object} layout the report layout file
 * @param {object} data the host application's data, keyed by dataset name
 * @returns {object} the layout, with a `pages` array of positioned bands
 * @throws {ReportError} when the layout or data cannot be used
 *
 * The layout is not changed. The data is not changed either, and is not
 * copied: the rows on the pages are the rows that were passed in (or copies
 * of them, for a table with calculated columns), so a large report is not
 * paid for twice in memory.
 */
export function buildPages(layout, data, options = {}) {
    const payload = withParams(layout, data, options?.params);

    /** a sheet of labels, or a letter per record: modes.js */
    if (layout?.mode === 'labels') {
        assertLayout(layout, 'buildPages');
        return buildLabels(layout, payload);
    }
    if (layout?.mode === 'letter') {
        assertLayout(layout, 'buildPages');
        return buildLetters(layout, payload, (one, record) => buildPages(one, record, { ...options, params: undefined }));
    }

    /**
     * resolve and group each hand back a layout of their own, so the stages
     * after them can work on it in place rather than copy every row again.
     */
    const resolved = resolve(layout, payload);

    /** a summary of the same layout: every grouped table prints its group footers only */
    if (options?.summary === true) {
        for (const table of tablesOf(resolved)) table.summary = true;
    }

    return paginateInPlace(measureInPlace(group(resolved, payload)));
}


/**
 * buildPages for a large report in a page that has to stay usable while it
 * builds: the same result, worked out a slice at a time.
 *
 * Nearly all of a long report's build is measuring its rows - each cell's text
 * against its column, to know how tall each row has to be. That is done here
 * a few thousand rows at a time, handing the thread back between slices, so a
 * spinner turns, `onProgress` can say how far it has got and `signal` can
 * stop it. Laying the measured rows out on pages is quick and is done in one
 * go at the end.
 *
 * @param {object} layout
 * @param {object} data
 * @param {object} [options] buildPages' options, and:
 * @param {(progress: {done: number, total: number, phase: string}) => void} [options.onProgress]
 *   told after each slice: rows measured of rows in all, phase 'measure';
 *   then once more with phase 'paginate' when the pages are done
 * @param {AbortSignal} [options.signal] stops between slices; rejects with an AbortError
 * @param {number} [options.slice] rows measured between pauses; 2000 by default
 * @returns {Promise<object>} what buildPages returns
 */
export async function buildPagesAsync(layout, data, options = {}) {
    const { onProgress, signal } = options;
    const slice = Number.isInteger(options.slice) && options.slice > 0 ? options.slice : 2000;

    const stop = () => {
        if (signal?.aborted) {
            throw signal.reason ?? new DOMException('The report build was cancelled.', 'AbortError');
        }
    };
    const pause = () => new Promise(resolve => setTimeout(resolve, 0));

    stop();

    /** labels and letters build a record at a time already; nothing long to slice */
    if (layout?.mode === 'labels' || layout?.mode === 'letter') {
        const built = buildPages(layout, data, options);
        onProgress?.({ done: 1, total: 1, phase: 'paginate' });
        return built;
    }

    const payload = withParams(layout, data, options?.params);
    const resolved = resolve(layout, payload);
    if (options?.summary === true) {
        for (const table of tablesOf(resolved)) table.summary = true;
    }
    const grouped = group(resolved, payload);

    /** every list of rows to measure, and where its heights go */
    const work = [];
    for (const table of tablesOf(grouped)) {
        if (Array.isArray(table.groups)) {
            for (const g of table.groups) work.push({ table, rows: g.rows, owner: g });
        } else {
            work.push({ table, rows: table.row ?? [], owner: table });
        }
        table.rowHeightsReady = true;
    }

    const total = work.reduce((n, w) => n + w.rows.length, 0);
    let done = 0;

    for (const { table, rows, owner } of work) {
        const heights = [];

        for (let from = 0; from < rows.length; from += slice) {
            heights.push(...rowHeightsFor(table, rows.slice(from, from + slice)));
            done += Math.min(slice, rows.length - from);

            onProgress?.({ done, total, phase: 'measure' });
            await pause();
            stop();
        }

        owner.rowHeights = heights;
    }

    const built = paginateInPlace(measureInPlace(grouped));
    onProgress?.({ done: total, total, phase: 'paginate' });
    return built;
}


/**
 * The data with the report's parameters under `param`: what the layout
 * declares as `params`, each at its default, then whatever the data already
 * carries as `param`, then the values passed in at print time - so
 * `{param.meetingDate}` reads the date the person printing chose, and a
 * parameter nobody set prints its default.
 *
 * A shallow copy, and only when there is something to add: the rows are the
 * host's own and are never copied.
 *
 * @param {object} layout
 * @param {object} data
 * @param {object|undefined} params values for this build, by name
 * @returns {object}
 */
export function withParams(layout, data, params) {
    const declared = Array.isArray(layout?.params) ? layout.params : [];
    const given = params && typeof params === 'object' ? params : null;

    if (declared.length === 0 && !given) return data;
    if (data == null || typeof data !== 'object' || Array.isArray(data)) return data;

    const defaults = {};
    for (const param of declared) {
        if (typeof param?.name === 'string' && param.name !== '' && param.default !== undefined) {
            defaults[param.name] = param.default;
        }
    }

    const carried = data.param && typeof data.param === 'object' ? data.param : {};
    return { ...data, param: { ...defaults, ...carried, ...(given ?? {}) } };
}
