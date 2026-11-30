/**
 * Issue #10: conditional formulas, conditional columns and items, and a group
 * band reading its group's row.
 *
 * One small language serves all three (calculate.js): `if(test, a, b)`, the
 * comparisons, and/or/not, text in quotes, and fields written bare or in
 * braces. A formula in a text item is a placeholder that starts with `=`; a
 * condition is an item's or a column's `visibleWhen`.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { evaluateExpression, parseExpression, isTruthy, expressionFields, calculatedRows } from '../src/engine/calculate.js';
import { validateLayout } from '../src/engine/validate.js';
import { layout, text, table, band, run, placedItem } from './helpers/layout.js';

beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => { });
    vi.spyOn(console, 'warn').mockImplementation(() => { });
});
afterEach(() => vi.restoreAllMocks());


const ev = (source, row = {}, rows = []) => evaluateExpression(source, { row, rows });

const allText = (built) => built.pages
    .flatMap(p => p.bands)
    .flatMap(b => b.items)
    .flatMap(i => i.type === 'table' && i.groups
        ? i.groups.flatMap(g => [...g.headerBands, ...g.footerBands]).flatMap(b => b.items)
        : [i])
    .filter(i => i.type === 'text')
    .map(i => i.text);


describe('the expression language', () => {
    it('compares numbers as numbers and text without regard to case', () => {
        expect(ev('qty > 10', { qty: 12 })).toBe(true);
        expect(ev('qty >= 10', { qty: '9' })).toBe(false);
        expect(ev('status = "paid"', { status: 'Paid' })).toBe(true);
        expect(ev('status != "paid"', { status: 'Due' })).toBe(true);
        expect(ev('status == "Due" and qty <> 0', { status: 'due', qty: 3 })).toBe(true);
        expect(ev('name < "b"', { name: 'Apple' })).toBe(true);
    });

    it('never orders a word against a number, and treats nothing as blank', () => {
        expect(ev('name > 5', { name: 'x' })).toBe(false);
        expect(ev('note = ""', {})).toBe(true);
        expect(ev('note = null', { note: '' })).toBe(true);
    });

    it('has and, or and not, as words or marks, loosest of all', () => {
        expect(ev('a > 1 and b > 1 or c', { a: 0, b: 5, c: true })).toBe(true);
        expect(ev('not flag', { flag: false })).toBe(true);
        expect(ev('!flag && other || none', { flag: false, other: 1 })).toBe(true);
    });

    it('gives if(test, then, else), working out only the side it picks', () => {
        expect(ev('if(total > 1000, "High", "Low")', { total: 1500 })).toBe('High');
        expect(ev('if(total > 1000, "High", "Low")', { total: 15 })).toBe('Low');
        expect(ev('if(qty > 0, price * qty, 0)', { qty: 2, price: 5 })).toBe(10);
        expect(ev('if(isEmpty(note), "-", note)', { note: '  ' })).toBe('-');
    });

    it('reads fields bare or braced, along paths and through indexes', () => {
        expect(ev('header.withAddress', { header: { withAddress: true } })).toBe(true);
        expect(ev('{lines[1].qty} * 2', { lines: [{ qty: 1 }, { qty: 4 }] })).toBe(8);
        expect(ev('வாடிக்கையாளர்', { வாடிக்கையாளர்: 'x' })).toBe('x');
    });

    it('totals over the rows it is given', () => {
        expect(ev('if(sum(amount) > 100, "big", "small")', {}, [{ amount: 60 }, { amount: 50 }])).toBe('big');
        expect(ev('count()', {}, [{}, {}, {}])).toBe(3);
    });

    it('says yes to something, no to nothing, blank, zero, false and "false"', () => {
        for (const v of [1, 'x', true, [1], {}]) expect(isTruthy(v), String(v)).toBe(true);
        for (const v of [0, '', '  ', false, 'false', '0', null, undefined, []]) expect(isTruthy(v), String(v)).toBe(false);
    });

    it('reports what it cannot read', () => {
        expect(parseExpression('if(a, b)').error).toMatch(/gives if\(\) three values/);
        expect(parseExpression('a < b < c').error).toMatch(/compares twice/);
        expect(parseExpression('"open').error).toMatch(/never closed/);
    });

    it('names the fields it reads, bare ones included', () => {
        expect(expressionFields('if(qty > 10 and {price} > 0, "x", note)')).toEqual(['qty', 'price', 'note']);
    });

    it('gives a calculated column text as well as numbers', () => {
        const rows = calculatedRows(
            { columns: [{ field: 'size', expression: 'if({qty} >= 10, "Bulk", "Single")' }] },
            [{ qty: 12 }, { qty: 1 }]);
        expect(rows.map(r => r.size)).toEqual(['Bulk', 'Single']);
    });

    it('keeps calculated columns what they were: "007" is 7, a name is blank in arithmetic', () => {
        const rows = calculatedRows(
            { columns: [{ field: 'n', expression: '{qty} * 2' }, { field: 'm', expression: '{qty}' }] },
            [{ qty: '007' }, { qty: 'abc' }]);
        expect(rows.map(r => r.n)).toEqual([14, null]);
        expect(rows.map(r => r.m)).toEqual([7, 'abc']);
    });
});


describe('a formula in a text item', () => {
    const report = (value, extra = {}) => layout({
        bands: [
            band('detail', [table({ id: 'tbl' })]),
            band('reportFooter', [{ ...text('f', { value }), ...extra }], { height: 60 })
        ]
    });
    const data = { items: [{ name: 'a', qty: 1, price: 600 }, { name: 'b', qty: 2, price: 700 }], balance: 25, customer: { vip: true } };

    it('works out against the data, with the text around it as typed', () => {
        expect(placedItem(run(report('Status: {= if(balance > 0, "Due", "Paid") }'), data), 'f').text)
            .toBe('Status: Due');
    });

    it('totals over the first table', () => {
        expect(placedItem(run(report('{= if(sum(price) > 1000, "Large order", "Order") }'), data), 'f').text)
            .toBe('Large order');
    });

    it('prints a number in the item format, and keeps it as raw when it is all there is', () => {
        const built = run(report('{= balance * 4 }', { format: { type: 'number', decimals: 2 } }), data);
        expect(placedItem(built, 'f').text).toBe('100.00');
        expect(placedItem(built, 'f').raw).toBe(100);
    });

    it('prints a test as Yes or No', () => {
        expect(placedItem(run(report('VIP: {= customer.vip }'), data), 'f').text).toBe('VIP: Yes');
    });

    it('is a layout validate.js reads, and names a formula it cannot', () => {
        expect(validateLayout(report('{= if(a > 1, "x", "y") }'))).toEqual([]);
        const issues = validateLayout(report('{= if(a > 1, "x") }'));
        expect(issues).toHaveLength(1);
        expect(issues[0]).toMatch(/items\[0\]\.value: the formula \{= if\(a > 1, "x"\)\} gives if\(\) three values/);
    });
});


describe('visibleWhen on an item', () => {
    const report = (items) => layout({
        bands: [band('detail', [...items, { ...table({ id: 'tbl', y: 200 }) }])]
    });
    const rows = [{ name: 'a', qty: 1, price: 1 }];

    it('takes the item out when its condition does not hold', () => {
        const l = report([{ ...text('addr', { y: 0, h: 60 }), value: 'Address', visibleWhen: 'header.withAddress' }]);

        expect(placedItem(run(l, { items: rows, header: { withAddress: true } }), 'addr')).toBeTruthy();
        expect(placedItem(run(l, { items: rows, header: { withAddress: false } }), 'addr')).toBeUndefined();
    });

    it('closes up the space it leaves in the detail band', () => {
        const l = report([
            { ...text('addr', { y: 0, h: 60 }), visibleWhen: 'withAddress' },
            text('below', { y: 80, h: 20 })
        ]);

        expect(placedItem(run(l, { items: rows, withAddress: true }), 'below').y).toBe(80);
        expect(placedItem(run(l, { items: rows, withAddress: false }), 'below').y).toBe(20);
        /** the table under them both moves up with them */
        expect(placedItem(run(l, { items: rows, withAddress: false }), 'tbl').y).toBe(140);
    });

    it('does not close up space that something beside it still fills', () => {
        const l = report([
            { ...text('addr', { y: 0, w: 300, h: 60 }), visibleWhen: 'withAddress' },
            text('logo', { x: 400, y: 0, w: 200, h: 60 }),
            text('below', { y: 80, h: 20 })
        ]);

        expect(placedItem(run(l, { items: rows, withAddress: false }), 'below').y).toBe(80);
    });

    it('leaves the space in a band with a zone of its own', () => {
        const l = layout({
            bands: [
                band('detail', [table({ id: 'tbl' })]),
                band('pageHeader', [
                    { ...text('a', { y: 0 }), visibleWhen: 'false' },
                    text('b', { y: 30 })
                ], { height: 60 })
            ]
        });
        const built = run(l, { items: rows });
        expect(placedItem(built, 'a')).toBeUndefined();
        const header = built.pages[0].bands.find(b => b.type === 'pageHeader');
        expect(header.items.find(i => i.id === 'b').y).toBe(30);
    });

    it('can ask about the rows: hide a table that has none', () => {
        const l = layout({
            bands: [band('detail', [
                { ...table({ id: 'tbl' }), visibleWhen: 'count() > 0' },
                text('none', { y: 200, value: 'No items' })
            ])]
        });
        expect(placedItem(run(l, { items: [] }), 'tbl')).toBeUndefined();
        expect(placedItem(run(l, { items: rows }), 'tbl')).toBeTruthy();
    });

    it('does not ask for rows of a table it hid', () => {
        const l = layout({
            bands: [band('detail', [
                table({ id: 'tbl' }),
                { ...table({ id: 'extra', y: 300 }), dataset: 'extras', visibleWhen: 'showExtras' }
            ])]
        });
        expect(() => run(l, { items: rows, showExtras: false })).not.toThrow();
    });

    it('is validated', () => {
        const bad = report([{ ...text('t'), visibleWhen: 'a >' }]);
        expect(validateLayout(bad)[0]).toMatch(/visibleWhen ends where a value is expected/);
        const wrong = report([{ ...text('t'), visibleWhen: 5 }]);
        expect(validateLayout(wrong)[0]).toMatch(/visibleWhen must be text/);
    });
});


