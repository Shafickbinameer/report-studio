import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PdfDocument } from '../src/engine/pdf-document.js';
import { EmbeddedFont, MAPPED } from '../src/engine/pdf-font.js';
import { TrueTypeFont, loadFont } from '../src/engine/truetype.js';
import { PdfContext } from '../src/render/pdf-context.js';
import { reportToVectorPDF } from '../src/render/pdf.js';
import { buildPages } from '../src/engine/index.js';
import { layout, text, band } from './helpers/layout.js';
import { buildFont, GLYPH } from './helpers/font.js';
import * as entry from '../src/index.js';

beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => { });
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});


const REGULAR = buildFont();
const BOLD = buildFont({ style: 'Bold', weight: 700 });
const FONTS = [{ family: 'Test Sans', data: REGULAR }];

const ascii = (bytes) => Array.from(bytes, b => String.fromCharCode(b)).join('');
const bytesOf = (str) => Uint8Array.from(str, ch => ch.charCodeAt(0));

async function inflate(bytes) {
    const stream = new DecompressionStream('deflate');
    const writer = stream.writable.getWriter();
    writer.write(bytes).catch(() => { });
    writer.close().catch(() => { });
    return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

/** every stream in a file, decompressed, with the dictionary in front of it */
async function streams(pdf) {
    const file = ascii(pdf);
    const found = [];

    for (const m of file.matchAll(/<<([^]*?)\/Length (\d+) >>\nstream\n/g)) {
        const begin = m.index + m[0].length;
        const raw = pdf.slice(begin, begin + Number(m[2]));
        found.push({ dict: m[1], data: /FlateDecode/.test(m[1]) ? ascii(await inflate(raw)) : ascii(raw) });
    }

    return found;
}

function context(options = {}) {
    const doc = new PdfDocument();
    const ctx = new PdfContext(doc, { width: 200, height: 100 }, { fonts: FONTS, ...options });
    return { doc, ctx };
}

async function save(doc, ctx) {
    doc.page(200, 100, ctx.content());
    const pdf = await doc.save();
    return { pdf, file: ascii(pdf), streams: await streams(pdf) };
}


describe('text in a handed-in font', () => {
    it('is written as the font\'s glyphs, the font embedded as Type 0 over CIDFontType2', async () => {
        const { doc, ctx } = context();

        ctx.font = 'normal normal 12px "Test Sans", sans-serif';
        ctx.fillText('AB', 10, 20);

        expect(ctx.content()).toContain('BT /E1 12 Tf 1 0 0 -1 10 20 Tm [<00020003>] TJ ET');

        const { file, streams: found } = await save(doc, ctx);

        expect(file.startsWith('%PDF-1.5')).toBe(true);
        expect(file).toContain('/Subtype /Type0');
        expect(file).toContain('/Encoding /Identity-H');
        expect(file).toContain('/Subtype /CIDFontType2');
        expect(file).toContain('/CIDToGIDMap /Identity');
        expect(file).toMatch(/\/BaseFont \/[A-Z]{6}\+TestSans-Regular/);
        expect(file).toContain('/DW 500 /W [2 [600 550]]');
        expect(file).toMatch(/\/FontFile2 \d+ 0 R/);
        expect(file).toMatch(/\/ToUnicode \d+ 0 R/);
        expect(file).toMatch(/\/Font << \/E1 \d+ 0 R >>/);
        expect(file).not.toContain('/Subtype /Image');

        const unicode = found.find(s => /begincmap/.test(s.data)).data;
        expect(unicode).toContain('<0002> <0041>');
        expect(unicode).toContain('<0003> <0042>');
    });

    it('embeds only the glyphs drawn, keeping their numbers', async () => {
        const { doc, ctx } = context();

        ctx.font = 'normal normal 12px "Test Sans"';
        ctx.fillText('ÁB', 0, 20);

        const { streams: found } = await save(doc, ctx);
        const file = found.find(s => /\/Length1 \d+/.test(s.dict));
        const program = bytesOf(file.data);

        expect(Number(file.dict.match(/\/Length1 (\d+)/)[1])).toBe(program.length);

        const font = new TrueTypeFont(program);
        expect(font.numGlyphs).toBe(new TrueTypeFont(REGULAR).numGlyphs);
        for (const g of [GLYPH.Aacute, GLYPH.A, GLYPH.acute, GLYPH.B]) expect(font.outline(g).length).toBeGreaterThan(0);
        for (const g of [GLYPH.Z, GLYPH.ka, GLYPH.rupee]) expect(font.outline(g)).toHaveLength(0);
    });

    it('is placed by its own width, so it lines up on its right or its centre', () => {
        const { ctx } = context();

        ctx.font = 'normal normal 10px "Test Sans"';
        ctx.textAlign = 'right';
        ctx.fillText('AB', 100, 20);
        ctx.textAlign = 'center';
        ctx.fillText('AB', 100, 40);

        /** A and B are 600 and 550 thousandths of an em: 11.5px at 10px */
        expect(ctx.content()).toContain('1 0 0 -1 88.5 20 Tm');
        expect(ctx.content()).toContain('1 0 0 -1 94.25 40 Tm');
    });

    it('stands in for what the built-in fonts lack, the rest of the line staying in them', () => {
        const { ctx } = context();

        ctx.font = 'normal normal 12px Helvetica';
        ctx.fillText('₹ 500', 10, 20);

        const ops = ctx.content();
        expect(ops).toContain('BT /F1 12 Tf ');
        expect(ops).toContain('/E1 12 Tf 1 0 0 -1 10 20 Tm [<0006>] TJ ET');

        /** the rupee is 560 thousandths of an em: 6.72px at 12px */
        expect(ops).toContain('1 0 0 -1 16.72 20 Tm ( 500) Tj');
        expect(ops).not.toContain('?');
        expect(console.warn).not.toHaveBeenCalled();
    });

    it('goes down the family stack a character at a time, as a browser does', () => {
        const { doc, ctx } = context();

        ctx.font = 'normal normal 12px Helvetica, "Test Sans"';
        ctx.fillText('AB', 0, 10);
        expect(ctx.content()).toContain('(AB) Tj');
        expect(doc.embedded.size).toBe(0);

        ctx.fillText('₹', 0, 20);
        expect(doc.embedded.size).toBe(1);
    });

    it('picks the face of the weight asked for', () => {
        const { doc, ctx } = context({
            fonts: [{ family: 'Test Sans', data: REGULAR }, { family: 'test sans', data: BOLD, weight: 'bold' }]
        });

        ctx.font = 'normal bold 12px "Test Sans"';
        ctx.fillText('A', 0, 10);
        ctx.font = 'normal normal 12px "Test Sans"';
        ctx.fillText('A', 0, 20);

        expect([...doc.embedded.keys()].map(font => font.postscriptName)).toEqual(['TestSans-Bold', 'TestSans-Regular']);
    });

    it('takes the weight from the font itself when the host does not say', () => {
        const { doc, ctx } = context({
            fonts: [{ family: 'Test Sans', data: BOLD }, { family: 'Test Sans', data: REGULAR }]
        });

        ctx.font = 'normal normal 12px "Test Sans"';
        ctx.fillText('A', 0, 10);
        expect([...doc.embedded.keys()][0].postscriptName).toBe('TestSans-Regular');
    });

    it('writes each glyph once a document in the font, however often it is drawn', async () => {
        const { doc, ctx } = context();

        ctx.font = 'normal normal 12px "Test Sans"';
        for (const y of [10, 20, 30]) ctx.fillText('AB', 0, y);

        const { file } = await save(doc, ctx);
        expect(file.match(/\/Subtype \/Type0/g)).toHaveLength(1);
        expect(file.match(/\/FontFile2/g)).toHaveLength(1);
    });
});


describe('scripts that need shaping', () => {
    const KSSI = 'ಕ್ಷಿ';    // ಕ್ಷಿ: a conjunct, and a vowel sign over it

    it('are left to the browser, or to "?" without one, when there is no shaper', () => {
        const { doc, ctx } = context();

        ctx.font = 'normal normal 12px "Test Sans"';
        ctx.fillText('ಕಿ', 0, 10);

        expect(ctx.content()).not.toContain('/E1');
        expect(ctx.content()).toContain('(??) Tj');
        expect(doc.embedded.size).toBe(0);
    });

    it('are written as the glyphs the shaper gives, moved where it says', async () => {
        const shaper = vi.fn(() => [
            { glyph: GLYPH['k.ssa'], cluster: 0, xAdvance: 900, xOffset: 0, yOffset: 0 },
            { glyph: GLYPH['i-sign'], cluster: 0, xAdvance: 0, xOffset: -150, yOffset: 40 }
        ]);
        const { doc, ctx } = context({ shaper });

        ctx.font = 'normal normal 10px "Test Sans"';
        ctx.fillText(KSSI, 0, 20);
        ctx.fillText(KSSI, 0, 40);

        /** shaped once a document, and handed the font with its bytes */
        expect(shaper).toHaveBeenCalledOnce();
        const [shapedText, font] = shaper.mock.calls[0];
        expect(shapedText).toBe(KSSI);
        expect(font).toBeInstanceOf(TrueTypeFont);
        expect(font.data).toBe(REGULAR);

        /**
         * the vowel sign 150 thousandths right of where the conjunct left the
         * pen and 0.4px up (40 units at 10px), the rise put back after; the
         * line copies as what was written
         */
        expect(ctx.content()).toContain(
            '/Span << /ActualText <FEFF0C950CCD0CB70CBF> >> BDC ' +
            'BT /E1 10 Tf 1 0 0 -1 0 20 Tm [<0009>] TJ 0.4 Ts [150 <0008>] TJ 0 Ts ET EMC'
        );

        const { streams: found } = await save(doc, ctx);
        const unicode = found.find(s => /begincmap/.test(s.data)).data;

        /** the vowel sign by the cmap, the conjunct as the rest of the cluster */
        expect(unicode).toContain('<0008> <0CBF>');
        expect(unicode).toContain('<0009> <0C950CCD0CB7>');
    });

    it('lets a pair of glyphs be kerned closer with a TJ number', () => {
        const shaper = () => [
            { glyph: GLYPH.A, cluster: 0, xAdvance: 540 },
            { glyph: GLYPH.B, cluster: 1, xAdvance: 550 }
        ];
        const { ctx } = context({ shaper });

        ctx.font = 'normal normal 10px "Test Sans"';
        ctx.textAlign = 'right';
        ctx.fillText('AB', 100, 20);

        /** 60 thousandths closer, and the line 0.6px shorter for it; the pair still reads back as itself */
        expect(ctx.content()).toContain('BT /E1 10 Tf 1 0 0 -1 89.1 20 Tm [<0002> 60 <0003>] TJ ET');
        expect(ctx.content()).not.toContain('ActualText');
    });

    it('takes harfbuzzjs\'s own glyph records as they are', () => {
        const shaper = () => [{ g: GLYPH['k.ssa'], cl: 0, ax: 900, ay: 0, dx: 0, dy: 0, flags: 0 }];
        const { ctx } = context({ shaper });

        ctx.font = 'normal normal 10px "Test Sans"';
        ctx.fillText('ಕ್ಷ', 0, 20);

        expect(ctx.content()).toContain('[<0009>] TJ');
    });

    it('falls back when the shaper gives nothing, or fails', () => {
        const declines = context({ shaper: () => null });
        declines.ctx.font = 'normal normal 12px "Test Sans"';
        declines.ctx.fillText('AB', 0, 10);
        declines.ctx.fillText(KSSI, 0, 20);

        expect(declines.ctx.content()).toContain('[<00020003>] TJ');
        expect(declines.ctx.content()).toContain('(????) Tj');

        const fails = context({ shaper: () => { throw new Error('no wasm'); } });
        fails.ctx.font = 'normal normal 12px "Test Sans"';
        fails.ctx.fillText('AB', 0, 10);

        expect(fails.ctx.content()).toContain('[<00020003>] TJ');
        expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/no wasm/));
    });
});


