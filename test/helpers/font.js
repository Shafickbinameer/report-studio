/**
 * A small but real TrueType font, written here so the font tests need no font
 * file: each glyph a rectangle (or a composite of others), a cmap, names and
 * metrics - the tables truetype.js reads, laid out as the format says.
 */

/**
 * The fixture's glyphs. Glyph numbers are the index; `unicode` is what the
 * cmap maps to them; `components` makes a composite glyph.
 */
export const GLYPHS = [
    { name: '.notdef', advance: 500, box: [50, 0, 450, 700] },
    { name: 'space', unicode: 0x20, advance: 250 },
    { name: 'A', unicode: 0x41, advance: 600, box: [0, 0, 600, 700] },
    { name: 'B', unicode: 0x42, advance: 550, box: [50, 0, 500, 700] },
    { name: 'acute', unicode: 0x301, advance: 0, box: [-300, 720, -150, 800] },
    { name: 'Aacute', unicode: 0xc1, advance: 600, components: [{ glyph: 2 }, { glyph: 4, dx: 450, dy: 0 }] },
    { name: 'rupee', unicode: 0x20b9, advance: 560, box: [40, 0, 520, 700] },
    { name: 'ka', unicode: 0x0c95, advance: 700, box: [30, -10, 670, 600] },
    { name: 'i-sign', unicode: 0x0cbf, advance: 0, box: [-200, 600, -20, 760] },
    { name: 'k.ssa', advance: 900, box: [30, -200, 870, 600] },
    { name: 'Z', unicode: 0x5a, advance: 600, box: [20, 0, 580, 700] },
    { name: 'Aacute.alt', unicode: 0x100, advance: 600, components: [{ glyph: 5 }] },
    { name: 'grin', unicode: 0x1f600, advance: 1000, box: [0, -100, 1000, 900] },
    { name: 'one', unicode: 0x31, advance: 556, box: [100, 0, 400, 700] },
    { name: 'two', unicode: 0x32, advance: 556, box: [60, 0, 500, 700] },
    /** 0 comes before 1 and 2 in the cmap but after them in the glyphs, so format 4 needs a glyph array for them */
    { name: 'zero', unicode: 0x30, advance: 556, box: [40, 0, 520, 700] },
    { name: 'virama', unicode: 0x0ccd, advance: 0, box: [-250, -150, -50, 0] },
    { name: 'ssa', unicode: 0x0cb7, advance: 650, box: [30, -10, 620, 600] }
];

export const GLYPH = Object.fromEntries(GLYPHS.map((g, i) => [g.name, i]));


/**
 * @param {object} [options]
 * @param {string} [options.family]
 * @param {string} [options.style] the subfamily, 'Regular' or 'Bold'
 * @param {number} [options.weight] OS/2 usWeightClass
 * @param {4|12} [options.cmap] which cmap subtable; 12 also maps past U+FFFF
 * @param {boolean} [options.longLoca]
 * @param {number} [options.hMetrics] how many glyphs have their own advance;
 *   those after share the last one's
 * @returns {Uint8Array}
 */
export function buildFont({
    family = 'Test Sans', style = 'Regular', weight = 400, cmap = 4, longLoca = false, hMetrics = GLYPHS.length,
    glyphs = GLYPHS
} = {}) {
    const outlines = glyphs.map(glyphData);
    const locaOffsets = [];
    let at = 0;
    for (const o of outlines) {
        locaOffsets.push(at);
        at += o.length;
    }
    locaOffsets.push(at);

    const tables = {
        head: head(longLoca),
        hhea: hhea(hMetrics),
        maxp: maxp(glyphs.length),
        hmtx: hmtx(glyphs, hMetrics),
        loca: loca(locaOffsets, longLoca),
        glyf: concat(outlines),
        cmap: cmap === 12 ? cmap12(glyphs) : cmap4(glyphs),
        name: nameTable(family, style),
        'OS/2': os2(weight),
        post: post()
    };

    return sfnt(tables);
}


/** the same font as a TrueType collection of two: this font, then a bold one */
export function buildCollection() {
    const one = buildFont();
    const two = buildFont({ family: 'Test Sans', style: 'Bold', weight: 700 });

    /** a collection header, then each font's tables moved past it with their offsets made absolute */
    const header = 12 + 2 * 4;
    const out = new Uint8Array(header + one.length + two.length);
    const v = new DataView(out.buffer);

    v.setUint32(0, 0x74746366);
    v.setUint32(4, 0x00010000);
    v.setUint32(8, 2);
    v.setUint32(12, header);
    v.setUint32(16, header + one.length);

    [one, two].forEach((font, i) => {
        const base = i === 0 ? header : header + one.length;
        out.set(font, base);
        const count = v.getUint16(base + 4);
        for (let t = 0; t < count; t++) {
            const entry = base + 12 + t * 16 + 8;
            v.setUint32(entry, v.getUint32(entry) + base);
        }
    });

    return out;
}


