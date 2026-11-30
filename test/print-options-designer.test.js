/**
 * @vitest-environment jsdom
 *
 * The layout properties the engine learned for issue #10, edited from the
 * designer: when an item prints (visibleWhen, showOn), what it is kept with
 * (keepWithNext, keepTogether), a grouped table's summary, picture columns,
 * the report's parameters, and the labels and letter modes.
 *
 * What each descriptor does to an object is specified first, without the
 * designer; then that the rail's controls reach the layout - and that what
 * they write still validates.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createDesigner } from '../src/designer/designer.js';
import {
    fieldsFor, allFields, reportFields, readField, writeField, columnFields, COLUMN_FIELDS,
    conditionError, setMode, modeOf, DEFAULT_LABEL, paramFields, addParam, removeParam,
    paramValues, TABLE_SUMMARY, SHOW_ON_CHOICES
} from '../src/designer/fields.js';
import { setGroupOption } from '../src/designer/grouping.js';
import { designZones } from '../src/designer/canvas.js';
import { drawPreview } from '../src/designer/preview.js';
import { sampleData, requiredKeys, datasets, summedFields } from '../src/designer/sample-data.js';
import { validateLayout } from '../src/engine/validate.js';
import { buildPages } from '../src/engine/index.js';
import { layout, text, table, band, box, line, image } from './helpers/layout.js';

beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => { });
    vi.spyOn(console, 'warn').mockImplementation(() => { });
    document.body.innerHTML = '<div id="report-designer"></div>';
});

let designer = null;
afterEach(() => {
    designer?.destroy();
    designer = null;
    vi.restoreAllMocks();
});


const field = (item, key) => allFields(item).find(f => f.key === key);
const reportField = (l, key) => reportFields(l).flatMap(s => s.fields).find(f => f.key === key);
const columnField = (key) => COLUMN_FIELDS.find(f => f.key === key);


/* ---------------- the descriptors ---------------- */

describe('the Printing section', () => {
    const every = [text('t'), table(), box('b'), line('l'), image('i')];

    it('is on every kind of item, last, and asks to be drawn at the foot of the rail', () => {
        for (const item of every) {
            const sections = fieldsFor(item);
            const printing = sections.at(-1);

            expect(printing.title).toBe('Printing');
            expect(printing.bottom).toBe(true);
            expect(printing.fields.map(f => f.key)).toEqual(expect.arrayContaining(
                ['visibleWhen', 'showOn', 'keepWithNext']));
        }
    });

    it('offers keepTogether on a table only', () => {
        expect(field(table(), 'keepTogether')).toBeDefined();
        expect(field(text('t'), 'keepTogether')).toBeUndefined();
    });

    it('names the pages for what they are', () => {
        expect(SHOW_ON_CHOICES.map(c => c.label)).toEqual([
            'Every page', 'First page only', 'Last page only', 'All but the first', 'All but the last'
        ]);
    });
});


describe('visibleWhen', () => {
    it('writes a condition, and takes it off when the box is emptied', () => {
        const item = text('t');
        const condition = field(item, 'visibleWhen');

        expect(writeField(item, condition, 'header.withAddress')).toBe(true);
        expect(item.visibleWhen).toBe('header.withAddress');

        expect(writeField(item, condition, '   ')).toBe(true);
        expect(item).not.toHaveProperty('visibleWhen');
        expect(readField(item, condition)).toBe('');
    });

    it('says what is wrong with one that does not parse, in the validator\'s words', () => {
        expect(conditionError('')).toBeNull();
        expect(conditionError('total > 0')).toBeNull();
        expect(conditionError('total >')).toEqual(expect.any(String));
    });

    it('keeps a layout valid with a condition that parses', () => {
        const l = layout({ bands: [band('detail', [text('t')])] });
        writeField(l.bands[0].items[0], field(text('t'), 'visibleWhen'), 'total > 0');

        expect(validateLayout(l)).toEqual([]);
    });
});


