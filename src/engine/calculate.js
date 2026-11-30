/**
 * calculate.js reads and works out the report's one small expression language,
 * which three things share:
 *
 *   a calculated column    { "field": "amount", "expression": "{qty} * {price}" }
 *   a formula in a text    "Status: {= if(balance > 0, "Due", "Paid") }"
 *   a condition            "visibleWhen": "header.withAddress"
 *
 * A calculated column's result is written onto a copy of each row under the
 * column's field, once, before anything else reads the rows - so it is a field
 * like any other from then on: it is formatted, highlighted, summed by
 * {sum(amount)}, grouped and sorted by, measured, searched and exported without
 * any of those knowing it was calculated.
 *
 * The language is small, and read here - nothing is ever handed to eval:
 *
 *   {qty}  qty  customer.discount   a field: of the row, or of the data
 *                                   for a text item; braces are optional
 *   12  0.18  "Paid"  'Paid'        a number, a piece of text
 *   true  false  null
 *   + - * / %  ( )                  arithmetic, the usual precedence
 *   = != < <= > >=                  comparisons (== and <> are read too):
 *                                   numbers as numbers, text without regard
 *                                   to case
 *   and  or  not  (&& || !)         logic, loosest of all
 *   if(test, then, else)            then when the test holds, else otherwise
 *   isEmpty(x)                      whether x is nothing, or blank text
 *   round(x)  round(x, 2)           to whole numbers, or to places
 *   abs(x)
 *   sum(x)  avg(x)  min(x)  max(x)  count()
 *                                   over every row of the table - sum({total}),
 *                                   or of a calculation, sum({qty} * {price})
 *   min(a, b, …)  max(a, b, …)      the smallest or largest of several values
 *   percentage(x)                   this row's x as a share of x over every row
 *   percentage(x, group)            … of x over the rows of the row's own group
 *   percentage(x, of)               … of any other value: a target, a total
 *
 * Arithmetic whose inputs are not numbers - a blank, a name - is blank, as is
 * anything divided by zero. A test holds when its value is something: not
 * null, not blank, not zero and not false. Columns are worked out left to
 * right, so one can use another's result.
 */


import { toNumber } from './format.js';
import { levelsOf } from './tables.js';


/** the functions that take every row of the table rather than this one */
const AGGREGATES = ['sum', 'avg', 'count', 'min', 'max'];

/** the functions that take values */
const FUNCTIONS = ['round', 'abs', 'min', 'max', 'percentage', 'if', 'isEmpty'];

/** words that are the language's own, never a field */
const KEYWORDS = ['and', 'or', 'not', 'true', 'false', 'null'];

/**
 * A field written bare: a name, then any .part or [n]. Any script's letters,
 * with the vowel signs that Tamil, Malayalam and Kannada write a word with
 * (\p{M}) - without them வாடிக்கையாளர் stops at its second letter.
 */
const BARE_FIELD = /^[\p{L}_][\p{L}\p{M}\p{N}_]*(?:\.[\p{L}\p{M}\p{N}_]+|\[\d+\])*/u;

/** the comparison marks, longest first so <= is not read as < and = */
const COMPARISONS = ['==', '!=', '<>', '<=', '>=', '=', '<', '>'];


/**
 * A calculation, read - or the reason it cannot be.
 * @param {string} expression
 * @returns {{ast: object}|{error: string}}
 */
export function parseExpression(expression) {
    if (typeof expression !== 'string' || expression.trim() === '') {
        return { error: 'is empty' };
    }

    try {
        const parser = createParser(tokenize(expression));
        const ast = parser.expression();
        parser.end();
        return { ast };
    } catch (error) {
        return { error: error.message };
    }
}


/**
 * The fields a calculation reads, for the designer's sample data and its field
 * lists - `{qty} * {price}` reads qty and price, and so does `qty * price`.
 * @param {string} expression
 * @returns {string[]}
 */
