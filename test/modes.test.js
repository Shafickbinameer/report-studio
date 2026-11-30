/**
 * Issue #10: label (N-up) mode and letter (mail-merge) mode.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildPages } from '../src/engine/index.js';
import { validateLayout } from '../src/engine/validate.js';
import { render } from '../src/render/render.js';
import { layout, text, table, band } from './helpers/layout.js';

beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => { });
    vi.spyOn(console, 'warn').mockImplementation(() => { });
});
afterEach(() => vi.restoreAllMocks());


const customers = (n) => ({
    company: { name: 'Acme' },
    customers: Array.from({ length: n }, (_, i) => ({ name: `Customer ${i + 1}`, city: `City ${i + 1}` }))
});

const detailOf = (page) => page.bands.find(b => b.type === 'detail');


describe('labels', () => {
    /** A4's 714 x 1043 printable area: 3 across at 230 + 12, 8 down at 120 + 10 */
    const sheet = (labels = {}, extra = []) => ({
        ...layout({
            bands: [
                band('detail', [
                    text('name', { x: 4, y: 4, w: 220, h: 20, value: '{name}' }),
                    text('city', { x: 4, y: 30, w: 220, h: 20, value: '{city} - {company.name}' })
                ]),
                ...extra
            ]
        }),
        mode: 'labels',
        dataset: 'customers',
        labels: { width: 230, height: 120, gapX: 12, gapY: 10, ...labels }
    });

    it('places one record per label, across then down', () => {
        const built = buildPages(sheet(), customers(5));
        const items = detailOf(built.pages[0]).items;

        expect(built.pages).toHaveLength(1);
        expect(items.filter(i => i.id.startsWith('name#')).map(i => [i.text, i.x, i.y])).toEqual([
            ['Customer 1', 4, 4], ['Customer 2', 246, 4], ['Customer 3', 488, 4],
            ['Customer 4', 4, 134], ['Customer 5', 246, 134]
        ]);
        expect(items.find(i => i.id === 'city#2').text).toBe('City 2 - Acme');
    });

    it('works out how many fit, and starts a new sheet when one is full', () => {
        const built = buildPages(sheet(), customers(30));

        /** 3 across x 8 down = 24 a sheet */
        expect(built.pages).toHaveLength(2);
        expect(detailOf(built.pages[0]).items.filter(i => i.id.startsWith('name#'))).toHaveLength(24);
        expect(detailOf(built.pages[1]).items.filter(i => i.id.startsWith('name#'))).toHaveLength(6);
    });

    it('takes across and down as given, and skips used labels on the first sheet', () => {
        const built = buildPages(sheet({ across: 2, down: 2, skip: 3 }), customers(3));

        expect(built.pages).toHaveLength(2);
        const first = detailOf(built.pages[0]).items.filter(i => i.id.startsWith('name#'));
        expect(first.map(i => [i.text, i.x, i.y])).toEqual([['Customer 1', 246, 134]]);
        expect(detailOf(built.pages[1]).items.filter(i => i.id.startsWith('name#')).map(i => i.text))
            .toEqual(['Customer 2', 'Customer 3']);
    });

    it('prints the page header and footer round the sheet, with page numbers', () => {
        const built = buildPages(sheet({}, [
            band('pageFooter', [text('pn', { value: 'Sheet {page} of {totalPages}' })], { height: 30 })
        ]), customers(30));

        const footers = built.pages.map(p => p.bands.find(b => b.type === 'pageFooter').items[0].text);
        expect(footers).toEqual(['Sheet 1 of 2', 'Sheet 2 of 2']);
    });

    it('renders', () => {
        const html = render(buildPages(sheet(), customers(2)));
        expect(html).toContain('Customer 2');
    });

    it('is validated', () => {
        expect(validateLayout(sheet())).toEqual([]);

        const l = sheet({ width: 0, across: 1.5 });
        expect(validateLayout(l)).toEqual([
            'layout.labels.width must be a number of pixels greater than zero - it is 0',
            'layout.labels.across must be a whole number of 1 or more - it is 1.5'
        ]);
        expect(validateLayout({ ...sheet(), labels: null })[0]).toMatch(/layout.labels must say the label size/);
        expect(validateLayout({ ...sheet(), mode: 'poster' })[0]).toMatch(/layout.mode "poster" is not one of/);
    });

    it('names a dataset that is not a list', () => {
        expect(() => buildPages(sheet(), { customers: 'x' })).toThrow(/dataset "customers" must be a list/);
    });
});


describe('letters', () => {
    const letter = () => ({
        ...layout({
            bands: [
                band('pageHeader', [text('h', { value: '{company.name}' })], { height: 40 }),
                band('detail', [
                    text('to', { y: 0, value: 'Dear {name},' }),
                    text('body', { y: 30, h: 60, value: 'Your order of {count(lines)} items comes to {sum(lines.price)}.' }),
                    { ...table({ id: 'tbl', y: 100 }), dataset: 'lines' }
                ]),
                band('pageFooter', [text('pn', { value: 'Page {page} of {totalPages}' })], { height: 30 })
            ]
        }),
        mode: 'letter',
        dataset: 'members'
    });

    const data = {
        company: { name: 'Acme' },
        members: [
            { name: 'Asha', lines: [{ name: 'Pen', qty: 1, price: 10 }, { name: 'Ink', qty: 2, price: 5 }] },
            { name: 'Ravi', lines: Array.from({ length: 50 }, (_, i) => ({ name: `Item ${i}`, qty: 1, price: 1 })) }
        ]
    };

    it('builds every band afresh for each record', () => {
        const built = buildPages(letter(), data);
        const greetings = built.pages.map(p => detailOf(p)?.items.find(i => i.id === 'to')?.text).filter(Boolean);

        expect(greetings).toEqual(['Dear Asha,', 'Dear Ravi,']);
        expect(detailOf(built.pages[0]).items.find(i => i.id === 'body').text)
            .toBe('Your order of 2 items comes to 15.');
        expect(built.pages[0].bands.find(b => b.type === 'pageHeader').items[0].text).toBe('Acme');
    });

    it('numbers pages within each letter, and in order across the print', () => {
        const built = buildPages(letter(), data);

        expect(built.pages.map(p => p.pageNO)).toEqual(built.pages.map((_, n) => n + 1));
        expect(built.pages.map(p => p.letter)).toEqual([1, 2, 2]);

        const footers = built.pages.map(p => p.bands.find(b => b.type === 'pageFooter').items[0].text);
        expect(footers).toEqual(['Page 1 of 1', 'Page 1 of 2', 'Page 2 of 2']);
    });

    it('prints a page of nothing for no records', () => {
        const built = buildPages(letter(), { ...data, members: [] });
        expect(built.pages).toHaveLength(1);
    });

    it('is validated', () => {
        expect(validateLayout(letter())).toEqual([]);
        expect(validateLayout({ ...letter(), dataset: null })[0])
            .toMatch(/layout.dataset must name the records a letter layout prints one of per letter/);
    });
});