describe('what an embedded glyph reads as', () => {
    const font = new TrueTypeFont(buildFont());

    it('is a cluster drawn as that glyph alone, over anything less sure', () => {
        const embedded = new EmbeddedFont(font, 'E1');

        /** ka first seen heading a two-glyph syllable, by the cmap */
        embedded.record('ಕಿ', [{ glyph: GLYPH.ka, cluster: 0 }, { glyph: GLYPH['i-sign'], cluster: 0 }]);
        expect(embedded.used.get(GLYPH.ka)).toEqual({ text: 'ಕ', rank: MAPPED.cmap });

        /** a ligature first seen as part of a cluster, then alone: alone wins */
        embedded.record('xy', [{ glyph: GLYPH.Z, cluster: 0 }, { glyph: GLYPH.B, cluster: 0 }]);
        expect(embedded.textOf(GLYPH.Z)).toBe('xy');
        expect(embedded.textOf(GLYPH.B)).toBe('');
        expect(embedded.record('z', [{ glyph: GLYPH.Z, cluster: 0 }])).toBe(true);
        expect(embedded.textOf(GLYPH.Z)).toBe('z');

        /** and once a glyph reads as one cluster, another cluster drawn with it needs an ActualText */
        expect(embedded.record('q', [{ glyph: GLYPH.Z, cluster: 0 }])).toBe(false);
        expect(embedded.textOf(GLYPH.Z)).toBe('z');
    });

    it('needs an ActualText where the glyphs are out of the text\'s order', () => {
        const embedded = new EmbeddedFont(font, 'E1');
        expect(embedded.record('AB', [{ glyph: GLYPH.B, cluster: 1 }, { glyph: GLYPH.A, cluster: 0 }])).toBe(false);
        expect(embedded.record('AB', [{ glyph: GLYPH.A, cluster: 0 }, { glyph: GLYPH.B, cluster: 1 }])).toBe(true);
    });
});


