/**
 * api-source.js turns what an API answered into the data a report previews
 * with.
 *
 * The sample the designer derives from a layout is the right *shape* and the
 * wrong *values*: "Customer 1", 250, 500, 750. A report designed against those
 * looks finished and then meets real data - a name forty characters long, a
 * quantity of 0.333, a list of two hundred rows - and is not. The fix is to
 * preview with what the host application will actually send, and the quickest
 * way to get that is the API the application already calls.
 *
 * An API rarely answers in the report's own words, though. The rows are under
 * `data.results`, the report calls them `invoiceRows`, and the column it calls
 * `qty` arrives as `quantity`. So there is a transform: a root path that picks
 * the part of the response to use, and a mapping from the report's names to
 * paths inside it.
 *
 * Paths, not code. This package never evaluates anything it is handed - no
 * `eval`, no `new Function` - and a transform that took a snippet of
 * JavaScript would be the one place it did, running whatever a shared layout
 * folder or a pasted settings file said. A dotted path with list positions,
 * `payload.items[0].lines`, covers what a mapping needs and can be checked
 * piece by piece, which is also what lets an error say *which* piece is wrong.
 *
 * Nothing here touches the DOM or the network except fetchResponse, and that
 * takes its fetch and its proxy as arguments - so the whole transform is
 * specified without a browser, and the browser half without a server.
 */

import { datasets } from './sample-data.js';


/** rows of each list the preview shows: enough to see the shape, few enough to read */
export const PREVIEW_ROWS = 3;

/**
 * Names a mapping may not write. Reading them is harmless - lookups below go
 * through own properties only - but writing `__proto__` into a payload object
 * would change what every later lookup on it finds.
 */
const RESERVED = new Set(['__proto__', 'prototype', 'constructor']);

/** how many of an object's keys an error lists before it says "and N more" */
const KEYS_SHOWN = 6;


/** a path that will not parse, or does not lead anywhere; carries the path it is about */
export class PathError extends Error {
    constructor(path, message) {
        super(message);
        this.name = 'PathError';
        this.path = path;
    }
}


/**
 * Splits a path into its steps: names, and list positions as numbers.
 *
 *     parsePath('data.results')      // ['data', 'results']
 *     parsePath('payload.items[0]')  // ['payload', 'items', 0]
 *     parsePath('[2].name')          // [2, 'name']
 *     parsePath('')                  // [] - the whole value
 *
 * A leading `$` or `$.` is let through, because people who know JSONPath type
 * it by reflex and refusing it would be pedantry rather than safety. Nothing
 * else of JSONPath is - no wildcards, no filters - since each of those is a
 * small language of its own, and "which part of this did not match?" stops
 * having one answer.
 *
 * @param {string} text
 * @returns {(string|number)[]}
 * @throws {PathError} naming the path and what is wrong with it
 */
export function parsePath(text) {
    const path = String(text ?? '').trim();
    let source = path;

    if (source === '$') return [];
    if (source.startsWith('$.')) source = source.slice(2);
    else if (source.startsWith('$[')) source = source.slice(1);

    const steps = [];
    let at = 0;

    while (at < source.length) {
        if (source[at] === '[') {
            const close = source.indexOf(']', at);

            if (close === -1) {
                throw new PathError(path, `"${path}" opens a "[" and never closes it`);
            }

            const inside = source.slice(at + 1, close).trim();

            if (!/^\d+$/.test(inside)) {
                throw new PathError(path,
                    `"[${inside}]" in "${path}" is not a list position - ` +
                    `use a whole number, as in [0] for the first`);
            }

            steps.push(Number(inside));
            at = close + 1;
        } else {
            let end = at;
            while (end < source.length && source[end] !== '.' && source[end] !== '[') end++;

            const name = source.slice(at, end).trim();

            if (!name || name.includes(']')) {
                throw new PathError(path, name
                    ? `"${path}" has a "]" with no "[" before it`
                    : `"${path}" has an empty name - two dots together, or a dot at the start`);
            }

            steps.push(name);
            at = end;
        }

        /** after a step: the end, a "." and another name, or a "[" */
        if (at < source.length) {
            if (source[at] === '.') {
                at++;
                if (at >= source.length || source[at] === '.' || source[at] === '[') {
                    throw new PathError(path, `"${path}" has a dot with no name after it`);
                }
            } else if (source[at] !== '[') {
                throw new PathError(path,
                    `"${path}" needs a "." or a "[" after "${source.slice(0, at)}"`);
            }
        }
    }

    return steps;
}


