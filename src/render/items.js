/**
 * items.js draws the things that live inside a band: text boxes, tables,
 * rules, boxes and images.
 *
 * Split out of render.js because the designer canvas needs exactly this and
 * nothing more. The preview wraps these in anchored, paginated bands; the
 * designer wraps them in band zones on a single unpaginated page. Spec 5.2 asks
 * for one drawing path so that what is designed looks like what is printed -
 * two paths drift, and the drift is always found by a user rather than a test.
 *
 * Every element carries data-item-id and data-item-type. The preview ignores
 * them; the designer uses them to take a pointer event back to a layout item
 * without maintaining a parallel element map that can fall out of step.
 */


/**
 * A pure module with no DOM and no engine state - the one rule for printing a
 * value, shared with measure.js so a cell is drawn as wide as it was measured.
 */
import { formatValue } from '../engine/format.js';
import { cellHighlight } from '../engine/highlight.js';


/** items are placed against the band box, which the caller has made relative */
/**
 * How far an item is turned, in degrees clockwise about its middle: above
 * -180 up to 180, 0 for none. `rotation` may say any number; a whole turn more or less is
 * the same turn. A table is never turned - it grows down the page as its rows
 * come, and a turned one would have no top to grow from.
 * @param {object} item
 * @returns {number}
 */
export function itemRotation(item) {
    const deg = Number(item?.rotation);
    if (!Number.isFinite(deg) || item?.type === 'table') return 0;
    const turn = ((deg % 360) + 540) % 360 - 180;
    if (Math.abs(turn) < 1e-9) return 0;
    return turn === -180 ? 180 : turn;
}

/**
 * Where an item stands among every item on its page, when the layout stacks
 * by page (see stackedItems). The HTML renderer puts it on a copy of the item
 * as a z-index; a symbol, so it never turns up in a layout or its JSON.
 */
export const STACK = Symbol('stack');

/** where an item sits, and - turned - how far, about its middle as every renderer turns it */
export const position = (p) => {
    const turn = itemRotation(p);
    const z = p?.[STACK];
    return `position:absolute;top:${px(p?.y)}px;left:${px(p?.x)}px;` +
        (turn ? `transform:rotate(${turn}deg);transform-origin:50% 50%;` : '') +
        (Number.isFinite(z) ? `z-index:${z};` : '');
};


/** the order the parts of a page are drawn in, back to front; a type not here goes last */
export const BAND_ORDER = ['pageHeader', 'reportHeader', 'detail', 'reportFooter', 'pageFooter'];

/** a page's bands in the order they are drawn, as a new list */
export function bandsInOrder(bands) {
    const rank = (type) => {
        const i = BAND_ORDER.indexOf(type);
        return i === -1 ? BAND_ORDER.length : i;
    };
    return [...(bands ?? [])].sort((a, b) => rank(a.type) - rank(b.type));
}

/** `page.stacking: 'page'`: an item's layer counts across the whole page, not only in its band */
export const stacksByPage = (pageConf) => pageConf?.stacking === 'page';

/**
 * Every item of a page in the order it is drawn when the layout stacks by
 * page: by `layer`, lowest first, so a picture in the top part can cover the
 * items table under it. Items on the same layer (0 when unset) keep the order
 * they would have had anyway - band by band, and in each band as built.
 *
 * @param {object[]} bands the page's bands, already in BAND_ORDER
 * @returns {{ band: object, item: object }[]}
 */
export function stackedItems(bands) {
    const layerOf = (item) => (Number.isFinite(item?.layer) ? item.layer : 0);
    return bands
        .flatMap(band => (band.items ?? []).map(item => ({ band, item })))
        .map((entry, n) => ({ ...entry, n }))
        .sort((a, b) => layerOf(a.item) - layerOf(b.item) || a.n - b.n)
        .map(({ band, item }) => ({ band, item }));
}


/**
 * A number on its way into a style attribute.
 *
 * A layout is JSON, and JSON says nothing about what type a field holds: a `w`
 * that arrived as a string writes `width:undefinedpx` at best and closes the
 * attribute at worst. Anything that is not a finite number is the fallback.
 *
 * @param {*} value
 * @param {number} [fallback]
 * @returns {number}
 */
export function px(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}


