/**
 * @vitest-environment jsdom
 *
 * The on-screen grid.
 *
 * jsdom lays nothing out, so the view's height and its scroll position are
 * stated rather than measured: clientHeight and scrollTop are defined on the
 * scroll container, and a scroll event is dispatched the way a browser would.
 * What is specified is what the grid does with them - which rows exist as
 * elements, where, and showing what.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createGrid, MAX_SCROLL_HEIGHT } from '../src/grid/grid.js';
import * as entry from '../src/index.js';
import { ReportError } from '../src/engine/validate.js';
import { layout, table, band, text, rows, groupedRows } from './helpers/layout.js';

const ROW = 28;
const HEADER = 32;

let grid = null;
let mount = null;

beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => { });
    document.body.innerHTML = '<div id="grid"></div>';
    mount = document.getElementById('grid');
});

afterEach(() => {
    grid?.destroy();
    grid = null;
    vi.restoreAllMocks();
});


/** a layout of one table, with whatever the spec changes about it */
function report(tableExtra = {}, layoutExtra = {}) {
    return {
        ...layout({ bands: [band('detail', [{ ...table(), ...tableExtra }])] }),
        ...layoutExtra
    };
}

/** the scroll container, with a height and a scroll position jsdom cannot work out */
function viewport(height = 280) {
    const element = mount.querySelector('.rs-grid-viewport');
    let top = 0;

    Object.defineProperty(element, 'clientHeight', { configurable: true, get: () => height });
    Object.defineProperty(element, 'scrollTop', {
        configurable: true,
        get: () => top,
        set: (value) => { top = value; }
    });

    return element;
}

/** mounts, then states the view's height and redraws, as a laid-out page would have it */
function show(json, data, options = {}, height = 280) {
    grid = createGrid(mount, json, data, options);
    viewport(height);
    grid.refresh();
    return grid;
}

const nextFrame = () => new Promise(resolve => (
    typeof window.requestAnimationFrame === 'function'
        ? window.requestAnimationFrame(() => resolve())
        : setTimeout(resolve, 40)
));

async function scrollTo(top) {
    const element = mount.querySelector('.rs-grid-viewport');
    element.scrollTop = top;
    element.dispatchEvent(new Event('scroll'));
    await nextFrame();
}

/** the data rows drawn, top first */
const drawn = () => [...mount.querySelectorAll('.rs-grid-row')]
    .sort((a, b) => offset(a) - offset(b));

const dataRows = () => drawn().filter(row => row.dataset.kind === 'row');
const groupLines = () => drawn().filter(row => row.dataset.kind === 'group');

const offset = (element) => Number(element.style.transform.match(/translateY\((-?[\d.]+)px\)/)?.[1]);
const cells = (row) => [...row.querySelectorAll('.rs-grid-cell')].map(cell => cell.textContent);
const indexes = () => dataRows().map(row => Number(row.dataset.row));


