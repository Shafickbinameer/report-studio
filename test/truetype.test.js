import { describe, it, expect } from 'vitest';
import { loadFont, TrueTypeFont, simpleShape, needsShaping } from '../src/engine/truetype.js';
import { buildFont, buildCollection, GLYPHS, GLYPH } from './helpers/font.js';


/** the sum of a file's 32-bit words, as a font's checksums are */
function checksum(bytes, start = 0, length = bytes.length) {
    let sum = 0;
    for (let i = start; i < start + length; i += 4) {
        sum = (sum + (((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0)) >>> 0;
    }
    return sum;
}


describe('reading a TrueType font', () => {
    const font = new TrueTypeFont(buildFont());

    it('reads its names, em and metrics', () => {
        expect(font.family).toBe('Test Sans');
        expect(font.postscriptName).toBe('TestSans-Regular');
        expect(font.unitsPerEm).toBe(1000);
        expect(font.numGlyphs).toBe(GLYPHS.length);
        expect(font.bbox).toEqual([-300, -200, 1000, 900]);
        expect(font.ascent).toBe(900);
        expect(font.descent).toBe(-250);
        expect(font.typoAscent).toBe(800);
        expect(font.capHeight).toBe(700);
        expect(font.weight).toBe(400);
        expect(font.italicAngle).toBe(0);
        expect(font.fixedPitch).toBe(false);
    });

    it('finds the glyph for a character, through a delta or a glyph array', () => {
        expect(font.glyphFor(0x41)).toBe(GLYPH.A);
        expect(font.glyphFor(0x42)).toBe(GLYPH.B);
        expect(font.glyphFor(0x20b9)).toBe(GLYPH.rupee);
        expect(font.glyphFor(0x0c95)).toBe(GLYPH.ka);

        /** 0, 1, 2 are one segment whose glyphs do not run on: the glyph array */
        expect(font.glyphFor(0x30)).toBe(GLYPH.zero);
        expect(font.glyphFor(0x31)).toBe(GLYPH.one);
        expect(font.glyphFor(0x32)).toBe(GLYPH.two);

        expect(font.glyphFor(0x43)).toBe(0);
        expect(font.glyphFor(0xffff)).toBe(0);
        expect(font.glyphFor(0x1f600)).toBe(0);
    });

    it('reads the full-Unicode cmap where there is one', () => {
        const wide = new TrueTypeFont(buildFont({ cmap: 12 }));

        expect(wide.glyphFor(0x1f600)).toBe(GLYPH.grin);
        expect(wide.glyphFor(0x41)).toBe(GLYPH.A);
        expect(wide.glyphFor(0x1f601)).toBe(0);
        expect(wide.covers('A😀')).toBe(true);
    });

    it('gives each glyph its advance, those past the last metric sharing its one', () => {
        expect(font.advance(GLYPH.A)).toBe(600);
        expect(font.advance(GLYPH.space)).toBe(250);
        expect(font.advance(GLYPH['i-sign'])).toBe(0);

        const shared = new TrueTypeFont(buildFont({ hMetrics: 3 }));
        expect(shared.advance(GLYPH.space)).toBe(250);
        expect(shared.advance(GLYPH.ka)).toBe(600);
        expect(shared.advance(GLYPH.zero)).toBe(600);
    });

    it('reads a long loca as well as a short one', () => {
        const long = new TrueTypeFont(buildFont({ longLoca: true }));
        expect(Array.from(long.outline(GLYPH.ka))).toEqual(Array.from(font.outline(GLYPH.ka)));
        expect(font.outline(GLYPH.space)).toHaveLength(0);
    });

    it('says whether it has a text\'s characters, the invisible ones aside', () => {
        expect(font.covers('AB 12')).toBe(true);
        expect(font.covers('ABC')).toBe(false);
        expect(font.covers('A‍B')).toBe(true);
    });

    it('finds the parts of a composite glyph, all the way down', () => {
        expect(font.components(GLYPH.Aacute)).toEqual([GLYPH.A, GLYPH.acute]);
        expect(font.components(GLYPH.A)).toEqual([]);
        expect([...font.closure([GLYPH['Aacute.alt']])].sort((a, b) => a - b))
            .toEqual([0, GLYPH.A, GLYPH.acute, GLYPH.Aacute, GLYPH['Aacute.alt']]);
    });

    it('reads a font out of a collection', () => {
        const ttc = buildCollection();

        expect(new TrueTypeFont(ttc).postscriptName).toBe('TestSans-Regular');
        const bold = new TrueTypeFont(ttc, { index: 1 });
        expect(bold.postscriptName).toBe('TestSans-Bold');
        expect(bold.weight).toBe(700);
        expect(bold.glyphFor(0x41)).toBe(GLYPH.A);
        expect(() => new TrueTypeFont(ttc, { index: 2 })).toThrow(RangeError);
    });

    it('parses the same bytes once', () => {
        const bytes = buildFont();
        expect(loadFont(bytes)).toBe(loadFont(bytes));
        expect(loadFont(bytes.buffer)).not.toBe(loadFont(bytes));
        expect(loadFont(bytes)).toBeInstanceOf(TrueTypeFont);
    });

    it('refuses what it cannot embed, saying why', () => {
        const cff = buildFont();
        new DataView(cff.buffer).setUint32(0, 0x4f54544f);
        expect(() => new TrueTypeFont(cff)).toThrow(/CFF/);

        const woff = Uint8Array.from([0x77, 0x4f, 0x46, 0x46, 0, 0, 0, 0, 0, 0, 0, 0]);
        expect(() => new TrueTypeFont(woff)).toThrow(/WOFF/);

        expect(() => new TrueTypeFont(new Uint8Array(40))).toThrow(/not a TrueType/);
        expect(() => new TrueTypeFont('font.ttf')).toThrow(TypeError);
    });
});


describe('cutting a font down to the glyphs used', () => {
    const font = new TrueTypeFont(buildFont());
    const bytes = font.subset([GLYPH.B, GLYPH['Aacute.alt']]);
    const cut = new TrueTypeFont(bytes);

    it('keeps the glyph numbering, with the glyphs used and their parts', () => {
        expect(cut.numGlyphs).toBe(font.numGlyphs);

        /** each outline as it was, padded to a four-byte boundary */
        for (const g of [0, GLYPH.B, GLYPH['Aacute.alt'], GLYPH.Aacute, GLYPH.A, GLYPH.acute]) {
            const was = font.outline(g);
            expect(cut.outline(g)).toHaveLength((was.length + 3) & ~3);
            expect(Array.from(cut.outline(g).subarray(0, was.length))).toEqual(Array.from(was));
            expect(cut.advance(g)).toBe(font.advance(g));
        }
    });

    it('empties every other glyph', () => {
        for (const g of [GLYPH.Z, GLYPH.ka, GLYPH.rupee, GLYPH.grin]) {
            expect(font.outline(g).length).toBeGreaterThan(0);
            expect(cut.outline(g)).toHaveLength(0);
        }
        expect(bytes.length).toBeLessThan(buildFont().length);
    });

    it('keeps only the tables a PDF reader draws with, and a long loca', () => {
        expect([...cut.tables.keys()].sort()).toEqual(['glyf', 'head', 'hhea', 'hmtx', 'loca', 'maxp']);
        expect(cut.indexToLocFormat).toBe(1);
        expect(cut.glyphFor(0x41)).toBe(0);
    });

    it('is a well-formed file: every table and the whole of it checksummed', () => {
        const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const count = v.getUint16(4);

        for (let i = 0; i < count; i++) {
            const entry = 12 + i * 16;
            const tag = String.fromCharCode(...bytes.subarray(entry, entry + 4));
            const offset = v.getUint32(entry + 8);
            const length = v.getUint32(entry + 12);

            expect(offset % 4).toBe(0);
            if (tag !== 'head') expect(v.getUint32(entry + 4)).toBe(checksum(bytes, offset, (length + 3) & ~3));
        }

        expect(bytes.length % 4).toBe(0);
        expect(checksum(bytes)).toBe(0xb1b0afba);
    });
});


describe('shaping without a shaper', () => {
    const font = new TrueTypeFont(buildFont());

    it('is a glyph a character, at the font\'s advances, clusters by UTF-16 index', () => {
        expect(simpleShape('AB 1', font)).toEqual([
            { glyph: GLYPH.A, cluster: 0, xAdvance: 600, xOffset: 0, yOffset: 0 },
            { glyph: GLYPH.B, cluster: 1, xAdvance: 550, xOffset: 0, yOffset: 0 },
            { glyph: GLYPH.space, cluster: 2, xAdvance: 250, xOffset: 0, yOffset: 0 },
            { glyph: GLYPH.one, cluster: 3, xAdvance: 556, xOffset: 0, yOffset: 0 }
        ]);
    });

    it('takes a letter and its accent as the composed letter the font has', () => {
        expect(simpleShape('ÁB', font).map(g => [g.glyph, g.cluster])).toEqual([[GLYPH.Aacute, 0], [GLYPH.B, 2]]);
    });

    it('draws nothing for a joiner, and counts a character past U+FFFF as two', () => {
        const wide = new TrueTypeFont(buildFont({ cmap: 12 }));
        expect(simpleShape('A‍😀B', wide).map(g => [g.glyph, g.cluster]))
            .toEqual([[GLYPH.A, 0], [GLYPH.grin, 2], [GLYPH.B, 4]]);
    });

    it('knows the scripts it cannot do', () => {
        expect(needsShaping('Total ₹ 1,250 Ωμέγα Привет')).toBe(false);
        expect(needsShaping('ಕನ್ನಡ')).toBe(true);
        expect(needsShaping('சென்னை')).toBe(true);
        expect(needsShaping('മലയാളം')).toBe(true);
        expect(needsShaping('हिन्दी')).toBe(true);
        expect(needsShaping('مرحبا')).toBe(true);
        expect(needsShaping('ไทย')).toBe(true);
    });
});