/**
 * The value at a path, or a PathError saying where the path stopped leading
 * anywhere.
 *
 * Each step is checked against what is actually there, and the error says what
 * *was* there instead - "data has items, meta" rather than "undefined" -
 * because the commonest mistake by far is a name that is nearly right, and the
 * right one is usually in the list.
 *
 * Own properties only: `toString` is not a field of anybody's invoice.
 *
 * @param {*} value
 * @param {string} path
 * @param {string} [within] what `value` is called in a message: "the response", "row 3"
 * @returns {*}
 * @throws {PathError}
 */
export function readPath(value, path, within = 'the response') {
    const steps = parsePath(path);
    let node = value;
    let walked = '';

    for (const step of steps) {
        const here = walked || within;
        const next = typeof step === 'number' ? `${walked}[${step}]` : walked ? `${walked}.${step}` : step;

        if (typeof step === 'number') {
            if (!Array.isArray(node)) {
                throw new PathError(path,
                    `${quote(path)}: ${here} is ${kindOf(node)}, not a list, so it has no [${step}]`);
            }

            if (step >= node.length) {
                throw new PathError(path,
                    `${quote(path)}: ${here} has ${plural(node.length, 'item')}, so there is no [${step}]`);
            }

            node = node[step];
        } else {
            if (Array.isArray(node)) {
                throw new PathError(path,
                    `${quote(path)}: ${here} is a list, not an object - pick one row with ` +
                    `${walked ? walked : ''}[0].${step}, or map the list as a dataset and ` +
                    `rename "${step}" as one of its fields`);
            }

            if (!isPlainObject(node)) {
                throw new PathError(path,
                    `${quote(path)}: ${here} is ${kindOf(node)}, so it has no "${step}"`);
            }

            if (!Object.hasOwn(node, step)) {
                throw new PathError(path,
                    `${quote(path)}: there is no "${step}" in ${here}${keysHint(node)}`);
            }

            node = node[step];
        }

        walked = next;
    }

    return node;
}


/**
 * Applies a transform to a response.
 *
 * Without a mapping, the part at the root path is the data: an object as it
 * is, and a list as the rows of the report's dataset when it has only one -
 * the API that answers `[{...}, {...}]` is common enough that making someone
 * map it to the one place it can go would be ceremony.
 *
 * With a mapping, the result starts from that same object (so the keys that
 * already have the report's names come through untouched) and each entry
 * writes one of the report's names from a path in it. An entry's field renames
 * apply to each row of a list, or to an object once:
 *
 *     { target: 'invoiceRows', path: 'data.lines',
 *       fields: [{ name: 'qty', path: 'quantity' }] }
 *
 * A row keeps the fields it came with and gains the renamed ones. Dropping the
 * originals would make a rename of one column a filter on all the others, and
 * a report whose other columns went blank because one was renamed is a worse
 * surprise than a preview payload with a spare key in it.
 *
 * Errors are collected rather than thrown, so the dialog can list every bad
 * path at once instead of making someone fix them one round trip at a time.
 *
 * @param {*} response the parsed response
 * @param {object} [transform]
 * @param {string} [transform.root] where in the response the useful part is
 * @param {object[]} [transform.mapping] `{ target, path, fields: [{ name, path }] }`
 * @param {object} [options]
 * @param {string|null} [options.dataset] where a bare list goes when nothing maps it
 * @returns {{data: object|null, errors: {path: string, message: string}[]}}
 */
