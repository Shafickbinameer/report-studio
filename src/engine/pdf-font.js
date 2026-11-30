/**
 * pdf-font.js puts a TrueType font into a PDF as the font a page's text is
 * written in: a Type 0 font over a CIDFontType2, Identity-H encoded, so the
 * text is the glyph numbers themselves, two bytes each.
 *
 * Glyph numbers, not characters, because a shaped Kannada syllable is glyphs
 * a character map cannot name - a conjunct, a vowel sign moved in front of
 * its consonant. The shaper picked them; the page writes them as they are.
 *
 * What makes the text searchable again is the ToUnicode map: glyph -> the
 * text it stands for. That map is one entry per glyph, for the whole
 * document, while shaping maps glyphs to text per occurrence, so the entry a
 * glyph gets is the best of what it was seen standing for:
 *
 * 1. a cluster of text drawn as that one glyph - a letter, or a conjunct or
 *    ligature drawn as one;
 * 2. else, the character the font's own cmap gives that glyph, when that
 *    character is in a cluster it was drawn for - a consonant that heads a
 *    syllable whose vowel sign is a glyph of its own;
 * 3. else, for the first glyph of a cluster no cmap names, what is left of
 *    the cluster's text once the named glyphs have theirs - a conjunct then
 *    its vowel sign reads as the conjunct then the sign; the cluster's other
 *    glyphs stand for nothing, so the text is not doubled.
 *
 * Where that cannot give a line's text back exactly - a vowel sign drawn
 * before its consonant reads back in the wrong order - the page wraps the line
 * in an /ActualText span (pdf-context.js), which readers that know it copy
 * instead of the glyphs.
 *
 * Only the glyphs the document drew go in (truetype.js's subset), and each
 * gets its width in the /W array, in the PDF's thousandths of an em, so the
 * reader advances by what the font says unless the page says otherwise.
 */

import { deflate } from './pdf.js';
import { isIgnorable } from './truetype.js';


/** how sure a glyph's ToUnicode text is; a surer one replaces a less sure one, an equal one does not */
export const MAPPED = Object.freeze({ cluster: 3, cmap: 2, first: 1 });

/** ToUnicode's bfchar blocks hold at most this many entries each */
const BFCHAR_LIMIT = 100;


export class EmbeddedFont {
    /**
     * @param {import('./truetype.js').TrueTypeFont} font
     * @param {string} name the resource name the page selects it with
     */
    constructor(font, name) {
        this.font = font;
        this.name = name;

        /** glyph -> { text, rank }: every glyph the pages drew, and what it reads as */
        this.used = new Map();
    }

    /** a glyph's width as the PDF gives it, in thousandths of an em */
    width(glyph) {
        return num(this.font.advance(glyph) * 1000 / this.font.unitsPerEm);
    }

    /**
     * A glyph drawn, with the text it stands for and how sure that is (MAPPED).
     * @param {number} glyph
     * @param {string} text
     * @param {number} rank
     */
    use(glyph, text = '', rank = 0) {
        const seen = this.used.get(glyph);
        if (!seen || rank > seen.rank) this.used.set(glyph, { text, rank });
    }

    /** the text a glyph reads as now; '' for one that stands for none */
    textOf(glyph) {
        return this.used.get(glyph)?.text ?? '';
    }

    /**
     * Records what each glyph of a shaped run stands for (see the ranks
     * above), and says whether the ToUnicode map alone gives the run's text
     * back - every cluster one glyph, in order, reading as its own text. When
     * it does not, the page adds an ActualText.
     *
     * @param {string} text the run
     * @param {Array<{glyph: number, cluster: number}>} glyphs as the shaper gave them
     * @returns {boolean} true when the glyphs read back as the text
     */
    record(text, glyphs) {
        const clusters = clusterTexts(text, glyphs);
        const members = new Map();
        for (const g of glyphs) {
            if (!members.has(g.cluster)) members.set(g.cluster, []);
            members.get(g.cluster).push(g.glyph);
        }

