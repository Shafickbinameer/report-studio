/**
 * grid.js shows one table of a report as a scrolling grid on screen, for data
 * too large to page through.
 *
 * buildPages lays every row out on paper before the first page can be shown,
 * which is the right cost for a report that will be printed and the wrong one
 * for a hundred thousand rows somebody only wants to scroll through. The grid
 * pays for what is on screen instead: it knows every row is the same height,
 * so where any row sits is arithmetic, and only the rows in view - and a few
 * either side, so a quick scroll does not show a gap - exist as elements. They
 * are recycled as the list moves, so a million rows are a few dozen elements.
 *
 * It reads the table the way the report does, so the two cannot disagree:
 *
 *   rows        group.js binds them, calculated columns and all
 *   grouping    group.js splits them, in the order the layout's `sort` asks
 *               for; each group opens with a header line and, where the
 *               layout draws one, closes with its footer and its totals
 *   widths      measure.js's columnWidths, which is what prints
 *   formats     each column's, over the report's own `format` defaults
 *   highlight   highlight.js's cellHighlight, the table's row rules under the
 *               column's own
 *
 * What it does not do is anything that needs a row to know its own height:
 * cells keep to one line with an ellipsis, and a group band is one line however
 * tall it was designed. That is the trade - a fixed height is what makes a row
 * findable without measuring the ones above it.
 *
 * Plain DOM, like the viewer: it takes one element and builds inside it. Link
 * `report-studio/grid.css` beside it.
 */

import { group, shownValue, PERCENTAGE } from '../engine/group.js';
import { tablesOf, datasetOf, levelsOf, normalizeGrouping } from '../engine/tables.js';
import { effectiveFormat, formatValue, percentFormat } from '../engine/format.js';
import { cellHighlight, highlightFor } from '../engine/highlight.js';
import { columnWidths } from '../engine/measure.js';
import { columnLabel } from '../engine/rows.js';
import { PLACEHOLDER, soleKey, PAGE_TOTALS } from '../engine/resolve.js';
import { ReportError } from '../engine/validate.js';


/**
 * The tallest the scrolling area is ever made, in pixels.
 *
 * Browsers stop honouring an element's height somewhere past sixteen million
 * pixels in Firefox and thirty-three million in Chrome and Safari - and they do
 * it quietly, by clipping, so the last rows simply cannot be scrolled to. A
 * million 28px rows is twenty-eight million. Past this height the scroll
 * position is scaled instead: the bar covers the whole list in fewer pixels,
 * and one pixel of scrolling moves the rows a little more than one.
 */
export const MAX_SCROLL_HEIGHT = 10_000_000;

/** rows drawn beyond each edge of the view, so a fast scroll does not show a gap */
const OVERSCAN = 6;

/** what a row is when neither the table nor the host says */
const DEFAULT_ROW_HEIGHT = 28;

/** a column the layout gives no width - a hand-written one can */
const DEFAULT_COLUMN_WIDTH = 120;

/**
 * How tall the view is taken to be while the browser cannot say: before the
 * grid is in a laid-out document, or in a test's document that lays nothing
 * out. Enough rows are drawn to fill it, and the real height takes over the
 * moment there is one.
 */
const FALLBACK_VIEW_HEIGHT = 400;

/** how far each level of a nested grouping is set in from the one outside it */
const GROUP_INDENT = 16;

/** the name a bare array of rows is bound under when the table names no dataset */
const GRID_DATASET = 'rows';


