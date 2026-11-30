/**
 * The transform that turns an API's response into a report's data.
 *
 * Paths, not code: every claim here is about a dotted path with list positions
 * being read, written or refused - and about the refusal naming the path, which
 * is the whole of what makes a mapping writable by trial.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    parsePath, readPath, applyTransform, previewOf, coverage, defaultDataset,
    sourceSettings, parseResponse, fetchResponse, headerObject, PathError, FetchError
} from '../src/designer/api-source.js';
import { readFileSync } from 'node:fs';
import { layout, table, band, text } from './helpers/layout.js';

beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => { });
});
afterEach(() => vi.restoreAllMocks());


const response = {
    data: {
        customer: { name: 'Asha Traders', city: 'Kochi' },
        lines: [
            { quantity: 2, price: 40, product: { name: 'Cable' } },
            { quantity: 1, price: 900, product: { name: 'Router' } },
            { quantity: 5, price: 10, product: { name: 'Clip' } },
            { quantity: 3, price: 15, product: { name: 'Tape' } }
        ],
        meta: { page: 1 }
    }
};


describe('parsePath', () => {
    it('splits names and list positions', () => {
        expect(parsePath('data.results')).toEqual(['data', 'results']);
        expect(parsePath('payload.items[0]')).toEqual(['payload', 'items', 0]);
        expect(parsePath('a[1][2].b')).toEqual(['a', 1, 2, 'b']);
        expect(parsePath('[2].name')).toEqual([2, 'name']);
    });

    it('reads an empty path as the whole value', () => {
        expect(parsePath('')).toEqual([]);
        expect(parsePath('   ')).toEqual([]);
        expect(parsePath(undefined)).toEqual([]);
    });

    it('lets a JSONPath-style leading $ through', () => {
        expect(parsePath('$')).toEqual([]);
        expect(parsePath('$.data.items')).toEqual(['data', 'items']);
        expect(parsePath('$[0]')).toEqual([0]);
    });

    it('refuses what it cannot read, naming the path', () => {
        const cases = {
            'data..items': /data\.\.items/,
            '.data': /\.data/,
            'data.': /data\./,
            'items[': /never closes/,
            'items[x]': /\[x\].*not a list position/,
            'items[-1]': /not a list position/,
            'items]': /"\]" with no "\["/,
            'items[0]name': /needs a "\." or a "\["/
        };

        for (const [path, message] of Object.entries(cases)) {
            expect(() => parsePath(path), path).toThrow(PathError);
            expect(() => parsePath(path), path).toThrow(message);
        }
    });
});


describe('readPath', () => {
    it('walks names and positions', () => {
        expect(readPath(response, 'data.customer.name')).toBe('Asha Traders');
        expect(readPath(response, 'data.lines[1].product.name')).toBe('Router');
        expect(readPath(response, '')).toBe(response);
    });

    it('names the missing key, and the keys that were there instead', () => {
        expect(() => readPath(response, 'data.results'))
            .toThrow('"data.results": there is no "results" in data (it has customer, lines, meta)');
    });

    it('says a list was asked for a name, and how to pick a row', () => {
        expect(() => readPath(response, 'data.lines.quantity'))
            .toThrow(/"data\.lines\.quantity": data\.lines is a list.*data\.lines\[0\]\.quantity/);
    });

    it('says a position is past the end of a list', () => {
        expect(() => readPath(response, 'data.lines[9]'))
            .toThrow('"data.lines[9]": data.lines has 4 items, so there is no [9]');
    });

    it('says an object was asked for a position', () => {
        expect(() => readPath(response, 'data.customer[0]'))
            .toThrow('"data.customer[0]": data.customer is an object, not a list, so it has no [0]');
    });

    it('says a plain value has nothing inside it', () => {
        expect(() => readPath(response, 'data.customer.name.first'))
            .toThrow(/data\.customer\.name is the text "Asha Traders", so it has no "first"/);
        expect(() => readPath({ a: null }, 'a.b')).toThrow(/a is null/);
    });

    it('reads own keys only, not what every object inherits', () => {
        expect(() => readPath({}, 'toString')).toThrow(/no "toString"/);
        expect(() => readPath({}, '__proto__')).toThrow(/no "__proto__"/);
    });
});


describe('applyTransform', () => {
    it('passes an object through when there is nothing to do', () => {
        const { data, errors } = applyTransform({ items: [{ a: 1 }] });

        expect(errors).toEqual([]);
        expect(data).toEqual({ items: [{ a: 1 }] });
    });

    it('takes the part at the root path', () => {
        const { data } = applyTransform(response, { root: 'data.customer' });
        expect(data).toEqual({ name: 'Asha Traders', city: 'Kochi' });
    });

    it('never hands back the response itself, so editing the result cannot change it', () => {
        const source = { items: [{ a: 1 }] };
        const { data } = applyTransform(source);

        data.items[0].a = 99;
        expect(source.items[0].a).toBe(1);
    });

    it('makes a bare list the rows of the one dataset the report reads', () => {
        const { data, errors } = applyTransform(response, { root: 'data.lines' }, { dataset: 'items' });

        expect(errors).toEqual([]);
        expect(data.items).toHaveLength(4);
    });

    it('asks for a mapping when a list has nowhere obvious to go', () => {
        const { data, errors } = applyTransform(response, { root: 'data.lines' });

        expect(data).toBeNull();
        expect(errors[0].path).toBe('data.lines');
        expect(errors[0].message).toMatch(/"data\.lines" is a list - map it/);
    });

    it('refuses a root that is a plain value', () => {
        const { errors } = applyTransform(response, { root: 'data.meta.page' });
        expect(errors[0].message).toMatch(/"data\.meta\.page" is the number 1/);
    });

    it('names a root path that does not lead anywhere', () => {
        const { data, errors } = applyTransform(response, { root: 'data.results' });

        expect(data).toBeNull();
        expect(errors).toEqual([{
            path: 'data.results',
            message: '"data.results": there is no "results" in data (it has customer, lines, meta)'
        }]);
    });

    it('maps a dataset to a path in the response', () => {
        const { data, errors } = applyTransform(response, {
            mapping: [{ target: 'invoiceRows', path: 'data.lines' }]
        });

        expect(errors).toEqual([]);
        expect(data.invoiceRows).toHaveLength(4);
        expect(data.invoiceRows[0].quantity).toBe(2);
    });

    it('reads mapping paths from under the root, and keeps the root\'s own keys', () => {
        const { data } = applyTransform(response, {
            root: 'data',
            mapping: [{ target: 'invoiceRows', path: 'lines' }]
        });

        expect(data.invoiceRows).toHaveLength(4);
        expect(data.customer.name).toBe('Asha Traders');
    });

    it('renames fields in each row, keeping the rest', () => {
        const { data, errors } = applyTransform(response, {
            root: 'data',
            mapping: [{
                target: 'invoiceRows',
                path: 'lines',
                fields: [
                    { name: 'qty', path: 'quantity' },
                    { name: 'name', path: 'product.name' }
                ]
            }]
        });

        expect(errors).toEqual([]);
        expect(data.invoiceRows[1]).toMatchObject({ qty: 1, name: 'Router', price: 900 });
    });

    it('takes one row of a list by its position', () => {
        const { data } = applyTransform(response, {
            mapping: [{ target: 'first', path: 'data.lines[0].product' }]
        });

        expect(data.first).toEqual({ name: 'Cable' });
    });

    it('writes a dotted target into nested objects', () => {
        const { data, errors } = applyTransform(response, {
            mapping: [
                { target: 'customer.name', path: 'data.customer.name' },
                { target: 'customer.town', path: 'data.customer.city' }
            ]
        });

        expect(errors).toEqual([]);
        expect(data.customer).toEqual({ name: 'Asha Traders', town: 'Kochi' });
    });

    it('renames the fields of a single object too', () => {
        const { data } = applyTransform(response, {
            mapping: [{
                target: 'customer', path: 'data.customer',
                fields: [{ name: 'town', path: 'city' }]
            }]
        });

        expect(data.customer.town).toBe('Kochi');
    });

    it('lets a field be missing from some rows - an optional field is ordinary', () => {
        const { data, errors } = applyTransform({ rows: [{ a: 1, b: 2 }, { a: 3 }] }, {
            mapping: [{ target: 'items', path: 'rows', fields: [{ name: 'bee', path: 'b' }] }]
        });

        expect(errors).toEqual([]);
        expect(data.items[0].bee).toBe(2);
        expect(data.items[1]).not.toHaveProperty('bee');
    });

    it('names a field no row has, and what the rows have instead', () => {
        const { errors } = applyTransform(response, {
            mapping: [{
                target: 'invoiceRows', path: 'data.lines',
                fields: [{ name: 'qty', path: 'quantty' }]
            }]
        });

        expect(errors).toHaveLength(1);
        expect(errors[0].path).toBe('quantty');
        expect(errors[0].message).toMatch(/invoiceRows\.qty: no row of "data\.lines" has "quantty"/);
        expect(errors[0].message).toMatch(/it has quantity, price, product/);
    });

    it('lists every bad path at once, not just the first', () => {
        const { errors } = applyTransform(response, {
            mapping: [
                { target: 'a', path: 'data.nope' },
                { target: 'b', path: 'data.lines[7]' },
                { target: 'c', path: 'data.customer' }
            ]
        });

        expect(errors.map(e => e.path)).toEqual(['data.nope', 'data.lines[7]']);
    });

    it('says when a mapping does not say what it fills', () => {
        const { errors } = applyTransform(response, {
            mapping: [{ target: '', path: 'data.lines' }]
        });

        expect(errors[0].message).toMatch(/Mapping 1 \(from "data\.lines"\) does not say/);
    });

    it('ignores mapping rows left blank', () => {
        const { data, errors } = applyTransform({ a: 1 }, {
            mapping: [{ target: '', path: '', fields: [] }]
        });

        expect(errors).toEqual([]);
        expect(data).toEqual({ a: 1 });
    });

    it('refuses a target that would reach into the prototype', () => {
        const { errors } = applyTransform(response, {
            mapping: [{ target: '__proto__.polluted', path: 'data.meta' }]
        });

        expect(errors[0].message).toMatch(/"__proto__".*not a name a mapping can write/);
        expect({}.polluted).toBeUndefined();
    });

    it('refuses a target with a list position in it', () => {
        const { errors } = applyTransform(response, {
            mapping: [{ target: 'rows[0]', path: 'data.meta' }]
        });

        expect(errors[0].path).toBe('rows[0]');
    });

    it('refuses field renames on a plain value', () => {
        const { errors } = applyTransform(response, {
            mapping: [{ target: 'x', path: 'data.meta.page', fields: [{ name: 'a', path: 'b' }] }]
        });

        expect(errors[0].message).toMatch(/x: "data\.meta\.page" is the number 1, so it has no fields/);
    });
});


describe('previewOf', () => {
    it('cuts each list to its first rows, and says how long it was', () => {
        const { shown, cut } = previewOf({ rows: [1, 2, 3, 4, 5], inner: { list: [1, 2, 3, 4] } }, 3);

        expect(shown.rows).toEqual([1, 2, 3]);
        expect(shown.inner.list).toEqual([1, 2, 3]);
        expect(cut).toEqual([{ path: 'rows', total: 5 }, { path: 'inner.list', total: 4 }]);
    });
});


describe('coverage', () => {
    const report = layout({
        bands: [band('detail', [
            table({ id: 'tbl' }),
            { ...table({ id: 'tbl2', y: 140 }), dataset: 'refunds' }
        ])]
    });

    it('names the datasets a result does not supply, or supplies as something else', () => {
        expect(coverage({ items: [], refunds: {} }, report))
            .toEqual({ missing: [], notLists: ['refunds'] });
        expect(coverage({ items: [] }, report))
            .toEqual({ missing: ['refunds'], notLists: [] });
    });

    it('has a default dataset only when the report reads exactly one', () => {
        expect(defaultDataset(report)).toBeNull();
        expect(defaultDataset(layout({ bands: [band('detail', [table({ id: 't' })])] }))).toBe('items');
        expect(defaultDataset(layout({ bands: [band('detail', [text('x')])] }))).toBeNull();
    });
});


describe('sourceSettings', () => {
    it('keeps the url, the root and the mapping, and never headers', () => {
        const kept = sourceSettings({
            url: ' https://api.example.com/x ',
            root: 'data',
            mapping: [{ target: 'items', path: 'lines', fields: [{ name: 'qty', path: 'quantity' }], extra: 1 }],
            headers: [{ name: 'Authorization', value: 'Bearer secret' }],
            Authorization: 'Bearer secret'
        });

        expect(kept).toEqual({
            url: 'https://api.example.com/x',
            root: 'data',
            mapping: [{ target: 'items', path: 'lines', fields: [{ name: 'qty', path: 'quantity' }] }]
        });
        expect(JSON.stringify(kept)).not.toContain('secret');
    });

    it('leaves the url out of a pasted response, and blank rows out of the mapping', () => {
        expect(sourceSettings({ root: '', mapping: [{ target: '', path: '' }] }))
            .toEqual({ root: '', mapping: [] });
    });
});


describe('parseResponse', () => {
    it('parses JSON, and says when it is not', () => {
        expect(parseResponse('{"a":1}')).toEqual({ value: { a: 1 } });
        expect(parseResponse('{ nope').error).toMatch(/^The response is not JSON/);
        expect(parseResponse('').error).toMatch(/empty/);
    });

    it('recognises a web page where JSON was expected', () => {
        expect(parseResponse('<!doctype html><html>').error).toMatch(/HTML, not JSON/);
    });
});


describe('fetchResponse', () => {
    const ok = (body, status = 200) => ({
        status, statusText: status === 200 ? 'OK' : 'Unauthorized', text: async () => body
    });

    it('goes through the server when there is one', async () => {
        const proxy = vi.fn(async () => ({ status: 200, statusText: 'OK', body: '{"a":1}' }));
        const direct = vi.fn();

        const answer = await fetchResponse({
            url: 'https://api.example.com/x',
            headers: [{ name: 'Authorization', value: 'Bearer t' }, { name: ' ', value: 'blank' }]
        }, { proxy, fetch: direct });

        expect(answer).toEqual({ text: '{"a":1}', status: 200, via: 'server' });
        expect(proxy).toHaveBeenCalledWith('https://api.example.com/x', { Authorization: 'Bearer t' });
        expect(direct).not.toHaveBeenCalled();
    });

    it('fetches directly when the server is not there', async () => {
        const proxy = async () => { throw Object.assign(new Error('gone'), { offline: true }); };
        const direct = vi.fn(async () => ok('{"b":2}'));

        const answer = await fetchResponse({ url: 'https://api.example.com/x' }, { proxy, fetch: direct });

        expect(answer.via).toBe('browser');
        expect(answer.text).toBe('{"b":2}');
    });

    it('fetches directly when the server has no such route', async () => {
        const proxy = async () => { throw Object.assign(new Error('no'), { status: 404 }); };
        const answer = await fetchResponse({ url: 'https://api.example.com/x' }, {
            proxy, fetch: async () => ok('{}')
        });

        expect(answer.via).toBe('browser');
    });

    it('passes on what the server said went wrong, rather than trying again', async () => {
        const proxy = async () => {
            throw Object.assign(new Error('api.example.com did not answer within 15 seconds'), { status: 504 });
        };
        const direct = vi.fn();

        await expect(fetchResponse({ url: 'https://api.example.com/x' }, { proxy, fetch: direct }))
            .rejects.toThrow('did not answer within 15 seconds');
        expect(direct).not.toHaveBeenCalled();
    });

    it('explains CORS when the browser refuses', async () => {
        const direct = async () => { throw new TypeError('Failed to fetch'); };

        const error = await fetchResponse({ url: 'https://api.example.com/x' }, { fetch: direct })
            .catch(e => e);

        expect(error).toBeInstanceOf(FetchError);
        expect(error.message).toMatch(/would not let this page read api\.example\.com/);
        expect(error.message).toMatch(/CORS/);
        expect(error.message).toMatch(/npx report-studio design/);
        expect(error.message).toMatch(/paste/);
    });

    it('says the API refused, and what usually fixes a 401', async () => {
        const proxy = async () => ({ status: 401, statusText: 'Unauthorized', body: '' });

        await expect(fetchResponse({ url: 'https://api.example.com/x' }, { proxy }))
            .rejects.toThrow(/answered 401 Unauthorized - it may need an Authorization header/);
    });

    it('refuses anything but http and https before fetching', async () => {
        const direct = vi.fn();

        for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'ftp://x.example/a']) {
            await expect(fetchResponse({ url }, { fetch: direct }), url)
                .rejects.toThrow(/Only http:\/\/ and https:\/\//);
        }

        await expect(fetchResponse({ url: 'api.example.com' }, { fetch: direct }))
            .rejects.toThrow(/not a full URL/);
        await expect(fetchResponse({ url: '' }, { fetch: direct })).rejects.toThrow(/Enter the URL/);
        expect(direct).not.toHaveBeenCalled();
    });

    it('turns header rows into the object fetch takes', () => {
        expect(headerObject([{ name: 'A', value: 1 }, { name: '', value: 'x' }])).toEqual({ A: '1' });
        expect(headerObject({ B: 'b' })).toEqual({ B: 'b' });
    });
});


describe('the package never evaluates a transform', () => {
    it('has no eval and no Function constructor in the transform or its dialog', () => {
        for (const file of ['src/designer/api-source.js', 'src/designer/api-dialog.js', 'src/server/fetch-sample.js']) {
            const source = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

            expect(source, file).not.toMatch(/\beval\s*\(/);
            expect(source, file).not.toMatch(/\bnew\s+Function\b|\bFunction\s*\(/);
        }
    });
});