export function applyTransform(response, { root = '', mapping = [] } = {}, { dataset = null } = {}) {
    const errors = [];
    const fail = (error, fallbackPath = '') => {
        errors.push({
            path: error instanceof PathError ? error.path : fallbackPath,
            message: error.message
        });
    };

    let picked;

    try {
        picked = readPath(response, root);
    } catch (error) {
        fail(error, root);
        return { data: null, errors };
    }

    const entries = (Array.isArray(mapping) ? mapping : []).filter(isUsedEntry);
    const rootName = String(root ?? '').trim() ? `"${String(root).trim()}"` : 'the response';

    if (!entries.length) {
        if (isPlainObject(picked)) return { data: structuredClone(picked), errors };

        if (Array.isArray(picked) && dataset) {
            return { data: { [dataset]: structuredClone(picked) }, errors };
        }

        errors.push({
            path: String(root ?? ''),
            message: Array.isArray(picked)
                ? `${cap(rootName)} is a list - map it to one of the report's datasets below`
                : `${cap(rootName)} is ${kindOf(picked)} - the report needs an object ` +
                  `keyed by dataset name, so pick one with the root path or map values below`
        });
        return { data: null, errors };
    }

    const data = isPlainObject(picked) ? structuredClone(picked) : {};

    entries.forEach((entry, n) => {
        const target = String(entry.target ?? '').trim();
        const path = String(entry.path ?? '').trim();

        if (!target) {
            errors.push({
                path,
                message: `Mapping ${n + 1} (from ${quote(path || 'the root')}) does not say ` +
                    `which dataset or key it fills`
            });
            return;
        }

        let value;

        try {
            value = structuredClone(readPath(picked, path, rootName));
        } catch (error) {
            fail(error, path);
            return;
        }

        const fields = (Array.isArray(entry.fields) ? entry.fields : []).filter(isUsedEntry);

        if (fields.length) {
            const renamed = renameFields(value, fields, target, path, errors);
            if (renamed === undefined) return;
            value = renamed;
        }

        try {
            placeAt(data, target, value);
        } catch (error) {
            fail(error, target);
        }
    });

    return { data, errors };
}


/**
 * A mapping entry's field renames, applied to a list of rows or to one object.
 *
 * A field missing from *some* rows is an ordinary optional field and stays
 * missing. Missing from *every* row it is almost always a typo, and an error
 * naming the field and the names the rows do have is worth more than a column
 * that previews blank for no reason anyone can see.
 *
 * @returns {*} the renamed value, or undefined when it could not be done
 */
function renameFields(value, fields, target, path, errors) {
    const where = quote(path || 'the root');

    if (Array.isArray(value)) {
        const misses = new Map(fields.map(field => [field, 0]));
        const firstFailure = new Map();
        let failed = false;

        const rows = value.map((row, index) => {
            if (!isPlainObject(row)) return row;

            const out = { ...row };

            for (const field of fields) {
                try {
                    const found = readPath(row, field.path, `row ${index + 1} of ${where}`);
                    placeAt(out, String(field.name).trim(), structuredClone(found));
                } catch (error) {
                    misses.set(field, misses.get(field) + 1);
                    if (!firstFailure.has(field)) firstFailure.set(field, error);
                }
            }

            return out;
        });

        const objects = value.filter(isPlainObject).length;

        for (const [field, missed] of misses) {
            if (objects > 0 && missed === objects) {
                const error = firstFailure.get(field);
                failed = true;
                errors.push({
                    path: String(field.path ?? ''),
                    message: `${target}.${String(field.name).trim()}: no row of ${where} has ` +
                        `${quote(field.path)} - ${error.message}`
                });
            }
        }

        return failed ? undefined : rows;
    }

    if (isPlainObject(value)) {
        const out = { ...value };
        let ok = true;

        for (const field of fields) {
            try {
                placeAt(out, String(field.name).trim(), structuredClone(readPath(value, field.path, where)));
            } catch (error) {
                errors.push({ path: String(field.path ?? ''), message: `${target}: ${error.message}` });
                ok = false;
            }
        }

        return ok ? out : undefined;
    }

    errors.push({
        path,
        message: `${target}: ${where} is ${kindOf(value)}, so it has no fields to rename - ` +
            `field renames apply to a list of rows or to an object`
    });
    return undefined;
}


