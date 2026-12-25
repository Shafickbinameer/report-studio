/**
 * `page.stacking: 'page'`: an item's layer counts against every item on the
 * page, so something in the report header can cover the detail under it.
 * Without it each band is drawn whole, one after another, as always.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { validateLayout } from '../src/engine/validate.js';
import { drawPage } from '../src/render/canvas.js';
import { render } from '../src/render/render.js';
import { stackedItems } from '../src/render/items.js';
import { layout, band, text, runWithoutGroup } from './helpers/layout.js';

beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => { });
    vi.spyOn(console, 'warn').mockImplementation(() => { });
});
afterEach(() => vi.restoreAllMocks());


/** a header word on top of everything, and a detail word under it */
function stacked(stacking) {
    const json = layout({
        bands: [
            band('reportHeader', [text('front', { value: 'FRONT' })], { height: 40 }),
            band('detail', [text('under', { value: 'UNDER' })])
        ]
    });
    json.bands[0].items[0].layer = 5;
    json.bands[1].items[0].layer = 1;
    if (stacking) json.page.stacking = stacking;
    return json;
}

/** a canvas context that logs the text it draws, in order */
function recorder() {
    const log = [];
    const ctx = {
        log,
        save() { }, restore() { }, setTransform() { }, beginPath() { }, rect() { }, clip() { },
        fill() { }, stroke() { }, moveTo() { }, lineTo() { }, closePath() { }, fillRect() { },
        setLineDash() { }, translate() { }, rotate() { }, drawImage() { },
        fillText(t, x, y) { log.push({ text: t, x, y }); },
        measureText(t) { return { width: String(t).length * 6 }; },
        textBaseline: 'alphabetic', fillStyle: '#000', strokeStyle: '#000', font: '', lineWidth: 1, textAlign: 'start', globalAlpha: 1
    };
    return ctx;
}


describe('page.stacking is a layout the engine accepts', () => {
    it('takes band, page or nothing', () => {
        expect(validateLayout(stacked())).toEqual([]);
        expect(validateLayout(stacked('band'))).toEqual([]);
        expect(validateLayout(stacked('page'))).toEqual([]);
    });

    it('names a value it does not know', () => {
        expect(validateLayout(stacked('sheet'))[0]).toMatch(/page.stacking "sheet" is not one of: band, page/);
    });
});


describe('stackedItems', () => {
    it('orders by layer across bands, and keeps band then build order for a tie', () => {
        const a = { items: [{ id: 'a1', layer: 2 }, { id: 'a2' }] };
        const b = { items: [{ id: 'b1' }, { id: 'b2', layer: -1 }, { id: 'b3', layer: 2 }] };
        expect(stackedItems([a, b]).map(e => e.item.id)).toEqual(['b2', 'a2', 'b1', 'a1', 'b3']);
    });

    it('gives each item with its own band, for its top', () => {
        const a = { items: [{ id: 'a1', layer: 1 }] };
        const b = { items: [{ id: 'b1' }] };
        expect(stackedItems([a, b]).map(e => e.band)).toEqual([b, a]);
    });
});


describe('on the canvas', () => {
    const drawn = (json) => {
        const ctx = recorder();
        drawPage(ctx, runWithoutGroup(json, {}), 0);
        return ctx.log;
    };

    it('draws band after band by default, whatever the layers', () => {
        expect(drawn(stacked()).map(e => e.text)).toEqual(['FRONT', 'UNDER']);
    });

    it('draws by layer across the page when stacking by page', () => {
        expect(drawn(stacked('page')).map(e => e.text)).toEqual(['UNDER', 'FRONT']);
    });

    it('puts each item where its own band is, either way', () => {
        const at = (log) => Object.fromEntries(log.map(e => [e.text, e.y]));
        expect(at(drawn(stacked('page')))).toEqual(at(drawn(stacked())));
    });
});


describe('in the HTML', () => {
    it('writes no z-index by default', () => {
        expect(render(runWithoutGroup(stacked(), {}))).not.toMatch(/z-index/);
    });

    it('gives every item a z-index from its place on the page when stacking by page', () => {
        const html = render(runWithoutGroup(stacked('page'), {}));
        const z = (id) => Number(html.match(new RegExp(`id="${id}"[^>]*z-index:(\\d+)`))?.[1]
            ?? html.match(new RegExp(`z-index:(\\d+)[^>]*id="${id}"`))?.[1]);
        expect(z('under')).toBe(1);
        expect(z('front')).toBe(2);
    });

    it('leaves the built pages as they were', () => {
        const report = runWithoutGroup(stacked('page'), {});
        const before = JSON.stringify(report.pages);
        render(report);
        expect(JSON.stringify(report.pages)).toBe(before);
    });
});
