/**
 * validate.js checks a layout file before the engine walks it.
 *
 * Spec 6.1 chose a hand-written validator over a schema library specifically to
 * get errors that name the band and item at fault. A malformed layout should
 * say so here, not surface as a TypeError three stages downstream.
 */


import { tablesOf, hasOwnGrouping, levelsOf, MAX_GROUP_LEVELS, GROUP_SORTS } from './tables.js';
import {
    FORMAT_TYPES, GROUPINGS, NEGATIVES, ZEROS, SYMBOL_POSITIONS, MAX_DECIMALS, LETTER_CASES
} from './format.js';
import { HIGHLIGHT_OPS, HIGHLIGHT_STYLE_KEYS } from './highlight.js';
import { parseExpression } from './calculate.js';
import { formulaErrors } from './formula.js';
import { designHeight } from './measure.js';
import { TEXT_OVERFLOWS } from './text-metrics.js';


const BAND_TYPES = [
    'reportHeader',
    'pageHeader',
    'groupHeader',
    'detail',
    'groupFooter',
    'reportFooter',
    'pageFooter'
];

const ITEM_TYPES = ['text', 'table', 'line', 'box', 'image'];

/** what a column shows: its field as text, or the picture its field is the address of */
const COLUMN_TYPES = ['text', 'image'];

/** how an image column's picture sits in its cell, as an image item's does */
const IMAGE_FIT_NAMES = ['contain', 'cover', 'fill'];

/** which pages an item with `showOn` is drawn on - paginate.js's showOnPage */
const SHOW_ON = ['all', 'first', 'last', 'notFirst', 'notLast'];

/** spec 3.3: a line runs along one axis; which one is the item's to say */
const LINE_ORIENTATIONS = ['horizontal', 'vertical'];

/** the four CSS border styles that read as a rule rather than a box */
const LINE_STYLES = ['solid', 'dashed', 'dotted', 'double'];

/** a table's grid may also be turned off, which a line cannot be */
const RULE_STYLES = [...LINE_STYLES, 'none'];

/** how a picture is fitted to its box: the three object-fit values that mean something here */
export const IMAGE_FITS = ['contain', 'cover', 'fill'];


/** Thrown for a layout the engine cannot work with. */
export class ReportError extends Error {
    constructor(message, issues = [], explained = null) {
        /** the message keeps the issues' own wording, which a host may match on */
        super(issues.length ? `${message}\n  - ${issues.join('\n  - ')}` : message);
        this.name = 'ReportError';
        this.issues = issues;
        /** the same issues, each naming the band and item it is about - see explainIssues */
        this.explained = explained ?? issues;
    }
}


/** how a band is named to a person */
const BAND_NAMES = {
    reportHeader: 'Report header', pageHeader: 'Page header', groupHeader: 'Group header',
    detail: 'Detail', groupFooter: 'Group footer', pageFooter: 'Page footer', reportFooter: 'Report footer'
};


/**
 * validateLayout's issues, said so a person can find what each is about:
 *
 *   bands[1].items[2].style.borderWidth must be a number of pixels greater than zero
 *
 * becomes
 *
 *   Detail band › box "frame": style.borderWidth must be a number of pixels
 *   greater than zero - it is 0
 *
 * The band by its name, the item by its type and id, a column by its label, a
 * group level by what it groups by - and the value that was refused, when the
 * message did not already say it. validateLayout's own wording is left as it
 * is, since a host may match on it; this is what the designer shows and what
 * a ReportError says.
 *
 * @param {object} layout the layout the issues are about
 * @param {string[]} issues validateLayout's
 * @returns {string[]}
 */
export function explainIssues(layout, issues) {
    return (issues ?? []).map(issue => explainIssue(layout, String(issue)));
}