/**
 * Shows one table of a layout as a virtualised grid.
 *
 * @param {Element|string} container the element to build in, or a selector
 * @param {object} layout a report layout - the one the designer saved
 * @param {object|object[]} data the payload keyed by dataset name, as
 *   buildPages takes it; or the table's rows themselves
 * @param {object} [options]
 * @param {string} [options.table] the id of the table to show; the first in the
 *   layout when absent
 * @param {number} [options.rowHeight] every line's height in pixels; the
 *   table's own rowHeight when absent
 * @param {number|string} [options.height] the grid's height - pixels, or any
 *   CSS length. Absent, it fills the container, which then needs a height
 * @param {(row: object, index: number) => void} [options.onRowClick] called with
 *   a data row and its index in the grid's order; group lines are not rows
 * @param {string} [options.className] added to the grid's own element
 * @param {boolean} [options.groupFooters=true] draw each group's footer line,
 *   where the layout has one
 * @returns {{scrollToRow(n: number): void, setData(data: object|object[]): void,
 *   refresh(): void, destroy(): void, readonly rowCount: number,
 *   readonly element: HTMLElement}}
 * @throws {ReportError} when there is no such table, or no rows for it
 */
export function createGrid(container, layout, data, options = {}) {
    const host = typeof container === 'string'
        ? globalThis.document?.querySelector(container)
        : container;

    if (!host) {
        throw new ReportError(`createGrid: there is no element ${typeof container === 'string'
            ? `matching "${container}"` : 'to build the grid in'}`);
    }

    const doc = host.ownerDocument;
    const view = doc.defaultView ?? globalThis;

    /**
     * Grouping said one way, on the table, whichever way the file said it - so
     * a table grouped the older way through `groupBy` brings the report's own
     * group bands with it, as it does on paper.
     */
    const source = normalizeGrouping(layout);
    const chosen = pickTable(source, options.table);

    const rowHeight = positive(options.rowHeight) ?? positive(chosen.rowHeight) ?? DEFAULT_ROW_HEIGHT;
    const headerHeight = Math.max(rowHeight, positive(chosen.headerHeight) ?? 0);
    const footers = options.groupFooters !== false;

    let model = buildModel(source, chosen, data, footers);

    /* ---------------- the elements ---------------- */

    const root = doc.createElement('div');
    root.className = ['rs-grid', options.onRowClick ? 'is-clickable' : '', options.className ?? '']
        .filter(Boolean).join(' ');
    root.setAttribute('role', 'grid');
    root.style.cssText = tableLook(chosen);
    root.style.setProperty('--rs-grid-row-height', `${rowHeight}px`);
    root.style.setProperty('--rs-grid-head-height', `${headerHeight}px`);

    if (options.height != null) {
        root.style.height = typeof options.height === 'number' ? `${options.height}px` : String(options.height);
    }

    const viewport = doc.createElement('div');
    viewport.className = 'rs-grid-viewport';
    viewport.tabIndex = 0;

    const head = doc.createElement('div');
    head.className = 'rs-grid-head';
    head.setAttribute('role', 'row');
    head.setAttribute('aria-rowindex', '1');
    head.style.height = `${headerHeight}px`;
    head.style.width = `${model.width}px`;

    for (const column of model.columns) {
        const cell = doc.createElement('div');
        cell.className = 'rs-grid-cell';
        cell.setAttribute('role', 'columnheader');
        cell.style.width = `${column.width}px`;
        cell.style.textAlign = column.align;
        cell.textContent = column.label;
        head.appendChild(cell);
    }

    /** the spacer: as tall as every line together, so the scroll bar is the list's */
    const body = doc.createElement('div');
    body.className = 'rs-grid-body';
    body.setAttribute('role', 'rowgroup');
    body.style.width = `${model.width}px`;

    viewport.append(head, body);
    root.appendChild(viewport);
    host.appendChild(root);

    /* ---------------- drawing ---------------- */

    /** the lines on screen now, by their place in the grid */
    const shown = new Map();

    /** elements off screen, kept to be drawn into again - one pool per kind of line */
    const pools = { row: [], group: [] };

    /** what each element is showing */
    const lineOf = new WeakMap();

    let frame = 0;
    let destroyed = false;

    const totalHeight = () => model.lines * rowHeight;
    const spacerHeight = () => Math.min(totalHeight(), MAX_SCROLL_HEIGHT);

    /** the height rows are drawn in: the view, less the header that stays over it */
    const viewHeight = () => {
        const height = viewport.clientHeight
            || (typeof options.height === 'number' ? options.height : 0)
            || FALLBACK_VIEW_HEIGHT;

        return Math.max(0, height - headerHeight);
    };

    /**
     * How many list pixels one scrolled pixel is: 1, until the list is taller
     * than MAX_SCROLL_HEIGHT. Worked out so the top of the scroll is the first
     * row and the bottom of it is the last - nothing in between is skipped,
     * only passed over faster.
     */
    const scale = () => {
        const total = totalHeight();
        const spacer = spacerHeight();
        const height = viewHeight();

        return total > spacer && spacer > height ? (total - height) / (spacer - height) : 1;
    };

    function sizeSpacer() {
        body.style.height = `${spacerHeight()}px`;
        root.setAttribute('aria-rowcount', String(model.lines + 1));
    }

    function release(line, element) {
        shown.delete(line);
        element.remove();
        pools[element.dataset.kind].push(element);
    }

    function releaseAll() {
        for (const [line, element] of [...shown]) release(line, element);
    }

    function acquire(kind) {
        const element = pools[kind].pop() ?? (kind === 'row' ? makeRow() : makeGroupLine());
        body.appendChild(element);
        return element;
    }

    function makeRow() {
        const row = doc.createElement('div');
        row.className = 'rs-grid-row';
        row.dataset.kind = 'row';
        row.setAttribute('role', 'row');
        row.style.height = `${rowHeight}px`;

        for (const column of model.columns) {
            const cell = doc.createElement('div');
            cell.className = 'rs-grid-cell';
            cell.setAttribute('role', 'gridcell');
            cell.style.width = `${column.width}px`;
            cell.style.textAlign = column.align;
            row.appendChild(cell);
        }

        return row;
    }

    function makeGroupLine() {
        const line = doc.createElement('div');
        line.className = 'rs-grid-row rs-grid-group';
        line.dataset.kind = 'group';
        line.setAttribute('role', 'row');
        line.style.height = `${rowHeight}px`;
        return line;
    }

    /** puts one line's content into an element that is showing something else, or nothing */
    function fill(element, line) {
        const at = segmentAt(model.segments, line);
        lineOf.set(element, line);
        element.setAttribute('aria-rowindex', String(line + 2));

        if (at.kind === 'rows') {
            const offset = line - at.start;
            const row = at.rows[offset];
            element.dataset.row = String(at.rowStart + offset);

            model.columns.forEach((column, n) => {
                const cell = element.children[n];
                cell.textContent = formatValue(row?.[column.field], column.format);
                applyLook(cell, cellHighlight(model.table, column.column, row));
            });
            return;
        }

        fillGroupLine(element, groupLineOf(at, model));
    }

    function fillGroupLine(element, line) {
        element.classList.toggle('rs-grid-group-header', line.kind === 'header');
        element.classList.toggle('rs-grid-group-footer', line.kind === 'footer');
        element.dataset.level = String(line.level);
        element.setAttribute('aria-level', String(line.level + 1));
        element.style.background = line.background ?? '';
        element.replaceChildren();

        for (const part of line.parts) {
            const span = doc.createElement('span');
            span.className = 'rs-grid-group-text';
            span.textContent = part.text;
            span.style.left = `${line.level * GROUP_INDENT + part.x}px`;
            if (part.w != null) span.style.width = `${part.w}px`;
            span.style.textAlign = part.align;
            applyLook(span, part.look);
            element.appendChild(span);
        }
    }

    /**
     * Draws whatever is in view now. Lines that stay in view keep their element
     * and their content and are only moved; lines that leave give theirs back
     * for the lines that arrive.
     */
    function update() {
        frame = 0;
        if (destroyed) return;

        const lines = model.lines;
        const height = viewHeight();
        const ratio = scale();
        /**
         * Held to the end of the list: after setData shortens it, the browser
         * pulls the scroll back only once the spacer has shrunk, and until then
         * the old position would draw nothing at all.
         */
        const scrollTop = Math.min(
            Math.max(0, viewport.scrollTop || 0),
            Math.max(0, spacerHeight() - height)
        );
        const virtual = scrollTop * ratio;

        const from = Math.max(0, Math.floor(virtual / rowHeight) - OVERSCAN);
        const to = Math.min(lines - 1, Math.ceil((virtual + height) / rowHeight) + OVERSCAN - 1);

        for (const [line, element] of [...shown]) {
            if (line < from || line > to) release(line, element);
        }

        for (let line = from; line <= to; line++) {
            let element = shown.get(line);

            if (!element) {
                element = acquire(kindAt(model.segments, line) === 'rows' ? 'row' : 'group');
                fill(element, line);
                shown.set(line, element);
            }

            /**
             * Scaled, a line's place moves with the scroll as well as with its
             * index: it sits where the scaled position puts it, measured from
             * the top of what is on screen.
             */
            const top = ratio === 1 ? line * rowHeight : scrollTop + line * rowHeight - virtual;
            element.style.transform = `translateY(${top}px)`;
        }
    }

    /**
     * Scrolling is drawn once a frame, however many scroll events the frame
     * brought - a wheel can send several, and each would redraw the same rows.
     */
    function schedule() {
        if (frame || destroyed) return;

        frame = typeof view.requestAnimationFrame === 'function'
            ? view.requestAnimationFrame(update)
            : view.setTimeout(update, 16);
    }

    function cancel() {
        if (!frame) return;

        if (typeof view.cancelAnimationFrame === 'function') view.cancelAnimationFrame(frame);
        else view.clearTimeout(frame);
        frame = 0;
    }

    function onClick(event) {
        const element = event.target?.closest?.('.rs-grid-row');
        if (!element || element.dataset.kind !== 'row' || !body.contains(element)) return;

        const line = lineOf.get(element);
        const at = segmentAt(model.segments, line);
        if (at?.kind !== 'rows') return;

        options.onRowClick?.(at.rows[line - at.start], at.rowStart + line - at.start);
    }

    viewport.addEventListener('scroll', schedule, { passive: true });
    if (options.onRowClick) body.addEventListener('click', onClick);

    /** a panel resized, a window rotated: the view holds a different number of rows */
    const resize = typeof view.ResizeObserver === 'function' ? new view.ResizeObserver(schedule) : null;
    resize?.observe(viewport);

    sizeSpacer();
    update();

    return {
        /** the grid's own element, inside the container */
        element: root,

        /** how many data rows the grid holds - group lines are not counted */
        get rowCount() {
            return model.rowCount;
        },

        /**
         * Brings a data row to the top of the view. `n` counts data rows in the
         * grid's order - group lines are not counted - as onRowClick's index
         * does. Past either end, the nearest row.
         */
        scrollToRow(n) {
            if (destroyed || model.rowCount === 0) return;

            const index = Math.min(Math.max(0, Math.floor(Number(n) || 0)), model.rowCount - 1);
            const line = lineOfRow(model.rowSegments, index);

            const max = Math.max(0, spacerHeight() - viewHeight());
            viewport.scrollTop = Math.min(max, (line * rowHeight) / scale());

            /** drawn now rather than next frame, so a caller can look at what it scrolled to */
            cancel();
            update();
        },

        /**
         * Shows other data with the same layout: new rows, or more of them. The
         * grid regroups and redraws, and keeps its scroll position as far as the
         * new list reaches.
         */
        setData(next) {
            if (destroyed) return;

            model = buildModel(source, chosen, next, footers);
            releaseAll();
            sizeSpacer();
            cancel();
            update();
        },

        /**
         * Redraws the rows in view from the data the grid holds - for rows the
         * host changed in place - and takes the view's height again. A row added
         * or removed is new data: setData.
         */
        refresh() {
            if (destroyed) return;

            releaseAll();
            cancel();
            update();
        },

        /** takes the grid out of the container and lets go of everything it listened to */
        destroy() {
            if (destroyed) return;
            destroyed = true;

            cancel();
            viewport.removeEventListener('scroll', schedule);
            body.removeEventListener('click', onClick);
            resize?.disconnect();

            shown.clear();
            pools.row.length = 0;
            pools.group.length = 0;
            root.remove();
        }
    };
}


