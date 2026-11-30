/**
 * measure.js computes the rendered height of every band and every item in it.
 *
 * Spec 4.3:
 *   text  - canvas measureText, greedy wrap
 *   table - headerHeight + rows x rowHeight
 *   band  - the fixed `height` field, or the computed height where it holds a table
 */

import { textHeight, fitText } from './text-metrics.js';
import { levelsOf, groupFrame } from './tables.js';
import { formatValue } from './format.js';
import { cellHighlight } from './highlight.js';


/**
 * Rows a table is drawn with before there is any data.
 *
 * A table declares no height (spec 3.3): it is its header plus however many
 * rows the data turns out to have. The designer still has to draw it as *some*
 * size, and whatever it draws is what the person arranging the band lines
 * everything else up against.
 *
 * So this is not a designer detail that happens to live here. It is the
 * baseline the engine measures a table's growth from - the difference between
 * this height and the real one is exactly how far what sits below the table has
 * to float down the page.
 */
export const DESIGN_ROWS = 3;


/**
 * The padding report.css draws inside a cell, on each side.
 *
 * Here because it is the difference between the column's width and the width
 * the text actually gets, and a wrap measured against the wrong one is a row
 * that comes out a line short of what prints.
 */
export const CELL_PADDING = 8;


/**
 * The font a table's cells are drawn in.
 *
 * report.css declares the same default, so what is measured here is what the
 * browser draws. A table that names its own font is measured in that one.
 *
 * @param {object} item a table
 * @returns {object} a style block for text-metrics
 */
function cellFont(item) {
    return {
        fontSize: item.style?.fontSize ?? 12,
        fontFamily: item.style?.fontFamily,
        fontWeight: 'normal',
        fontStyle: 'normal'
    };
}


/**
 * How wide each column is actually drawn.
 *
 * Not what the column says. report.css lays a table out with
 * `table-layout: fixed`, and when the columns add up to less than the table is
 * wide the browser hands the difference out in proportion - so a 300px column
 * in a 714px table whose columns total 450 is drawn at 476. Measuring a wrap
 * against the declared width instead put a row two lines tall that prints on
 * one, which is a page count that is wrong in the safe direction and still
 * wrong.
 *
 * @param {object} item a table
 * @returns {number[]}
 */
export function columnWidths(item) {
    const declared = (item.columns ?? []).map(c => c.width ?? 0);
    const sum = declared.reduce((a, b) => a + b, 0);
    const table = item.w ?? sum;

    const scale = sum > 0 && table > sum ? table / sum : 1;

    return declared.map(w => w * scale);
}


/**
 * The grid line drawn inside each cell, which eats into the text's width the
 * same way the padding does - box-sizing: border-box, so that it can, which is
 * what keeps a table exactly as tall as it was measured.
 *
 * @param {object} item a table
 * @returns {number} pixels
 */
function ruleWidth(item) {
    if (item.style?.borderStyle === 'none') return 0;

    const declared = Number(item.style?.borderWidth);

    return Number.isFinite(declared) && declared > 0 ? declared : 1;
}


/**
 * What each column leaves for its text, once the padding and the grid have had
 * theirs. The last column carries the table's right-hand rule as well as its
 * left one, so it gets one less pixel than the rest.
 *
 * @param {object} item a table
 * @returns {number[]}
 */
export function textWidths(item) {
    const widths = columnWidths(item);
    const rule = ruleWidth(item);
    const last = widths.length - 1;

    return widths.map((w, index) =>
        w - CELL_PADDING * 2 - rule * (index === last ? 2 : 1));
}


/**
 * How tall each of these rows has to be.
 *
 * A cell whose text is wider than its column wraps, and a row is as tall as its
 * tallest cell - never shorter than the height the table declares, which stays
 * the floor rather than becoming the whole answer.
 *
 * The declared height used to be the whole answer, and a cell that did not fit
 * was cut off with an ellipsis. That is a strange thing for a report to do with
 * somebody's data: an address that runs long is not less true for it.
 *
 * A table can still ask for the old behaviour with `wrap: false`, which is the
 * right answer for a column of figures that must stay one line however wide the
 * numbers get.
 *
 * @param {object} item a table
 * @param {object[]} rows
 * @returns {number[]} one height per row, in order
 */