describe('showOn and the keep options', () => {
    it('writes a page choice, and leaves Every page out of the file', () => {
        const item = text('t');
        const showOn = field(item, 'showOn');

        expect(readField(item, showOn)).toBe('all');
        expect(writeField(item, showOn, 'notLast')).toBe(true);
        expect(item.showOn).toBe('notLast');

        expect(writeField(item, showOn, 'all')).toBe(true);
        expect(item).not.toHaveProperty('showOn');
    });

    it('writes each keep option as true, and takes it off as false', () => {
        const item = table();

        for (const key of ['keepWithNext', 'keepTogether']) {
            expect(writeField(item, field(item, key), true)).toBe(true);
            expect(item[key]).toBe(true);
            expect(writeField(item, field(item, key), false)).toBe(true);
            expect(item).not.toHaveProperty(key);
        }
    });

    it('validates with all of them set', () => {
        const t = { ...table(), keepTogether: true, keepWithNext: true, visibleWhen: 'showTable' };
        const l = layout({
            bands: [
                band('pageFooter', [{ ...text('cont'), showOn: 'notLast' }], { height: 30 }),
                band('detail', [t])
            ]
        });

        expect(validateLayout(l)).toEqual([]);
    });
});


describe('a table\'s summary', () => {
    it('is bound like any other field, but drawn in the grouping section', () => {
        expect(allFields(table())).toContain(TABLE_SUMMARY);
        expect(fieldsFor(table()).flatMap(s => s.fields)).not.toContain(TABLE_SUMMARY);
    });

    it('writes true, and takes it off as false', () => {
        const t = table();

        writeField(t, TABLE_SUMMARY, true);
        expect(t.summary).toBe(true);
        writeField(t, TABLE_SUMMARY, false);
        expect(t).not.toHaveProperty('summary');
    });
});


describe('a column', () => {
    it('shows a picture\'s fit only once it is a picture column', () => {
        const column = { field: 'photo', label: 'Photo', width: 80 };
        expect(columnFields(column).map(f => f.key)).not.toContain('fit');

        writeField(column, columnField('type'), 'image');
        expect(column.type).toBe('image');
        expect(columnFields(column).map(f => f.key)).toContain('fit');
    });

    it('leaves Text and Fit inside out of the file, as the defaults they are', () => {
        const column = { field: 'photo', type: 'image', fit: 'cover' };

        writeField(column, columnField('fit'), 'contain');
        expect(column).not.toHaveProperty('fit');

        writeField(column, columnField('fit'), 'fill');
        expect(column.fit).toBe('fill');

        writeField(column, columnField('type'), 'text');
        expect(column).not.toHaveProperty('type');
    });

    it('takes a condition of its own', () => {
        const column = { field: 'discount' };

        writeField(column, columnField('visibleWhen'), 'showDiscount');
        expect(column.visibleWhen).toBe('showDiscount');
        expect(columnField('visibleWhen').check('showDiscount >')).toEqual(expect.any(String));
    });

    it('validates as a picture column with a fit and a condition', () => {
        const t = table();
        t.columns[0] = { ...t.columns[0], type: 'image', fit: 'cover', visibleWhen: 'showPhotos' };

        expect(validateLayout(layout({ bands: [band('detail', [t])] }))).toEqual([]);
    });
});


describe('a group level kept together', () => {
    const grouped = () => ({
        ...table(),
        grouping: [{ by: 'region', header: { height: 20, items: [] }, footer: null }]
    });

    it('sets and clears keepTogether, leaving false out of the file', () => {
        const t = grouped();

        expect(setGroupOption(t, 0, 'keepTogether', true)).toBe(true);
        expect(t.grouping[0].keepTogether).toBe(true);
        expect(validateLayout(layout({ bands: [band('detail', [t])] }))).toEqual([]);

        expect(setGroupOption(t, 0, 'keepTogether', false)).toBe(true);
        expect(t.grouping[0]).not.toHaveProperty('keepTogether');
    });
});