/* ---------------- the model ---------------- */


/**
 * The table the grid shows: the one named, or the first.
 * @param {object} layout normalised
 * @param {string} [id]
 * @returns {object}
 */
function pickTable(layout, id) {
    const tables = tablesOf(layout);

    if (id != null) {
        const named = tables.find(table => table.id === id);
        if (!named) throw new ReportError(`createGrid: the layout has no table "${id}"`);
        return named;
    }

    if (tables.length === 0) throw new ReportError('createGrid: the layout has no table to show');
    return tables[0];
}


/**
 * Everything the grid draws from, for one set of data.
 *
 * The rows go through group.js, as they do for buildPages - so calculated
 * columns are filled in, a grouped table is split in the layout's order, and
 * each group carries the totals its own bands ask for. group.js is handed a
 * report of this one table and nothing else, which is all of it the grid needs
 * and keeps it from working out totals for bands nobody here will see.
 *
 * What comes out is a list of segments rather than a list of lines: a run of
 * rows is one segment however long, so a million ungrouped rows are one entry
 * and not a million.
 *
 * @param {object} layout normalised
 * @param {object} chosen the table, in that layout
 * @param {object|object[]} data
 * @param {boolean} footers whether group footers are drawn
 * @returns {object}
 */
function buildModel(layout, chosen, data, footers) {
    const named = datasetOf(chosen, layout);
    const dataset = named ?? GRID_DATASET;
    const payload = Array.isArray(data) ? { [dataset]: data } : (data ?? {});

    /**
     * A table with a footer the grid will not draw is not asked for its
     * totals: on a large group those are a pass over every row for nothing.
     */
    const table = {
        ...chosen,
        dataset,
        grouping: levelsOf(chosen).map(level => ({ ...level, footer: footers ? level.footer : null }))
    };
    if (table.grouping.length === 0) delete table.grouping;

    const bound = tablesOf(group({
        dataset,
        format: layout.format,
        bands: [{ type: 'detail', items: [table] }]
    }, payload))[0];

    const columns = columnsOf(bound, layout.format);
    const width = columns.reduce((sum, column) => sum + column.width, 0);
    const levels = levelsOf(bound);

    const segments = [];
    const rowSegments = [];
    let lines = 0;
    let rowCount = 0;

    const addRows = (rows) => {
        if (rows.length === 0) return;

        const segment = { kind: 'rows', start: lines, rows, rowStart: rowCount };
        segments.push(segment);
        rowSegments.push(segment);
        lines += rows.length;
        rowCount += rows.length;
    };

    if (Array.isArray(bound.groups)) {
        for (const leaf of bound.groups) {
            /** a header for each level this group starts, outermost first */
            for (let level = leaf.opens ?? 0; level < levels.length; level++) {
                segments.push({ kind: 'header', start: lines++, level, leaf });
            }

            addRows(leaf.rows ?? []);

            /** a footer for each level it ends, innermost first - where the level has one */
            for (let level = levels.length - 1; level >= (leaf.closes ?? 0); level--) {
                if (textItems(levels[level]?.footer).length === 0) continue;
                segments.push({ kind: 'footer', start: lines++, level, leaf });
            }
        }
    } else {
        addRows(Array.isArray(bound.row) ? bound.row : []);
    }

    return {
        table: bound,
        columns,
        width,
        levels,
        segments,
        rowSegments,
        lines,
        rowCount,
        defaults: layout.format,
        root: Array.isArray(data) ? null : data
    };
}


