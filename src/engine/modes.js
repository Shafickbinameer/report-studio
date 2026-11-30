/**
 * modes.js prints a layout the two other ways a small business prints one:
 *
 *   labels   one record per label, several across and down a sheet - address
 *            labels, price tags, name badges. The detail band is drawn as one
 *            label, at the label's size; the page header and footer, if any,
 *            print round the sheet as on any page.
 *
 *            "mode": "labels", "dataset": "customers",
 *            "labels": { "width": 240, "height": 120, "gapX": 8, "gapY": 0,
 *                        "across": 3, "down": 8, "skip": 0 }
 *
 *            `across` and `down` are worked out from the page when left out;
 *            `skip` leaves that many labels blank at the start of the first
 *            sheet, for a sheet already partly used.
 *
 *   letter   one letter per record - every band of the layout, built afresh
 *            for each - with the record's fields read as `{name}`, its lists
 *            as the datasets its tables read, and the report's data under
 *            them. {page} and {totalPages} count within each letter.
 *
 *            "mode": "letter", "dataset": "members"
 *
 * Both read the record first and the report's data after it, so a letter can
 * print `{name}` from the record and `{company.name}` from the data.
 */

import { resolve } from './resolve.js';
import { group } from './group.js';
import { measureInPlace } from './measure.js';
import { paginateInPlace, paginateWith } from './paginate.js';
import { ReportError } from './validate.js';


/**
 * The records a labels or letter layout prints one of each.
 * @param {object} layout
 * @param {object} data
 * @returns {object[]}
 */
function recordsOf(layout, data) {
    const records = data?.[layout.dataset];

    if (!Array.isArray(records)) {
        throw new ReportError(
            `${layout.mode}: dataset "${layout.dataset}" must be a list of records in the data` +
            (records === undefined ? ', and the data has none by that name' : `, not ${typeof records}`));
    }

    return records;
}


/** a record over the report's data: its fields first, then everything else */
function recordData(record, data) {
    return record && typeof record === 'object' && !Array.isArray(record)
        ? { ...data, ...record, record }
        : { ...data, record };
}


/**
 * A sheet of labels.
 * @param {object} layout a layout whose mode is 'labels'
 * @param {object} data
 * @returns {object} the layout, with its pages
 */
export function buildLabels(layout, data) {
    const records = recordsOf(layout, data);
    const labels = layout.labels ?? {};
    const width = Number(labels.width) > 0 ? Number(labels.width) : 200;
    const height = Number(labels.height) > 0 ? Number(labels.height) : 100;
    const gapX = Number(labels.gapX) >= 0 ? Number(labels.gapX) : 0;
    const gapY = Number(labels.gapY) >= 0 ? Number(labels.gapY) : 0;
    const skip = Number.isInteger(labels.skip) && labels.skip > 0 ? labels.skip : 0;

    const detail = layout.bands.find(b => b.type === 'detail') ?? { type: 'detail', items: [] };

    /** the page round the labels: its header and footer, measured once */
    const sheet = measureInPlace(group(resolve({
        ...layout,
        mode: 'report',
        bands: [
            ...layout.bands.filter(b => !['detail', 'reportFooter'].includes(b.type)),
            { ...detail, items: [] }
        ]
    }, data), data));

    /** one label: the detail band, built for one record */
    const label = (record) => {
        const one = measureInPlace(group(resolve({
            ...layout,
            mode: 'report',
            bands: [detail]
        }, recordData(record, data)), recordData(record, data)));

        return one.bands.find(b => b.type === 'detail')?.items ?? [];
    };

    const printWidth = layout.page.width - layout.page.margin.left - layout.page.margin.right;
    const across = Number.isInteger(labels.across) && labels.across > 0
        ? labels.across
        : Math.max(1, Math.floor((printWidth + gapX) / (width + gapX)));

    let next = 0;
    let position = skip;

    return paginateWith(sheet, (zone) => {
        if (next >= records.length) return null;

        const down = Number.isInteger(labels.down) && labels.down > 0
            ? labels.down
            : Math.max(1, Math.floor((zone.height + gapY) / (height + gapY)));
        const perPage = across * down;

        const items = [];

        for (; position < perPage && next < records.length; position++, next++) {
            const col = position % across;
            const row = Math.floor(position / across);
            const dx = col * (width + gapX);
            const dy = row * (height + gapY);

            for (const item of label(records[next])) {
                items.push({
                    ...item,
                    /** each label's items stay apart: the same id on every label would be one item to a search */
                    id: `${item.id}#${next + 1}`,
                    label: next + 1,
                    x: (item.x ?? 0) + dx,
                    y: (item.y ?? 0) + dy
                });
            }
        }

        position = 0;
        return items;
    });
}


/**
 * A letter per record, one after another.
 * @param {object} layout a layout whose mode is 'letter'
 * @param {object} data
 * @param {(layout: object, data: object) => object} build buildPages, for one letter
 * @returns {object} the layout, with every letter's pages in turn
 */
export function buildLetters(layout, data, build) {
    const records = recordsOf(layout, data);
    const single = { ...layout, mode: 'report' };
    const pages = [];

    records.forEach((record, n) => {
        const letter = build(single, recordData(record, data));

        for (const page of letter.pages) {
            pages.push({
                ...page,
                /** {page} was filled in for the letter; this is the page's place in the whole print */
                pageNO: pages.length + 1,
                letter: n + 1,
                letterPage: page.pageNO
            });
        }
    });

    /** no records is a print of nothing, but a viewer still wants a page to show */
    if (pages.length === 0) {
        const blank = paginateInPlace(measureInPlace(group(resolve({
            ...single, bands: single.bands.filter(b => b.type !== 'detail' && b.type !== 'reportFooter')
                .concat([{ type: 'detail', items: [] }])
        }, data), data)));
        return { ...structuredClone(layout), pages: blank.pages };
    }

    return { ...structuredClone(layout), pages };
}