/**
 * Writes a value at a dotted name, building objects on the way down.
 *
 * The same reach as sample-data.js's `place` - `customer.name` fills the
 * customer's name - but it refuses rather than overwrites when something that
 * is not an object is in the way, because quietly replacing a value the
 * response did send is how a mapping loses data nobody asked it to touch.
 */
function placeAt(data, target, value) {
    const steps = parsePath(target);

    if (!steps.length) throw new PathError(target, 'A mapping needs a name to write to');

    for (const step of steps) {
        if (typeof step === 'number') {
            throw new PathError(target,
                `"${target}" names a list position - a mapping writes to a dataset or a key, ` +
                `such as "invoiceRows" or "customer.name"`);
        }

        if (RESERVED.has(step)) {
            throw new PathError(target, `"${step}" in "${target}" is not a name a mapping can write`);
        }
    }

    const last = steps.pop();
    let node = data;

    for (const step of steps) {
        if (!Object.hasOwn(node, step) || node[step] == null) node[step] = {};

        if (!isPlainObject(node[step])) {
            throw new PathError(target,
                `"${target}": "${step}" is already ${kindOf(node[step])}, so nothing can go inside it`);
        }

        node = node[step];
    }

    node[last] = value;
}


/**
 * Where a bare list goes when nothing maps it: the report's dataset, when it
 * reads exactly one. Two tables over two datasets leave nothing to guess from.
 *
 * @param {object} layout
 * @returns {string|null}
 */
export function defaultDataset(layout) {
    const names = [...datasets(layout).keys()];
    return names.length === 1 ? names[0] : null;
}


/**
 * What the layout reads that a result does not supply, said once beside the
 * preview: the preview fills those with sample values, which is right, but
 * someone who mapped `invoiceRows` and sees "Name 1" in the table should know
 * why before they go looking for a bug.
 *
 * @param {object} data the transformed result
 * @param {object} layout
 * @returns {{missing: string[], notLists: string[]}} dataset names
 */
export function coverage(data, layout) {
    const missing = [];
    const notLists = [];

    for (const name of datasets(layout).keys()) {
        if (!isPlainObject(data) || data[name] === undefined) missing.push(name);
        else if (!Array.isArray(data[name])) notLists.push(name);
    }

    return { missing, notLists };
}


/**
 * A copy short enough to read: every list cut to its first few rows, with a
 * note of how long each really was.
 *
 * @param {*} data
 * @param {number} [rows]
 * @returns {{shown: *, cut: {path: string, total: number}[]}}
 */
export function previewOf(data, rows = PREVIEW_ROWS) {
    const cut = [];

    const walk = (value, path) => {
        if (Array.isArray(value)) {
            if (value.length > rows) cut.push({ path: path || 'the result', total: value.length });
            return value.slice(0, rows).map((item, n) => walk(item, `${path}[${n}]`));
        }

        if (isPlainObject(value)) {
            return Object.fromEntries(Object.entries(value).map(([key, inner]) =>
                [key, walk(inner, path ? `${path}.${key}` : key)]));
        }

        return value;
    };

    return { shown: walk(data, ''), cut };
}