describe('createGrid', () => {
    it('is exported from the package entry', () => {
        expect(entry.createGrid).toBe(createGrid);
    });

    it('shows the first table, with its column labels in a header row', () => {
        show(report(), { items: rows(500) });

        expect(grid.rowCount).toBe(500);
        expect([...mount.querySelectorAll('.rs-grid-head .rs-grid-cell')].map(c => c.textContent))
            .toEqual(['Item', 'Qty', 'Price']);
        expect(cells(dataRows()[0])).toEqual(['row-0', '0', '0']);
    });

    it('builds inside the container and leaves what was there', () => {
        mount.innerHTML = '<p class="host">mine</p>';
        show(report(), { items: rows(5) });

        expect(mount.querySelector('.host')).not.toBeNull();
        expect(mount.querySelector('.rs-grid')).toBe(grid.element);
    });

    it('takes a selector for the container, and says when nothing matches', () => {
        grid = createGrid('#grid', report(), { items: rows(3) });
        expect(mount.querySelector('.rs-grid')).not.toBeNull();

        expect(() => createGrid('#nowhere', report(), { items: [] })).toThrow(ReportError);
    });

    it('sizes the scroll area to every row, and draws only the ones in view', () => {
        show(report(), { items: rows(500) });

        expect(mount.querySelector('.rs-grid-body').style.height).toBe(`${500 * ROW}px`);

        /** 280px less the 32px header is 248px: nine rows, and the overscan under them */
        const visible = Math.ceil((280 - HEADER) / ROW);
        expect(indexes()).toEqual(Array.from({ length: visible + 6 }, (_, n) => n));
        expect(dataRows().map(offset)).toEqual(indexes().map(n => n * ROW));
    });

    it('sizes columns as the printed table does, and aligns them as it says', () => {
        show(report({ w: 900 }), { items: rows(3) });

        /** 714 declared in a 900 table: each column scaled by 900/714 */
        const widths = [...mount.querySelectorAll('.rs-grid-head .rs-grid-cell')]
            .map(c => parseFloat(c.style.width));
        expect(widths.map(Math.round)).toEqual([504, 126, 270]);

        const first = dataRows()[0].querySelectorAll('.rs-grid-cell');
        expect(first[0].style.textAlign).toBe('left');
        expect(first[2].style.textAlign).toBe('right');
    });

    it('takes its row height from the table, or from the options', () => {
        show(report({ rowHeight: 20 }), { items: rows(100) });
        expect(mount.querySelector('.rs-grid-body').style.height).toBe('2000px');
        grid.destroy();

        show(report(), { items: rows(100) }, { rowHeight: 40 });
        expect(mount.querySelector('.rs-grid-body').style.height).toBe('4000px');
        expect(dataRows()[1].style.height).toBe('40px');
    });

    it('sets its own height when asked', () => {
        grid = createGrid(mount, report(), { items: rows(3) }, { height: 300, className: 'mine' });

        expect(grid.element.style.height).toBe('300px');
        expect(grid.element.classList.contains('mine')).toBe(true);
    });

    it('takes the rows themselves in place of a payload', () => {
        show(report(), rows(12));
        expect(grid.rowCount).toBe(12);
    });

    it('names a missing dataset rather than showing an empty grid', () => {
        expect(() => createGrid(mount, report(), { other: [] })).toThrow(/dataset "items"/);
    });
});


describe('scrolling', () => {
    it('draws the rows the scroll has brought into view, and lets go of the rest', async () => {
        show(report(), { items: rows(1000) });

        await scrollTo(100 * ROW);

        expect(indexes()[0]).toBe(94);
        expect(indexes()).toContain(100);
        expect(indexes()).toContain(108);
        expect(indexes().every(n => n >= 94 && n <= 114)).toBe(true);

        const hundredth = dataRows().find(row => row.dataset.row === '100');
        expect(cells(hundredth)).toEqual(['row-100', '100', '1000']);
        expect(offset(hundredth)).toBe(100 * ROW);
    });

    it('reuses the elements it has rather than making new ones', async () => {
        show(report(), { items: rows(1000) });
        const before = new Set(dataRows());

        await scrollTo(500 * ROW);

        /** every element is drawn into again; only the overscan above the view is new */
        const after = new Set(dataRows());
        expect([...before].every(row => after.has(row))).toBe(true);
        expect(after.size - before.size).toBe(6);

        await scrollTo(800 * ROW);
        expect(dataRows().every(row => after.has(row))).toBe(true);
        expect(cells(dataRows().find(row => row.dataset.row === '800'))[0]).toBe('row-800');
    });

    it('redraws once a frame, however many scroll events the frame brought', async () => {
        show(report(), { items: rows(1000) });
        const element = mount.querySelector('.rs-grid-viewport');
        const frames = vi.spyOn(window, 'requestAnimationFrame');

        for (const top of [100, 200, 300, 400]) {
            element.scrollTop = top * ROW;
            element.dispatchEvent(new Event('scroll'));
        }

        expect(frames).toHaveBeenCalledTimes(1);
        await nextFrame();
        expect(indexes()).toContain(400);
    });

    it('scrolls a row to the top of the view', () => {
        show(report(), { items: rows(1000) });

        grid.scrollToRow(250);

        expect(mount.querySelector('.rs-grid-viewport').scrollTop).toBe(250 * ROW);
        expect(indexes()).toContain(250);

        grid.scrollToRow(5000);
        expect(indexes()).toContain(999);
    });

    it('holds a million rows in a few dozen elements', async () => {
        const many = Array.from({ length: 1_000_000 }, (_, n) => ({ name: `r${n}`, qty: n, price: n }));
        show(report(), { items: many });

        expect(grid.rowCount).toBe(1_000_000);
        expect(mount.querySelectorAll('.rs-grid-row').length).toBeLessThan(40);

        /** 28,000,000px of rows, more than a browser will draw an element: scaled */
        const spacer = parseFloat(mount.querySelector('.rs-grid-body').style.height);
        expect(spacer).toBe(MAX_SCROLL_HEIGHT);

        grid.scrollToRow(500_000);
        const middle = dataRows().find(row => row.dataset.row === '500000');
        expect(cells(middle)[0]).toBe('r500000');
        /** at the top of the view, which is the scroll position */
        expect(offset(middle)).toBeCloseTo(mount.querySelector('.rs-grid-viewport').scrollTop, 3);

        grid.scrollToRow(999_999);
        expect(indexes()).toContain(999_999);
        expect(mount.querySelectorAll('.rs-grid-row').length).toBeLessThan(40);

        /** the bottom of the scroll is the last row, ending at the bottom of the spacer */
        await scrollTo(spacer - (280 - HEADER));
        const last = dataRows().at(-1);
        expect(last.dataset.row).toBe('999999');
        expect(offset(last) + ROW).toBeCloseTo(spacer, 3);
    });
});


