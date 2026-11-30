/**
 * truetype.js reads a TrueType font file, enough to set text in it inside a
 * PDF, and cuts it down to the glyphs a document used.
 *
 * The vector PDF sets Latin in the reader's own Helvetica, Times or Courier,
 * which it can name and not embed. Anything those lack - a rupee sign, a
 * Kannada or Tamil word - needs a font of its own inside the file, and that is
 * this: the host hands in the .ttf it already shows the text with, and the
 * glyphs the document draws go into the PDF with it, as text a reader can
 * select and search rather than a picture of it.
 *
 * What is read is what a PDF needs and no more: the glyph count and the em
 * (maxp, head), each glyph's advance (hhea, hmtx), which glyph a character is
 * (cmap formats 4 and 12, the two every Unicode font has one of), where each
 * glyph's outline is (loca, glyf), and the few numbers a PDF's font descriptor
 * repeats (name, OS/2, post). Nothing here knows of GSUB or GPOS: putting a
 * Kannada syllable's glyphs in order and in place is a shaper's job, and the
 * PDF writer takes one from the host (see pdf-context.js).
 *
 * Only TrueType outlines (a `glyf` table) are taken. A font with PostScript
 * outlines (an .otf with a `CFF ` table) is refused with an error that says
 * so: a PDF can carry one, but only as a CFF program cut out of the OpenType
 * wrapper, and subsetting CFF is a second font format's worth of code for
 * fonts that nearly always come as .ttf too (every Noto font does). WOFF and
 * WOFF2 are refused for the same reason - they are compressed .ttf files, and
 * the .ttf is a download away. A collection (.ttc) is read, at the index the
 * caller asks for.
 *
 * Pure JavaScript over bytes - no DOM, no dependency - so it runs in Node, a
 * worker or a page alike.
 */


/** what a font file starts with, by what is inside it */
const TRUETYPE = 0x00010000;
const APPLE_TRUE = 0x74727565;      // 'true'
const OPENTYPE_CFF = 0x4f54544f;    // 'OTTO'
const COLLECTION = 0x74746366;      // 'ttcf'
const WOFF = 0x774f4646;            // 'wOFF'
const WOFF2 = 0x774f4632;           // 'wOF2'

/** composite glyph flags (the glyf table's) that decide how long a component is */
const ARG_1_AND_2_ARE_WORDS = 0x0001;
const WE_HAVE_A_SCALE = 0x0008;
const MORE_COMPONENTS = 0x0020;
const WE_HAVE_AN_X_AND_Y_SCALE = 0x0040;
const WE_HAVE_A_TWO_BY_TWO = 0x0080;

/** the tables a subset keeps: what a PDF reader needs to draw TrueType glyphs (ISO 32000-1, 9.9) */
const SUBSET_TABLES = ['cvt ', 'fpgm', 'glyf', 'head', 'hhea', 'hmtx', 'loca', 'maxp', 'prep'];


/** parsed fonts by the bytes they came from, so the same file is one font however often it is passed */
const parsed = new WeakMap();


/**
 * A font from its file's bytes, parsed once per buffer: handing the same
 * ArrayBuffer (or Uint8Array) in again gives back the same font, which a
 * shaper that keeps its own state per font relies on.
 *
 * @param {ArrayBuffer|Uint8Array|DataView} data a .ttf, or a .ttc with `index`
 * @param {object} [options]
 * @param {number} [options.index] which font of a collection; 0 by default
 * @returns {TrueTypeFont}
 */
export function loadFont(data, options = {}) {
    const key = typeof data === 'object' && data !== null ? data : null;
    const index = Math.max(0, Math.floor(Number(options.index) || 0));

    let byIndex = key ? parsed.get(key) : undefined;
    if (byIndex?.has(index)) return byIndex.get(index);

    const font = new TrueTypeFont(data, { index });

    if (key) {
        if (!byIndex) parsed.set(key, byIndex = new Map());
        byIndex.set(index, font);
    }
    return font;
}