export function expressionFields(expression) {
    const found = new Set();

    let tokens;
    try {
        tokens = tokenize(String(expression ?? ''));
    } catch {
        /** half-typed: the braced fields are still worth offering */
        for (const [, name] of String(expression ?? '').matchAll(/\{([^{}]+)\}/g)) {
            found.add(name.trim());
        }
        return [...found];
    }

    tokens.forEach((token, n) => {
        if (token.type === 'field') found.add(token.value);

        /** a bare name is a field unless it is a word of the language, or calls something */
        if (token.type === 'name' && !KEYWORDS.includes(token.value) && token.value !== 'group'
            && tokens[n + 1]?.type !== '(') {
            found.add(token.value);
        }
    });

    return [...found];
}


/**
 * Whether a column is calculated.
 * @param {object} column
 * @returns {boolean}
 */
export function isCalculated(column) {
    return typeof column?.expression === 'string' && column.expression.trim() !== '';
}


/**
 * A table's rows with its calculated columns filled in.
 *
 * The rows given are the host's data, and are not touched: a table with a
 * calculated column reads copies, and one without reads the rows themselves,
 * as it always has.
 *
 * @param {object} table
 * @param {object[]} rows
 * @returns {object[]}
 */
export function calculatedRows(table, rows) {
    const columns = (Array.isArray(table?.columns) ? table.columns : []).filter(isCalculated);
    if (columns.length === 0 || !Array.isArray(rows)) return rows;

    let current = rows.map(row => ({ ...row }));

    for (const column of columns) {
        const parsed = parseExpression(column.expression);

        /** validate.js says what is wrong; here the column is only left blank */
        if (parsed.error) {
            for (const row of current) row[column.field] = null;
            continue;
        }

        const context = createContext(table, current);
        const values = current.map(row => evaluate(parsed.ast, row, context));
        current.forEach((row, n) => { row[column.field] = values[n]; });

        current = [...current];
    }

    return current;
}


/** expressions already read, by their text: a footer's formula is the same on every page */
const PARSED = new Map();

/** past this many distinct expressions the cache starts again, rather than grow forever */
const PARSED_LIMIT = 500;


/**
 * Works one expression out against one record - a formula in a text item, or
 * an item's or column's `visibleWhen`.
 *
 * `row` is what a field is looked up in: the report's data for a band, a
 * group's row for a group band. `rows` is what sum(), count() and the like run
 * over - the first table's rows, or the group's own. An expression that cannot
 * be read is null, and validate.js is where it is reported.
 *
 * @param {string} expression
 * @param {{row?: object, rows?: object[]}} [scope]
 * @returns {*} a number, text, true or false, or null
 */
export function evaluateExpression(expression, { row = {}, rows = [] } = {}) {
    let parsed = PARSED.get(expression);

    if (!parsed) {
        parsed = parseExpression(expression);
        if (PARSED.size >= PARSED_LIMIT) PARSED.clear();
        PARSED.set(expression, parsed);
    }

    if (parsed.error) return null;

    const context = {
        rows: Array.isArray(rows) ? rows : [],
        groupOf: () => (Array.isArray(rows) ? rows : []),
        groupKey: () => 'all',
        cache: new Map()
    };

    return evaluate(parsed.ast, row ?? {}, context);
}


/**
 * Whether a value counts as yes, for if() and a condition: anything but
 * nothing, blank text, zero, false - and the text "false", which is how a
 * flag comes through a form or a CSV.
 * @param {*} value
 * @returns {boolean}
 */
export function isTruthy(value) {
    if (value === null || value === undefined || value === false) return false;
    if (typeof value === 'number') return value !== 0 && !Number.isNaN(value);
    if (typeof value === 'string') {
        const text = value.trim().toLowerCase();
        return text !== '' && text !== 'false' && text !== '0';
    }
    if (Array.isArray(value)) return value.length > 0;
    return true;
}


/* ---------------- reading ---------------- */