describe('the layout\'s mode', () => {
    it('reads no mode as a report', () => {
        expect(modeOf(layout())).toBe('report');
        expect(readField(layout(), reportField(layout(), 'mode'))).toBe('report');
    });

    it('gives a sheet of labels a label to start from, and validates', () => {
        const l = layout({ bands: [band('detail', [text('name', { w: 200, value: '{name}' })])] });

        expect(setMode(l, 'labels')).toBe(true);
        expect(l.mode).toBe('labels');
        expect(l.labels).toEqual(DEFAULT_LABEL);
        expect(validateLayout(l)).toEqual([]);
    });

    it('keeps a measured sheet through a change of mind', () => {
        const l = { ...layout(), mode: 'labels', labels: { width: 300, height: 90 } };

        setMode(l, 'report');
        expect(l).not.toHaveProperty('mode');

        setMode(l, 'labels');
        expect(l.labels).toEqual({ width: 300, height: 90 });
    });

    it('offers the label fields only for labels', () => {
        const titles = (l) => reportFields(l).map(s => s.title);

        expect(titles(layout())).not.toContain('Labels');
        expect(titles({ ...layout(), mode: 'letter' })).not.toContain('Labels');
        expect(titles({ ...layout(), mode: 'labels', labels: { ...DEFAULT_LABEL } })).toContain('Labels');
    });

    it('takes a blank count off, so it is worked out from the page, and whole numbers only', () => {
        const l = { ...layout(), mode: 'labels', labels: { ...DEFAULT_LABEL, across: 3 } };
        const across = reportField(l, 'labels.across');

        expect(writeField(l, across, '')).toBe(true);
        expect(l.labels).not.toHaveProperty('across');

        writeField(l, across, '2.6');
        expect(l.labels.across).toBe(3);

        writeField(l, reportField(l, 'labels.skip'), '4');
        writeField(l, reportField(l, 'labels.gapX'), '8');
        expect(l.labels).toMatchObject({ across: 3, skip: 4, gapX: 8 });
        expect(validateLayout({ ...l, bands: [band('detail', [])] })).toEqual([]);
    });
});


describe('parameters', () => {
    it('adds one named so as not to collide, and removes the list with the last', () => {
        const l = layout();

        addParam(l);
        addParam(l);
        expect(l.params.map(p => p.name)).toEqual(['param1', 'param2']);

        l.params[0].name = 'param3';
        expect(addParam(l).name).toBe('param4');

        removeParam(l, 0);
        removeParam(l, 0);
        removeParam(l, 0);
        expect(l).not.toHaveProperty('params');
    });

    it('writes a label and a default, and takes them off when emptied', () => {
        const param = { name: 'branch' };
        const by = (key) => paramFields(param).find(f => f.key === key);

        writeField(param, by('label'), 'Branch');
        writeField(param, by('default'), 'Kochi');
        expect(param).toEqual({ name: 'branch', label: 'Branch', default: 'Kochi' });

        writeField(param, by('label'), '');
        writeField(param, by('default'), '');
        expect(param).toEqual({ name: 'branch' });
    });

    it('turns the default into the new type, or drops one that cannot be', () => {
        const param = { name: 'limit', default: '12' };
        const by = (key) => paramFields(param).find(f => f.key === key);

        writeField(param, by('type'), 'number');
        expect(param).toEqual({ name: 'limit', type: 'number', default: 12 });

        /** a number parameter's default is a number box */
        expect(by('default').type).toBe('number');
        writeField(param, by('default'), '');
        expect(param).not.toHaveProperty('default');

        const word = { name: 'w', default: 'abc' };
        writeField(word, paramFields(word).find(f => f.key === 'type'), 'number');
        expect(word).not.toHaveProperty('default');

        writeField(param, by('type'), 'text');
        expect(param).not.toHaveProperty('type');
    });

    it('validates as the rail writes them', () => {
        const l = layout({ bands: [band('detail', [text('t', { value: 'For {param.branch}' })])] });
        const param = addParam(l);
        const by = (key) => paramFields(param).find(f => f.key === key);

        writeField(param, by('name'), 'meetingDate');
        writeField(param, by('type'), 'date');
        writeField(param, by('default'), '2026-06-17');

        expect(validateLayout(l)).toEqual([]);
    });

    it('turns the preview boxes into buildPages\' params, by type, skipping blanks', () => {
        const l = {
            ...layout(),
            params: [{ name: 'limit', type: 'number' }, { name: 'branch' }, { name: 'empty' }]
        };

        expect(paramValues(l, { limit: '5', branch: 'Kochi', empty: ' ', stray: 'x' }))
            .toEqual({ limit: 5, branch: 'Kochi' });
    });
});