export class TrueTypeFont {
    /**
     * @param {ArrayBuffer|Uint8Array|DataView} data
     * @param {object} [options]
     * @param {number} [options.index] which font of a collection
     */
    constructor(data, { index = 0 } = {}) {
        /**
         * the file, as given, and which font of it this is: a shaper
         * (harfbuzzjs) is handed these to load the same font
         */
        this.data = toBytes(data);
        this.index = index;
        this.view = new DataView(this.data.buffer, this.data.byteOffset, this.data.byteLength);

        this.tables = readDirectory(this.view, index);

        if (!this.tables.has('glyf')) {
            const cff = this.tables.has('CFF ') || this.tables.has('CFF2');
            throw new Error(cff
                ? 'This font has PostScript (CFF) outlines, which the PDF writer cannot embed. Use the TrueType (.ttf) build of the font.'
                : 'This font has no glyph outlines (no glyf table) to embed.');
        }

        for (const tag of ['head', 'hhea', 'hmtx', 'maxp', 'loca']) {
            if (!this.tables.has(tag)) throw new Error(`This font has no "${tag}" table; it cannot be embedded.`);
        }

        this.readHead();
        this.readMetrics();
        this.readNames();
        this.readOS2();
        this.readPost();

        this.cmap = readCmap(this.view, this.tables.get('cmap'));
    }

    /* ------------------------------------------------------------ tables */

    table(tag) {
        const entry = this.tables.get(tag);
        return entry ? this.data.subarray(entry.offset, entry.offset + entry.length) : null;
    }

    readHead() {
        const at = this.tables.get('head').offset;
        const v = this.view;

        this.unitsPerEm = v.getUint16(at + 18) || 1000;
        this.bbox = [v.getInt16(at + 36), v.getInt16(at + 38), v.getInt16(at + 40), v.getInt16(at + 42)];
        this.macStyle = v.getUint16(at + 44);
        this.indexToLocFormat = v.getInt16(at + 50);
    }

    readMetrics() {
        const v = this.view;
        const hhea = this.tables.get('hhea').offset;

        this.ascent = v.getInt16(hhea + 4);
        this.descent = v.getInt16(hhea + 6);
        this.lineGap = v.getInt16(hhea + 8);
        this.numberOfHMetrics = v.getUint16(hhea + 34);

        this.numGlyphs = v.getUint16(this.tables.get('maxp').offset + 4);

        const hmtx = this.tables.get('hmtx');
        const metrics = Math.min(this.numberOfHMetrics, Math.floor(hmtx.length / 4));
        if (metrics < 1) throw new Error('This font\'s hmtx table is empty; it cannot be embedded.');

        /** the advances, every glyph past the last metric sharing its advance */
        this.advances = new Uint16Array(this.numGlyphs);
        for (let g = 0; g < this.numGlyphs; g++) {
            this.advances[g] = v.getUint16(hmtx.offset + Math.min(g, metrics - 1) * 4);
        }

        /** where each glyph's outline is in glyf: [start, end) per glyph */
        const loca = this.tables.get('loca');
        const long = this.indexToLocFormat === 1;
        const count = Math.min(this.numGlyphs + 1, Math.floor(loca.length / (long ? 4 : 2)));

        this.loca = new Uint32Array(this.numGlyphs + 1);
        for (let g = 0; g <= this.numGlyphs; g++) {
            const i = Math.min(g, count - 1);
            this.loca[g] = long ? v.getUint32(loca.offset + i * 4) : v.getUint16(loca.offset + i * 2) * 2;
        }
    }

    /** the family and PostScript names; a PDF names its font by the latter */
    readNames() {
        const names = readNameTable(this.view, this.tables.get('name'));

        this.family = names.get(16) ?? names.get(1) ?? '';
        this.postscriptName = postscriptName(names.get(6) ?? this.family);
    }