/* ----------------------------------------------------------------- tables */

function glyphData(glyph) {
    if (glyph.components) {
        const b = new Bytes();
        b.i16(-1);
        b.i16(0); b.i16(0); b.i16(600); b.i16(800);
        glyph.components.forEach((c, i) => {
            const more = i < glyph.components.length - 1 ? 0x20 : 0;
            b.u16(0x0001 | 0x0002 | more);
            b.u16(c.glyph);
            b.i16(c.dx ?? 0);
            b.i16(c.dy ?? 0);
        });
        return b.done();
    }

    if (!glyph.box) return new Uint8Array(0);

    const [x0, y0, x1, y1] = glyph.box;
    const points = [[x0, y0], [x0, y1], [x1, y1], [x1, y0]];
    const b = new Bytes();

    b.i16(1);
    b.i16(x0); b.i16(y0); b.i16(x1); b.i16(y1);
    b.u16(3);
    b.u16(0);
    for (let i = 0; i < 4; i++) b.u8(0x01);

    let x = 0, y = 0;
    for (const [px] of points) { b.i16(px - x); x = px; }
    for (const [, py] of points) { b.i16(py - y); y = py; }

    return b.done();
}

function head(longLoca) {
    const b = new Bytes();
    b.u32(0x00010000); b.u32(0x00010000); b.u32(0); b.u32(0x5f0f3cf5);
    b.u16(0x000b); b.u16(1000);
    b.u32(0); b.u32(0); b.u32(0); b.u32(0);
    b.i16(-300); b.i16(-200); b.i16(1000); b.i16(900);
    b.u16(0); b.u16(8); b.i16(2); b.i16(longLoca ? 1 : 0); b.i16(0);
    return b.done();
}

function hhea(hMetrics) {
    const b = new Bytes();
    b.u32(0x00010000);
    b.i16(900); b.i16(-250); b.i16(0);
    b.u16(1000); b.i16(-300); b.i16(0); b.i16(1000);
    b.i16(1); b.i16(0); b.i16(0);
    b.i16(0); b.i16(0); b.i16(0); b.i16(0);
    b.i16(0); b.u16(hMetrics);
    return b.done();
}

function maxp(count) {
    const b = new Bytes();
    b.u32(0x00010000); b.u16(count);
    for (let i = 0; i < 13; i++) b.u16(i === 0 ? 64 : 0);
    return b.done();
}

function hmtx(glyphs, hMetrics) {
    const b = new Bytes();
    glyphs.forEach((g, i) => {
        if (i < hMetrics) b.u16(g.advance);
        b.i16(g.box?.[0] ?? 0);
    });
    return b.done();
}

function loca(offsets, long) {
    const b = new Bytes();
    for (const o of offsets) long ? b.u32(o) : b.u16(o / 2);
    return b.done();
}

/** format 4: a segment per run of consecutive code points, by delta where the glyphs run on too, else by glyph array */
function cmap4(glyphs) {
    const pairs = glyphs.map((g, i) => [g.unicode, i]).filter(([u]) => u !== undefined && u <= 0xffff).sort((a, b) => a[0] - b[0]);

    const segments = [];
    for (const [code, glyph] of pairs) {
        const last = segments.at(-1);
        if (last && code === last.end + 1) {
            last.end = code;
            last.glyphs.push(glyph);
        } else {
            segments.push({ start: code, end: code, glyphs: [glyph] });
        }
    }
    segments.push({ start: 0xffff, end: 0xffff, glyphs: [0], terminal: true });

    const count = segments.length;
    const array = [];
    const rangeOffsets = segments.map((s, i) => {
        const consecutive = s.glyphs.every((g, k) => g === s.glyphs[0] + k);
        if (s.terminal || consecutive) return 0;
        const offset = (count - i) * 2 + array.length * 2;
        array.push(...s.glyphs);
        return offset;
    });

    const b = new Bytes();
    const length = 16 + count * 8 + array.length * 2;
    b.u16(4); b.u16(length); b.u16(0);
    const power = 2 ** Math.floor(Math.log2(count));
    b.u16(count * 2); b.u16(power * 2); b.u16(Math.log2(power)); b.u16(count * 2 - power * 2);
    for (const s of segments) b.u16(s.end);
    b.u16(0);
    for (const s of segments) b.u16(s.start);
    segments.forEach((s, i) => b.u16(s.terminal ? 1 : rangeOffsets[i] ? 0 : (s.glyphs[0] - s.start) & 0xffff));
    for (const r of rangeOffsets) b.u16(r);
    for (const g of array) b.u16(g);

    return wrapCmap(3, 1, b.done());
}

