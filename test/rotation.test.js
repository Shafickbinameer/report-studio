/**
 * `rotation`: an item turned clockwise about its middle - by the HTML, the
 * canvas (and so the vector PDF) and the Excel drawing layer alike.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { validateLayout } from '../src/engine/validate.js';
import { buildPages } from '../src/engine/index.js';
import { drawPage } from '../src/render/canvas.js';
import { render } from '../src/render/render.js';
import { itemRotation } from '../src/render/items.js';
import { PdfDocument } from '../src/engine/pdf-document.js';
import { PdfContext } from '../src/render/pdf-context.js';
import { drawingXml, box as boxShape } from '../src/engine/xlsx-drawing.js';
import { layout, band, text, box, table } from './helpers/layout.js';
import * as entry from '../src/index.js';

beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => { });
    vi.spyOn(console, 'warn').mockImplementation(() => { });
});
afterEach(() => vi.restoreAllMocks());


const turned = (item, rotation) => ({ ...item, rotation });
const built = (items) => buildPages(layout({ bands: [band('reportHeader', items, { height: 200 })] }), { items: [] });

/** a canvas context that logs the moves and turns around what it draws */
function recorder() {
    const log = [];
    const noop = () => { };
    return {
        log,
        save() { log.push('save'); },
        restore() { log.push('restore'); },
        translate(x, y) { log.push(['translate', x, y]); },
        rotate(a) { log.push(['rotate', a]); },
        setTransform: noop, beginPath: noop, rect: noop, clip: noop, fill: noop, stroke: noop,
        moveTo: noop, lineTo: noop, closePath: noop, setLineDash: noop, arcTo: noop,
        fillRect() { log.push('fillRect'); },
        strokeRect() { log.push('strokeRect'); },
        fillText(t) { log.push(['text', t]); },
        drawImage: noop,
        measureText(t) { return { width: String(t).length * 6 }; },
        textBaseline: 'alphabetic', fillStyle: '#000', strokeStyle: '#000', font: '', lineWidth: 1, textAlign: 'start'
    };
}


describe('how far an item is turned', () => {
    it('reads its rotation as degrees from above -180 to 180', () => {
        expect(itemRotation({ type: 'text', rotation: 90 })).toBe(90);
        expect(itemRotation({ type: 'text', rotation: 450 })).toBe(90);
        expect(itemRotation({ type: 'text', rotation: -270 })).toBe(90);
        expect(itemRotation({ type: 'text', rotation: 270 })).toBe(-90);
        expect(itemRotation({ type: 'text', rotation: 180 })).toBe(180);
        expect(itemRotation({ type: 'text', rotation: -180 })).toBe(180);
        expect(itemRotation({ type: 'box', rotation: 12.5 })).toBe(12.5);
    });

    it('is none when unset, a whole turn, not a number, or a table', () => {
        expect(itemRotation({ type: 'text' })).toBe(0);
        expect(itemRotation({ type: 'text', rotation: 360 })).toBe(0);
        expect(itemRotation({ type: 'text', rotation: 'sideways' })).toBe(0);
        expect(itemRotation({ type: 'table', rotation: 90 })).toBe(0);
        expect(itemRotation(null)).toBe(0);
    });

    it('is part of the package', () => {
        expect(entry.itemRotation).toBe(itemRotation);
    });
});


describe('rotation is a layout the engine accepts', () => {
    it('takes any number of degrees', () => {
        const json = layout({ bands: [band('reportHeader', [turned(text('t'), 30), turned(box('b'), -450)])] });
        expect(validateLayout(json)).toEqual([]);
    });

    it('refuses one that is not a number', () => {
        const json = layout({ bands: [band('reportHeader', [turned(text('t'), '90deg')])] });
        expect(validateLayout(json).join('\n')).toMatch(/rotation must be a number/);
    });
});


describe('drawing a turned item', () => {
    it('turns it in the HTML about its middle', () => {
        const html = render(built([turned(text('t', { value: 'Side' }), 90), box('flat')]));
        expect(html).toMatch(/id="t"[^>]*transform:rotate\(90deg\);transform-origin:50% 50%;/s);
        expect(html).not.toMatch(/id="flat"[^>]*transform:/s);
    });

    it('never turns a table', () => {
        const html = render(built([turned(table(), 45)]));
        expect(html).not.toContain('rotate(');
    });

    it('turns the canvas about its middle, for that item alone', () => {
        const ctx = recorder();
        const report = built([turned(box('b', { x: 10, y: 20, w: 100, h: 40 }), 90), box('after', { y: 100 })]);
        drawPage(ctx, report, 0);

        const at = ctx.log.findIndex(e => Array.isArray(e) && e[0] === 'rotate');
        expect(at).toBeGreaterThan(-1);
        expect(ctx.log[at][1]).toBeCloseTo(Math.PI / 2);

        /** the margins move the band; the middle is the box's, page px */
        const margin = report.page.margin;
        const [, cx, cy] = ctx.log[at - 1];
        expect(cx).toBeCloseTo(margin.left + 10 + 50);
        expect(ctx.log[at + 1]).toEqual(['translate', -cx, -cy]);
        expect(cy).toBeGreaterThan(0);

        /** turned back before the next item */
        const restoredAt = ctx.log.indexOf('restore', at);
        expect(ctx.log.slice(at, restoredAt).filter(e => Array.isArray(e) && e[0] === 'rotate')).toHaveLength(1);
        expect(ctx.log.filter(e => Array.isArray(e) && e[0] === 'rotate')).toHaveLength(1);
    });

    it('writes the turn into the vector PDF', () => {
        const doc = new PdfDocument();
        const report = built([turned(text('t', { value: 'Up' }), -90)]);
        const ctx = new PdfContext(doc, { width: report.page.width, height: report.page.height });
        drawPage(ctx, report, 0);
        /** -90 degrees: cos 0, sin -1 */
        expect(ctx.content()).toContain('0 -1 1 0 0 0 cm');
    });

    it('draws nothing turned in the PDF when nothing is', () => {
        const doc = new PdfDocument();
        const report = built([text('t', { value: 'Level' })]);
        const ctx = new PdfContext(doc, { width: report.page.width, height: report.page.height });
        drawPage(ctx, report, 0);
        expect(ctx.content()).not.toMatch(/-?\d+(\.\d+)? -?\d+(\.\d+)? -?\d+(\.\d+)? -?\d+(\.\d+)? 0 0 cm/);
    });

    it('turns a shape in Excel, in 60000ths of a degree', () => {
        const shape = boxShape({ w: 10, h: 10 });
        const xml = drawingXml([
            { col: 0, colOff: 0, row: 0, rowOff: 0, cx: 10, cy: 10, shape, rot: 90 },
            { col: 1, colOff: 0, row: 0, rowOff: 0, cx: 10, cy: 10, shape }
        ]);
        expect(xml).toContain('<a:xfrm rot="5400000">');
        expect(xml.match(/<a:xfrm>/g)).toHaveLength(1);
    });
});