    readOS2() {
        const os2 = this.tables.get('OS/2');
        const v = this.view;

        this.weight = 400;
        this.capHeight = Math.round(this.ascent * 0.7);
        this.embedding = 0;

        if (!os2 || os2.length < 78) return;

        const version = v.getUint16(os2.offset);
        this.weight = v.getUint16(os2.offset + 4) || 400;

        /** fsType: 0x0002 asks that the font not be embedded; reported, not enforced - the host chose to hand it in */
        this.embedding = v.getUint16(os2.offset + 8);

        const typoAscent = v.getInt16(os2.offset + 68);
        const typoDescent = v.getInt16(os2.offset + 70);
        if (typoAscent > 0) {
            this.typoAscent = typoAscent;
            this.typoDescent = typoDescent;
        }

        if (version >= 2 && os2.length >= 90) {
            const cap = v.getInt16(os2.offset + 88);
            if (cap > 0) this.capHeight = cap;
        }
    }

    readPost() {
        const post = this.tables.get('post');

        this.italicAngle = 0;
        this.fixedPitch = false;
        if (!post || post.length < 16) return;

        this.italicAngle = this.view.getInt32(post.offset + 4) / 65536;
        this.fixedPitch = this.view.getUint32(post.offset + 12) !== 0;
    }

    /* ------------------------------------------------------------ glyphs */

    /** the glyph a code point is drawn with; 0 (.notdef) when the font has none */
    glyphFor(codePoint) {
        const glyph = this.cmap(codePoint);
        return glyph > 0 && glyph < this.numGlyphs ? glyph : 0;
    }

    /** a glyph's advance, in font units */
    advance(glyph) {
        return glyph >= 0 && glyph < this.numGlyphs ? this.advances[glyph] : 0;
    }

    /**
     * Whether the font has a glyph for every character of a text - ignoring
     * the invisible ones (joiners, variation selectors), which a shaper
     * consumes and a font need not have.
     */
    covers(text) {
        for (const ch of String(text)) {
            const code = ch.codePointAt(0);
            if (!isIgnorable(code) && this.glyphFor(code) === 0) return false;
        }
        return true;
    }

    /** a glyph's outline bytes in glyf; empty for a glyph with none (a space) */
    outline(glyph) {
        const glyf = this.tables.get('glyf');
        const start = this.loca[glyph];
        const end = this.loca[glyph + 1];

        if (!(end > start) || end > glyf.length) return new Uint8Array(0);
        return this.data.subarray(glyf.offset + start, glyf.offset + end);
    }

    /**
     * The glyphs a composite glyph is built from (an accented letter is often
     * the letter and the accent, placed). A subset has to keep them, or the
     * composite draws as nothing.
     */
    components(glyph) {
        const bytes = this.outline(glyph);
        if (bytes.length < 10) return [];

        const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        if (v.getInt16(0) >= 0) return [];

        const found = [];
        let at = 10;

        for (; ;) {
            if (at + 4 > bytes.length) break;
            const flags = v.getUint16(at);
            found.push(v.getUint16(at + 2));

            at += 4 + (flags & ARG_1_AND_2_ARE_WORDS ? 4 : 2);
            if (flags & WE_HAVE_A_SCALE) at += 2;
            else if (flags & WE_HAVE_AN_X_AND_Y_SCALE) at += 4;
            else if (flags & WE_HAVE_A_TWO_BY_TWO) at += 8;

            if (!(flags & MORE_COMPONENTS)) break;
        }

        return found;
    }

    /**
     * Every glyph a set of glyphs needs: themselves, .notdef (glyph 0, which
     * every font program must have), and the components of any composite,
     * all the way down.
     *
     * @param {Iterable<number>} glyphs
     * @returns {Set<number>}
     */
    closure(glyphs) {
        const keep = new Set([0]);
        const queue = [...glyphs];

        while (queue.length) {
            const g = queue.pop();
            if (!(g >= 0 && g < this.numGlyphs) || keep.has(g)) continue;
            keep.add(g);
            queue.push(...this.components(g));
        }

        return keep;
    }

