/**
 * @vitest-environment jsdom
 *
 * Issue #10: an image column - a picture per row from a field - and a loader
 * hook for pictures behind a login.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildPages } from '../src/engine/index.js';
import { validateLayout } from '../src/engine/validate.js';
import { render } from '../src/render/render.js';
import { drawPage, pageImageSources } from '../src/render/canvas.js';
import { createViewer } from '../src/preview/viewer.js';
import { layout, table, band } from './helpers/layout.js';

beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => { });
    vi.spyOn(console, 'warn').mockImplementation(() => { });
});
afterEach(() => vi.restoreAllMocks());


const products = () => {
    const t = table({ id: 'tbl', rowHeight: 48 });
    t.columns = [
        { field: 'photo', label: 'Photo', width: 100, type: 'image', fit: 'cover' },
        { field: 'name', label: 'Item', width: 614 }
    ];
    return layout({ bands: [band('detail', [t])] });
};

const PHOTO = 'https://example.com/a-very-long-path/that-would-wrap-over-several-lines-as-text/photo-of-the-product.png';

const data = () => ({
    items: [
        { photo: PHOTO, name: 'Pen' },
        { photo: 'javascript:alert(1)', name: 'Bad' },
        { photo: '', name: 'None' }
    ]
});


describe('an image column', () => {
    it('keeps its rows at the declared height: an address is not text to wrap', () => {
        const tbl = buildPages(products(), data()).pages[0].bands.find(b => b.type === 'detail').items[0];
        expect(tbl.rowHeights).toEqual([48, 48, 48]);
    });

    it('draws a picture in the HTML, refusing what an image item refuses', () => {
        const html = render(buildPages(products(), data()));
        expect(html).toContain(`<img src="${PHOTO}"`);
        expect(html).toContain('object-fit:cover');
        expect(html).not.toContain('javascript:');
        expect(html).not.toContain(`>${PHOTO}<`);
    });

    it('is loaded before a canvas page is drawn, and drawn inside its cell', () => {
        const report = buildPages(products(), data());
        expect([...pageImageSources(report.pages[0])]).toEqual([PHOTO]);

        const drawn = [];
        const ctx = {
            save() { }, restore() { }, beginPath() { }, rect() { }, clip() { }, fill() { }, stroke() { },
            moveTo() { }, lineTo() { }, arcTo() { }, closePath() { }, fillRect() { }, setLineDash() { },
            setTransform() { }, fillText(t) { drawn.push(['text', t]); },
            drawImage(img, x, y, w, h) { drawn.push(['image', img, x, y, w, h]); },
            measureText: (t) => ({ width: String(t).length * 6 })
        };
        const picture = { naturalWidth: 10, naturalHeight: 10 };
        drawPage(ctx, report, 0, { images: new Map([[PHOTO, picture]]) });

        expect(drawn.filter(d => d[0] === 'image')).toHaveLength(1);
        expect(drawn.some(d => d[0] === 'text' && String(d[1]).includes('example.com'))).toBe(false);
    });

    it('is validated', () => {
        expect(validateLayout(products())).toEqual([]);
        const l = products();
        l.bands[0].items[0].columns[0].type = 'video';
        l.bands[0].items[0].columns[0].fit = 'stretch';
        expect(validateLayout(l)).toEqual([
            'bands[0].items[0].columns[0].type "video" is not one of: text, image',
            'bands[0].items[0].columns[0].fit "stretch" is not one of: contain, cover, fill'
        ]);
    });
});


describe('the viewer loads pictures through the host', () => {
    it('points each picture at what loadImage gave, once per address', async () => {
        document.body.innerHTML = '<div id="report"></div>';
        const loadImage = vi.fn(async () => 'blob:loaded');

        const viewer = createViewer({
            mount: '#report',
            paginated: buildPages(products(), data()),
            loadImage
        });

        await vi.waitFor(() => {
            expect(document.querySelector('.page img').getAttribute('src')).toBe('blob:loaded');
        });
        expect(loadImage).toHaveBeenCalledTimes(1);
        expect(loadImage).toHaveBeenCalledWith(PHOTO);

        viewer.destroy();
    });
});