describe('the canvas in labels mode', () => {
    it('designs the detail band at the label\'s size', () => {
        const l = {
            ...layout({ bands: [band('detail', [])] }),
            mode: 'labels', dataset: 'people', labels: { width: 250, height: 100 }
        };

        const detail = designZones(l).find(z => z.type === 'detail');
        expect(detail).toMatchObject({ width: 250, height: 100 });
    });

    it('designs it across the page for a report', () => {
        const l = layout({ bands: [band('detail', [])] });
        expect(designZones(l).find(z => z.type === 'detail').width).toBe(714);
    });
});


/* ---------------- sample data ---------------- */

describe('sample data for the new placeholders', () => {
    it('does not ask the data for a parameter, a formula or a page total', () => {
        const l = layout({
            bands: [band('detail', [
                text('a', { value: 'For {param.branch}' }),
                text('b', { value: '{= if(total > 1000, "High", "Low")}' }),
                text('c', { value: 'Page total {pageTotal(amount)}' })
            ])]
        });

        const { root } = requiredKeys(l);
        expect(root).not.toContain('param.branch');
        expect(root.some(k => k.startsWith('='))).toBe(false);
        expect(root).not.toContain('pageTotal(amount)');

        /** but what the formula reads is the data's */
        expect(root).toContain('total');
        expect(sampleData(l)).not.toHaveProperty('param');
    });

    it('treats a page total\'s field as a figure', () => {
        const l = layout({ bands: [band('detail', [text('c', { value: '{pageTotal(amt)}' })])] });
        expect(summedFields(l).has('amt')).toBe(true);
    });

    it('asks for what a condition reads, so the item previews shown', () => {
        const t = table();
        t.columns[2] = { ...t.columns[2], visibleWhen: 'showPrices' };

        const l = layout({
            bands: [band('detail', [
                { ...text('addr', { value: '{customer.address}' }), visibleWhen: 'header.withAddress' },
                t
            ])]
        });

        const data = sampleData(l);
        expect(data.header.withAddress).toBeTruthy();
        expect(data.showPrices).toBeTruthy();
    });

    it('makes a labels dataset a list of records with the fields a label prints', () => {
        const l = {
            ...layout({
                bands: [
                    band('pageHeader', [text('h', { value: '{company.name}' })], { height: 30 }),
                    band('detail', [
                        text('n', { value: '{name}' }),
                        text('c', { value: '{city} {pin}' })
                    ])
                ]
            }),
            mode: 'labels', dataset: 'customers', labels: { ...DEFAULT_LABEL }
        };

        const data = sampleData(l);

        expect(Array.isArray(data.customers)).toBe(true);
        expect(data.customers.length).toBeGreaterThan(1);
        expect(Object.keys(data.customers[0]).sort()).toEqual(['city', 'name', 'pin']);
        expect(data).not.toHaveProperty('name');
        expect(data.company.name).toEqual(expect.any(String));

        /** and the engine prints a label for each */
        const built = buildPages(l, data);
        const labels = built.pages[0].bands.find(b => b.type === 'detail').items;
        expect(labels.length).toBe(data.customers.length * 2);
    });

    it('makes a letter\'s dataset its records, read in every band', () => {
        const l = {
            ...layout({
                bands: [
                    band('pageHeader', [text('to', { value: 'Dear {name}' })], { height: 30 }),
                    band('detail', [text('body', { value: 'Your dues are {balance}' })])
                ]
            }),
            mode: 'letter', dataset: 'members'
        };

        expect(validateLayout(l)).toEqual([]);

        const data = sampleData(l);
        expect(Object.keys(data.members[0]).sort()).toEqual(['balance', 'name']);
        expect([...datasets(l).keys()]).toContain('members');
        expect(buildPages(l, data).pages.length).toBe(data.members.length);
    });

    it('still gives a label that prints no field its records', () => {
        const l = {
            ...layout({ bands: [band('detail', [text('r', { value: 'From: Report Studio' })])] }),
            mode: 'labels', dataset: 'sheet', labels: { ...DEFAULT_LABEL }
        };

        expect(sampleData(l).sheet.length).toBeGreaterThan(0);
    });
});