    /**
     * The font cut down to the glyphs given: every other glyph's outline
     * emptied, so the file keeps its glyph numbering - which the PDF's text
     * is written in - and loses most of its size. A Kannada font of a few
     * hundred kilobytes is a few kilobytes for an invoice's worth of words.
     *
     * The tables kept are those a PDF reader draws TrueType glyphs with; cmap,
     * the names and the layout tables are left out, the PDF saying which
     * glyph is which itself.
     *
     * @param {Iterable<number>} glyphs the glyphs drawn; composites' parts are added
     * @returns {Uint8Array} a TrueType font file
     */
    subset(glyphs) {
        const keep = this.closure(glyphs);

        /** glyf with only the kept outlines, each on a four-byte boundary; loca in the long form to match */
        let size = 0;
        for (const g of keep) size += pad4(this.loca[g + 1] - this.loca[g]);

        const glyf = new Uint8Array(Math.max(size, 4));
        const loca = new Uint8Array((this.numGlyphs + 1) * 4);
        const locaView = new DataView(loca.buffer);
        let at = 0;

        for (let g = 0; g < this.numGlyphs; g++) {
            locaView.setUint32(g * 4, at);
            if (!keep.has(g)) continue;

            const outline = this.outline(g);
            glyf.set(outline, at);
            at += pad4(outline.length);
        }
        locaView.setUint32(this.numGlyphs * 4, at);

        /** head says the loca is long, and its whole-file checksum is worked out again below */
        const head = this.table('head').slice();
        const headView = new DataView(head.buffer);
        headView.setUint32(8, 0);
        headView.setInt16(50, 1);

        const tables = new Map();
        for (const tag of SUBSET_TABLES) {
            if (tag === 'glyf') tables.set(tag, glyf.subarray(0, Math.max(at, 4)));
            else if (tag === 'loca') tables.set(tag, loca);
            else if (tag === 'head') tables.set(tag, head);
            else if (this.tables.has(tag)) tables.set(tag, this.table(tag));
        }

        return writeFont(tables);
    }
}


/* -------------------------------------------------------------- directory */

/**
 * The table directory: tag -> where the table is in the file. A collection
 * is a list of directories; `index` picks one, its offsets being from the
 * start of the whole file like any other's.
 */
function readDirectory(view, index) {
    if (view.byteLength < 12) throw new Error('This is not a font file: it is too short.');

    let at = 0;
    const tag = view.getUint32(0);

    if (tag === COLLECTION) {
        const count = view.getUint32(8);
        if (index >= count) throw new RangeError(`This font collection has ${count} fonts; there is no font ${index}.`);
        at = view.getUint32(12 + index * 4);
    } else if (tag === WOFF || tag === WOFF2) {
        throw new Error('This font is WOFF, a compressed web font, which the PDF writer cannot read. Use the .ttf file.');
    } else if (tag === OPENTYPE_CFF) {
        throw new Error('This font has PostScript (CFF) outlines, which the PDF writer cannot embed. Use the TrueType (.ttf) build of the font.');
    } else if (tag !== TRUETYPE && tag !== APPLE_TRUE) {
        throw new Error('This is not a TrueType font file.');
    }

    const sfnt = view.getUint32(at);
    if (sfnt === OPENTYPE_CFF) {
        throw new Error('This font has PostScript (CFF) outlines, which the PDF writer cannot embed. Use the TrueType (.ttf) build of the font.');
    }

    const count = view.getUint16(at + 4);
    const tables = new Map();

    for (let i = 0; i < count; i++) {
        const entry = at + 12 + i * 16;
        if (entry + 16 > view.byteLength) break;

        const name = String.fromCharCode(view.getUint8(entry), view.getUint8(entry + 1), view.getUint8(entry + 2), view.getUint8(entry + 3));
        const offset = view.getUint32(entry + 8);
        const length = view.getUint32(entry + 12);

        if (offset + length > view.byteLength) throw new Error(`This font's "${name}" table runs past the end of the file.`);
        tables.set(name, { offset, length });
    }

    return tables;
}