function explainIssue(layout, issue) {
    const names = [];
    let node = layout;
    let text = issue;

    /** a table's grouping is reported by the table's id: start from that table */
    const byTable = issue.match(/^table "([^"]*)"\.(.*)$/s);
    if (byTable) {
        const bands = Array.isArray(layout?.bands) ? layout.bands : [];
        const band = bands.find(b => (b?.items ?? []).some(i => i?.type === 'table' && i.id === byTable[1]));
        if (band) names.push(`${BAND_NAMES[band.type] ?? `"${band.type}"`} band`);
        names.push(`table "${byTable[1]}"`);
        node = band?.items.find(i => i?.type === 'table' && i.id === byTable[1]);
        text = byTable[2];
    }

    const match = text.match(/^((?:layout\.)?[A-Za-z_$][\w$]*(?:\[\d+\]|\.[A-Za-z_$][\w$]*)*)(.*)$/s);
    if (!match) return issue;

    const [, path, rest] = match;
    const steps = path.replace(/^layout\./, '').split(/\.|(?=\[)/).filter(Boolean);

    /** the page's own settings are the page setup's */
    if (!byTable && steps[0] === 'page') names.push('Page setup');

    let owner = !byTable && steps[0] === 'page' ? 1 : 0;

    for (let n = 0; n < steps.length; n++) {
        const step = steps[n];
        const index = step.startsWith('[') ? Number(step.slice(1, -1)) : null;
        const parent = steps[n - 1];
        node = node == null ? undefined : (index !== null ? node[index] : node[step]);

        /** a group level's header or footer, named for what it is */
        if (index === null && (step === 'header' || step === 'footer')
            && /^\[\d+\]$/.test(parent ?? '') && steps[n - 2] === 'grouping') {
            names.push(`group ${step}`);
            owner = n + 1;
            continue;
        }

        if (index === null || node == null || typeof node !== 'object') continue;

        if (parent === 'bands') {
            names.push(`${BAND_NAMES[node.type] ?? `"${node.type}"`} band`);
            owner = n + 1;
        } else if (parent === 'items') {
            names.push(`${node.type ?? 'item'} "${node.id ?? `#${index + 1}`}"`);
            owner = n + 1;
        } else if (parent === 'columns') {
            names.push(`column "${node.label || node.field || index + 1}"`);
            owner = n + 1;
        } else if (parent === 'grouping') {
            names.push(`group level ${index + 1}${node.by ? ` (by ${node.by})` : ''}`);
            owner = n + 1;
        } else if (parent === 'params') {
            names.push(`parameter "${node.name ?? index + 1}"`);
            owner = n + 1;
        }
    }

    const tail = steps.slice(owner);

    if (names.length === 0) return issue;

    const property = tail.join('.').replace(/\.\[/g, '[');
    const said = /\bit is\b/.test(rest) || node === undefined || typeof node === 'object'
        || rest.includes(`"${node}"`);
    const value = said ? '' : ` - it is ${shortJSON(node)}`;

    return `${names.join(' › ')}: ${property ? property : 'it'}${rest}${value}`;
}


function shortJSON(value) {
    const text = JSON.stringify(value) ?? String(value);
    return text.length > 40 ? `${text.slice(0, 37)}...` : text;
}


/**
 * Collects everything wrong with a layout, rather than stopping at the first
 * problem - a designer fixing five typos wants all five named at once.
 * @param {*} json
 * @returns {string[]} human-readable issues, empty when the layout is usable
 */
export function validateLayout(json) {
    const issues = [];

    if (json == null || typeof json !== 'object' || Array.isArray(json)) {
        return ['layout must be an object'];
    }

    validatePage(json.page, issues);

    if (!Array.isArray(json.bands)) {
        issues.push('layout.bands must be an array');
        return issues;
    }

    if (json.bands.length === 0) {
        issues.push('layout.bands is empty - there is nothing to render');
    }

    if (json.groupBy != null && typeof json.groupBy !== 'string') {
        issues.push('layout.groupBy must be a field name or null');
    }

    validateFormat(json.format, 'layout.format', issues, false);
    validateParams(json.params, issues);
    validateMode(json, issues);

    const seenTypes = new Set();

    json.bands.forEach((band, i) => {
        const where = `bands[${i}]`;

        if (band == null || typeof band !== 'object') {
            issues.push(`${where} must be an object`);
            return;
        }

        if (!BAND_TYPES.includes(band.type)) {
            issues.push(`${where}.type "${band.type}" is not one of: ${BAND_TYPES.join(', ')}`);
        } else if (seenTypes.has(band.type)) {
            issues.push(`${where}.type "${band.type}" appears more than once; the engine places one band of each type`);
        } else {
            seenTypes.add(band.type);
        }

        if (!Array.isArray(band.items)) {
            issues.push(`${where}.items must be an array`);
            return;
        }

        band.items.forEach((item, j) =>
            validateItem(item, `${where}.items[${j}]`, issues));
    });

    if (json.groupBy != null && !seenTypes.has('groupHeader') && !seenTypes.has('groupFooter')) {
        issues.push('layout.groupBy is set but there is no groupHeader or groupFooter band to show it');
    }

    validateTables(json, json.bands, issues);

    return issues;
}


/**
 * What the tables of a report may be, together.
 *
 * Any number of them, each bound to its own dataset, and any number of them
 * grouped - each through a `grouping` of its own, which carries the bands its
 * groups are drawn with. What they may not do, because the engine has no
 * honest way to print it:
 *
 *   Two tables grouped the older way. `groupBy` on a table borrows the report's
 *   groupHeader and groupFooter, and there is one of each - so both tables
 *   would draw their groups with the same heading. A second grouped table says
 *   so with a `grouping` of its own.
 *
 *   One table grouped both ways. Which of the two it meant is not something to
 *   guess at.
 *
 *   Two tables side by side. Each table splits across pages on its own, so the
 *   one on the left would run to page three before the one on the right began,
 *   and began on page three. Tables in one band are stacked: each starts below
 *   where the one above it was designed to end, and the engine moves it down
 *   by however far the rows above really ran.
 *
 * @param {object} json the layout
 * @param {object[]} bands
 * @param {string[]} issues
 */
function validateTables(json, bands, issues) {
    const tables = tablesOf(json);

    for (const table of tables) {
        if (table.groupBy != null && typeof table.groupBy !== 'string') {
            issues.push(`table "${table.id}".groupBy must be a field name or null`);
        }

        if (table.dataset != null && typeof table.dataset !== 'string') {
            issues.push(`table "${table.id}".dataset must be a dataset name or null`);
        }

        validateGrouping(table, issues);
    }

    const grouped = tables.filter(hasOwnGrouping);

    if (grouped.length > 1) {
        issues.push(
            `${grouped.length} tables are grouped by groupBy (${grouped.map(t => `"${t.id}"`).join(', ')}); ` +
            `only one can use the report's groupHeader and groupFooter - give the others ` +
            `a grouping of their own`);
    }

    if (grouped.length > 0 && json.groupBy == null
        && !bands.some(b => b?.type === 'groupHeader' || b?.type === 'groupFooter')) {
        issues.push(
            `table "${grouped[0].id}" is grouped by "${grouped[0].groupBy}" but there is ` +
            `no groupHeader or groupFooter band to show it`);
    }

    /** layout.groupBy means the first table, unless a table names its own groupBy */
    const first = tables[0];

    if (json.groupBy != null && grouped.length === 0
        && first && levelsOf(first).length > 0) {
        issues.push(
            `layout.groupBy groups the first table, "${first.id}", which already has a ` +
            `grouping of its own; remove one of the two`);
    }

    for (const band of bands) {
        if (!Array.isArray(band?.items)) continue;

        const stack = band.items
            .filter(item => item?.type === 'table')
            .map(item => ({ item, top: Number(item.y) || 0, bottom: (Number(item.y) || 0) + designHeight(item) }))
            .sort((a, b) => a.top - b.top);

        for (let i = 1; i < stack.length; i++) {
            const above = stack[i - 1];
            const below = stack[i];

            if (below.top < above.bottom) {
                issues.push(
                    `tables "${above.item.id}" and "${below.item.id}" overlap in the ${band.type} band; ` +
                    `move "${below.item.id}" to y ${Math.ceil(above.bottom)} or lower - tables are ` +
                    `stacked, one under another, not placed side by side`);
            }
        }
    }
}


/**
 * A table's own grouping: a list of levels, each a field and the bands its
 * groups are drawn with.
 *
 *   "grouping": [{ "by": "region", "header": { "height": 30, "items": [] }, "footer": null }]
 *
 * Levels are outermost first; each after the first groups within the groups of
 * the one before. Grouping twice by the same field is refused - every group of
 * the inner level would be the whole of its outer group, drawn twice over.
 *
 * @param {object} table
 * @param {string[]} issues
 */
function validateGrouping(table, issues) {
    if (table.grouping == null) return;

    const where = `table "${table.id}".grouping`;

    if (!Array.isArray(table.grouping)) {
        issues.push(`${where} must be a list of group levels, or null`);
        return;
    }

    if (table.grouping.length > 0 && hasOwnGrouping(table)) {
        issues.push(
            `table "${table.id}" is grouped both by groupBy and by grouping; remove groupBy`);
    }

    if (table.grouping.length > MAX_GROUP_LEVELS) {
        issues.push(
            `${where} has ${table.grouping.length} levels; a table may be grouped at ` +
            `${MAX_GROUP_LEVELS} at most`);
    }

    /** the level each field was first grouped by, to name a repeat against */
    const seen = new Map();

    table.grouping.forEach((level, n) => {
        const at = `${where}[${n}]`;

        if (level == null || typeof level !== 'object' || Array.isArray(level)) {
            issues.push(`${at} must be an object with by, header and footer`);
            return;
        }

        if (typeof level.by !== 'string' || level.by === '') {
            issues.push(`${at}.by must be the name of the field to group by`);
        } else if (seen.has(level.by)) {
            issues.push(
                `${at} groups by "${level.by}" again, as ${where}[${seen.get(level.by)}] ` +
                `already does; group each level by a different field`);
        } else {
            seen.set(level.by, n);
        }

        if (level.sort != null && !GROUP_SORTS.includes(level.sort)) {
            issues.push(
                `${at}.sort must be ${GROUP_SORTS.map(s => `"${s}"`).join(' or ')}, or null ` +
                `to keep the groups in the order they are first seen`);
        }

        for (const key of ['newPage', 'keepTogether']) {
            if (level[key] != null && typeof level[key] !== 'boolean') {
                issues.push(`${at}.${key} must be true or false`);
            }
        }

        validateGroupBand(level.header, `${at}.header`, issues);
        validateGroupBand(level.footer, `${at}.footer`, issues);

        if (level.header == null && level.footer == null) {
            issues.push(`${at} has neither a header nor a footer to show its groups`);
        }
    });
}


/**
 * One of a table's group bands: a band in all but its place in the file, so
 * its items are checked the same way. It may not hold a table - it is drawn
 * once for every group, inside the table it belongs to.
 *
 * @param {*} band
 * @param {string} where
 * @param {string[]} issues
 */
function validateGroupBand(band, where, issues) {
    if (band == null) return;

    if (typeof band !== 'object' || Array.isArray(band)) {
        issues.push(`${where} must be a band with items, or null`);
        return;
    }

    if (band.height != null && !(typeof band.height === 'number' && band.height >= 0)) {
        issues.push(`${where}.height must be a number of pixels`);
    }

    if (band.background != null && (typeof band.background !== 'string' || band.background === '')) {
        issues.push(`${where}.background must be a colour, or null`);
    }

    if (!Array.isArray(band.items)) {
        issues.push(`${where}.items must be an array`);
        return;
    }

    band.items.forEach((item, j) => {
        if (item?.type === 'table') {
            issues.push(`${where}.items[${j}] is a table; a group band cannot hold one`);
            return;
        }

        validateItem(item, `${where}.items[${j}]`, issues);
    });
}


function validatePage(page, issues) {
    if (page == null || typeof page !== 'object') {
        issues.push('layout.page must be an object with width, height and margin');
        return;
    }

    for (const key of ['width', 'height']) {
        if (!(typeof page[key] === 'number' && page[key] > 0)) {
            issues.push(`layout.page.${key} must be a positive number`);
        }
    }

    if (page.margin == null || typeof page.margin !== 'object') {
        issues.push('layout.page.margin must be an object with top, right, bottom and left');
        return;
    }

    for (const side of ['top', 'right', 'bottom', 'left']) {
        if (!(typeof page.margin[side] === 'number' && page.margin[side] >= 0)) {
            issues.push(`layout.page.margin.${side} must be a number of pixels`);
        }
    }

    const printable = page.height - (page.margin.top + page.margin.bottom);
    if (printable <= 0) {
        issues.push(`layout.page margins leave no printable height (${printable}px)`);
    }

    validateMarginSwitches(page, issues);
    validatePageBackground(page.background, issues);

    if (page.stacking != null && !PAGE_STACKING.includes(page.stacking)) {
        issues.push(`layout.page.stacking "${page.stacking}" is not one of: ${PAGE_STACKING.join(', ')}`);
    }
}


/** how items' layers count: inside each band (the default), or across the whole page */
const PAGE_STACKING = ['band', 'page'];


/** `page.background`: a picture across the whole sheet, behind everything */
function validatePageBackground(bg, issues) {
    if (bg == null) return;
    if (typeof bg !== 'object' || Array.isArray(bg)) {
        issues.push('layout.page.background must be an object such as { "src": "data:image/png;base64,..." }, or null');
        return;
    }
    if (typeof bg.src !== 'string' || bg.src.trim() === '') {
        issues.push('layout.page.background.src must be the picture\'s address or data: URL');
    }
    if (bg.fit != null && !IMAGE_FITS.includes(bg.fit)) {
        issues.push(`layout.page.background.fit "${bg.fit}" is not one of: ${IMAGE_FITS.join(', ')}`);
    }
    if (bg.opacity != null && !(typeof bg.opacity === 'number' && bg.opacity >= 0 && bg.opacity <= 1)) {
        issues.push('layout.page.background.opacity must be a number from 0 (invisible) to 1 (solid)');
    }
    /* a box is all four or none; x and y may be negative, a picture partly off the sheet */
    const box = ['x', 'y', 'w', 'h'].filter(k => bg[k] != null);
    if (box.length) {
        if (box.length < 4) {
            issues.push('layout.page.background needs all of x, y, w and h to have a box of its own, or none of them to fill the sheet');
        }
        for (const k of box) {
            if (!(typeof bg[k] === 'number' && Number.isFinite(bg[k]))) issues.push(`layout.page.background.${k} must be a number`);
            else if ((k === 'w' || k === 'h') && bg[k] <= 0) issues.push(`layout.page.background.${k} must be more than 0`);
        }
    }
}


/**
 * `marginOff` holds the margins switched off in the designer, with the value
 * each comes back as; `marginLinked` is the lock that makes the four one
 * number. The engine never reads either - a side that is off prints from
 * `margin`, as 0 - so the one thing worth catching is a file that says a side
 * is off while still printing a margin there.
 */
function validateMarginSwitches(page, issues) {
    if (page.marginLinked != null && typeof page.marginLinked !== 'boolean') {
        issues.push('layout.page.marginLinked must be true or false');
    }

    if (page.marginOff == null) return;

    if (typeof page.marginOff !== 'object' || Array.isArray(page.marginOff)) {
        issues.push('layout.page.marginOff must be an object of the margins switched off');
        return;
    }

    for (const [side, value] of Object.entries(page.marginOff)) {
        if (!['top', 'right', 'bottom', 'left'].includes(side)) {
            issues.push(`layout.page.marginOff.${side} is not a side - use top, right, bottom or left`);
            continue;
        }

        if (!(typeof value === 'number' && value >= 0)) {
            issues.push(`layout.page.marginOff.${side} must be a number of pixels`);
        }

        if (page.margin[side] !== 0) {
            issues.push(`layout.page.margin.${side} must be 0 while that margin is switched off ` +
                '(it is listed in layout.page.marginOff)');
        }
    }
}


function validateItem(item, where, issues) {
    if (item == null || typeof item !== 'object') {
        issues.push(`${where} must be an object`);
        return;
    }

    if (!ITEM_TYPES.includes(item.type)) {
        issues.push(`${where}.type "${item.type}" is not one of: ${ITEM_TYPES.join(', ')}`);
        return;
    }

    if (typeof item.id !== 'string' || item.id === '') {
        issues.push(`${where}.id must be a non-empty string`);
    }

    if (item.layer != null && !Number.isFinite(item.layer)) {
        issues.push(`${where}.layer must be a number`);
    }

    if (item.rotation != null && !Number.isFinite(item.rotation)) {
        issues.push(`${where}.rotation must be a number of degrees`);
    }

    validateCondition(item.visibleWhen, `${where}.visibleWhen`, issues);

    if (item.showOn != null && !SHOW_ON.includes(item.showOn)) {
        issues.push(`${where}.showOn "${item.showOn}" is not one of: ${SHOW_ON.join(', ')}`);
    }

    for (const key of ['keepWithNext', 'keepTogether']) {
        if (item[key] != null && typeof item[key] !== 'boolean') {
            issues.push(`${where}.${key} must be true or false`);
        }
    }

    if (item.type === 'text') {
        if (typeof item.value !== 'string') {
            issues.push(`${where}.value must be a string`);
        }
        for (const { expression, error } of formulaErrors(item.value)) {
            issues.push(`${where}.value: the formula {= ${expression}} ${error}`);
        }
        validateFormat(item.format, `${where}.format`, issues, true);
        validateHighlight(item.highlight, `${where}.highlight`, issues, false);

        if (item.overflow != null && !TEXT_OVERFLOWS.includes(item.overflow)) {
            issues.push(`${where}.overflow "${item.overflow}" is not one of: ${TEXT_OVERFLOWS.join(', ')}`);
        }
        return;
    }

    if (item.type === 'line') {
        validateLine(item, where, issues);
        return;
    }

    if (item.type === 'box') {
        validateBox(item, where, issues);
        return;
    }

    if (item.type === 'image') {
        validateImage(item, where, issues);
        return;
    }

    /** table */
    if (!(typeof item.rowHeight === 'number' && item.rowHeight > 0)) {
        issues.push(`${where}.rowHeight must be a positive number`);
    }

    if (item.style?.borderStyle != null
        && !RULE_STYLES.includes(item.style.borderStyle)) {
        issues.push(
            `${where}.style.borderStyle "${item.style.borderStyle}" is not one of: ` +
            RULE_STYLES.join(', '));
    }

    if (item.style?.borderWidth != null
        && !(typeof item.style.borderWidth === 'number' && item.style.borderWidth > 0)) {
        issues.push(`${where}.style.borderWidth must be a positive number of pixels`);
    }

    if (item.summary != null && typeof item.summary !== 'boolean') {
        issues.push(`${where}.summary must be true or false`);
    }

    if (!Array.isArray(item.columns) || item.columns.length === 0) {
        issues.push(`${where}.columns must be a non-empty array`);
        return;
    }

    item.columns.forEach((col, k) => {
        if (col == null || typeof col.field !== 'string' || col.field === '') {
            issues.push(`${where}.columns[${k}].field must be a non-empty string`);
        }
        validateFormat(col?.format, `${where}.columns[${k}].format`, issues, true);

        if (col?.expression != null && col.expression !== '') {
            const parsed = typeof col.expression === 'string'
                ? parseExpression(col.expression)
                : { error: 'must be text' };
            if (parsed.error) issues.push(`${where}.columns[${k}].expression ${parsed.error}`);
        }
        validateCondition(col?.visibleWhen, `${where}.columns[${k}].visibleWhen`, issues);

        if (col?.type != null && !COLUMN_TYPES.includes(col.type)) {
            issues.push(`${where}.columns[${k}].type "${col.type}" is not one of: ${COLUMN_TYPES.join(', ')}`);
        }
        if (col?.fit != null && !IMAGE_FIT_NAMES.includes(col.fit)) {
            issues.push(`${where}.columns[${k}].fit "${col.fit}" is not one of: ${IMAGE_FIT_NAMES.join(', ')}`);
        }
        validateHighlight(col?.highlight, `${where}.columns[${k}].highlight`, issues, false);
    });

    validateHighlight(item.rowHighlight, `${where}.rowHighlight`, issues, true);
}


/** what a layout prints: a report, a sheet of labels, or a letter per record */
export const LAYOUT_MODES = ['report', 'labels', 'letter'];


/**
 * `mode`, and the label sheet a labels layout is printed on.
 *
 *   labels: { width, height, across?, down?, gapX?, gapY? }
 *
 * The label's size is required - it is what the detail band is drawn at -
 * and how many fit across and down is worked out from the page when it is not
 * given. Every figure is in pixels, as the rest of the layout is.
 * @param {object} json
 * @param {string[]} issues
 */
function validateMode(json, issues) {
    if (json.mode == null) return;

    if (!LAYOUT_MODES.includes(json.mode)) {
        issues.push(`layout.mode "${json.mode}" is not one of: ${LAYOUT_MODES.join(', ')}`);
        return;
    }

    if (json.mode !== 'report' && (typeof json.dataset !== 'string' || json.dataset === '')) {
        issues.push(`layout.dataset must name the records a ${json.mode} layout prints one of per ` +
            `${json.mode === 'labels' ? 'label' : 'letter'}`);
    }

    if (json.mode !== 'labels') return;

    const labels = json.labels;
    if (labels == null || typeof labels !== 'object') {
        issues.push('layout.labels must say the label size, such as { "width": 240, "height": 120 }');
        return;
    }

    for (const key of ['width', 'height']) {
        if (!(typeof labels[key] === 'number' && labels[key] > 0)) {
            issues.push(`layout.labels.${key} must be a number of pixels greater than zero` +
                ` - it is ${JSON.stringify(labels[key])}`);
        }
    }

    for (const key of ['across', 'down']) {
        if (labels[key] != null && !(Number.isInteger(labels[key]) && labels[key] >= 1)) {
            issues.push(`layout.labels.${key} must be a whole number of 1 or more - it is ${JSON.stringify(labels[key])}`);
        }
    }

    for (const key of ['gapX', 'gapY']) {
        if (labels[key] != null && !(typeof labels[key] === 'number' && labels[key] >= 0)) {
            issues.push(`layout.labels.${key} must be a number of pixels of zero or more - it is ${JSON.stringify(labels[key])}`);
        }
    }
}


/** the kinds of value a parameter holds, which the designer asks for differently */
export const PARAM_TYPES = ['text', 'number', 'date'];

/** a parameter's name: what follows `param.` in a placeholder */
const PARAM_NAME = /^[\p{L}_][\p{L}\p{M}\p{N}_]*$/u;


/**
 * The report's parameters: values chosen when it is printed, read as
 * `{param.name}`. Each has a name, and may have a label, a type and a default.
 * @param {*} params
 * @param {string[]} issues
 */
function validateParams(params, issues) {
    if (params == null) return;

    if (!Array.isArray(params)) {
        issues.push('layout.params must be a list of parameters, such as [{ "name": "meetingDate" }]');
        return;
    }

    const seen = new Set();

    params.forEach((param, k) => {
        const where = `layout.params[${k}]`;

        if (param == null || typeof param !== 'object') {
            issues.push(`${where} must be an object with a name`);
            return;
        }

        if (typeof param.name !== 'string' || !PARAM_NAME.test(param.name)) {
            issues.push(`${where}.name must be a name of letters, digits and _, not starting with a digit` +
                ` - it is ${JSON.stringify(param.name)}`);
        } else if (seen.has(param.name)) {
            issues.push(`${where}.name "${param.name}" is used by an earlier parameter`);
        } else {
            seen.add(param.name);
        }

        if (param.type != null && !PARAM_TYPES.includes(param.type)) {
            issues.push(`${where}.type "${param.type}" is not one of: ${PARAM_TYPES.join(', ')}`);
        }

        if (param.label != null && typeof param.label !== 'string') {
            issues.push(`${where}.label must be text`);
        }
    });
}


/**
 * A `visibleWhen`: an expression in calculate.js's language, read here so a
 * typo is reported rather than quietly showing the item every time.
 * @param {*} condition
 * @param {string} where
 * @param {string[]} issues
 */
function validateCondition(condition, where, issues) {
    if (condition == null || condition === '') return;

    if (typeof condition !== 'string') {
        issues.push(`${where} must be text, such as "header.withAddress" or "total > 0"`);
        return;
    }

    const { error } = parseExpression(condition);
    if (error) issues.push(`${where} ${error}`);
}


/**
 * A list of highlight rules: each a condition and the style it gives.
 *
 * @param {*} rules
 * @param {string} where
 * @param {string[]} issues
 * @param {boolean} needsField whether every rule must name a field - a row's
 *   rules do, a row having no one value of its own to test
 */
function validateHighlight(rules, where, issues, needsField) {
    if (rules == null) return;

    if (!Array.isArray(rules)) {
        issues.push(`${where} must be a list of rules, or null`);
        return;
    }

    rules.forEach((rule, n) => {
        const at = `${where}[${n}]`;
        const when = rule?.when;

        if (when == null || typeof when !== 'object') {
            issues.push(`${at}.when must say what to test`);
            return;
        }

        if (!HIGHLIGHT_OPS.includes(when.op)) {
            issues.push(`${at}.when.op "${when.op}" is not one of: ${HIGHLIGHT_OPS.join(', ')}`);
        }

        if (when.field != null && (typeof when.field !== 'string' || when.field === '')) {
            issues.push(`${at}.when.field must be the name of a field`);
        } else if (needsField && when.field == null) {
            issues.push(`${at}.when.field must name the field of the row to test`);
        }

        if (when.op === 'between' && (when.value == null || when.to == null)) {
            issues.push(`${at}.when needs both value and to for between`);
        }

        const style = rule.style;
        if (style == null || typeof style !== 'object' || Array.isArray(style)) {
            issues.push(`${at}.style must be an object`);
            return;
        }

        for (const key of Object.keys(style)) {
            if (!HIGHLIGHT_STYLE_KEYS.includes(key)) {
                issues.push(`${at}.style.${key} is not one of: ${HIGHLIGHT_STYLE_KEYS.join(', ')}`);
            }
        }
    });
}


/**
 * A number or date format - a text item's, a column's, or the report's own
 * defaults, which have every key but `type`. Every key is optional; what is
 * there has to be one of the things format.js knows.
 *
 * @param {*} format
 * @param {string} where
 * @param {string[]} issues
 * @param {boolean} typed whether it may say a `type` - the report's defaults may not
 */
function validateFormat(format, where, issues, typed) {
    if (format == null) return;

    if (typeof format !== 'object' || Array.isArray(format)) {
        issues.push(`${where} must be an object, or null`);
        return;
    }

    const oneOf = (key, list) => {
        if (format[key] != null && !list.includes(format[key])) {
            issues.push(`${where}.${key} "${format[key]}" is not one of: ${list.join(', ')}`);
        }
    };

    if (typed) oneOf('type', FORMAT_TYPES);
    else if (format.type != null) {
        issues.push(`${where}.type is an item's or a column's to say, not the report's`);
    }

    oneOf('grouping', GROUPINGS);
    oneOf('negative', NEGATIVES);
    oneOf('zero', ZEROS);
    oneOf('symbolPosition', SYMBOL_POSITIONS);

    if (format.decimals != null && !(Number.isInteger(format.decimals)
        && format.decimals >= 0 && format.decimals <= MAX_DECIMALS)) {
        issues.push(`${where}.decimals must be a whole number from 0 to ${MAX_DECIMALS}`);
    }

    oneOf('letterCase', LETTER_CASES);

    for (const key of ['symbol', 'pattern', 'unit', 'subunit', 'suffix']) {
        if (format[key] != null && typeof format[key] !== 'string') {
            issues.push(`${where}.${key} must be text`);
        }
    }
}


/**
 * A box carries no content either - it is a rule bent round four sides - so what
 * there is to check is the pen and the corner. Everything is optional: a bare
 * `{type: "box"}` is a hairline rectangle, which is what a box usually is.
 */
function validateBox(item, where, issues) {
    const style = item.style;
    if (style == null) return;

    if (typeof style !== 'object' || Array.isArray(style)) {
        issues.push(`${where}.style must be an object`);
        return;
    }

    if (style.borderStyle != null && !RULE_STYLES.includes(style.borderStyle)) {
        issues.push(
            `${where}.style.borderStyle "${style.borderStyle}" is not one of: ` +
            RULE_STYLES.join(', '));
    }

    for (const key of ['borderWidth', 'radius']) {
        const value = style[key];

        /**
         * A radius of nothing is a square corner, so zero is allowed there. A
         * border only has to be more than nothing: 0.5 is the hairline a
         * printed form is ruled with, and a table already took it.
         */
        const zeroAllowed = key === 'radius';
        const ok = typeof value === 'number' && Number.isFinite(value)
            && (zeroAllowed ? value >= 0 : value > 0);

        if (value != null && !ok) {
            issues.push(
                `${where}.style.${key} must be a number of pixels` +
                (zeroAllowed ? ' of zero or more' : ' greater than zero, such as 0.5 or 1') +
                ` - it is ${JSON.stringify(value)}`);
        }
    }
}


/**
 * An image is a fixed box with a picture in it: `src` is one stored in the
 * layout, `field` is a path into the data whose value is the picture's URL.
 *
 * Neither is required. A freshly drawn image has no picture yet, and an empty
 * frame is a layout the designer has to be able to save - it prints nothing,
 * the way a text box with an empty value does. Whether a URL is one the page
 * will actually load is the renderer's question, not this one: a layout can be
 * valid and its data still point somewhere a report should not go.
 */
function validateImage(item, where, issues) {
    if (item.src != null && typeof item.src !== 'string') {
        issues.push(`${where}.src must be a string - a URL or a data: URI`);
    }

    if (item.field != null && typeof item.field !== 'string') {
        issues.push(`${where}.field must be a data path such as "company.logo"`);
    }

    if (item.fit != null && !IMAGE_FITS.includes(item.fit)) {
        issues.push(`${where}.fit "${item.fit}" is not one of: ${IMAGE_FITS.join(', ')}`);
    }

    if (item.alt != null && typeof item.alt !== 'string') {
        issues.push(`${where}.alt must be a string`);
    }

    if (item.opacity != null
        && !(typeof item.opacity === 'number' && item.opacity >= 0 && item.opacity <= 1)) {
        issues.push(`${where}.opacity must be a number from 0 (invisible) to 1 (solid)`);
    }
}


/**
 * A line carries no content, so what there is to get wrong is its direction and
 * its pen. Both are optional in the file - a bare `{type: "line"}` draws a
 * hairline rule, which is what a line usually is - and only a value that is
 * present and wrong is reported.
 */
function validateLine(item, where, issues) {
    if (item.orientation != null
        && !LINE_ORIENTATIONS.includes(item.orientation)) {
        issues.push(
            `${where}.orientation "${item.orientation}" is not one of: ` +
            LINE_ORIENTATIONS.join(', '));
    }

    const style = item.style;
    if (style == null) return;

    if (typeof style !== 'object' || Array.isArray(style)) {
        issues.push(`${where}.style must be an object`);
        return;
    }

    if (style.thickness != null
        && !(typeof style.thickness === 'number' && style.thickness > 0)) {
        issues.push(`${where}.style.thickness must be a positive number of pixels`);
    }

    if (style.lineStyle != null && !LINE_STYLES.includes(style.lineStyle)) {
        issues.push(
            `${where}.style.lineStyle "${style.lineStyle}" is not one of: ` +
            LINE_STYLES.join(', '));
    }
}


/**
 * Throws unless the layout is usable.
 * @param {*} json
 * @param {string} stage the engine stage asking, so the message says who refused
 */
export function assertLayout(json, stage) {
    const issues = validateLayout(json);
    if (issues.length) {
        throw new ReportError(`${stage}: the layout file is not usable`, issues, explainIssues(json, issues));
    }
}


/**
 * The data payload is the host application's, so it gets the same treatment.
 * @param {*} data
 * @param {string} stage
 */
export function assertData(data, stage) {
    if (data == null || typeof data !== 'object' || Array.isArray(data)) {
        throw new ReportError(`${stage}: data must be an object keyed by dataset name`);
    }
}
