/**
 * render.js takes the pages json and turns it into the preview's markup.
 *
 * It owns page and band composition only - where a band sits on a paginated
 * page, and how the page box is drawn. Drawing the items inside a band lives in
 * items.js, because the designer canvas needs that half and none of this one.
 */

import { items, esc, px, pageBackground, hasBackgroundBox, imageOpacity, imageSrc, bandsInOrder, stacksByPage, stackedItems, STACK } from './items.js';
import { pageIndexes } from './pages.js';


/**
 * The page margins, as padding.
 *
 * Every length goes through px() on the way into a style attribute. The page
 * block is the layout's, buildPages does not run the validator over it, and a
 * margin that arrived as a string writes `padding-top:undefinedpx` - or worse,
 * closes the attribute.
 */
const padding = (m) => `padding-top:${px(m?.top)}px;padding-left:${px(m?.left)}px;` +
    `padding-bottom:${px(m?.bottom)}px;padding-right:${px(m?.right)}px;`


/**
 * The whole report's markup: every page, in a stack.
 *
 * `pages` picks some of them - indexes into json.pages from 0, or a range of
 * printed page numbers such as "1-3, 5" - for printing a few pages through the browser. Each page keeps its
 * own number, because the engine wrote it into the page when it built it.
 *
 * It is synchronous and quick, so it takes no onProgress or signal; the
 * renderers that draw pixels or PDF do.
 *
 * @param {object} json a buildPages result
 * @param {object} [options]
 * @param {number[]|string} [options.pages] which pages; all of them by default
 * @returns {string}
 */
export function render(json, options = {}) {
    const pageConf = json.page;
    const pages = options.pages === undefined || options.pages === null
        ? json.pages
        : pageIndexes(json, options.pages).map(n => json.pages[n]);

    let html = `
        <main id="main-page">
            ${pages.map(p => renderPage(p, pageConf)).join('')}
        </main>
    `;
    return html;
}


/**
 * One page's markup, the <section> render() puts in its stack for each page.
 *
 * The viewer shows one page at a time, so it draws them one at a time too: a
 * long report's 500 pages written out up front cost seconds before the first
 * one could be read, and were then hidden.
 *
 * @param {object} p a page from buildPages
 * @param {object} pageConf the layout's page block
 * @returns {string}
 */
export function renderPage(p, pageConf) {
    return `
                <section id="page-${esc(p.pageNO)}" class="page"  style="height:${px(pageConf.height)}px; width:${px(pageConf.width)}px; ${padding(pageConf.margin)};position:relative">
                    ${backgroundHtml(pageConf)}${page(p, pageConf)}
                </section>
                `;
}


/**
 * The page background, across the padding the margins are drawn as. It comes
 * first and every band after it is positioned, so the bands paint over it.
 */
function backgroundHtml(pageConf) {
    const bg = pageBackground(pageConf);
    if (!bg) return '';
    const opacity = imageOpacity(bg);
    if (opacity === 0) return '';
    const style = `object-fit:${bg.fit}${opacity < 1 ? `;opacity:${opacity}` : ''};pointer-events:none`;
    if (!hasBackgroundBox(pageConf.background)) {
        return `<img class="page-background" src="${esc(imageSrc(bg.src))}" alt="" draggable="false" ` +
            `style="position:absolute;inset:0;width:100%;height:100%;${style}">`;
    }
    /* a background with a box of its own sits in a sheet-sized frame that hides what passes the sheet's edge */
    return '<div class="page-background-frame" style="position:absolute;inset:0;overflow:hidden;pointer-events:none">' +
        `<img class="page-background" src="${esc(imageSrc(bg.src))}" alt="" draggable="false" ` +
        `style="position:absolute;left:${px(bg.x)}px;top:${px(bg.y)}px;width:${px(bg.w)}px;height:${px(bg.h)}px;${style}"></div>`;
}


function page(page, pageConf) {
    /**
     * copy before sorting - the page list is the seam every other consumer
     * reads, and render has no business reordering it in place.
     * A band type render does not know about sorts to the end, not the front.
     */
    let sortedPage = bandsInOrder(page.bands);

    /**
     * Stacked by page, each item gets a z-index from its place among all of
     * them. The bands are positioned without one, so they make no stacking
     * context of their own and the items' z-indexes compete across bands.
     */
    if (stacksByPage(pageConf)) {
        const z = new Map(stackedItems(sortedPage).map(({ item }, n) => [item, n + 1]));
        sortedPage = sortedPage.map(band => ({ ...band, items: (band.items ?? []).map(item => ({ ...item, [STACK]: z.get(item) })) }));
    }

    let pageHtmlStr = [];


    for (const band of sortedPage) {
        pageHtmlStr.push(bandConversion(band, page.pageNO, pageConf))
    }

    return pageHtmlStr.join('');
}


/**
 * Bands are anchored, not stacked: the engine gave each one the top of its zone,
 * so a page whose detail ran short still prints its footer on the bottom edge.
 * Without a `top` - an older page list, or a band the engine did not place - it
 * falls back to flowing, which is what this used to do for everything.
 */
function bandConversion(comp, pageNO, pageConf) {
    const anchored = Number.isFinite(comp.top);
    const margin = pageConf?.margin ?? { top: 0, left: 0, right: 0 };

    /**
     * An absolutely positioned child anchors to its ancestor's *padding* box,
     * and the page draws its margins as padding - so the margins have to be
     * added back here, or every band would sit inside them.
     */
    const box = anchored
        ? `position:absolute;top:${px(comp.top) + px(margin.top)}px;` +
          `left:${px(margin.left)}px;right:${px(margin.right)}px;`
        : `position:relative;`;

    /** the zone is the height; a band that outgrew it keeps its measured height */
    const height = Math.max(comp.zoneHeight ?? 0, comp.measuredHeight ?? 0);

    return `
    <div class="band" id="${esc(comp.type)}-${esc(pageNO)}" style="${box}${height > 0 ? `height:${px(height)}px` : ""}" data-band-type="${esc(comp.type)}">
        ${items(comp.items)}
    </div>
    `
}