/* ------------------------------------------------------------------- cmap */

/**
 * The font's character map, as a function from a code point to a glyph.
 *
 * Of the subtables a font carries, the full-Unicode one (format 12) is taken
 * where there is one, so characters past U+FFFF are found; the BMP one
 * (format 4) otherwise. Either is searched in place - a binary search over
 * its ranges - rather than unpacked into a map of every character, which for
 * a large font would be tens of thousands of entries a document never asks for.
 *
 * A font with no cmap at all (a subset this file wrote is one) maps nothing:
 * only a shaper, which names glyphs itself, can set text in it.
 */
function readCmap(view, table) {
    if (!table) return () => 0;

    const base = table.offset;
    const count = view.getUint16(base + 2);

    const subtables = [];
    for (let i = 0; i < count; i++) {
        const at = base + 4 + i * 8;
        const platform = view.getUint16(at);
        const encoding = view.getUint16(at + 2);
        const offset = base + view.getUint32(at + 4);
        if (offset + 4 > view.byteLength) continue;

        const format = view.getUint16(offset);
        const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
        if (unicode && (format === 4 || format === 12)) subtables.push({ format, offset });
    }

    const full = subtables.find(s => s.format === 12);
    if (full) return format12(view, full.offset);

    const bmp = subtables.find(s => s.format === 4);
    if (bmp) return format4(view, bmp.offset);

    throw new Error('This font has no Unicode character map (cmap format 4 or 12); its characters cannot be found.');
}

/** segment mapping to delta values: the BMP in ranges, each by a delta or a glyph array */
function format4(view, at) {
    const segments = view.getUint16(at + 6) / 2;
    const ends = at + 14;
    const starts = ends + segments * 2 + 2;
    const deltas = starts + segments * 2;
    const ranges = deltas + segments * 2;

    return (code) => {
        if (code > 0xffff) return 0;

        /** the first segment whose end is at or past the code */
        let lo = 0, hi = segments - 1;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (view.getUint16(ends + mid * 2) < code) lo = mid + 1;
            else hi = mid;
        }

        if (view.getUint16(ends + lo * 2) < code) return 0;
        const start = view.getUint16(starts + lo * 2);
        if (code < start) return 0;

        const delta = view.getUint16(deltas + lo * 2);
        const rangeOffset = view.getUint16(ranges + lo * 2);

        if (rangeOffset === 0) return (code + delta) & 0xffff;

        const where = ranges + lo * 2 + rangeOffset + (code - start) * 2;
        if (where + 2 > view.byteLength) return 0;

        const glyph = view.getUint16(where);
        return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
    };
}

/** segmented coverage: groups of consecutive code points on consecutive glyphs, all of Unicode */
function format12(view, at) {
    const groups = view.getUint32(at + 12);
    const first = at + 16;

    return (code) => {
        let lo = 0, hi = groups - 1;

        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            const g = first + mid * 12;
            const start = view.getUint32(g);
            const end = view.getUint32(g + 4);

            if (code < start) hi = mid - 1;
            else if (code > end) lo = mid + 1;
            else return view.getUint32(g + 8) + (code - start);
        }

        return 0;
    };
}


/* ------------------------------------------------------------------- name */

/**
 * The name table's strings by name id, the Windows (UTF-16) ones in English
 * where there is a choice, the Mac Roman ones where there are no others.
 */