/**
 * The settings that are kept with the report's data so Reload can do it again:
 * where it came from and how it was transformed, and nothing else.
 *
 * Built field by field rather than by deleting `headers` from a copy. A list of
 * what is allowed cannot be got round by a key nobody thought to delete -
 * `Headers`, `auth`, a token pasted into the wrong box - and the file it goes
 * into sits in a project folder that is very likely under version control.
 *
 * @param {object} settings
 * @returns {{url?: string, root: string, mapping: object[]}}
 */
export function sourceSettings({ url = '', root = '', mapping = [] } = {}) {
    const kept = {};
    const address = String(url ?? '').trim();

    if (address) kept.url = address;
    kept.root = String(root ?? '').trim();
    kept.mapping = (Array.isArray(mapping) ? mapping : [])
        .filter(isUsedEntry)
        .map(entry => ({
            target: String(entry.target ?? '').trim(),
            path: String(entry.path ?? '').trim(),
            fields: (Array.isArray(entry.fields) ? entry.fields : [])
                .filter(isUsedEntry)
                .map(field => ({
                    name: String(field.name ?? '').trim(),
                    path: String(field.path ?? '').trim()
                }))
        }));

    return kept;
}


/**
 * Reads JSON the way the dialog needs to say it: the value, or the parser's
 * complaint in words that say it was the response, not the settings, that was
 * wrong.
 *
 * @param {string} text
 * @returns {{value?: *, error?: string}}
 */
export function parseResponse(text) {
    const body = String(text ?? '');

    if (!body.trim()) return { error: 'The response is empty.' };

    try {
        return { value: JSON.parse(body) };
    } catch (error) {
        const start = body.trimStart().slice(0, 1);

        return {
            error: start === '<'
                ? 'The response is HTML, not JSON - the address is probably a web page ' +
                  'rather than the API itself, or it is a login page.'
                : `The response is not JSON: ${error.message}`
        };
    }
}


/** a fetch that could not be made, carrying words fit to show the user */
export class FetchError extends Error {
    constructor(message, { status = null, cause } = {}) {
        super(message, { cause });
        this.name = 'FetchError';
        this.status = status;
    }
}


/**
 * Fetches a URL's response as text, through the designer's server when it has
 * one and directly when it does not.
 *
 * Through the server first because of CORS. A page can only read a response
 * from another site when that site says it may, and most APIs say no to a page
 * on localhost - so the same request that works in curl fails in the designer
 * with nothing more than "Failed to fetch". The dev server is Node, which CORS
 * does not apply to, so it makes the request and hands the answer back.
 *
 * A server that is not there (the designer built into somebody's own page, a
 * custom store) is not an error: the request is made directly, and if *that*
 * is refused, the message says what CORS is and what to do instead.
 *
 * @param {object} request
 * @param {string} request.url
 * @param {{name: string, value: string}[]|object} [request.headers]
 * @param {object} [options]
 * @param {(url: string, headers: object) => Promise<object>} [options.proxy]
 *   the store's fetchSample, when it has one
 * @param {typeof fetch} [options.fetch]
 * @returns {Promise<{text: string, status: number, via: 'server'|'browser'}>}
 * @throws {FetchError}
 */
export async function fetchResponse({ url, headers = [] } = {}, {
    proxy = null,
    fetch: doFetch = (...args) => globalThis.fetch(...args)
} = {}) {
    const address = checkUrl(url);
    const sent = headerObject(headers);

    if (proxy) {
        let answer = null;

        try {
            answer = await proxy(address, sent);
        } catch (error) {
            /**
             * No server, or a server without this route (an older one, or a
             * host's own): carry on without it. Anything else is the server's
             * account of what went wrong upstream, and is worth more than a
             * second attempt that CORS will likely refuse.
             */
            const absent = error?.offline || error?.status === 404 || error?.status === 405;
            if (!absent) throw new FetchError(error?.message ?? String(error), { cause: error });
        }

        if (answer) {
            checkStatus(answer.status, answer.statusText);
            return { text: String(answer.body ?? ''), status: answer.status, via: 'server' };
        }
    }

    let response;

    try {
        response = await doFetch(address, { headers: sent });
    } catch (cause) {
        const host = new URL(address).host;

        /**
         * The browser reports a CORS refusal and an unreachable host the same
         * way, on purpose, so this cannot tell them apart - and says both.
         */
        throw new FetchError(
            `The browser would not let this page read ${host}. Usually that is CORS: ` +
            `the API does not allow web pages from other sites to read its answers, ` +
            `even though it would answer a program. Open the designer with ` +
            `\`npx report-studio design\` (or the Vite plugin), which fetches it for ` +
            `you, or open the URL in another tab, copy the response and paste it instead. ` +
            `If the address is wrong or offline, you will see the same message.`,
            { cause });
    }

    checkStatus(response.status, response.statusText);

    return { text: await response.text(), status: response.status, via: 'browser' };
}