export function rowHeightsFor(item, rows) {
    const declared = item.rowHeight ?? 0;
    const list = rows ?? [];

    if (item.wrap === false) return list.map(() => declared);

    const font = cellFont(item);
    const columns = item.columns ?? [];
    const widths = textWidths(item);

    return list.map(row => {
        let tallest = declared;

        for (const [index, column] of columns.entries()) {
            const width = widths[index];
            if (!(width > 0)) continue;

            /** a picture is drawn to fit the row, and its address is not text to wrap */
            if (column?.type === 'image') continue;

            /** measured as printed: ₹1,00,000.00 wraps where 100000 would not */
            const value = formatValue(row?.[column.field], column.format);
            if (value === '') continue;

            /** a bold highlight is wider, and may wrap where the plain text did not */
            const lit = cellHighlight(item, column, row);
            const drawn = lit?.fontWeight || lit?.fontStyle
                ? { ...font, fontWeight: lit.fontWeight ?? font.fontWeight, fontStyle: lit.fontStyle ?? font.fontStyle }
                : font;

            tallest = Math.max(tallest, textHeight(String(value), width, drawn));
        }

        return tallest;
    });
}


/**
 * How tall the header row has to be.
 *
 * A column label wraps like any other cell, and one that did so used to be cut
 * off - which is the same fault as a truncated cell, in the one row of a table
 * nobody can scroll past.
 *
 * @param {object} item a table
 * @returns {number} 0 for a table that draws no header
 */
export function headerHeightFor(item) {
    if (!item.showHeader) return 0;

    const declared = item.headerHeight ?? item.rowHeight ?? 0;
    if (item.wrap === false) return declared;

    /**
     * The header is one row whose cells happen to be the column labels, so it
     * is measured as one - each label in its own column, which is why the
     * fields are renamed rather than every column being pointed at one key.
     */
    const columns = (item.columns ?? []).map((column, index) =>
        ({ ...column, field: `label${index}` }));

    const row = Object.fromEntries((item.columns ?? []).map((column, index) =>
        [`label${index}`, column.label]));

    const [measured] = rowHeightsFor(
        { ...item, rowHeight: declared, columns }, [row]);

    return measured ?? declared;
}


/**
 * The height a table is drawn at while it is being designed.
 *
 * Anything that is not a table has a height of its own and keeps it.
 *
 * @param {object} item
 * @returns {number} pixels
 */
export function designHeight(item) {
    if (item.type !== 'table') return item.h ?? 0;

    const rowHeight = item.rowHeight ?? 0;
    const header = item.showHeader ? (item.headerHeight ?? rowHeight) : 0;

    return header + DESIGN_ROWS * rowHeight;
}


/**
 * Measures a grouped layout: every item's height, every row's, every band's.
 * The layout handed in is left as it was; what comes back is a copy.
 * @param {object} json a group() result
 * @returns {object}
 */
export function measure(json) {
    return measureInPlace(structuredClone(json));
}


/**
 * measure() without the copy: writes the measurements onto `json` itself.
 *
 * For buildPages, whose layout at this stage is one group() has only just
 * made and nobody else holds. The copy measure() takes is of every row of the
 * report, so skipping it where nothing can see the difference is most of a
 * second on a large one. Rows are only read here, never written.
 *
 * @param {object} json a group() result this caller owns
 * @returns {object} the same object, measured
 */
export function measureInPlace(json) {
    for (const band of json.bands) {
        if (!band.items) continue;
        measureBand(band, json);
    }

    return json;
}


/**
 * Items are absolutely positioned inside their band, so the band's content
 * height is the lowest edge any item reaches - max(y + height). That is order
 * independent, and handles items side by side on the same row as well as items
 * separated by a gap, neither of which a running total can express.
 * @param {object} band
 * @param {object} json
 * @returns {object} the same band, measured
 */
function measureBand(band, json) {
    let contentHeight = 0;

    for (const item of band.items) {
        item.measuredHeight = measureItem(item, json);
        contentHeight = Math.max(contentHeight, (item.y ?? 0) + item.measuredHeight);
    }

    /**
     * A declared band height is the design intent, so it wins - but it can only
     * grow to fit content, never clip it. A band holding a table has no useful
     * declared height; the row count decides.
     */
    band.contentHeight = contentHeight;
    band.measuredHeight = holdsTable(band)
        ? contentHeight
        : Math.max(band.height ?? 0, contentHeight);

    return band;
}


function holdsTable(band) {
    return band.items.some(item => item.type === 'table');
}


function measureItem(item, json) {
    switch (item.type) {
        case 'text':
            return measureTextItem(item);
        case 'table':
            return measureTableItem(item, json);
        case 'line':
            return measureLineItem(item);
        case 'box':
        case 'image':
            /** a picture is scaled into its box, never the box grown round it */
            return item.h ?? 0;
        default:
            console.warn(`Unknown item type "${item.type}" on item "${item.id}"; treating as zero height.`);
            return 0;
    }
}


