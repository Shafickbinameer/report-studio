/**
 * Issue #10: large reports - a build that hands the thread back as it goes,
 * and wrapping that does not measure a cell word by word when it fits.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildPages, buildPagesAsync } from '../src/engine/index.js';
import { wrapLines } from '../src/engine/text-metrics.js';
import { layout, text, table, band, rows } from './helpers/layout.js';

beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => { });
    vi.spyOn(console, 'warn').mockImplementation(() => { });
});
afterEach(() => vi.restoreAllMocks());


const report = () => layout({
    bands: [
        band('detail', [table({ id: 'tbl' })]),
        band('pageFooter', [text('pn', { value: 'Page {page} of {totalPages}' })], { height: 30 })
    ]
});

const grouped = () => {
    const t = table({ id: 'tbl' });
    t.grouping = [{ by: 'name', footer: { height: 24, items: [text('f', { value: '{sum(price)}' })] } }];
    return layout({ bands: [band('detail', [t])] });
};

const strip = (built) => JSON.parse(JSON.stringify(built.pages));


describe('buildPagesAsync', () => {
    it('builds exactly what buildPages builds', async () => {
        const data = { items: rows(500) };
        expect(strip(await buildPagesAsync(report(), data, { slice: 64 }))).toEqual(strip(buildPages(report(), data)));
    });

    it('does the same for a grouped table, and a summary', async () => {
        const data = { items: Array.from({ length: 300 }, (_, i) => ({ name: `G${i % 7}`, qty: i, price: i })) };
        expect(strip(await buildPagesAsync(grouped(), data, { slice: 50 }))).toEqual(strip(buildPages(grouped(), data)));
        expect(strip(await buildPagesAsync(grouped(), data, { summary: true })))
            .toEqual(strip(buildPages(grouped(), data, { summary: true })));
    });

    it('says how far it has got, slice by slice, then that the pages are done', async () => {
        const seen = [];
        await buildPagesAsync(report(), { items: rows(250) }, { slice: 100, onProgress: (p) => seen.push(p) });

        expect(seen).toEqual([
            { done: 100, total: 250, phase: 'measure' },
            { done: 200, total: 250, phase: 'measure' },
            { done: 250, total: 250, phase: 'measure' },
            { done: 250, total: 250, phase: 'paginate' }
        ]);
    });

    it('stops when asked, between slices', async () => {
        const controller = new AbortController();
        const seen = [];
        const build = buildPagesAsync(report(), { items: rows(1000) }, {
            slice: 100,
            signal: controller.signal,
            onProgress: (p) => { seen.push(p); if (p.done === 300) controller.abort(); }
        });

        await expect(build).rejects.toMatchObject({ name: 'AbortError' });
        expect(seen.at(-1).done).toBe(300);
    });

    it('builds labels and letters too', async () => {
        const l = { ...layout({ bands: [band('detail', [text('n', { value: '{name}' })])] }), mode: 'letter', dataset: 'people' };
        const built = await buildPagesAsync(l, { people: [{ name: 'A' }, { name: 'B' }] });
        expect(built.pages).toHaveLength(2);
    });
});


describe('wrapping', () => {
    const style = { fontSize: 12, fontFamily: 'Helvetica, Arial, sans-serif' };

    it('gives a paragraph that fits back whole, trailing space trimmed', () => {
        expect(wrapLines('short text  ', 500, style)).toEqual(['short text']);
        expect(wrapLines('  indented', 500, style)).toEqual(['  indented']);
    });

    it('still wraps what does not fit, and keeps hard breaks', () => {
        const lines = wrapLines('one two three four five six seven eight nine ten', 60, style);
        expect(lines.length).toBeGreaterThan(1);
        expect(lines.join(' ')).toBe('one two three four five six seven eight nine ten');
        expect(wrapLines('a\n\nb', 500, style)).toEqual(['a', '', 'b']);
    });
});