/** an http or https URL, or a FetchError saying why not */
function checkUrl(url) {
    const text = String(url ?? '').trim();

    if (!text) throw new FetchError('Enter the URL to fetch.');

    let parsed;

    try {
        parsed = new URL(text);
    } catch {
        throw new FetchError(`"${text}" is not a full URL - it needs to start with https:// or http://`);
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new FetchError(`Only http:// and https:// addresses can be fetched, not ${parsed.protocol}//`);
    }

    return parsed.href;
}


/** a refusal from the API itself, said with the thing most likely to fix it */
function checkStatus(status, statusText = '') {
    if (status >= 200 && status < 300) return;

    const said = `The API answered ${status}${statusText ? ` ${statusText}` : ''}`;
    const hint = status === 401 || status === 403
        ? ' - it may need an Authorization header, added under Headers. Headers are ' +
          'not saved, so add it again after the designer has been closed.'
        : status === 404
            ? ' - check the address.'
            : '.';

    throw new FetchError(said + hint, { status });
}


/** header rows as the object fetch takes, blank names left out */
export function headerObject(headers) {
    const out = {};
    const rows = Array.isArray(headers)
        ? headers
        : Object.entries(headers ?? {}).map(([name, value]) => ({ name, value }));

    for (const row of rows) {
        const name = String(row?.name ?? '').trim();
        if (name) out[name] = String(row?.value ?? '');
    }

    return out;
}


/** a mapping row someone has typed into, rather than one added and left blank */
function isUsedEntry(entry) {
    if (!entry || typeof entry !== 'object') return false;

    const said = (v) => String(v ?? '').trim() !== '';
    return said(entry.target) || said(entry.name) || said(entry.path) ||
        (Array.isArray(entry.fields) && entry.fields.some(isUsedEntry));
}


function isPlainObject(value) {
    return value != null && typeof value === 'object' && !Array.isArray(value);
}


/** "a list", "a number", "null" - what something is, said the way a person would */
function kindOf(value) {
    if (value === null) return 'null';
    if (value === undefined) return 'missing';
    if (Array.isArray(value)) return 'a list';
    if (typeof value === 'object') return 'an object';
    if (typeof value === 'string') return `the text ${JSON.stringify(value.length > 24 ? `${value.slice(0, 24)}...` : value)}`;
    return `${typeof value === 'number' ? 'the number' : 'the value'} ${String(value)}`;
}


/** " (it has a, b, c and 4 more)" - the names that were there instead */
function keysHint(node) {
    const keys = Object.keys(node);
    if (!keys.length) return ', which is empty';

    const shown = keys.slice(0, KEYS_SHOWN).join(', ');
    const more = keys.length > KEYS_SHOWN ? ` and ${keys.length - KEYS_SHOWN} more` : '';

    return ` (it has ${shown}${more})`;
}


function quote(path) {
    return `"${String(path ?? '')}"`;
}


function plural(n, word) {
    return `${n} ${word}${n === 1 ? '' : 's'}`;
}


function cap(text) {
    return text.charAt(0).toUpperCase() + text.slice(1);
}