function cmap12(glyphs) {
    const pairs = glyphs.map((g, i) => [g.unicode, i]).filter(([u]) => u !== undefined).sort((a, b) => a[0] - b[0]);

    const b = new Bytes();
    b.u16(12); b.u16(0); b.u32(16 + pairs.length * 12); b.u32(0); b.u32(pairs.length);
    for (const [code, glyph] of pairs) { b.u32(code); b.u32(code); b.u32(glyph); }

    return wrapCmap(3, 10, b.done());
}

function wrapCmap(platform, encoding, subtable) {
    const b = new Bytes();
    b.u16(0); b.u16(1);
    b.u16(platform); b.u16(encoding); b.u32(12);
    return concat([b.done(), subtable]);
}

function nameTable(family, style) {
    const records = [[1, family], [2, style], [4, `${family} ${style}`], [6, `${family.replace(/ /g, '')}-${style}`]];
    const strings = records.map(([, s]) => {
        const b = new Bytes();
        for (const ch of s) b.u16(ch.charCodeAt(0));
        return b.done();
    });

    const b = new Bytes();
    b.u16(0); b.u16(records.length); b.u16(6 + records.length * 12);
    let offset = 0;
    records.forEach(([id], i) => {
        b.u16(3); b.u16(1); b.u16(0x409); b.u16(id); b.u16(strings[i].length); b.u16(offset);
        offset += strings[i].length;
    });

    return concat([b.done(), ...strings]);
}

function os2(weight) {
    const b = new Bytes();
    b.u16(4); b.i16(550); b.u16(weight); b.u16(5); b.u16(0);
    for (let i = 0; i < 11; i++) b.i16(0);          // subscript .. strikeout, family class
    for (let i = 0; i < 10; i++) b.u8(0);           // panose
    for (let i = 0; i < 4; i++) b.u32(0);           // unicode ranges
    b.u32(0x54455354);                               // vendor
    b.u16(weight >= 700 ? 0x20 : 0x40); b.u16(0x20); b.u16(0x20b9);
    b.i16(800); b.i16(-200); b.i16(0);             // typo ascender, descender, line gap
    b.u16(900); b.u16(250);
    b.u32(1); b.u32(0);
    b.i16(500); b.i16(700); b.u16(0); b.u16(0x20); b.u16(2);
    return b.done();
}

function post() {
    const b = new Bytes();
    b.u32(0x00030000); b.u32(0); b.i16(-100); b.i16(50); b.u32(0);
    b.u32(0); b.u32(0); b.u32(0); b.u32(0);
    return b.done();
}


/* --------------------------------------------------------------- the file */

function sfnt(tables) {
    const tags = Object.keys(tables).sort();
    const count = tags.length;
    const pad = (n) => (n + 3) & ~3;

    let size = 12 + count * 16;
    for (const tag of tags) size += pad(tables[tag].length);

    const out = new Uint8Array(size);
    const v = new DataView(out.buffer);
    const power = 2 ** Math.floor(Math.log2(count));

    v.setUint32(0, 0x00010000);
    v.setUint16(4, count);
    v.setUint16(6, power * 16);
    v.setUint16(8, Math.log2(power));
    v.setUint16(10, count * 16 - power * 16);

    let at = 12 + count * 16;
    tags.forEach((tag, i) => {
        const entry = 12 + i * 16;
        for (let k = 0; k < 4; k++) v.setUint8(entry + k, tag.charCodeAt(k));
        out.set(tables[tag], at);
        v.setUint32(entry + 4, 0);
        v.setUint32(entry + 8, at);
        v.setUint32(entry + 12, tables[tag].length);
        at += pad(tables[tag].length);
    });

    return out;
}


class Bytes {
    constructor() { this.list = []; }
    u8(n) { this.list.push(n & 0xff); }
    u16(n) { this.list.push((n >> 8) & 0xff, n & 0xff); }
    i16(n) { this.u16(n & 0xffff); }
    u32(n) { this.list.push((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff); }
    done() { return Uint8Array.from(this.list); }
}

function concat(parts) {
    const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let at = 0;
    for (const p of parts) {
        out.set(p, at);
        at += p.length;
    }
    return out;
}
