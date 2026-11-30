/**
 * Issue #10: what a report can ask of its pages.
 *
 *   params           {param.meetingDate}, with values passed in at print time
 *   page totals      {pageTotal(x)} {runningTotal(x)} {carriedForward(x)} {broughtForward(x)}
 *   showOn           an item on the first, last, or every other page only
 *   keepTogether     a table, or a group level, kept on one page when it fits one
 *   keepWithNext     a heading kept with what it heads
 *   summary          a grouped table's footers alone
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildPages } from '../src/engine/index.js';
import { validateLayout } from '../src/engine/validate.js';
import { layout, text, table, band, rows, placedItem, AVAILABLE_HEIGHT } from './helpers/layout.js';

beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => { });
    vi.spyOn(console, 'warn').mockImplementation(() => { });
});
afterEach(() => vi.restoreAllMocks());


const texts = (page, type) => page.bands.filter(b => b.type === type)
    .flatMap(b => b.items).filter(i => i.type === 'text').map(i => i.text);

const pageOf = (built, id) => built.pages.find(p => p.bands.some(b => b.items.some(i => i.id === id)))?.pageNO;


describe('parameters', () => {
    const withParams = (params) => ({
        ...layout({
            bands: [band('detail', [text('t', { value: 'Meeting on {param.meetingDate} - {param.room}' })])]
        }),
        params
    });

    it('prints the value passed in, and the default of one nobody set', () => {
        const l = withParams([
            { name: 'meetingDate', label: 'Meeting date', type: 'date' },
            { name: 'room', default: 'Hall A' }
        ]);
        const built = buildPages(l, {}, { params: { meetingDate: '2026-12-01' } });

        expect(placedItem(built, 't').text).toBe('Meeting on 2026-12-01 - Hall A');
    });

    it('can be read by a formula and a condition', () => {
        const l = layout({
            bands: [band('detail', [
                text('f', { value: '{= if(param.draft, "DRAFT", "Final") }' }),
                { ...text('w', { y: 30, value: 'watermark' }), visibleWhen: 'param.draft' }
            ])]
        });
        l.params = [{ name: 'draft', default: false }];

        expect(placedItem(buildPages(l, {}), 'f').text).toBe('Final');
        expect(placedItem(buildPages(l, {}), 'w')).toBeUndefined();

        const draft = buildPages(l, {}, { params: { draft: true } });
        expect(placedItem(draft, 'f').text).toBe('DRAFT');
        expect(placedItem(draft, 'w')).toBeTruthy();
    });

    it('does not copy or change the data it was given', () => {
        const data = { items: [] };
        buildPages(withParams([{ name: 'room', default: 'x' }]), data, { params: { meetingDate: 'd' } });
        expect(data).toEqual({ items: [] });
    });

    it('is validated', () => {
        expect(validateLayout(withParams([{ name: 'meetingDate', type: 'date' }]))).toEqual([]);

        const issues = validateLayout(withParams([{ name: '1st' }, { name: 'a', type: 'colour' }, { name: 'a' }]));
        expect(issues).toEqual([
            'layout.params[0].name must be a name of letters, digits and _, not starting with a digit - it is "1st"',
            'layout.params[1].type "colour" is not one of: text, number, date',
            'layout.params[2].name "a" is used by an earlier parameter'
        ]);
    });
});


describe('page totals', () => {
    const report = () => layout({
        bands: [
            band('pageHeader', [{ ...text('bf', { value: 'Brought forward {broughtForward(price)}' }), showOn: 'notFirst' }], { height: 30 }),
            band('detail', [table({ id: 'tbl' })]),
            band('pageFooter', [
                text('pt', { value: 'Page {pageTotal(price)}' }),
                { ...text('cf', { y: 20, value: 'Carried forward {carriedForward(price)}' }), showOn: 'notLast' },
                text('rt', { y: 40, value: 'Running {runningTotal(price)}' })
            ], { height: 70 })
        ]
    });

    it('adds each page up, carries it forward and brings it back', () => {
        const data = { items: rows(80) };
        const built = buildPages(report(), data);
        expect(built.pages.length).toBeGreaterThan(1);

        const onPage = built.pages.map(p => p.bands.flatMap(b => b.items)
            .filter(i => i.type === 'table').flatMap(t => t.row ?? []));
        const sums = onPage.map(list => list.reduce((s, r) => s + r.price, 0));
        let run = 0;
        const running = sums.map(s => (run += s));

        built.pages.forEach((page, n) => {
            const footer = texts(page, 'pageFooter');
            expect(footer).toContain(`Page ${sums[n]}`);
            expect(footer).toContain(`Running ${running[n]}`);

            if (n < built.pages.length - 1) expect(footer).toContain(`Carried forward ${running[n]}`);
            else expect(footer.some(t => t.startsWith('Carried'))).toBe(false);

            const header = texts(page, 'pageHeader');
            if (n === 0) expect(header).toEqual([]);
            else expect(header).toEqual([`Brought forward ${running[n - 1]}`]);
        });

        expect(running.at(-1)).toBe(data.items.reduce((s, r) => s + r.price, 0));
    });

    it('prints in the item format', () => {
        const l = report();
        l.bands[2].items[0].format = { type: 'number', decimals: 2 };
        const built = buildPages(l, { items: rows(3) });
        expect(texts(built.pages[0], 'pageFooter')).toContain('Page 30.00');
    });
});


describe('showOn', () => {
    it('keeps an item to the pages it names', () => {
        const l = layout({
            bands: [
                band('detail', [table({ id: 'tbl' })]),
                band('pageFooter', [
                    { ...text('first', { value: 'first' }), showOn: 'first' },
                    { ...text('last', { value: 'last' }), showOn: 'last' },
                    { ...text('cont', { value: 'Continued…' }), showOn: 'notLast' }
                ], { height: 30 })
            ]
        });
        const built = buildPages(l, { items: rows(80) });
        const n = built.pages.length;

        expect(texts(built.pages[0], 'pageFooter')).toEqual(['first', 'Continued…']);
        expect(texts(built.pages[n - 1], 'pageFooter')).toEqual(['last']);
    });

    it('is validated', () => {
        const l = layout({ bands: [band('detail', [{ ...text('t'), showOn: 'odd' }])] });
        expect(validateLayout(l)[0]).toMatch(/showOn "odd" is not one of: all, first, last, notFirst, notLast/);
    });
});


describe('keepTogether on a table', () => {
    /** a 40-row table under a 700px block: 32 + 40 x 28 = 1152px - too tall for a page, so it splits either way */
    const report = (keepTogether, n = 20) => layout({
        bands: [band('detail', [
            text('block', { y: 0, h: 700 }),
            { ...table({ id: 'tbl', y: 720 }), keepTogether }
        ])]
    });

    it('starts the table on a new page when it fits one but not what is left', () => {
        const split = buildPages(report(false), { items: rows(20) });
        expect(pageOf(split, 'tbl')).toBe(1);

        const kept = buildPages(report(true), { items: rows(20) });
        expect(pageOf(kept, 'tbl')).toBe(2);
        expect(kept.pages[1].bands.flatMap(b => b.items).find(i => i.id === 'tbl').row).toHaveLength(20);
    });

    it('splits a table taller than a page, as ever', () => {
        const kept = buildPages(report(true), { items: rows(60) });
        expect(pageOf(kept, 'tbl')).toBe(1);
    });
});


