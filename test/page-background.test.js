/**
 * `page.background`: one picture across the whole sheet, margins too, drawn
 * under everything else on every page - by the canvas (and so the PDF), and
 * by the HTML.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { validateLayout } from '../src/engine/validate.js';
import { drawPage, pageImageSources } from '../src/render/canvas.js';
import { render } from '../src/render/render.js';
import { pageBackground } from '../src/render/items.js';
import { layout, band, text, runWithoutGroup } from './helpers/layout.js';

beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => { });
    vi.spyOn(console, 'warn').mockImplementation(() => { });
});
afterEach(() => vi.restoreAllMocks());


const SRC = 'data:image/png;base64,AAAA';

const withBackground = (background) => {
    const json = layout({ bands: [band('reportHeader', [text('t', { value: 'Hello' })], { height: 40 })] });
    json.page.background = background;
    return json;
};

/** a canvas context that logs what is drawn, in order, with its opacity */
function recorder() {
    const log = [];
    let alpha = 1;
    const stack = [];
    const ctx = {
        log,
        save() { stack.push(alpha); },
        restore() { alpha = stack.pop() ?? alpha; },
        setTransform() { },
        beginPath() { },
        rect() { },
        clip() { },
        fill() { },
        stroke() { },
        moveTo() { },
        lineTo() { },
        closePath() { },
        fillRect() { },
        setLineDash() { },
        fillText(text) { log.push({ op: 'text', text }); },
        drawImage(img, x, y, w, h) { log.push({ op: 'image', rect: [x, y, w, h], alpha }); },
        measureText(t) { return { width: String(t).length * 6 }; },
        textBaseline: 'alphabetic', fillStyle: '#000', strokeStyle: '#000', font: '', lineWidth: 1, textAlign: 'start'
    };
    Object.defineProperty(ctx, 'globalAlpha', { get: () => alpha, set: (v) => { alpha = v; } });
    return ctx;
}


describe('page.background is a layout the engine accepts', () => {
    it('validates with a picture, a fit and an opacity, or none at all', () => {
        expect(validateLayout(withBackground({ src: SRC }))).toEqual([]);
        expect(validateLayout(withBackground({ src: SRC, fit: 'contain', opacity: 0.3 }))).toEqual([]);
        expect(validateLayout(withBackground(null))).toEqual([]);
    });

    it('names what is wrong', () => {
        expect(validateLayout(withBackground('a.png'))[0]).toMatch(/page.background must be an object/);
        expect(validateLayout(withBackground({ src: '' }))[0]).toMatch(/background.src/);
        expect(validateLayout(withBackground({ src: SRC, fit: 'tile' }))[0]).toMatch(/fit "tile"/);
        expect(validateLayout(withBackground({ src: SRC, opacity: 2 }))[0]).toMatch(/opacity must be a number from 0/);
    });
});


describe('page.background on the canvas', () => {
    const picture = { naturalWidth: 100, naturalHeight: 100 };

    it('covers the whole sheet, margins too, before anything else is drawn', () => {
        const ctx = recorder();
        const report = runWithoutGroup(withBackground({ src: SRC, opacity: 0.25 }), {});
        drawPage(ctx, report, 0, { images: new Map([[SRC, picture]]) });

        expect(ctx.log[0].op).toBe('image');
        /** a square picture covering an A4 sheet: as tall as the sheet, centred across */
        expect(ctx.log[0].rect).toEqual([(794 - 1123) / 2, 0, 1123, 1123]);
        expect(ctx.log[0].alpha).toBe(0.25);
        expect(ctx.log.some(l => l.op === 'text' && l.text === 'Hello')).toBe(true);
        expect(ctx.globalAlpha).toBe(1);
    });

    it('is a picture the page asks to have loaded', () => {
        const report = runWithoutGroup(withBackground({ src: SRC }), {});
        expect([...pageImageSources(report.pages[0], report.page)]).toEqual([SRC]);
        /** without the page block, as before */
        expect([...pageImageSources(report.pages[0])]).toEqual([]);
    });

    it('draws nothing for an unsafe address', () => {
        expect(pageBackground({ width: 10, height: 10, background: { src: 'javascript:alert(1)' } })).toBeNull();
        expect(pageBackground({ width: 10, height: 10 })).toBeNull();
    });
});


describe('page.background in the HTML', () => {
    it('comes first in the page, filling it, faded', () => {
        const html = render(runWithoutGroup(withBackground({ src: SRC, opacity: 0.5 }), {}));
        const at = html.indexOf('class="page-background"');
        expect(at).toBeGreaterThan(-1);
        expect(at).toBeLessThan(html.indexOf('class="band"'));
        expect(html).toContain('object-fit:cover;opacity:0.5');
    });

    it('is left out when there is none', () => {
        expect(render(runWithoutGroup(withBackground(undefined), {}))).not.toContain('page-background');
    });
});


describe('page.background with a box of its own', () => {
    const picture = { naturalWidth: 100, naturalHeight: 100 };

    it('validates a whole box, and names a part-box or a bad size', () => {
        expect(validateLayout(withBackground({ src: SRC, x: -20, y: 40, w: 300, h: 200 }))).toEqual([]);
        expect(validateLayout(withBackground({ src: SRC, x: 0, y: 0, w: 100 }))[0]).toMatch(/needs all of x, y, w and h/);
        expect(validateLayout(withBackground({ src: SRC, x: 0, y: 0, w: 0, h: 10 }))[0]).toMatch(/background.w must be more than 0/);
        expect(validateLayout(withBackground({ src: SRC, x: '5', y: 0, w: 10, h: 10 }))[0]).toMatch(/background.x must be a number/);
    });

    it('fills its box instead of the sheet', () => {
        expect(pageBackground({ width: 794, height: 1123, background: { src: SRC, fit: 'contain', x: 10, y: 20, w: 300, h: 150 } }))
            .toMatchObject({ x: 10, y: 20, w: 300, h: 150, fit: 'contain' });
        /** a part-box is no box: the sheet is filled, as before */
        expect(pageBackground({ width: 794, height: 1123, background: { src: SRC, x: 10, y: 20 } }))
            .toMatchObject({ x: 0, y: 0, w: 794, h: 1123 });
    });

    it('is drawn in its box on the canvas', () => {
        const ctx = recorder();
        const report = runWithoutGroup(withBackground({ src: SRC, fit: 'fill', x: 50, y: 60, w: 200, h: 100 }), {});
        drawPage(ctx, report, 0, { images: new Map([[SRC, picture]]) });
        expect(ctx.log[0]).toMatchObject({ op: 'image', rect: [50, 60, 200, 100] });
    });

    it('is placed in its box in the HTML, inside a frame that hides what passes the sheet', () => {
        const html = render(runWithoutGroup(withBackground({ src: SRC, x: -10, y: 20, w: 300, h: 150 }), {}));
        expect(html).toContain('class="page-background-frame" style="position:absolute;inset:0;overflow:hidden');
        expect(html).toContain('left:-10px;top:20px;width:300px;height:150px');
    });
});