/**
 * A style *value* on its way into a `style="..."` attribute.
 *
 * `esc` is for text between tags; this is for the other half. Item text comes
 * from the host's data and is escaped on the way in, but a colour, a font
 * family or a background comes from the layout - and a layout is a file, which
 * an application may well let its own users author. Written raw, a colour of
 * `red" onmouseover="alert(1)` closed the attribute and put a live event
 * handler on the element.
 *
 * Removed rather than entity-escaped: `&quot;` inside a style attribute is a
 * quote again by the time CSS parses it, so escaping would move the hole
 * rather than close it. None of these characters appear in a colour, a length
 * or a font stack, so nothing legitimate is lost - and `;` and `{}` go too, so
 * a value cannot append a declaration of its own to the ones around it.
 *
 * Brackets stay, because `rgb(...)` and `linear-gradient(...)` are ordinary
 * things to write in a layout. `url(` alone does not: it is the one CSS
 * function that fetches, and a report that quietly calls home when it is
 * opened is not a report anybody asked for.
 *
 * @param {*} value
 * @param {string} [fallback] what an empty or absent value becomes
 * @returns {string}
 */
export function css(value, fallback = '') {
    if (value == null) return fallback;

    const clean = String(value)
        .replace(/[<>"'`&;{}\\]/g, '')
        .replace(/url\s*\(/gi, '')
        .replace(/\s+/g, ' ')
        .trim();

    return clean === '' ? fallback : clean;
}


/**
 * Everything that reaches the page came from user data, so it is escaped on the
 * way into the markup. Without this a value like "<script>" is executed rather
 * than printed.
 * @param {*} value
 * @returns {string}
 */
export function esc(value) {
    if (value == null) return '';
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}


/**
 * Draws every item in a band, in layout order.
 * @param {object[]} list the band's items
 * @returns {string} markup
 */
export function items(list) {
    return (list || []).map(i => {
        switch (i.type) {
            case "text":
                return text(i);
            case "table":
                return table(i)
            case "line":
                return line(i)
            case "box":
                return box(i)
            case "image":
                return image(i)
            default:
                console.warn(`Unknown item type "${i?.type}"; it is not drawn.`);
                return '';
        }
    }).join("");
}


function text(i) {
    /**
     * `?? {}` the way box and line have always had it. A text item with no
     * style block is a layout validateLayout accepts - it asks for a style to
     * be an object *if there is one* - and reading straight through it threw a
     * TypeError out of the renderer for a layout the validator had just called
     * fine. Written by hand or generated by an API rather than drawn, but the
     * two halves of the package have to agree about what they accept.
     */
    /** a highlight rule that held lays its style over the item's own */
    const lit = i.highlighted ?? null;
    const style = { ...(i.style ?? {}), ...(lit ?? {}) };

    /**
     * Text the engine fitted to its box - shrunk, or cut with an ellipsis -
     * prints the engine's lines at the engine's size, one per line and never
     * wrapped again, and is clipped to the box it was fitted to.
     */
    const fitted = Array.isArray(i.fitted?.lines) ? i.fitted : null;
    const size = fitted ? px(fitted.fontSize, 12) : px(style.fontSize, 12);
    const fit = fitted ? 'white-space:pre;overflow:hidden;' : '';
    const body = fitted ? fitted.lines.join('\n') : i.text;

    return `
    <p id="${esc(i.id)}" style="
    ${lit?.background ? `background:${css(lit.background)};` : ''}
    ${fit}
    width:${px(i.w)}px;
    height:${px(i.h)}px;
    ${position(i)}
    font-size:${size}px;
    font-family:${css(style.fontFamily, 'inherit')};
    font-weight:${css(style.fontWeight, 'normal')};
    font-style:${css(style.fontStyle, 'normal')};
    text-align:${css(style.align, 'left')};
    color:${css(style.color, 'inherit')};
    " data-item-id="${esc(i.id)}" data-item-type="text">${esc(body)}</p>
    `
}


/**
 * A rectangle: a rule bent round four sides, with an optional fill.
 *
 * `box-sizing: border-box` in the stylesheet, so `w` and `h` are the outside of
 * the box however thick its border - which is what the designer draws round it
 * and what the engine paginated against. A border that added to them would put
 * the two a few pixels apart at every thickness.
 *
 * Drawn before the items above it, because paginate orders a band by `y` and a
 * backdrop is placed at the top of what it sits behind.
 */
function box(i) {
    const style = i.style ?? {};
    const width = Math.max(0, Number(style.borderWidth ?? 1)) || 1;

    const pen = RULE_STYLES.includes(style.borderStyle) ? style.borderStyle : 'solid';
    const border = `${width}px ${pen} ${css(style.borderColor, '#000000')}`;

    const radius = Math.max(0, Number(style.radius ?? 0)) || 0;

    const background = css(style.background);

    return `
    <div id="${esc(i.id)}" class="box" style="
    width:${px(i.w)}px;
    height:${px(i.h)}px;
    ${position(i)}
    border:${border};
    ${radius ? `border-radius:${radius}px;` : ''}
    ${background ? `background:${background};` : ''}
    " data-item-id="${esc(i.id)}" data-item-type="box"></div>
    `
}


/** how a picture may be fitted to its box; anything else is `contain` */
export const IMAGE_FITS = ['contain', 'cover', 'fill'];

/**
 * The layout's page background, `page.background`, as an image item that
 * covers the whole sheet - margins too - or null when there is none. Every
 * renderer draws it first, under everything else, on every page.
 *
 * With a box (`x`, `y`, `w`, `h`, measured from the sheet's top-left corner,
 * not the margin) the picture fills that box instead of the sheet, and any
 * part of it past the sheet's edge is not drawn.
 * @param {object} pageConf the layout's page block
 */
export function pageBackground(pageConf) {
    const bg = pageConf?.background;
    if (!bg || typeof bg !== 'object' || !imageSrc(bg.src)) return null;
    const boxed = hasBackgroundBox(bg);
    return {
        type: 'image',
        x: boxed ? bg.x : 0, y: boxed ? bg.y : 0,
        w: boxed ? bg.w : pageConf.width, h: boxed ? bg.h : pageConf.height,
        src: bg.src, fit: IMAGE_FITS.includes(bg.fit) ? bg.fit : 'cover', opacity: bg.opacity
    };
}

/** whether a page background has a box of its own: four finite numbers, with some width and height */
export function hasBackgroundBox(bg) {
    const finite = (v) => typeof v === 'number' && Number.isFinite(v);
    return Boolean(bg) && finite(bg.x) && finite(bg.y) && finite(bg.w) && finite(bg.h) && bg.w > 0 && bg.h > 0;
}

/**
 * How solid an image item's picture is drawn, from 0 (not at all) to 1: its
 * `opacity`, held to that range, or 1 when it has none or it is not a number.
 */
export function imageOpacity(item) {
    const value = item?.opacity;
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : 1;
}

/**
 * The raster formats a `data:` URI may carry.
 *
 * SVG is left out on purpose. As an <img> it cannot run script, but it is also
 * the one image format that is a document, and a layout or a payload is a file
 * an application may let its own users write - "save image as" and "open in
 * new tab" both turn it back into a page that can.
 */
const DATA_IMAGE = /^data:image\/(png|jpe?g|gif|webp|avif|bmp);base64,[a-z0-9+/=\s]*$/i;

/** the schemes an image may be fetched from, besides a data: URI and a relative path */
const IMAGE_SCHEMES = ['http:', 'https:', 'blob:'];


/**
 * An image URL, or '' when it is not one a report should load.
 *
 * The picture's address comes from the layout or from the host's data, and it
 * ends up in a `src` attribute - so `javascript:` and its relatives are refused
 * here, once, for every route to the page. `esc` still runs over what is
 * returned; this decides *whether* to load it, not how to write it down.
 *
 * Whitespace and control characters are stripped before the scheme is read,
 * because a browser does the same: "java\tscript:" is `javascript:` to it.
 *
 * @param {*} value
 * @returns {string}
 */
export function imageSrc(value) {
    if (typeof value !== 'string') return '';

    const url = value.trim();
    if (url === '') return '';

    /** read for its scheme only - a space in the middle of a path is the path's */
    const bare = url.replace(/[\u0000-\u0020\u007f]+/g, '');

    if (/^data:/i.test(bare)) return DATA_IMAGE.test(bare) ? bare : '';

    /** a scheme is letters up to the first colon, before any / ? or # */
    const scheme = bare.match(/^([a-z][a-z0-9+.-]*:)/i)?.[1]?.toLowerCase();

    if (scheme == null) return url;

    return IMAGE_SCHEMES.includes(scheme) ? url : '';
}


/**
 * A picture, scaled into a fixed box.
 *
 * The box is the item and the <img> fills it, so `w` and `h` mean what they
 * mean for every other item and `fit` decides how the picture sits inside -
 * letterboxed, cropped, or stretched. The engine paginated against `h`, and an
 * image that grew to its natural size would undo that.
 *
 * Three states, told apart by `resolvedSrc`, which only the engine writes:
 *   a picture         - drawn
 *   engine, no picture - an empty frame; the report prints nothing there
 *   designer canvas   - a placeholder naming the field it will be read from,
 *                       since a frame with nothing in it cannot be found again
 */
function image(i) {
    const built = Object.prototype.hasOwnProperty.call(i, 'resolvedSrc');
    const src = imageSrc(built ? i.resolvedSrc : i.src);
    const fit = IMAGE_FITS.includes(i.fit) ? i.fit : 'contain';
    const opacity = imageOpacity(i);

    let inner = '';

    if (src) {
        inner = `<img src="${esc(src)}" alt="${esc(i.alt ?? '')}" ` +
            `style="object-fit:${fit}${opacity < 1 ? `;opacity:${opacity}` : ''}" draggable="false">`;
    } else if (!built) {
        const field = typeof i.field === 'string' ? i.field.trim() : '';
        inner = `<span class="image-empty">${field ? esc(`{${field}}`) : 'Image'}</span>`;
    }

    return `
    <div id="${esc(i.id)}" class="image" style="
    width:${px(i.w)}px;
    height:${px(i.h)}px;
    ${position(i)}
    " data-item-id="${esc(i.id)}" data-item-type="image">${inner}</div>
    `
}


/**
 * The pen a line is drawn with, as one CSS border shorthand.
 *
 * `lineStyle` is whitelisted rather than passed through, the way tableRule
 * already whitelists the grid's: the designer canvas draws straight from the
 * layout without asking the validator, so a value it does not recognise should
 * fall back to a rule rather than land in a style attribute.
 */
function stroke(style) {
    const thickness = Math.max(0, Number(style?.thickness ?? 1)) || 1;
    const pen = LINE_STYLES.includes(style?.lineStyle) ? style.lineStyle : 'solid';

    return `${thickness}px ${pen} ${css(style?.color, '#000000')}`;
}


/**
 * A rule, drawn down the middle of the item's box.
 *
 * The box is not the rule: a 1px hairline that *was* its box would be a 1px
 * target in the designer, and an item nobody can click is an item nobody can
 * edit. So the box is whatever `h` (or `w`, running vertically) says, and the
 * rule sits centred inside it - which is also where an eye expects a rule that
 * separates one thing from another to fall.
 *
 * The border goes on the inner span rather than the box, so that `w` and `h`
 * keep meaning what they mean for every other item.
 */
function line(i) {
    const vertical = i.orientation === 'vertical';
    const pen = stroke(i.style);

    return `
    <div id="${esc(i.id)}" class="line${vertical ? ' is-vertical' : ''}" style="
    width:${px(i.w)}px;
    height:${px(i.h)}px;
    ${position(i)}
    " data-item-id="${esc(i.id)}" data-item-type="line"><span class="line-mark"
        style="${vertical ? `border-left:${pen}` : `border-top:${pen}`}"></span></div>
    `
}


/** what a rule may be drawn in; anything else is not a rule */
export const LINE_STYLES = ['solid', 'dashed', 'dotted', 'double'];

/** a table's grid may also be drawn in nothing at all */
export const RULE_STYLES = [...LINE_STYLES, 'none'];


/**
 * The widest rule a table can be drawn with and still measure what it declares.
 *
 * .cell is box-sizing: border-box with a fixed height, so a rule is drawn
 * inside the row rather than added to it - until the two rules of a cell are
 * together taller than the row, at which point the cell has to grow and the
 * table stops being headerHeight + rows x rowHeight. Half the shallowest row
 * is the point where that starts, so that is the limit.
 *
 * @param {object} item the table
 * @returns {number} pixels
 */
export function maxRuleWidth(item) {
    const rowHeight = item.rowHeight ?? 0;
    const headerHeight = item.showHeader ? (item.headerHeight ?? rowHeight) : rowHeight;

    const shallowest = Math.min(rowHeight || Infinity, headerHeight || Infinity);

    return Number.isFinite(shallowest) ? Math.max(1, Math.floor(shallowest / 2)) : 1;
}


/**
 * A table's grid, as custom properties on the table itself.
 *
 * Set here and read by .cell rather than written onto every cell: a five
 * hundred row table has fifteen hundred cells, and the same border string
 * repeated that many times is markup nobody needs to send. Custom properties
 * inherit, so one declaration on the table reaches all of them.
 *
 * Only what the table actually declares is emitted, so a table that says
 * nothing keeps taking its colour from the stylesheet's own variable.
 *
 * @param {object} item the table
 * @returns {string} css declarations, or empty
 */
function tableRule(item) {
    const style = item.style ?? {};
    const out = [];

    /**
     * Whitelisted rather than passed through: the designer canvas draws
     * straight from the layout without asking the validator, and a border style
     * it does not recognise should fall back to the stylesheet rather than land
     * in a style attribute.
     */
    if (RULE_STYLES.includes(style.borderStyle)) {
        out.push(`--rs-rule-style:${style.borderStyle}`);
    }

    if (style.borderColor) out.push(`--rs-rule-color:${css(style.borderColor)}`);

    /**
     * The header's own colours, set here for the same reason the grid is: they
     * belong to every `th` in the table, and a table that says nothing about
     * them keeps taking the stylesheet's.
     */
    if (style.headerBackground) {
        out.push(`--rs-head-bg:${css(style.headerBackground)}`);
    }

    if (style.headerColor) out.push(`--rs-head-color:${css(style.headerColor)}`);

    /**
     * The cell font, which used to go nowhere at all: the rail offered a size
     * and a colour, report.css hard-coded 12px, and the two never met. It
     * matters more than it looks - the engine wraps a cell against this font,
     * so a table drawn in one and measured in another paginates to a row count
     * it does not print.
     */
    if (style.fontFamily) out.push(`--rs-cell-family:${css(style.fontFamily)}`);

    const size = Number(style.fontSize);
    if (Number.isFinite(size) && size > 0) out.push(`--rs-cell-size:${size}px`);

    if (style.color) out.push(`--rs-cell-color:${css(style.color)}`);

    /** one line and an ellipsis, for a column of figures that must not wrap */
    if (item.wrap === false) out.push('--rs-cell-wrap:nowrap');

    /**
     * Clamped rather than trusted: the rail will not offer a width past this,
     * but a hand-written layout can, and a rule that outgrows its row would
     * quietly undo the arithmetic pagination was done with.
     */
    const width = Number(style.borderWidth);

    if (Number.isFinite(width) && width > 0) {
        out.push(`--rs-rule-width:${Math.min(width, maxRuleWidth(item))}px`);
    }

    return out.length ? `${out.join(';')};` : '';
}


function table(i) {
    return `
    <table id="${esc(i.id)}" style="width:${px(i.w)}px;height:${px(i.measuredHeight)}px;${position(i)}${tableRule(i)}" data-item-id="${esc(i.id)}" data-item-type="table">
        ${i.groups ? groupedBody(i) : flatBody(i)}
    </table>
    `
}


/**
 * A cell's content, in a box of exactly the row's height.
 *
 * `height` on a `<tr>` is a minimum, not a height: a cell whose padding and
 * line box need more than that makes the row taller, and the table then outgrows
 * the `headerHeight + rows x rowHeight` the engine paginated against. A few
 * pixels a row is invisible until the fortieth row has pushed the detail band
 * over the page footer. So the padding lives on a box of a known height inside
 * the cell, and the cell itself adds nothing.
 *
 * @param {number} height the row height the engine budgeted
 * @param {string} align the column's text alignment
 * @param {*} value what the cell shows
 * @returns {string} markup
 */
function cell(height, align, value, lit = null) {
    /** a highlight's text: its colour, weight and slant, over the table's */
    const look = lit ? [
        lit.color ? `color:${css(lit.color)};` : '',
        lit.fontWeight ? `font-weight:${css(lit.fontWeight)};` : '',
        lit.fontStyle ? `font-style:${css(lit.fontStyle)};` : ''
    ].join('') : '';

    return `<div class="cell" style="height:${px(height)}px;text-align:${css(align, 'left')};${look}">` +
        `${esc(value)}</div>`;
}


/**
 * An image column's cell: the row's picture, fitted into the cell's box the
 * way an image item fits its own. The address is checked as an image item's
 * is; one that is refused, or missing, leaves the cell empty.
 * @param {number} height
 * @param {object} column
 * @param {*} value the row's value: the picture's URL
 * @returns {string}
 */
function imageCell(height, column, value) {
    const src = imageSrc(typeof value === 'string' ? value : '');
    const fit = IMAGE_FITS.includes(column.fit) ? column.fit : 'contain';

    return `<div class="cell cell-image" style="height:${px(height)}px">` +
        (src ? `<img src="${esc(src)}" alt="" style="object-fit:${fit}" draggable="false">` : '') +
        '</div>';
}


/** the column header row, shared by both table shapes */
function columnHeader(i) {
    /** what measure.js budgeted, which is taller than declared if a label wrapped */
    const height = i.headerMeasured ?? i.headerHeight ?? i.rowHeight;

    return `<thead>
        <tr style="height:${px(height)}px">
        ${i.columns.map(c => `<th style="width:${px(c.width)}px;">${cell(height, c.align, c.label)}</th>`).join("")}
        </tr>
    </thead>`;
}


/**
 * @param {object} i the table
 * @param {object[]} rows
 * @param {number[]} [heights] one per row, from measure.js; absent on the
 *   designer canvas, where nothing has been measured and every row is its
 *   declared height
 */
function dataRows(i, rows, heights) {
    return (rows || []).map((r, n) => {
        const height = heights?.[n] ?? i.rowHeight;

        return `<tr style="height:${px(height)}px">
        ${i.columns.map(c => {
            const lit = cellHighlight(i, c, r);
            const fill = lit?.background ? `background:${css(lit.background)};` : '';

            if (c.type === 'image') {
                return `<td style="width:${px(c.width)}px;${fill}">${imageCell(height, c, r[c.field])}</td>`;
            }

            return `<td style="width:${px(c.width)}px;${fill}">${cell(height, c.align, formatValue(r[c.field], c.format), lit)}</td>`;
        }).join("")}
        </tr>`;
    }).join("");
}


/**
 * A group band is a designed band with absolutely positioned items, so it is
 * dropped into a full-width cell that recreates the band box inside the table.
 */
function groupBandRow(band, colSpan, cls) {
    if (!band) return '';
    const height = band.measuredHeight > 0 ? band.measuredHeight : (band.height ?? 0);
    /** which level of a nested grouping, for a stylesheet that tells them apart */
    const level = Number.isInteger(band.level) ? ` data-group-level="${band.level}"` : '';
    /** a group band's own background, across the table's full width */
    const fill = band.background ? ` style="background:${css(band.background)}"` : '';
    return `<tr class="${cls}"${level}>
        <td colspan="${colSpan}" class="group-band-cell"${fill}>
            <div class="band" style="position:relative;height:${px(height)}px">${items(band.items)}</div>
        </td>
    </tr>`;
}


function flatBody(i) {
    return `
        ${i.showHeader ? columnHeader(i) : ""}
        <tbody>
            ${dataRows(i, i.row, i.rowHeights)}
        </tbody>
    `;
}


/**
 * One tbody per group fragment, so a group that survives a page break keeps its
 * header on the next page and only prints its footer on the fragment that ends it.
 *
 * A table grouped within its groups draws every header the fragment opens,
 * outermost first, and every footer it closes, innermost first - pagination
 * has already decided which those are.
 */
function groupedBody(i) {
    const colSpan = i.columns.length;

    return i.groups.map(g => {
        const { headers, footers } = fragmentBands(g);

        return `
        ${g.showHeader && i.showHeader ? columnHeader(i) : ""}
        <tbody>
            ${headers.map(band => groupBandRow(band, colSpan, "group-header")).join("")}
            ${dataRows(i, g.rows, g.rowHeights)}
            ${footers.map(band => groupBandRow(band, colSpan, "group-footer")).join("")}
        </tbody>
    `;
    }).join("");
}


/**
 * A fragment's group bands, in drawing order. The same reading as the engine's
 * fragmentBandsOf, kept here so render/ stays free of the engine: a fragment
 * built before nested groups, or by the designer, has only the single
 * headerBand and footerBand.
 */
export function fragmentBands(g) {
    const headers = Array.isArray(g.headerBands) ? g.headerBands : [g.headerBand];
    const footers = Array.isArray(g.footerBands)
        ? g.footerBands
        : [g.showFooter ? g.footerBand : null];

    return { headers: headers.filter(Boolean), footers: footers.filter(Boolean) };
}