function readNameTable(view, table) {
    const names = new Map();
    if (!table) return names;

    const base = table.offset;
    const count = view.getUint16(base + 2);
    const strings = base + view.getUint16(base + 4);
    const rank = new Map();

    for (let i = 0; i < count; i++) {
        const at = base + 6 + i * 12;
        if (at + 12 > view.byteLength) break;

        const platform = view.getUint16(at);
        const language = view.getUint16(at + 4);
        const id = view.getUint16(at + 6);
        const length = view.getUint16(at + 8);
        const offset = strings + view.getUint16(at + 10);
        if (offset + length > view.byteLength) continue;

        const score = platform === 3 ? (language === 0x409 ? 3 : 2) : platform === 1 ? 1 : 0;
        if (score === 0 || (rank.get(id) ?? -1) >= score) continue;

        let text = '';
        if (platform === 3) {
            for (let k = 0; k + 1 < length; k += 2) text += String.fromCharCode(view.getUint16(offset + k));
        } else {
            for (let k = 0; k < length; k++) text += String.fromCharCode(view.getUint8(offset + k));
        }

        names.set(id, text);
        rank.set(id, score);
    }

    return names;
}

/** a name a PDF can carry as a name object: printable ASCII, none of PDF's delimiters */
function postscriptName(name) {
    const clean = String(name ?? '').replace(/[^\x21-\x7e]|[[\](){}<>/%#]/g, '');
    return clean || 'Font';
}


/* ------------------------------------------------------------------ write */

/**
 * A font file from its tables: the directory, then each table on a
 * four-byte boundary, then the whole file's checksum into head.
 */
function writeFont(tables) {
    const tags = [...tables.keys()].sort();
    const count = tags.length;

    let size = 12 + count * 16;
    for (const tag of tags) size += pad4(tables.get(tag).length);

    const out = new Uint8Array(size);
    const v = new DataView(out.buffer);

    const power = 2 ** Math.floor(Math.log2(count));
    v.setUint32(0, TRUETYPE);
    v.setUint16(4, count);
    v.setUint16(6, power * 16);
    v.setUint16(8, Math.log2(power));
    v.setUint16(10, count * 16 - power * 16);

    let at = 12 + count * 16;
    let headAt = -1;

    tags.forEach((tag, i) => {
        const bytes = tables.get(tag);
        const entry = 12 + i * 16;

        for (let k = 0; k < 4; k++) v.setUint8(entry + k, tag.charCodeAt(k));
        out.set(bytes, at);
        v.setUint32(entry + 4, checksum(out, at, pad4(bytes.length)));
        v.setUint32(entry + 8, at);
        v.setUint32(entry + 12, bytes.length);

        if (tag === 'head') headAt = at;
        at += pad4(bytes.length);
    });

    if (headAt >= 0) v.setUint32(headAt + 8, (0xb1b0afba - checksum(out, 0, out.length)) >>> 0);

    return out;
}

/** the sum of a stretch's big-endian 32-bit words; the stretch is a whole number of words, zero-padded */
function checksum(bytes, start, length) {
    let sum = 0;
    for (let i = start; i < start + length; i += 4) {
        sum = (sum + (((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0)) >>> 0;
    }
    return sum;
}


/* ---------------------------------------------------------------- shaping */

/**
 * The shaping a font needs no rules for: each character its glyph from the
 * cmap, each glyph its advance from hmtx, in the order written. Right for
 * Latin, Greek, Cyrillic, digits and symbols such as ₹ - whatever is drawn
 * one glyph per character, left to right.
 *
 * Wrong for the scripts that are not (needsShaping says which): an Indic
 * syllable's glyphs reorder and join, Arabic's letters change shape and run
 * right to left. Those wait for a real shaper, which the host hands in.
 *
 * A letter with a combining accent is taken as one character where the font
 * has the two composed (é rather than e and ◌́), as a shaper would; and the
 * invisible characters (joiners, variation selectors) draw nothing.
 *
 * @param {string} text
 * @param {TrueTypeFont} font
 * @returns {Array<{glyph: number, cluster: number, xAdvance: number, xOffset: number, yOffset: number}>}
 *   in font units; cluster is the UTF-16 index of the character the glyph is for
 */
export function simpleShape(text, font) {
    const glyphs = [];
    let at = 0;

    for (const ch of String(text)) {
        const code = ch.codePointAt(0);
        const cluster = at;
        at += ch.length;

        if (isIgnorable(code)) continue;

        /** a combining mark the font has composed with the letter before it */
        const last = glyphs.at(-1);
        if (last && isMark(code)) {
            const prior = String(text).slice(last.cluster, cluster);
            const composed = (prior + ch).normalize('NFC');
            if ([...composed].length === 1 && font.glyphFor(composed.codePointAt(0)) > 0) {
                last.glyph = font.glyphFor(composed.codePointAt(0));
                last.xAdvance = font.advance(last.glyph);
                continue;
            }
        }

        const glyph = font.glyphFor(code);
        glyphs.push({ glyph, cluster, xAdvance: font.advance(glyph), xOffset: 0, yOffset: 0 });
    }

    return glyphs;
}


/**
 * Whether a text has characters from a script that cannot be set one glyph
 * per character, left to right: Hebrew and Arabic (right to left, joined),
 * the Indic scripts from Devanagari to Sinhala (reordered, conjuncts),
 * Thai, Lao, Tibetan, Myanmar, Khmer, Mongolian and the other South and
 * South-East Asian scripts, Hangul's conjoining jamo. Without a shaper, text
 * like this is drawn by the browser instead.
 */
export function needsShaping(text) {
    for (const ch of String(text)) {
        const c = ch.codePointAt(0);
        if (c < 0x0590) continue;

        if (c <= 0x08ff) return true;                       // Hebrew, Arabic, Syriac, Thaana, NKo ...
        if (c >= 0x0900 && c <= 0x0dff) return true;        // Devanagari ... Sinhala
        if (c >= 0x0e00 && c <= 0x109f) return true;        // Thai, Lao, Tibetan, Myanmar
        if (c >= 0x1100 && c <= 0x11ff) return true;        // Hangul conjoining jamo
        if (c >= 0x1700 && c <= 0x18af) return true;        // Philippine scripts, Khmer, Mongolian
        if (c >= 0x1900 && c <= 0x1c7f) return true;        // Limbu ... Ol Chiki
        if (c >= 0x1cd0 && c <= 0x1cff) return true;        // Vedic extensions
        if (c >= 0xa800 && c <= 0xabff) return true;        // Syloti Nagri ... Meetei Mayek
        if (c >= 0xfb1d && c <= 0xfdff) return true;        // Hebrew and Arabic presentation forms
        if (c >= 0xfe70 && c <= 0xfefe) return true;
        if (c >= 0x10a00 && c <= 0x10a5f) return true;      // Kharoshthi
        if (c >= 0x11000 && c <= 0x11fff) return true;      // Brahmi, Kaithi, Sharada, Grantha ...
        if (c >= 0x1e900 && c <= 0x1e95f) return true;      // Adlam
    }
    return false;
}


/** characters that draw nothing: joiners, marks of direction, variation selectors, the byte order mark, a soft hyphen */
export function isIgnorable(code) {
    return code === 0x00ad || code === 0x034f || code === 0x061c
        || (code >= 0x200b && code <= 0x200f)
        || (code >= 0x202a && code <= 0x202e)
        || (code >= 0x2060 && code <= 0x206f)
        || (code >= 0xfe00 && code <= 0xfe0f)
        || code === 0xfeff
        || (code >= 0xe0100 && code <= 0xe01ef);
}

/** the combining diacritical marks NFC may fold into the letter before them */
function isMark(code) {
    return (code >= 0x0300 && code <= 0x036f) || (code >= 0x1ab0 && code <= 0x1aff)
        || (code >= 0x1dc0 && code <= 0x1dff) || (code >= 0x20d0 && code <= 0x20ff);
}


/* ---------------------------------------------------------------- helpers */

function toBytes(data) {
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    throw new TypeError('A font must be given as its file\'s bytes: an ArrayBuffer or a Uint8Array.');
}

function pad4(n) {
    return (n + 3) & ~3;
}