        for (const [cluster, list] of members) {
            const own = clusters.get(cluster);

            /** the invisible characters a cluster may carry (a joiner) are not what its glyph reads as */
            if (list.length === 1) {
                this.use(list[0], visible(own), MAPPED.cluster);
                continue;
            }

            /**
             * Glyphs the cmap names a character of the cluster for read as
             * that character; the first of the rest reads as what is left,
             * so a conjunct then its vowel sign reads as the two, not the
             * vowel sign twice. A two-part vowel sign (Tamil ொ, drawn as ெ
             * before the consonant and ா after it) is looked for in its
             * parts too.
             */
            let left = [...own];
            let unnamed = list;

            for (const chars of [() => left, () => [...left.join('').normalize('NFD')]]) {
                left = chars();
                const rest = [];

                for (const glyph of unnamed) {
                    const at = left.findIndex(ch => this.font.glyphFor(ch.codePointAt(0)) === glyph);
                    if (at >= 0) this.use(glyph, left.splice(at, 1)[0], MAPPED.cmap);
                    else rest.push(glyph);
                }
                unnamed = rest;
            }

            unnamed.forEach((glyph, i) => this.use(glyph, i === 0 ? left.join('') : '', i === 0 ? MAPPED.first : 0));
        }

        /**
         * Whether the map alone reads the run back: each cluster one glyph,
         * in order, whose entry is its own cluster's text - an entry that is
         * final, a cluster's never being replaced. Anything less (a syllable
         * of several glyphs, a vowel sign moved in front) is not.
         */
        let read = '';
        let last = -1;

        for (const g of glyphs) {
            if (g.cluster <= last || members.get(g.cluster).length !== 1) return false;
            last = g.cluster;

            const seen = this.used.get(g.glyph);
            if (seen.rank !== MAPPED.cluster || seen.text !== clusters.get(g.cluster)) return false;
            read += seen.text;
        }

        return read === text;
    }

    /**
     * The font's objects into the document - the Type 0 font, its CIDFont,
     * descriptor, font program and ToUnicode map - once the pages are drawn,
     * when it is known which glyphs they used.
     *
     * @param {(dict: string, stream?: Promise<Uint8Array>) => number} add puts
     *   an object in the document and gives its number
     * @returns {number} the Type 0 font's object number
     */
    write(add) {
        const font = this.font;
        const glyphs = [...this.used.keys()].filter(g => g >= 0 && g < font.numGlyphs).sort((a, b) => a - b);

        const program = font.subset(glyphs);
        const base = `${subsetTag(glyphs, font.postscriptName)}+${font.postscriptName}`;
        const k = 1000 / font.unitsPerEm;

        const fileId = add(`/Length1 ${program.length} /Filter /FlateDecode`, settled(deflate(program)));

        const ascent = font.typoAscent ?? font.ascent;
        const descent = font.typoAscent !== undefined ? font.typoDescent : font.descent;
        const flags = 4 | (font.fixedPitch ? 1 : 0) | (font.italicAngle !== 0 ? 64 : 0);

        const descriptorId = add(
            `<< /Type /FontDescriptor /FontName /${base} /Flags ${flags}` +
            ` /FontBBox [${font.bbox.map(v => num(v * k)).join(' ')}]` +
            ` /ItalicAngle ${num(font.italicAngle)} /Ascent ${num(ascent * k)} /Descent ${num(descent * k)}` +
            ` /CapHeight ${num(font.capHeight * k)} /StemV ${font.weight >= 600 ? 120 : 80}` +
            ` /FontFile2 ${fileId} 0 R >>`
        );

        const cidId = add(
            `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${base}` +
            ' /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >>' +
            ` /FontDescriptor ${descriptorId} 0 R /DW ${this.width(0)} /W ${this.widths(glyphs)} /CIDToGIDMap /Identity >>`
        );

        const unicodeId = add('/Filter /FlateDecode', settled(deflate(latin1(this.toUnicode(glyphs)))));

        return add(
            `<< /Type /Font /Subtype /Type0 /BaseFont /${base} /Encoding /Identity-H` +
            ` /DescendantFonts [${cidId} 0 R] /ToUnicode ${unicodeId} 0 R >>`
        );
    }