/**
 * The columns as the grid draws them: label, width, alignment and the format
 * each value prints in.
 *
 * Widths are measure.js's - what the column is drawn at on paper, which is more
 * than it declares when the columns add up to less than the table is wide.
 *
 * @param {object} table
 * @param {object} [defaults] the report's `layout.format`
 * @returns {object[]}
 */
function columnsOf(table, defaults) {
    const columns = Array.isArray(table.columns) ? table.columns : [];
    const widths = columnWidths(table);

    return columns.map((column, n) => ({
        column,
        field: column.field,
        label: String(columnLabel(column) ?? ''),
        width: widths[n] > 0 ? widths[n] : DEFAULT_COLUMN_WIDTH,
        align: ['left', 'center', 'right'].includes(column.align) ? column.align : 'left',
        format: effectiveFormat(formatOf(column), defaults)
    }));
}


/**
 * A column's format. A calculated share holds 0.25 for a quarter, so one that
 * names no format prints as a percentage - the rule resolve.js applies to the
 * report, kept the same here so the grid does not show 0.25 where paper says 25%.
 * @param {object} column
 * @returns {object|null}
 */
function formatOf(column) {
    if (!column.format && /^\s*percentage\s*\(/.test(column.expression ?? '')) {
        return { type: 'percent' };
    }
    return column.format ?? null;
}


/** the segment a line is in: the last that starts at or before it */
function segmentAt(segments, line) {
    let low = 0;
    let high = segments.length - 1;

    while (low < high) {
        const mid = (low + high + 1) >> 1;
        if (segments[mid].start <= line) low = mid;
        else high = mid - 1;
    }

    return segments[low];
}


function kindAt(segments, line) {
    return segmentAt(segments, line)?.kind;
}


/** the line a data row is drawn on */
function lineOfRow(rowSegments, index) {
    let low = 0;
    let high = rowSegments.length - 1;

    while (low < high) {
        const mid = (low + high + 1) >> 1;
        if (rowSegments[mid].rowStart <= index) low = mid;
        else high = mid - 1;
    }

    const segment = rowSegments[low];
    return segment.start + (index - segment.rowStart);
}


/* ---------------- group lines ---------------- */


/**
 * What one group line shows.
 *
 * The level's own band when it has text in it - "Region: North · 12 orders",
 * with its totals worked out by group.js - each piece where the band puts it.
 * A header band with no text, or none at all, shows the group's value under the
 * name of the field, so a grouped table always says where each group starts.
 *
 * @param {object} segment a header or footer segment
 * @param {object} model
 * @returns {{kind: string, level: number, background: string|null,
 *   parts: {text: string, x: number, w: number|null, align: string, look: object|null}[]}}
 */
function groupLineOf(segment, model) {
    const { kind, level, leaf } = segment;
    const band = kind === 'header' ? model.levels[level]?.header : model.levels[level]?.footer;
    const node = leaf.levels?.[level] ?? leaf;
    const sample = leaf.rows?.[0] ?? null;
    const background = typeof band?.background === 'string' ? band.background : null;

    /** what this group's `visibleWhen`s turned down, as group.js found */
    const texts = textItems(band).filter(item => !node?.hidden?.includes(item.id));

    if (texts.length > 0) {
        return {
            kind,
            level,
            background,
            parts: texts
                .slice()
                .sort((a, b) => (a.x ?? 0) - (b.x ?? 0))
                .map(item => groupText(item, node, sample, model))
        };
    }

    const by = model.levels[level]?.by ?? node.by;
    const column = model.columns.find(c => c.field === by);
    const value = sample != null && sample[by] !== undefined
        ? formatValue(sample[by], column?.format)
        : String(node.key ?? '');

    return {
        kind,
        level,
        background,
        parts: [{ text: `${column?.label ?? by}: ${value}`, x: 0, w: null, align: 'left', look: null }]
    };
}


/**
 * One text item of a group band, filled in for one group - the same reading
 * paginate.js gives it on paper: an aggregate is the group's own total, any
 * other placeholder a field of the group's rows, and failing that of the data.
 * Page numbers mean nothing on a screen with no pages, so they print nothing.
 *
 * @param {object} item a text item
 * @param {object} node the group at this item's level, with its aggregates
 * @param {object|null} sample a row of the group
 * @param {object} model
 * @returns {{text: string, x: number, w: number|null, align: string, look: object|null}}
 */
function groupText(item, node, sample, model) {
    const format = effectiveFormat(item.format, model.defaults);
    const sole = soleKey(item.value);
    const shown = { raw: undefined, rawFormat: null };

    const text = String(item.value ?? '').replace(PLACEHOLDER, (match, inner) => {
        const key = inner.trim();

        /** a formula, worked out for this group by group.js */
        if (key.startsWith('=')) {
            const value = node?.formulas?.[key] ?? null;
            if (sole === key) shown.raw = value;
            if (value == null) return '';
            if (typeof value === 'boolean') return value ? 'Yes' : 'No';
            return formatValue(value, format);
        }

        /** page totals, like page numbers, mean nothing on a screen with no pages */
        if (PAGE_TOTALS.test(key)) return '';

        const expr = key.match(/^(\w+)\((.*)\)$/);

        if (expr) {
            const fn = expr[1];
            const value = node?.aggregates?.[expr[2].trim()]?.[fn] ?? null;
            const share = fn === PERCENTAGE;

            if (sole === key) {
                shown.raw = value;
                if (share) shown.rawFormat = percentFormat(format);
            }

            if (value == null) return '';
            if (share) return formatValue(value, percentFormat(format));
            return formatValue(value, fn === 'count' ? null : format);
        }

        if (key === 'page' || key === 'totalPages') return '';

        /** {row.region} is the group's row said in so many words */
        const field = key.startsWith('row.') ? key.slice(4) : key;
        const value = key === 'today'
            ? new Date().toISOString().slice(0, 10)
            : lookup(sample, field) ?? lookup(model.root, key);

        if (sole === key) shown.raw = value;
        return value == null ? '' : formatValue(value, format);
    });

    const style = item.style ?? {};
    const lit = highlightFor(item.highlight, shownValue(shown), sample);

    return {
        text,
        x: Number(item.x) || 0,
        w: positive(item.w) ?? null,
        align: ['left', 'center', 'right'].includes(style.align) ? style.align : 'left',
        look: {
            color: style.color,
            fontWeight: style.fontWeight,
            fontStyle: style.fontStyle,
            ...(lit ?? {})
        }
    };
}


/** a band's text items - the only items a one-line group row has room to show */
function textItems(band) {
    return (Array.isArray(band?.items) ? band.items : []).filter(item => item?.type === 'text');
}


/** a dotted path - `customer.name` - into a row or the data */
function lookup(from, path) {
    if (from == null) return undefined;
    return path.split('.').reduce((node, part) => node?.[part], from);
}


/* ---------------- looks ---------------- */


/**
 * The table's own look, as the custom properties report.css reads - so a host
 * that restyles a report's tables through them restyles the grid the same way.
 * @param {object} table
 * @returns {string} css declarations
 */
function tableLook(table) {
    const style = table.style ?? {};
    const out = [];
    const safe = (value) => String(value).replace(/[;{}<>]/g, '');

    if (style.fontFamily) out.push(`--rs-cell-family:${safe(style.fontFamily)}`);

    const size = Number(style.fontSize);
    if (Number.isFinite(size) && size > 0) out.push(`--rs-cell-size:${size}px`);

    if (style.color) out.push(`--rs-cell-color:${safe(style.color)}`);
    if (style.borderColor) out.push(`--rs-rule-color:${safe(style.borderColor)}`);
    if (style.headerBackground) out.push(`--rs-head-bg:${safe(style.headerBackground)}`);
    if (style.headerColor) out.push(`--rs-head-color:${safe(style.headerColor)}`);

    return out.length ? `${out.join(';')};` : '';
}


/**
 * Sets the four things a highlight may change, and clears the ones it does not -
 * an element that showed a red overdue row a moment ago is showing another row now.
 * @param {HTMLElement} element
 * @param {object|null} look
 */
function applyLook(element, look) {
    element.style.color = look?.color ?? '';
    element.style.background = look?.background ?? '';
    element.style.fontWeight = look?.fontWeight ?? '';
    element.style.fontStyle = look?.fontStyle ?? '';
}


function positive(value) {
    const n = Number(value);
    return value != null && Number.isFinite(n) && n > 0 ? n : null;
}