describe('drawPreview with parameters', () => {
    it('runs the report with the values given, and the defaults otherwise', () => {
        const l = {
            ...layout({ bands: [band('detail', [text('t', { value: 'Branch {param.branch}' })])] }),
            params: [{ name: 'branch', default: 'Kochi' }]
        };

        expect(drawPreview(l, {}).markup).toContain('Branch Kochi');
        expect(drawPreview(l, {}, { params: { branch: 'Chennai' } }).markup).toContain('Branch Chennai');
    });
});


/* ---------------- the rail ---------------- */

const root = () => document.getElementById('report-designer');
const panel = () => root().querySelector('.dz-panel');
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

function mount(l) {
    designer = createDesigner({ mount: '#report-designer', layout: l });
    return designer;
}

/** a control's value set and announced, as a browser reports it */
function set(node, value, kind = 'input') {
    if (node.type === 'checkbox') node.checked = value;
    else node.value = value;
    node.dispatchEvent(new Event(kind, { bubbles: true }));
    return node;
}

const plain = () => layout({
    bands: [
        band('pageFooter', [text('cont', { value: 'Continued' })], { height: 30 }),
        band('detail', [
            text('t1', { value: 'Total' }),
            { ...table({ id: 'tbl', y: 100 }), dataset: 'items' }
        ])
    ]
});

const detailItem = (d, id) => d.layout.bands.find(b => b.type === 'detail').items.find(i => i.id === id);


describe('the rail: when an item prints', () => {
    it('draws Printing as the last section of an item\'s rail', () => {
        mount(plain()).select({ band: 'detail', id: 'tbl' });

        const titles = [...panel().querySelectorAll('.dz-section-head h3')].map(h => h.textContent);
        expect(titles.at(-1)).toBe('Printing');
        expect(titles.indexOf('Columns')).toBeLessThan(titles.indexOf('Printing'));
    });

    it('writes a condition, and says under the box when it does not parse', () => {
        const d = mount(plain());
        d.select({ band: 'detail', id: 't1' });

        const box = panel().querySelector('[data-field="visibleWhen"]');
        const problem = () => box.closest('.dz-field').querySelector('[data-check-for]');

        set(box, 'total >');
        expect(detailItem(d, 't1').visibleWhen).toBe('total >');
        expect(problem().hidden).toBe(false);
        expect(problem().textContent).not.toBe('');

        set(box, 'total > 0');
        expect(detailItem(d, 't1').visibleWhen).toBe('total > 0');
        expect(problem().hidden).toBe(true);
        expect(validateLayout(d.layout)).toEqual([]);

        set(box, '');
        expect(detailItem(d, 't1')).not.toHaveProperty('visibleWhen');
    });

    it('shows a stored condition\'s problem as soon as the rail is drawn', () => {
        const l = plain();
        l.bands[1].items[0].visibleWhen = 'a >';
        mount(l).select({ band: 'detail', id: 't1' });

        expect(panel().querySelector('[data-check-for="visibleWhen"]').hidden).toBe(false);
    });

    it('chooses which pages a footer item prints on', () => {
        const d = mount(plain());
        d.select({ band: 'pageFooter', id: 'cont' });

        set(panel().querySelector('select[data-field="showOn"]'), 'notLast', 'change');

        expect(d.layout.bands[0].items[0].showOn).toBe('notLast');
        expect(validateLayout(d.layout)).toEqual([]);
    });

    it('keeps an item with the next, and a table on one page', () => {
        const d = mount(plain());
        d.select({ band: 'detail', id: 'tbl' });

        set(panel().querySelector('[data-field="keepWithNext"]'), true, 'change');
        set(panel().querySelector('[data-field="keepTogether"]'), true, 'change');

        expect(detailItem(d, 'tbl')).toMatchObject({ keepWithNext: true, keepTogether: true });
        expect(validateLayout(d.layout)).toEqual([]);

        set(panel().querySelector('[data-field="keepTogether"]'), false, 'change');
        expect(detailItem(d, 'tbl')).not.toHaveProperty('keepTogether');
    });
});


