/**
 * formula.js is where a layout's expressions meet its data: a formula written
 * into a text item, and the condition that decides whether an item or a column
 * is drawn at all.
 *
 *   "Status: {= if(balance > 0, "Due", "Paid") }"
 *   { "type": "text", "value": "{customer.address}", "visibleWhen": "header.withAddress" }
 *   { "field": "discount", "label": "Discount", "visibleWhen": "showDiscount" }
 *
 * The language is calculate.js's; this file only knows where each expression
 * is asked and of what. A formula is a placeholder whose key starts with `=`,
 * which no field and no aggregate can, so the stages that hand placeholders on
 * - resolve.js to group.js, group.js to paginate.js - leave it standing until
 * the stage that knows its scope:
 *
 *   any band but a group band   the report's data; sum() and friends over the
 *                               first table's rows - group.js
 *   a group header or footer    the group's row, falling back on the data;
 *                               sum() and friends over the group's rows -
 *                               paginate.js, which draws each group
 */

import { evaluateExpression, isTruthy, parseExpression } from './calculate.js';
import { formatValue } from './format.js';


const REGEX = /\{([^{}]+)\}/g;


/**
 * The expression a placeholder's key holds, when it is a formula - the text
 * after the `=` - or null.
 * @param {string} key the text inside the braces, trimmed
 * @returns {string|null}
 */
export function formulaOf(key) {
    return typeof key === 'string' && key.startsWith('=') ? key.slice(1).trim() : null;
}


/**
 * Every formula in a text, read: the ones that cannot be, with the reason, for
 * validate.js to report.
 * @param {string} value a text item's value
 * @returns {{expression: string, error: string}[]}
 */
export function formulaErrors(value) {
    const found = [];
    for (const [, key] of String(value ?? '').matchAll(REGEX)) {
        const expression = formulaOf(key.trim());
        if (expression === null) continue;

        const { error } = parseExpression(expression);
        if (error) found.push({ expression, error });
    }
    return found;
}


/**
 * A text with its formulas worked out and printed in the item's format. The
 * literal text around them stays as typed.
 *
 * When the item is one formula and nothing else, what it worked out to is kept
 * as `raw`, as a total's is - so a spreadsheet holds the number, not the text.
 *
 * @param {string} text the item's text so far
 * @param {{row?: object, rows?: object[]}} scope
 * @param {object} item the text item
 * @param {string|null} sole the key of the item's only placeholder, if it has one
 * @returns {string}
 */
export function fillFormulas(text, scope, item, sole) {
    if (typeof text !== 'string' || !text.includes('{=')) return text;

    return text.replace(REGEX, (match, key) => {
        const expression = formulaOf(key.trim());
        if (expression === null) return match;

        const value = evaluateExpression(expression, scope);
        if (sole === key.trim()) item.raw = value;

        return printed(value, item.format);
    });
}


/**
 * What a formula's answer prints as: a number in the item's format, a test as
 * Yes or No, text as it is, nothing as nothing.
 * @param {*} value
 * @param {object|undefined} format
 * @returns {string}
 */
function printed(value, format) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    return formatValue(value, format);
}


/**
 * Whether something with a `visibleWhen` is drawn. Without one, it always is;
 * with one that cannot be read, it is too - validate.js has said what is wrong,
 * and an item that vanished over a typo would be the harder fault to find.
 * @param {object} owner an item or a column
 * @param {{row?: object, rows?: object[]}} scope
 * @returns {boolean}
 */
export function isVisible(owner, scope) {
    const condition = owner?.visibleWhen;
    if (typeof condition !== 'string' || condition.trim() === '') return true;
    if (parseExpression(condition).error) return true;

    return isTruthy(evaluateExpression(condition, scope));
}


/**
 * A scope's row with the report's data under it: a group's row is read first,
 * and what it does not have is looked up in the data - so a group footer's
 * condition can name a flag the host passed for the whole report.
 * @param {object|undefined} row
 * @param {object|undefined} data
 * @returns {object}
 */
export function rowOverData(row, data) {
    if (!data || typeof data !== 'object') return row ?? {};
    if (!row || typeof row !== 'object') return data;
    return new Proxy(row, {
        get: (target, key) => (key in target ? target[key] : data[key]),
        has: (target, key) => key in target || key in data
    });
}