/**
 * The calculation in pieces: numbers, text, fields, names, and the marks
 * between.
 * @param {string} source
 * @returns {{type: string, value: *, at: number}[]}
 */
function tokenize(source) {
    const tokens = [];
    let i = 0;

    while (i < source.length) {
        const ch = source[i];

        if (/\s/.test(ch)) { i++; continue; }

        if (ch === '{') {
            const end = source.indexOf('}', i);
            if (end === -1) throw new Error(`has a { at ${i + 1} that is never closed`);

            const name = source.slice(i + 1, end).trim();
            if (!name) throw new Error(`has an empty {} at ${i + 1}`);

            tokens.push({ type: 'field', value: name, at: i });
            i = end + 1;
            continue;
        }

        if (ch === '"' || ch === "'") {
            let text = '';
            let j = i + 1;

            while (j < source.length && source[j] !== ch) {
                /** a backslash takes the next character as it is: "say \"hi\"" */
                if (source[j] === '\\' && j + 1 < source.length) j++;
                text += source[j];
                j++;
            }

            if (j >= source.length) throw new Error(`has a ${ch} at ${i + 1} that is never closed`);

            tokens.push({ type: 'string', value: text, at: i });
            i = j + 1;
            continue;
        }

        const number = /^\d+(\.\d+)?|^\.\d+/.exec(source.slice(i));
        if (number) {
            tokens.push({ type: 'number', value: Number(number[0]), at: i });
            i += number[0].length;
            continue;
        }

        const name = BARE_FIELD.exec(source.slice(i));
        if (name) {
            tokens.push({ type: 'name', value: name[0], at: i });
            i += name[0].length;
            continue;
        }

        const comparison = COMPARISONS.find(op => source.startsWith(op, i));
        if (comparison) {
            /** == is =, and <> is != - what a spreadsheet and a programmer each type */
            const type = comparison === '==' ? '=' : comparison === '<>' ? '!=' : comparison;
            tokens.push({ type, value: comparison, at: i });
            i += comparison.length;
            continue;
        }

        if (source.startsWith('&&', i) || source.startsWith('||', i)) {
            tokens.push({ type: source[i] === '&' ? 'and' : 'or', value: source.slice(i, i + 2), at: i });
            i += 2;
            continue;
        }

        if (ch === '!') {
            tokens.push({ type: 'not', value: ch, at: i });
            i++;
            continue;
        }

        if ('+-*/%(),'.includes(ch)) {
            tokens.push({ type: ch, value: ch, at: i });
            i++;
            continue;
        }

        throw new Error(`cannot read "${ch}" at ${i + 1}`);
    }

    /** and, or and not are words as well as marks; read them as the marks */
    for (const token of tokens) {
        if (token.type === 'name' && ['and', 'or', 'not'].includes(token.value.toLowerCase())) {
            token.type = token.value.toLowerCase();
        }
    }

    return tokens;
}


/**
 * A recursive-descent reader, loosest first: or > and > not > comparison >
 * expression (+ -) > term (* / %) > unary > primary. So * binds tighter than
 * +, a sum is worked out before it is compared, and a minus in front binds
 * tightest of all.
 */