describe('the rail: grouping', () => {
    const grouped = () => {
        const l = plain();
        l.bands[1].items[1].grouping = [{
            by: 'region', header: { height: 20, items: [] }, footer: { height: 20, items: [] }
        }];
        return l;
    };

    it('offers Summary only on a grouped table, and writes it', () => {
        const d = mount(grouped());
        d.select({ band: 'detail', id: 'tbl' });

        const summary = panel().querySelector('.dz-grouping [data-field="summary"]');
        expect(summary).not.toBeNull();
        expect(summary.closest('.dz-field').textContent).toContain('Print one line per group');

        set(summary, true, 'change');
        expect(detailItem(d, 'tbl').summary).toBe(true);
        expect(validateLayout(d.layout)).toEqual([]);
    });

    it('has no Summary only for a table that is not grouped', () => {
        mount(plain()).select({ band: 'detail', id: 'tbl' });
        expect(panel().querySelector('[data-field="summary"]')).toBeNull();
    });

    it('keeps each group on one page from the level\'s own switch', () => {
        const d = mount(grouped());
        d.select({ band: 'detail', id: 'tbl' });

        const keep = panel().querySelector('[data-group-option="keepTogether"][data-level="0"]');
        expect(keep.closest('.dz-field').textContent).toContain('Keep each group on one page');

        set(keep, true, 'change');
        expect(detailItem(d, 'tbl').grouping[0].keepTogether).toBe(true);
        expect(validateLayout(d.layout)).toEqual([]);
    });
});


describe('the rail: a column', () => {
    it('makes a column a picture, then offers and writes its fit', () => {
        const d = mount(plain());
        d.select({ band: 'detail', id: 'tbl' });

        const fit = () => panel().querySelector('[data-field="fit"][data-column="0"]');
        expect(fit()).toBeNull();

        /** opened, as somebody about to change it would have */
        const card = panel().querySelector('.dz-column[data-index="0"]');
        card.open = true;
        card.dispatchEvent(new Event('toggle'));

        set(panel().querySelector('select[data-field="type"][data-column="0"]'), 'image', 'change');
        expect(detailItem(d, 'tbl').columns[0].type).toBe('image');

        /** the card was rebuilt with the fit in it, and is still open */
        expect(fit()).not.toBeNull();
        expect(fit().closest('details').open).toBe(true);

        set(fit(), 'cover', 'change');
        expect(detailItem(d, 'tbl').columns[0].fit).toBe('cover');
        expect(validateLayout(d.layout)).toEqual([]);
    });

    it('writes a column\'s condition', () => {
        const d = mount(plain());
        d.select({ band: 'detail', id: 'tbl' });

        set(panel().querySelector('[data-field="visibleWhen"][data-column="2"]'), 'showPrices');
        expect(detailItem(d, 'tbl').columns[2].visibleWhen).toBe('showPrices');
        expect(validateLayout(d.layout)).toEqual([]);
    });
});