describe('keepWithNext', () => {
    it('takes a heading to the page its table starts on', () => {
        const l = (keepWithNext) => layout({
            bands: [band('detail', [
                text('block', { y: 0, h: AVAILABLE_HEIGHT - 50 }),
                { ...text('heading', { y: AVAILABLE_HEIGHT - 40, h: 20 }), keepWithNext },
                { ...table({ id: 'tbl', y: AVAILABLE_HEIGHT - 10 }) }
            ])]
        });

        const loose = buildPages(l(false), { items: rows(5) });
        expect(pageOf(loose, 'heading')).toBe(1);
        expect(pageOf(loose, 'tbl')).toBe(2);

        const kept = buildPages(l(true), { items: rows(5) });
        expect(pageOf(kept, 'heading')).toBe(2);
        expect(pageOf(kept, 'tbl')).toBe(2);
    });
});


describe('keepTogether on a group level', () => {
    const report = (keepTogether) => {
        const t = table({ id: 'tbl' });
        t.grouping = [{
            by: 'name', keepTogether,
            header: { height: 24, items: [text('h', { value: '{name}' })] },
            footer: { height: 24, items: [text('f', { value: '{sum(price)}' })] }
        }];
        return layout({ bands: [band('detail', [t])] });
    };
    const data = { items: ['A', 'B', 'C'].flatMap(k => Array.from({ length: 13 }, (_, i) => ({ name: k, qty: i, price: 1 }))) };

    const fragments = (built) => built.pages.map(p => p.bands.flatMap(b => b.items)
        .filter(i => i.type === 'table').flatMap(t => t.groups.map(g => `${g.key}:${g.rows.length}`)));

    it('splits a group across pages without it', () => {
        expect(fragments(buildPages(report(false), data)).flat()).not.toEqual(['A:13', 'B:13', 'C:13']);
    });

    it('starts a group on the next page rather than split it', () => {
        const pages = fragments(buildPages(report(true), data));
        for (const page of pages) for (const f of page) expect(f.endsWith(':13')).toBe(true);
        expect(pages.flat()).toEqual(['A:13', 'B:13', 'C:13']);
    });

    it('is validated', () => {
        const l = report('yes');
        expect(validateLayout(l)[0]).toMatch(/keepTogether must be true or false/);
    });
});


describe('summary', () => {
    const report = (summary) => {
        const t = { ...table({ id: 'tbl' }), summary };
        t.grouping = [{
            by: 'name',
            header: { height: 24, items: [text('h', { value: 'Group {name}' })] },
            footer: { height: 24, items: [text('f', { value: '{name}: {sum(price)}' })] }
        }];
        return layout({ bands: [band('detail', [t])] });
    };
    const data = { items: [{ name: 'A', qty: 1, price: 5 }, { name: 'A', qty: 1, price: 7 }, { name: 'B', qty: 1, price: 3 }] };

    it('prints one footer line per group, no rows and no headers', () => {
        const tbl = placedItem(buildPages(report(true), data), 'tbl');

        expect(tbl.groups.map(g => g.rows.length)).toEqual([0, 0]);
        expect(tbl.groups.map(g => g.headerBand)).toEqual([null, null]);
        expect(tbl.groups.map(g => g.footerBand.items[0].text)).toEqual(['A: 12', 'B: 3']);
        expect(tbl.showHeader).toBe(false);
    });

    it('can be asked of any layout when it is built', () => {
        const tbl = placedItem(buildPages(report(undefined), data, { summary: true }), 'tbl');
        expect(tbl.groups.map(g => g.footerBand.items[0].text)).toEqual(['A: 12', 'B: 3']);
    });

    it('pages a long summary', () => {
        const many = { items: Array.from({ length: 200 }, (_, i) => ({ name: `G${i}`, qty: 1, price: i })) };
        const built = buildPages(report(true), many);
        expect(built.pages.length).toBeGreaterThan(1);
        const count = built.pages.flatMap(p => p.bands.flatMap(b => b.items))
            .filter(i => i.id === 'tbl').flatMap(t => t.groups).length;
        expect(count).toBe(200);
    });
});