function createParser(tokens) {
    let at = 0;

    const peek = () => tokens[at];
    const take = (type) => (peek()?.type === type ? tokens[at++] : null);
    const want = (type, what) => {
        const token = take(type);
        if (!token) throw new Error(`expects ${what}${where()}`);
        return token;
    };
    const where = () => (peek() ? ` at ${peek().at + 1}` : ' at the end');

    function either() {
        let node = both();
        while (take('or')) node = { kind: 'logic', op: 'or', left: node, right: both() };
        return node;
    }

    function both() {
        let node = negation();
        while (take('and')) node = { kind: 'logic', op: 'and', left: node, right: negation() };
        return node;
    }

    function negation() {
        if (take('not')) return { kind: 'not', value: negation() };
        return comparison();
    }

    function comparison() {
        const node = sum();
        const op = peek()?.type;

        if (['=', '!=', '<', '<=', '>', '>='].includes(op)) {
            at++;
            const right = sum();

            /** a < b < c reads as a test of a test, which nobody means */
            if (['=', '!=', '<', '<=', '>', '>='].includes(peek()?.type)) {
                throw new Error(`compares twice in a row${where()} - join the tests with and`);
            }
            return { kind: 'compare', op, left: node, right };
        }

        return node;
    }

    function sum() {
        let node = term();
        for (let op = peek()?.type; op === '+' || op === '-'; op = peek()?.type) {
            at++;
            node = { kind: 'binary', op, left: node, right: term() };
        }
        return node;
    }

    function term() {
        let node = unary();
        for (let op = peek()?.type; op === '*' || op === '/' || op === '%'; op = peek()?.type) {
            at++;
            node = { kind: 'binary', op, left: node, right: unary() };
        }
        return node;
    }

    function unary() {
        if (take('-')) return { kind: 'negate', value: unary() };
        if (take('+')) return unary();
        return primary();
    }

    function primary() {
        const token = peek();
        if (!token) throw new Error('ends where a value is expected');

        if (take('number')) return { kind: 'number', value: token.value };
        if (take('string')) return { kind: 'value', value: token.value };
        if (take('field')) return { kind: 'field', name: token.value };

        if (take('(')) {
            const node = either();
            want(')', 'a )');
            return node;
        }

        if (take('name')) {
            const name = token.value;

            if (name === 'group') {
                throw new Error(`uses "group" at ${token.at + 1}, which only means anything in percentage(x, group)`);
            }

            /** a name with no ( after it is a word of the language, or a field */
            if (peek()?.type !== '(') {
                const word = name.toLowerCase();
                if (word === 'true') return { kind: 'value', value: true };
                if (word === 'false') return { kind: 'value', value: false };
                if (word === 'null') return { kind: 'value', value: null };
                return { kind: 'field', name };
            }

            if (!FUNCTIONS.includes(name) && !AGGREGATES.includes(name)) {
                throw new Error(`has no function called "${name}" - it knows ` +
                    `${[...new Set([...FUNCTIONS, ...AGGREGATES])].join(', ')}`);
            }

            want('(', `a ( after ${name}`);
            const args = [];

            if (!take(')')) {
                do {
                    /** `group` is a word percentage() takes, not a value */
                    if (name === 'percentage' && args.length === 1 && peek()?.type === 'name'
                        && peek().value === 'group') {
                        at++;
                        args.push({ kind: 'group' });
                    } else {
                        args.push(either());
                    }
                } while (take(','));
                want(')', `a ) to close ${name}(`);
            }

            return call(name, args, token);
        }

        throw new Error(`does not expect "${token.value}"${where()}`);
    }

    /** a call, checked for the number of values it takes */
    function call(name, args, token) {
        const count = args.length;
        const at = ` at ${token.at + 1}`;

        if (name === 'count') {
            if (count !== 0) throw new Error(`gives count() nothing - it counts rows${at}`);
            return { kind: 'aggregate', fn: 'count', value: null };
        }

        if ((name === 'min' || name === 'max') && count > 1) {
            return { kind: 'call', fn: name, args };
        }

        if (AGGREGATES.includes(name)) {
            if (count !== 1) throw new Error(`gives ${name}() one value${at}`);
            return { kind: 'aggregate', fn: name, value: args[0] };
        }

        if (name === 'round' && (count < 1 || count > 2)) throw new Error(`gives round() a value and, if you like, places${at}`);
        if (name === 'abs' && count !== 1) throw new Error(`gives abs() one value${at}`);
        if (name === 'isEmpty' && count !== 1) throw new Error(`gives isEmpty() one value${at}`);
        if (name === 'if' && count !== 3) {
            throw new Error(`gives if() three values - a test, what to give when it holds, and what otherwise${at}`);
        }
        if (name === 'percentage' && (count < 1 || count > 2)) {
            throw new Error(`gives percentage() a value and, if you like, what it is a share of${at}`);
        }

        return { kind: 'call', fn: name, args };
    }

    return {
        expression: either,
        end() {
            if (peek()) throw new Error(`has "${peek().value}" left over at ${peek().at + 1}`);
        }
    };
}