describe('reportToVectorPDF with fonts', () => {
    function report(value, fontFamily = '"Test Sans", sans-serif') {
        const item = text('t', { value });
        item.style.fontFamily = fontFamily;
        return buildPages(layout({ bands: [band('detail', [item], { height: 40 })] }), {});
    }

    it('writes the text in the font, with no picture of it', async () => {
        const pdf = await reportToVectorPDF(report('AB 120'), { fonts: FONTS });
        const file = ascii(pdf);
        const page = (await streams(pdf)).find(s => /BT /.test(s.data)).data;

        expect(file).toContain('/Subtype /CIDFontType2');
        expect(file).toContain('/FontFile2');
        expect(file).not.toContain('/Subtype /Image');
        expect(page).toContain('[<000200030001000D000E000F>] TJ');
    });

    it('stands in for the rupee in a Helvetica line', async () => {
        const pdf = await reportToVectorPDF(report('₹ 120', 'Helvetica, Arial, sans-serif'), { fonts: FONTS });
        const page = (await streams(pdf)).find(s => /BT /.test(s.data)).data;

        expect(page).toContain('[<0006>] TJ');
        expect(page).toContain('( 120) Tj');
        expect(ascii(pdf)).not.toContain('/Subtype /Image');
    });

    it('passes the shaper on', async () => {
        const shaper = vi.fn(() => [{ glyph: GLYPH['k.ssa'], cluster: 0, xAdvance: 900 }]);
        const pdf = await reportToVectorPDF(report('ಕ್ಷ'), { fonts: FONTS, shaper });
        const page = (await streams(pdf)).find(s => /BT /.test(s.data)).data;

        expect(shaper).toHaveBeenCalled();
        expect(page).toContain('[<0009>] TJ');

        /** a conjunct drawn as one glyph reads back as itself: no ActualText needed */
        expect(page).not.toContain('/ActualText');
        const unicode = (await streams(pdf)).find(s => /begincmap/.test(s.data)).data;
        expect(unicode).toContain('<0009> <0C950CCD0CB7>');
    });

    it('takes a font already loaded', async () => {
        const pdf = await reportToVectorPDF(report('AB'), { fonts: [{ family: 'Test Sans', font: loadFont(REGULAR) }] });
        expect(ascii(pdf)).toContain('/FontFile2');
    });

    it('says so when a font cannot be read, before drawing anything', async () => {
        await expect(reportToVectorPDF(report('AB'), { fonts: [{ family: 'Test Sans', data: new Uint8Array(64) }] }))
            .rejects.toThrow(/not a TrueType/);
        await expect(reportToVectorPDF(report('AB'), { fonts: [{ family: 'Test Sans' }] }))
            .rejects.toThrow(TypeError);
    });

    it('writes no font a document does not use', async () => {
        const pdf = await reportToVectorPDF(report('AB', 'Helvetica'), { fonts: FONTS });
        expect(ascii(pdf)).not.toContain('/FontFile2');
        expect(ascii(pdf).startsWith('%PDF-1.4')).toBe(true);
    });

    it('is on the package entry', () => {
        expect(typeof entry.loadFont).toBe('function');
    });
});