describe('what a cell shows', () => {
    it('prints each value in its column format, over the report defaults', () => {
        const json = report({
            columns: [
                { field: 'name', label: 'Item', width: 300 },
                { field: 'price', label: 'Price', width: 200, align: 'right', format: { type: 'currency' } },
                { field: 'due', label: 'Due', width: 214, format: { type: 'date' } }
            ]
        }, { format: { grouping: 'indian', symbol: '₹', pattern: 'dd/MM/yyyy' } });

        show(json, { items: [{ name: 'a', price: 100000, due: '2026-06-17' }] });

        expect(cells(dataRows()[0])).toEqual(['a', '₹1,00,000.00', '17/06/2026']);
    });

    it('fills in calculated columns', () => {
        const json = report({
            columns: [
                { field: 'qty', label: 'Qty', width: 100 },
                { field: 'price', label: 'Price', width: 100 },
                { field: 'amount', label: 'Amount', width: 100, expression: '{qty} * {price}' }
            ]
        });

        show(json, { items: [{ qty: 3, price: 7 }] });
        expect(cells(dataRows()[0])).toEqual(['3', '7', '21']);
    });

    it('styles a cell by its column rules, over the rules for its row', () => {
        const json = report({
            columns: [
                { field: 'name', label: 'Item', width: 400 },
                {
                    field: 'qty', label: 'Qty', width: 100,
                    highlight: [{ when: { op: '>', value: 2 }, style: { color: '#b3261e', fontWeight: 'bold' } }]
                },
                { field: 'price', label: 'Price', width: 214 }
            ],
            rowHighlight: [{ when: { field: 'name', op: '=', value: 'row-4' }, style: { background: '#fdecec' } }]
        });

        show(json, { items: rows(6) });

        const [, plain, , , fourth] = dataRows();
        const qty = (row) => row.querySelectorAll('.rs-grid-cell')[1];

        expect(qty(plain).style.color).toBe('');
        expect(qty(fourth).style.fontWeight).toBe('bold');
        expect(qty(fourth).style.color).toBe('rgb(179, 38, 30)');
        expect(fourth.querySelectorAll('.rs-grid-cell')[0].style.background).toContain('rgb(253, 236, 236)');
        expect(plain.querySelectorAll('.rs-grid-cell')[0].style.background).toBe('');
    });

    it('clears a highlight when the element is reused for a row without one', async () => {
        const json = report({
            rowHighlight: [{ when: { field: 'qty', op: '<', value: 20 }, style: { color: '#b3261e' } }]
        });

        show(json, { items: rows(1000) });
        expect(dataRows()[0].querySelector('.rs-grid-cell').style.color).not.toBe('');

        await scrollTo(500 * ROW);
        expect(dataRows().every(row => row.querySelector('.rs-grid-cell').style.color === '')).toBe(true);
    });

    it('takes the table look through the custom properties report.css reads', () => {
        show(report({ style: { fontSize: 14, borderColor: '#cccccc', headerBackground: '#ff9c4b' } }),
            { items: rows(2) });

        const style = grid.element.style;
        expect(style.getPropertyValue('--rs-cell-size')).toBe('14px');
        expect(style.getPropertyValue('--rs-rule-color')).toBe('#cccccc');
        expect(style.getPropertyValue('--rs-head-bg')).toBe('#ff9c4b');
    });
});