describe('visibleWhen on a column', () => {
    const withDiscount = () => {
        const t = table({ id: 'tbl' });
        t.columns.push({ field: 'discount', label: 'Disc', width: 100, visibleWhen: 'showDiscount' });
        return layout({ bands: [band('detail', [t])] });
    };
    const rows = [{ name: 'a', qty: 1, price: 1, discount: 5 }];

    it('drops the column, and the others share its width', () => {
        const shown = placedItem(run(withDiscount(), { items: rows, showDiscount: true }), 'tbl');
        const hidden = placedItem(run(withDiscount(), { items: rows, showDiscount: false }), 'tbl');

        expect(shown.columns.map(c => c.field)).toContain('discount');
        expect(hidden.columns.map(c => c.field)).toEqual(['name', 'qty', 'price']);
        expect(hidden.w).toBe(shown.w);
    });

    it('can ask whether any row has a value', () => {
        const l = withDiscount();
        l.bands[0].items[0].columns[3].visibleWhen = 'sum(discount) > 0';

        expect(placedItem(run(l, { items: [{ ...rows[0], discount: 0 }] }), 'tbl').columns).toHaveLength(3);
        expect(placedItem(run(l, { items: rows }), 'tbl').columns).toHaveLength(4);
    });
});


describe('a group band reads its group', () => {
    const grouped = (header, footer) => {
        const t = table({ id: 'tbl' });
        t.grouping = [{
            by: 'region',
            header: { height: 24, items: header },
            footer: { height: 24, items: footer }
        }];
        return layout({ bands: [band('detail', [t])] });
    };
    const data = {
        items: [
            { region: 'North', manager: 'Asha', name: 'a', qty: 1, price: 900 },
            { region: 'North', manager: 'Asha', name: 'b', qty: 1, price: 300 },
            { region: 'South', manager: 'Ravi', name: 'c', qty: 1, price: 50 }
        ],
        currency: 'INR'
    };

    it('through {row.field}, first() and last()', () => {
        const built = run(grouped(
            [text('h', { value: '{row.region} - {first(manager)}' })],
            [text('f', { value: 'last: {last(name)}' })]
        ), data);

        expect(allText(built)).toEqual(expect.arrayContaining(['North - Asha', 'last: b', 'South - Ravi', 'last: c']));
    });

    it('with a formula over its own rows, falling back on the data', () => {
        const built = run(grouped(
            [],
            [text('f', { value: '{= if(sum(price) > 1000, "Target met", "Below target") } ({= currency })' })]
        ), data);

        expect(allText(built)).toEqual(expect.arrayContaining([
            'Target met (INR)', 'Below target (INR)'
        ]));
    });

    it('hiding an item for one group and not another', () => {
        const built = run(grouped(
            [{ ...text('star', { value: 'Top region' }), visibleWhen: 'sum(price) > 1000' }],
            [text('f', { value: '{region}' })]
        ), data);

        const groups = placedItem(built, 'tbl').groups;
        expect(groups[0].headerBand.items.map(i => i.id)).toEqual(['star']);
        expect(groups[1].headerBand.items).toEqual([]);
    });
});