describe('with a browser to draw what no font here can', () => {
    /** the context keeps one scratch canvas for the life of its module, so this loads a fresh copy with a canvas in place */
    async function browserContext(options = {}) {
        vi.resetModules();
        vi.stubGlobal('OffscreenCanvas', FakeCanvas);
        const { PdfContext: Context } = await import('../src/render/pdf-context.js');
        const { PdfDocument: Document } = await import('../src/engine/pdf-document.js');
        const doc = new Document();
        return { doc, ctx: new Context(doc, { width: 100, height: 100 }, { fonts: FONTS, ...options }) };
    }

    it('keeps a script that needs shaping a picture when there is no shaper, the rest of the line text', async () => {
        const { doc, ctx } = await browserContext();

        ctx.font = 'normal normal 12px "Test Sans"';
        ctx.fillText('AB ಕಿ', 0, 20);

        expect(ctx.content()).toContain('[<000200030001>] TJ');
        expect(ctx.content()).toMatch(/\/Im1 Do/);
        expect(doc.images).toHaveLength(1);
    });

    it('keeps a line in a web font it was not handed a picture', async () => {
        const { doc, ctx } = await browserContext();

        ctx.font = 'normal normal 12px "Some Web Font", "Test Sans"';
        ctx.fillText('AB', 0, 20);

        expect(ctx.content()).toMatch(/\/Im1 Do/);
        expect(doc.embedded.size).toBe(0);
    });
});


/** an OffscreenCanvas whose drawing leaves a little ink, enough to be a picture */
class FakeCanvas {
    constructor(width, height) {
        this.width = width;
        this.height = height;
    }

    getContext() {
        const canvas = this;
        return {
            canvas,
            font: '12px sans-serif',
            fillStyle: '#000000',
            measureText: (str) => ({
                width: String(str).length * 6,
                fontBoundingBoxAscent: 11, fontBoundingBoxDescent: 3,
                actualBoundingBoxLeft: 0, actualBoundingBoxRight: String(str).length * 6,
                actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 2
            }),
            getImageData: (x, y, w, h) => {
                const data = new Uint8ClampedArray(w * h * 4);
                for (let p = 0; p < data.length; p += 8) data[p + 3] = 200;
                return { data };
            },
            setTransform() { }, clearRect() { }, fillRect() { }, fillText() { }, drawImage() { }
        };
    }
}