describe('grouped tables', () => {
    const grouped = (level = {}) => report({
        grouping: [{
            by: 'name',
            header: { height: 24, items: [text('gh', { value: 'Group {name}' })] },
            footer: { height: 24, items: [text('gf', { x: 400, w: 314, value: 'Total {sum(price)}' })] },
            ...level
        }]
    });

    it('opens each group with a header line and closes it with its totals', () => {
        show(grouped(), { items: groupedRows(['A', 'B'], 3) });

        expect(grid.rowCount).toBe(6);
        expect(drawn().map(row => row.dataset.kind)).toEqual([
            'group', 'row', 'row', 'row', 'group',
            'group', 'row', 'row', 'row', 'group'
        ]);

        const [aHead, aFoot, bHead] = groupLines();
        expect(aHead.textContent).toBe('Group A');
        expect(aHead.classList.contains('rs-grid-group-header')).toBe(true);
        expect(aFoot.textContent).toBe('Total 30');
        expect(aFoot.classList.contains('rs-grid-group-footer')).toBe(true);
        expect(bHead.textContent).toBe('Group B');

        /** the footer's text sits where the band puts it */
        expect(aFoot.querySelector('.rs-grid-group-text').style.left).toBe('400px');

        /** data rows count only data rows, across the group lines */
        expect(indexes()).toEqual([0, 1, 2, 3, 4, 5]);
    });

    it('can leave the footers off', () => {
        show(grouped(), { items: groupedRows(['A', 'B'], 3) }, { groupFooters: false });

        expect(groupLines().map(line => line.textContent)).toEqual(['Group A', 'Group B']);
    });

    it('orders the groups as the layout sorts them', () => {
        show(grouped({ sort: 'desc' }), { items: groupedRows(['A', 'C', 'B'], 1) }, { groupFooters: false });

        expect(groupLines().map(line => line.textContent)).toEqual(['Group C', 'Group B', 'Group A']);
    });

    it('says where a group starts when its header band has no text', () => {
        show(grouped({ header: null, footer: null }), { items: groupedRows(['A', 'B'], 2) });

        expect(groupLines().map(line => line.textContent)).toEqual(['Item: A', 'Item: B']);
    });

    it('indents each level of a nested grouping inside the one outside it', () => {
        const json = report({
            grouping: [
                { by: 'region', header: { items: [text('r', { value: '{region}' })] } },
                { by: 'city', header: { items: [text('c', { value: '{city}' })] },
                    footer: { items: [text('n', { value: '{count()} rows' })] } }
            ]
        });

        const data = [
            { region: 'North', city: 'Oslo', name: 'a' },
            { region: 'North', city: 'Oslo', name: 'b' },
            { region: 'North', city: 'Bergen', name: 'c' },
            { region: 'South', city: 'Oslo', name: 'd' }
        ];

        show(json, { items: data });

        expect(groupLines().map(line => [line.dataset.level, line.textContent])).toEqual([
            ['0', 'North'], ['1', 'Oslo'], ['1', '2 rows'],
            ['1', 'Bergen'], ['1', '1 rows'],
            ['0', 'South'], ['1', 'Oslo'], ['1', '1 rows']
        ]);

        const oslo = groupLines()[1].querySelector('.rs-grid-group-text');
        expect(oslo.style.left).toBe('16px');
    });

    it('scrolls to a data row past the group lines above it', () => {
        show(grouped(), { items: groupedRows(['A', 'B', 'C'], 100) });

        grid.scrollToRow(150);

        /** A's header, its 100 rows and its footer, B's header, then 50 of B's rows */
        const line = 1 + 100 + 1 + 1 + 50;
        expect(mount.querySelector('.rs-grid-viewport').scrollTop).toBe(line * ROW);
        expect(cells(dataRows().find(row => row.dataset.row === '150'))[0]).toBe('B');
    });

    it('reads the older groupBy form, with the report\'s own group bands', () => {
        const json = layout({
            groupBy: 'name',
            bands: [
                band('groupHeader', [text('gh', { value: 'Of {name}' })]),
                band('detail', [table()])
            ]
        });

        show(json, { items: groupedRows(['X', 'Y'], 2) });
        expect(groupLines().map(line => line.textContent)).toEqual(['Of X', 'Of Y']);
    });
});