describe('the rail: the report', () => {
    it('makes the layout a sheet of labels, and edits the sheet', () => {
        const d = mount(plain());

        set(panel().querySelector('select[data-field="mode"]'), 'labels', 'change');
        expect(d.layout.mode).toBe('labels');
        expect(d.layout.labels).toEqual(DEFAULT_LABEL);

        /** the rail was rebuilt with the sheet's own section */
        const across = panel().querySelector('[data-field="labels.across"]');
        expect(across).not.toBeNull();
        expect(across.placeholder).toBe('auto');

        set(across, '3');
        set(panel().querySelector('[data-field="labels.width"]'), '260');
        expect(d.layout.labels).toMatchObject({ width: 260, across: 3 });

        set(panel().querySelector('[data-field="labels.across"]'), '');
        expect(d.layout.labels).not.toHaveProperty('across');

        /** the report's dataset, items, names the records, so the sheet is complete */
        expect(validateLayout(d.layout)).toEqual([]);
    });

    it('calls the dataset the records in a letter', () => {
        const d = mount(plain());

        set(panel().querySelector('select[data-field="mode"]'), 'letter', 'change');
        expect(d.layout.mode).toBe('letter');
        expect(panel().querySelector('label[for="dz-f-dataset"]').textContent).toBe('Records');

        set(panel().querySelector('select[data-field="mode"]'), 'report', 'change');
        expect(d.layout).not.toHaveProperty('mode');
    });

    it('adds, edits and removes a parameter', () => {
        const d = mount(plain());
        const click = (node) => node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

        click(panel().querySelector('[data-action="add-param"]'));
        expect(d.layout.params).toEqual([{ name: 'param1' }]);

        const control = (key) => panel().querySelector(`[data-param="0"][data-field="${key}"]`);
        expect(control('name').closest('details').open).toBe(true);

        set(control('name'), 'limit');
        set(control('label'), 'Credit limit');
        set(control('type'), 'number', 'change');

        /** the default became a number box */
        expect(control('default').type).toBe('number');
        set(control('default'), '5000');

        expect(d.layout.params).toEqual([
            { name: 'limit', label: 'Credit limit', type: 'number', default: 5000 }
        ]);
        expect(panel().querySelector('.dz-param .dz-column-name').textContent).toBe('limit');
        expect(validateLayout(d.layout)).toEqual([]);

        click(panel().querySelector('[data-action="remove-param"]'));
        expect(d.layout).not.toHaveProperty('params');
    });

    it('undoes a new parameter', () => {
        const d = mount(plain());

        panel().querySelector('[data-action="add-param"]').click();
        root().querySelector('[data-action="undo"]').click();

        expect(d.layout).not.toHaveProperty('params');
    });

    it('previews with the value typed for a parameter, without saving it', async () => {
        const l = plain();
        l.bands[1].items[0].value = 'Branch {param.branch}';
        l.params = [{ name: 'branch', default: 'Kochi' }];
        const d = mount(l);

        set(panel().querySelector('[data-param-preview="branch"]'), 'Chennai');
        expect(d.layout.params).toEqual([{ name: 'branch', default: 'Kochi' }]);

        root().querySelector('[data-action="toggle-preview"]').click();
        await settle();

        expect(root().querySelector('.dz-canvas').textContent).toContain('Branch Chennai');
    });
});


describe('the text item\'s hint', () => {
    it('mentions formulas, parameters and page totals', () => {
        const hint = field(text('t'), 'value').hint;

        expect(hint).toContain('{= if(total > 1000, "High", "Low")}');
        expect(hint).toContain('{param.name}');
        expect(hint).toContain('{pageTotal(amount)}');
    });
});