/* ---------------- working out ---------------- */


/**
 * What evaluate needs beyond the row: every row of the table, the rows of the
 * row's own group, and the totals already worked out - an aggregate over every
 * row is the same for every row, and is worked out once.
 */
function createContext(table, rows) {
    const levels = levelsOf(table).map(level => level?.by).filter(Boolean);
    const groupKey = (row) => levels.map(by => String(row?.[by])).join('\u0000');

    const groups = new Map();
    if (levels.length) {
        for (const row of rows) {
            const key = groupKey(row);
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(row);
        }
    }

    return {
        rows,
        groupOf: (row) => (levels.length ? groups.get(groupKey(row)) ?? [row] : rows),
        groupKey,
        cache: new Map()
    };
}


/**
 * One row's value for an expression: a number, text, true or false, or null
 * where it has none.
 * @param {object} node
 * @param {object} row
 * @param {object} context
 * @returns {*}
 */
function evaluate(node, row, context) {
    switch (node.kind) {
        case 'number':
        case 'value':
            return node.value;

        case 'field':
            return fieldValue(lookup(row, node.name));

        case 'negate': {
            const value = numberOf(evaluate(node.value, row, context));
            return value === null ? null : -value;
        }

        case 'binary': {
            const a = numberOf(evaluate(node.left, row, context));
            const b = numberOf(evaluate(node.right, row, context));
            if (a === null || b === null) return null;

            switch (node.op) {
                case '+': return round(a + b);
                case '-': return round(a - b);
                case '*': return round(a * b);
                case '/': return b === 0 ? null : round(a / b);
                case '%': return b === 0 ? null : round(a % b);
            }
            return null;
        }

        case 'compare':
            return compare(evaluate(node.left, row, context), evaluate(node.right, row, context), node.op);

        case 'logic': {
            /** the right-hand side is only asked when it can change the answer */
            const left = isTruthy(evaluate(node.left, row, context));
            if (node.op === 'and' && !left) return false;
            if (node.op === 'or' && left) return true;
            return isTruthy(evaluate(node.right, row, context));
        }

        case 'not':
            return !isTruthy(evaluate(node.value, row, context));

        case 'aggregate':
            return aggregate(node, context.rows, context, 'all');

        case 'call':
            return callFunction(node, row, context);

        default:
            return null;
    }
}


/**
 * A field's value as an expression sees it: a number for a number or for text
 * that is plainly one ("007" is 7, as it always was in a calculated column),
 * otherwise the value as it comes - text, true or false - and null for none.
 */
function fieldValue(value) {
    if (value === undefined || value === null) return null;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string') return toNumber(value) ?? value;
    return value;
}


/** a value as a number, for arithmetic, or null when it is not one */
function numberOf(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string') return toNumber(value);
    return null;
}


/**
 * Two values compared: as numbers when both are, as text without regard to
 * case otherwise - the rule a highlight follows. Nothing equals nothing and
 * blank text, and orders against nothing.
 */
function compare(a, b, op) {
    const x = numberOf(a);
    const y = numberOf(b);

    if (x !== null && y !== null) {
        switch (op) {
            case '=': return x === y;
            case '!=': return x !== y;
            case '<': return x < y;
            case '<=': return x <= y;
            case '>': return x > y;
            case '>=': return x >= y;
        }
    }

    const blank = (v) => v === null || v === undefined || v === '';

    if (op === '=' || op === '!=') {
        const same = blank(a) || blank(b)
            ? blank(a) && blank(b)
            : textOf(a) === textOf(b);
        return op === '=' ? same : !same;
    }

    /** a word never orders against a number, nor anything against nothing */
    if (blank(a) || blank(b) || x !== null || y !== null) return false;

    const order = textOf(a).localeCompare(textOf(b));
    switch (op) {
        case '<': return order < 0;
        case '<=': return order <= 0;
        case '>': return order > 0;
        case '>=': return order >= 0;
    }
    return false;
}