describe('the handle', () => {
    it('shows another table by its id, and refuses one that is not there', () => {
        const json = layout({
            bands: [band('detail', [
                table({ id: 'first' }),
                { ...table({ id: 'second' }), dataset: 'other', columns: [{ field: 'n', label: 'N', width: 100 }] }
            ])]
        });

        show(json, { items: rows(3), other: [{ n: 'x' }] }, { table: 'second' });
        expect(cells(dataRows()[0])).toEqual(['x']);

        expect(() => createGrid(mount, json, { items: [] }, { table: 'third' })).toThrow(/no table "third"/);
    });

    it('calls onRowClick with the row and its index, and not for group lines', () => {
        const onRowClick = vi.fn();
        const json = report({ grouping: [{ by: 'name', header: { items: [text('h', { value: '{name}' })] } }] });

        show(json, { items: groupedRows(['A', 'B'], 2) }, { onRowClick });

        groupLines()[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(onRowClick).not.toHaveBeenCalled();

        const third = dataRows()[2];
        third.querySelector('.rs-grid-cell').dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(onRowClick).toHaveBeenCalledWith(expect.objectContaining({ name: 'B', qty: 0 }), 2);
    });

    it('shows new data with setData', () => {
        show(report(), { items: rows(10) });

        grid.setData({ items: rows(3, 'next') });

        expect(grid.rowCount).toBe(3);
        expect(dataRows().map(row => cells(row)[0])).toEqual(['next-0', 'next-1', 'next-2']);
        expect(mount.querySelector('.rs-grid-body').style.height).toBe(`${3 * ROW}px`);
    });

    it('still draws rows when new data is shorter than where the view was', () => {
        show(report(), { items: rows(1000) });
        grid.scrollToRow(900);

        grid.setData({ items: rows(10) });

        expect(indexes()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    });

    it('redraws rows changed in place with refresh', () => {
        const data = rows(5);
        show(report(), { items: data });

        data[1].name = 'changed';
        grid.refresh();

        expect(cells(dataRows()[1])[0]).toBe('changed');
    });

    it('takes itself away with destroy, and stops listening', async () => {
        show(report(), { items: rows(1000) });
        const element = mount.querySelector('.rs-grid-viewport');
        const rowsOf = () => [...element.querySelectorAll('.rs-grid-row')].map(row => row.dataset.row);
        const before = rowsOf();

        grid.destroy();

        expect(mount.querySelector('.rs-grid')).toBeNull();
        expect(mount.children.length).toBe(0);

        /** a scroll reaching the detached element draws nothing */
        element.scrollTop = 500 * ROW;
        element.dispatchEvent(new Event('scroll'));
        await nextFrame();

        expect(rowsOf()).toEqual(before);
        expect(() => { grid.destroy(); grid.refresh(); grid.setData([]); grid.scrollToRow(3); }).not.toThrow();
    });
});


describe('group lines read formulas and hide items, as the printed report does (issue #10)', () => {
    it('fills a formula, a row field, and leaves out an item its group hides', async () => {
        const { createGrid } = await import('../src/grid/grid.js');
        document.body.innerHTML = '<div id="g" style="height:300px"></div>';

        const layout = {
            version: 1, name: 'g', dataset: 'items',
            page: { width: 794, height: 1123, margin: { top: 40, right: 40, bottom: 40, left: 40 } },
            bands: [{
                type: 'detail', items: [{
                    id: 'tbl', type: 'table', x: 0, y: 0, w: 714, rowHeight: 28,
                    columns: [{ field: 'region', label: 'Region', width: 300 }, { field: 'price', label: 'Price', width: 414 }],
                    grouping: [{
                        by: 'region',
                        header: { height: 24, items: [
                            { id: 'h', type: 'text', x: 0, y: 0, w: 300, h: 20, value: '{row.region}: {= if(sum(price) > 100, "big", "small") }' },
                            { id: 'star', type: 'text', x: 400, y: 0, w: 100, h: 20, value: 'TOP', visibleWhen: 'sum(price) > 100' }
                        ] }
                    }]
                }]
            }]
        };
        const data = { items: [{ region: 'N', price: 90 }, { region: 'N', price: 20 }, { region: 'S', price: 5 }] };

        const grid = createGrid('#g', layout, data);
        const text = document.getElementById('g').textContent;

        expect(text).toContain('N: big');
        expect(text).toContain('S: small');
        expect(text.match(/TOP/g)).toHaveLength(1);
        grid.destroy();
    });
});