    /** /W: each run of consecutive glyphs as its first glyph and the list of their widths */
    widths(glyphs) {
        const parts = [];
        let run = null;

        for (const g of glyphs) {
            if (run && g === run.next) {
                run.widths.push(this.width(g));
                run.next++;
            } else {
                if (run) parts.push(`${run.first} [${run.widths.join(' ')}]`);
                run = { first: g, next: g + 1, widths: [this.width(g)] };
            }
        }
        if (run) parts.push(`${run.first} [${run.widths.join(' ')}]`);

        return `[${parts.join(' ')}]`;
    }

    /**
     * The ToUnicode CMap: each glyph's text as UTF-16BE. A glyph that stands
     * for nothing (the second half of a split vowel sign) is mapped to
     * nothing, not left out: a reader with no entry for a glyph guesses, and
     * pdf.js guesses the glyph number as a character - a stray letter in the
     * copied text.
     */
    toUnicode(glyphs) {
        const entries = glyphs.map(g => `<${hex4(g)}> <${utf16be(this.textOf(g))}>`);

        const blocks = [];
        for (let i = 0; i < entries.length; i += BFCHAR_LIMIT) {
            const block = entries.slice(i, i + BFCHAR_LIMIT);
            blocks.push(`${block.length} beginbfchar\n${block.join('\n')}\nendbfchar`);
        }

        return [
            '/CIDInit /ProcSet findresource begin',
            '12 dict begin',
            'begincmap',
            '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
            '/CMapName /Adobe-Identity-UCS def',
            '/CMapType 2 def',
            '1 begincodespacerange',
            '<0000> <FFFF>',
            'endcodespacerange',
            ...blocks,
            'endcmap',
            'CMapName currentdict /CMap defineresource pop',
            'end',
            'end'
        ].join('\n');
    }
}


/**
 * Each cluster's text: from its index in the text to the next cluster's
 * (by position in the text, whatever order the glyphs came in).
 *
 * @returns {Map<number, string>}
 */
export function clusterTexts(text, glyphs) {
    const starts = [...new Set(glyphs.map(g => g.cluster))].sort((a, b) => a - b);
    const out = new Map();

    starts.forEach((start, i) => out.set(start, text.slice(start, starts[i + 1] ?? text.length)));
    return out;
}


/**
 * Six capital letters in front of a subset's name, which is how a PDF says a
 * font is a subset - and different for a different subset of the same font,
 * so two never pass for each other.
 */
function subsetTag(glyphs, name) {
    let h = 2166136261;
    for (const ch of name) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    for (const g of glyphs) h = Math.imul(h ^ g, 16777619);

    let tag = '';
    for (let i = 0; i < 6; i++) {
        tag += String.fromCharCode(65 + ((h >>> 0) % 26));
        h = Math.imul(h, 1103515245) + 12345;
        h = (h >>> 0) ^ ((h >>> 0) >>> 13);
    }
    return tag;
}


function visible(text) {
    return Array.from(text).filter(ch => !isIgnorable(ch.codePointAt(0))).join('');
}


/** a glyph number as Identity-H writes it: four hex digits */
export function hex4(glyph) {
    return glyph.toString(16).toUpperCase().padStart(4, '0');
}

/** a text as UTF-16BE hex, surrogate pairs and all */
function utf16be(text) {
    let out = '';
    for (let i = 0; i < text.length; i++) out += hex4(text.charCodeAt(i));
    return out;
}


function settled(promise) {
    promise.catch(() => { });
    return promise;
}

function latin1(str) {
    const bytes = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) bytes[i] = str.charCodeAt(i) & 0xff;
    return bytes;
}

function num(n) {
    const r = Math.round(n * 1000) / 1000;
    return Object.is(r, -0) || !Number.isFinite(r) ? 0 : r;
}