function textOf(value) {
    return String(value).trim().toLowerCase();
}


/**
 * An aggregate over some rows, worked out once per scope - 'all' for the whole
 * table, or one group's key - however many rows ask for it.
 */
function aggregate(node, rows, context, scope) {
    if (!context.cache.has(node)) context.cache.set(node, new Map());
    const known = context.cache.get(node);
    if (known.has(scope)) return known.get(scope);

    let result;

    if (node.fn === 'count') {
        result = rows.length;
    } else {
        const values = rows
            .map(r => numberOf(evaluate(node.value, r, context)))
            .filter(v => v !== null);

        if (!values.length) result = null;
        else if (node.fn === 'sum') result = round(values.reduce((a, b) => a + b, 0));
        else if (node.fn === 'avg') result = round(values.reduce((a, b) => a + b, 0) / values.length);
        else if (node.fn === 'min') result = Math.min(...values);
        else if (node.fn === 'max') result = Math.max(...values);
        else result = null;
    }

    known.set(scope, result);
    return result;
}


/** the sum a percentage() divides by: one node per percentage, so its total is cached */
const SHARE_TOTALS = new WeakMap();

function shareTotal(node) {
    if (!SHARE_TOTALS.has(node)) {
        SHARE_TOTALS.set(node, { kind: 'aggregate', fn: 'sum', value: node.args[0] });
    }
    return SHARE_TOTALS.get(node);
}


function callFunction(node, row, context) {
    const value = (n) => evaluate(node.args[n], row, context);
    const number = (n) => numberOf(value(n));

    switch (node.fn) {
        case 'if':
            /** only the side the test picks is worked out */
            return isTruthy(value(0)) ? value(1) : value(2);

        case 'isEmpty': {
            const x = value(0);
            return x === null || x === undefined || (typeof x === 'string' && x.trim() === '');
        }

        case 'abs': {
            const x = number(0);
            return x === null ? null : Math.abs(x);
        }

        case 'round': {
            const x = number(0);
            const places = node.args.length > 1 ? number(1) : 0;
            if (x === null || places === null) return null;

            const factor = 10 ** Math.max(0, Math.min(10, Math.round(places)));
            return Math.round((x + Number.EPSILON * Math.sign(x)) * factor) / factor;
        }

        case 'min':
        case 'max': {
            const values = node.args.map((_, n) => number(n));
            if (values.some(v => v === null)) return null;
            return node.fn === 'min' ? Math.min(...values) : Math.max(...values);
        }

        case 'percentage': {
            const part = number(0);
            if (part === null) return null;

            const of = node.args[1];
            let whole;

            if (!of) {
                /** the same calculation, added up over every row */
                whole = aggregate(shareTotal(node), context.rows, context, 'all');
            } else if (of.kind === 'group') {
                /** … over the rows of this row's own group */
                whole = aggregate(shareTotal(node), context.groupOf(row), context,
                    `group:${context.groupKey(row)}`);
            } else {
                whole = number(1);
            }

            if (whole === null || whole === 0) return null;
            return round(part / whole);
        }

        default:
            return null;
    }
}


/** a path into the row - `customer.discount`, `lines[0].qty` */
function lookup(row, path) {
    return path
        .replace(/\[(\d+)\]/g, '.$1')
        .split('.')
        .filter(part => part !== '')
        .reduce((node, part) => node?.[part], row);
}


/** twelve significant digits: 0.1 + 0.2 is 0.3 on a report */
function round(n) {
    return Number.isFinite(n) ? Number(n.toPrecision(12)) : null;
}