/**
 * A declared `h` is the design intent and is honoured, but text that wraps past
 * it grows the item rather than being clipped. Placeholders are already
 * resolved at this point, so what is measured is what will be drawn.
 * @param {object} item
 * @returns {number}
 */
function measureTextItem(item) {
    const declared = item.h ?? 0;
    const style = item.highlighted ? { ...(item.style ?? {}), ...item.highlighted } : item.style;
    const text = item.text ?? item.value ?? '';

    /**
     * A box that may not grow - a label's product name - is fitted instead,
     * and the fit is written onto the item so the renderers draw these lines
     * at this size rather than wrapping the text again for themselves.
     */
    if (item.overflow === 'shrink' || item.overflow === 'ellipsis') {
        item.fitted = fitText(text, item.w ?? 0, declared, style, item.overflow);
        return declared;
    }

    return Math.max(declared, textHeight(text, item.w ?? 0, style));
}


/**
 * The box a line occupies, which is its declared `h` - the rule is drawn inside
 * that box rather than being it, so that a hairline is still something the
 * designer can get hold of.
 *
 * A rule thicker than its box grows the box, for the same reason wrapped text
 * grows a text item: what is drawn is never quietly clipped.
 *
 * @param {object} item
 * @returns {number}
 */
function measureLineItem(item) {
    const declared = item.h ?? 0;

    /** only a horizontal rule's thickness is a height; a vertical one's is a width */
    if (item.orientation === 'vertical') return declared;

    return Math.max(declared, item.style?.thickness ?? 0);
}


/**
 * headerHeight + rows x rowHeight. When the table is grouped, each group also
 * carries its own header and footer band, and a table header that repeats per
 * group - all of which occupy real space and were previously unaccounted for.
 *
 * Grouped is the table's own fact - group.js gave it `groups` - and not the
 * report's: of two tables in a grouped report, only one is split into groups.
 * @param {object} item
 * @param {object} json
 * @returns {number}
 */
function measureTableItem(item, json) {
    const headerHgt = headerHeightFor(item);

    /** stamped on so the renderer draws the row at the height that was budgeted */
    item.headerMeasured = headerHgt;

    /**
     * The heights are written onto the table as well as summed, because
     * pagination has to slice rows by them and the renderer has to draw each
     * row at its own. Measuring the same wrap three times in three files is how
     * the three of them come to disagree.
     */
    if (!Array.isArray(item.groups)) {
        /** buildPagesAsync measured them already, a slice at a time */
        if (!(item.rowHeightsReady === true && item.rowHeights?.length === (item.row ?? []).length)) {
            item.rowHeights = rowHeightsFor(item, item.row);
        }
        delete item.rowHeightsReady;

        return headerHgt + total(item.rowHeights);
    }

    /** every level's bands, so each carries the measuredHeight paginate.js reads */
    for (const level of levelsOf(item)) {
        groupBandHeight(level?.header, json);
        groupBandHeight(level?.footer, json);
    }

    let height = 0;

    /** the table whole, on one page: only its first group is first on the page */
    const ready = item.rowHeightsReady === true;
    delete item.rowHeightsReady;

    item.groups.forEach((group, n) => {
        if (!(ready && group.rowHeights?.length === group.rows.length)) {
            group.rowHeights = rowHeightsFor(item, group.rows);
        }

        const frame = groupFrame(item, group, n === 0, true);

        height += (frame.columnHeader ? headerHgt : 0)
            + bandsHeight(frame.headers)
            + total(group.rowHeights)
            + bandsHeight(frame.footers);
    });

    return height;
}


/** @param {number[]} list @returns {number} */
export function total(list) {
    return (list ?? []).reduce((sum, n) => sum + n, 0);
}


/**
 * What a list of group bands from groupFrame is worth, by the heights measured
 * onto them.
 * @param {{band: object}[]} framed
 * @returns {number}
 */
export function bandsHeight(framed) {
    return total(framed.map(({ band }) => band?.measuredHeight ?? 0));
}


/**
 * Height of a template band that never flows on its own - one of a grouped
 * table's group bands. It is measured here rather than read raw so a group band
 * whose text wraps is still accounted for.
 *
 * Measured with measureBand, the same as every other band, and the answer left
 * on the band as measuredHeight. paginate.js reserves room for a group by that
 * figure, so this has to be the same figure: a separate count of text items
 * only, as there was, said a group band holding a box taller than its text was
 * shorter here than it was there.
 *
 * @param {object|null} band
 * @param {object} json
 * @returns {number}
 */
function groupBandHeight(band, json) {
    if (!Array.isArray(band?.items)) return 0;

    return measureBand(band, json).measuredHeight;
}
