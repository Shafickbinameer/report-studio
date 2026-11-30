
import { pageRegions, bandZoneHeight } from './regions.js';
import { levelsOf, groupFrame, fragmentBandsOf, startsPage } from './tables.js';
import { designHeight, total, headerHeightFor, bandsHeight } from './measure.js';
import { formatValue, percentFormat } from './format.js';
import { PERCENTAGE, shownValue } from './group.js';
import { soleKey, PAGE_TOTALS } from './resolve.js';
import { highlightFor } from './highlight.js';
import { formulaOf } from './formula.js';


const REGEX = /\{([^{}]+)\}/g;

/** placeholders only this stage can resolve, once the page count is known */
const PAGE_KEYS = ['page', 'totalPages'];



/**
 * Lays a measured layout out on pages. The layout handed in is left as it
 * was; what comes back is a copy, with its `pages`.
 * @param {object} json a measure() result
 * @returns {object}
 */
export function paginate(json) {
    return paginateInPlace(structuredClone(json));
}


/**
 * paginate() without the copy: lays out `json` itself and adds its `pages`.
 *
 * For buildPages, which hands over a layout measure has only just written
 * and nobody else holds - copying it would copy every row of the report once
 * more, for nothing. Rows are only read here, never written.
 *
 * @param {object} json a measure() result this caller owns
 * @returns {object} the same object, with its pages
 */
export function paginateInPlace(json) {
    const paginateJSON = json;


    let context = {
        page: paginateJSON.page,
        bands: paginateJSON.bands,
        assignedBands: {
            reportHeader: paginateJSON.bands.find(b => b.type === "reportHeader"),
            reportFooter: paginateJSON.bands.find(b => b.type === "reportFooter"),
            pageHeader: paginateJSON.bands.find(b => b.type === "pageHeader"),
            pageFooter: paginateJSON.bands.find(b => b.type === "pageFooter"),
            detail: paginateJSON.bands.find(b => b.type === "detail"),
        }
    };


    context.availableHeight = calAvailableHeight(paginateJSON.page);

    /**
     * Bands are anchored to zones rather than stacked, so a short detail band
     * no longer drags the page footer up off the bottom edge.
     */
    context.regionsFor = (pageNO, isLastPage) => pageRegions({
        bands: context.assignedBands,
        contentHeight: context.availableHeight,
        isFirstPage: pageNO === 1,
        isLastPage
    });


    const flowBands = paginateJSON.bands.filter(
        b => ![
            "reportHeader",
            "reportFooter",
            "pageHeader",
            "pageFooter",
            "groupHeader",
            "groupFooter"
        ].includes(b.type)
    );

    paginateJSON.pages = resolve(calPages(flowBands, context), paginateJSON);

    return paginateJSON;
}


/**
 * Pages whose detail is laid out by someone else - a sheet of labels - with
 * everything else a page has done here as for any report: the page header and
 * footer in their zones, the report header on the first page, {page} and
 * {totalPages}, page totals and showOn.
 *
 * `fill` is asked for each page's detail items in turn, given the page's
 * detail zone, and says null when there is nothing left to place. Items are
 * in the detail band's own space, as a band's always are.
 *
 * @param {object} json a measured layout: its header and footer bands are used
 * @param {(zone: {top: number, height: number}, pageNO: number) => object[]|null} fill
 * @returns {object} json, with its pages
 */
export function paginateWith(json, fill) {
    const find = (type) => json.bands.find(b => b.type === type);

    const context = {
        page: json.page,
        bands: json.bands,
        assignedBands: {
            reportHeader: find('reportHeader'),
            pageHeader: find('pageHeader'),
            pageFooter: find('pageFooter'),
            detail: find('detail')
        }
    };
    context.availableHeight = calAvailableHeight(json.page);
    context.regionsFor = (pageNO) => pageRegions({
        bands: context.assignedBands,
        contentHeight: context.availableHeight,
        isFirstPage: pageNO === 1,
        isLastPage: false
    });

    const detail = context.assignedBands.detail ?? { type: 'detail', items: [] };
    const pages = [];

    /** a guard: a fill that never says it is done is a bug, not a report of a million pages */
    for (let pageNO = 1; pageNO <= 100000; pageNO++) {
        const page = newPage(pageNO, context);
        const items = fill(page.regions.detail, pageNO);

        if (items === null && pages.length > 0) break;

        page.bands.push({ ...detail, items: items ?? [], measuredHeight: page.regions.detail.height });
        pages.push(page);

        if (items === null) break;
    }

    anchorBands(pages);
    json.pages = resolve(pages, json);
    return json;
}


/**
 * How many rows starting at `from` fit in `room` px.
 *
 * A table used to be sliced with a division, because every row was the same
 * height. A row is now as tall as its own text wraps to, so the only honest
 * answer is to add them up until one does not fit.
 *
 * @param {number[]} heights every row's height, in order
 * @param {number} from the first row still to be placed
 * @param {number} room the space below the table's top on this page
 * @param {number} [limit] never return more than this many
 * @returns {number} rows to take, possibly zero
 */
function rowsThatFit(heights, from, room, limit = Infinity) {
    let used = 0;
    let taken = 0;

    while (from + taken < heights.length && taken < limit) {
        const next = used + heights[from + taken];
        if (next > room) break;

        used = next;
        taken++;
    }

    return taken;
}


/**
 * A copy of a table for one page's slice of it, with `parts` - the slice's
 * rows or groups, where it sits, how tall it is - in place of the table's own.
 *
 * Only what the slice keeps is copied. The table it is cut from holds every
 * row of the report, and copying all of them for each page, only to replace
 * them with that page's share, made a report's build time grow with pages x
 * rows: 29,000 rows over 509 pages took a minute and a half, nearly all of it
 * copying. The keys keep their order, as the copy-then-assign this replaced
 * left them.
 *
 * @param {object} item a table
 * @param {object} parts what the slice has of its own
 * @returns {object}
 */
function sliceOf(item, parts) {
    const shell = {};
    for (const [key, value] of Object.entries(item)) {
        shell[key] = Object.hasOwn(parts, key) ? undefined : value;
    }

    return Object.assign(structuredClone(shell), parts);
}


/** the height of one slice of rows */
function sliceHeight(heights, from, count) {
    return total(heights.slice(from, from + count));
}


/**
 * A table's row heights, however the table came by them.
 *
 * measure.js writes them on; a table drawn straight from a layout - the
 * designer canvas - has none, and every row is the height it declares.
 *
 * @param {object} item a table
 * @param {object[]} rows the rows being placed
 * @param {number[]} [heights] what measure.js worked out, if it ran
 * @returns {number[]}
 */
function heightsFor(item, rows, heights) {
    if (Array.isArray(heights) && heights.length === (rows ?? []).length) {
        return heights;
    }

    return (rows ?? []).map(() => item.rowHeight ?? 0);
}


function calPages(bands, context) {
    let pages = [];

    // initial page creation
    let currentPage = newPage(1, context);
    pages.push(currentPage);

    // spreading the report header and footer from the context.assignedBands
    const { assignedBands, availableHeight } = context;
    const { reportFooter, reportHeader, pageHeader, pageFooter } = assignedBands;

    /**
     * The detail zone of a continuation page - no report header, no report
     * footer, so it is the largest zone any page offers. Nothing can be split
     * smaller than this, which makes it the yardstick for "will this fit at all".
     */
    const freshPageHeight = context.regionsFor(2, false).detail.height;

    /** the report header now owns a zone; newPage placed it on page 1 already */
    if (reportHeader && currentPage.regions.detail.height <= 0) {
        console.warn(
            `The header zones leave no room for detail on page 1. ` +
            `Reduce the reportHeader or pageHeader height.`
        );
    }


    // looping the flow band and calculation the items
    // that can be fit inside the currentPage
    // conditions : 1. when page has no more place left and incoming item is not table
    // 2. when the is no more place and left and incoming item is table
    // if the incoming item is table then checks the row length . and based on the available space allocate the row

    /**
     * The lowest edge, in band coordinates, that anything placed on the current
     * page has reached. Items are drawn absolutely at their `y` inside the band
     * box, so what an item costs its zone is `y + measuredHeight` - the same
     * figure measure.js and render.js work from. Adding heights the way a flow
     * layout would leaves the gap above an item unpaid for, and the band then
     * runs past its zone straight over the page footer.
     */
    let bandBottom = 0;

    /**
     * How far the band's coordinate space has been shifted up on the current
     * page. A band taller than a page is continued by moving whatever did not
     * fit to the top of the next zone rather than redrawing it at the same `y`,
     * which would only overflow the new page in the same place.
     */
    let carry = 0;

    /**
     * What every item placed on this page was designed to end at, and what it
     * actually ended at - both in the band space of this page.
     *
     * Two kinds of item are only as tall as their data makes them: a table,
     * which is its header plus however many rows arrive, and a text box, which
     * wraps to as many lines as the words need. Neither is usually the last
     * thing in a band - a total under the rows, a second line of the address
     * under the first - and everything below was placed at the `y` it was
     * given, which was measured against the size the designer drew.
     *
     * So what sits below something that grew has to float down with it, which
     * is what this list is for.
     */
    let grown = [];


    /** the detail zone of the page being filled, which page 1 may shrink */
    const detailZone = () => currentPage.regions.detail.height;

    /**
     * Moves to a fresh page, handing the band built so far to the page being
     * left behind. Everything a page break has to remember lives here so the
     * call sites cannot drift apart.
     * @param {object} calBand the band under construction
     * @param {object} band its template, for the replacement
     * @param {number} shiftTo the band-space y that becomes the top of the new page
     * @returns {object} the new, empty calBand
     */
    const breakPage = (calBand, band, shiftTo) => {
        if (calBand.items.length > 0) currentPage.bands.push(byLayer(calBand));

        currentPage = newPage(pages.length + 1, context);
        pages.push(currentPage);
        bandBottom = 0;
        carry = shiftTo;

        /** whatever grew on this page did not grow on the next one */
        grown = [];

        return { ...band, items: [] };
    };

    /**
     * Records a placed item against the page and its band.
     * @param {object} calBand
     * @param {object} placed the item as it will be drawn, y and height final
     */
    const place = (calBand, placed) => {
        calBand.items.push(placed);

        bandBottom = Math.max(bandBottom, (placed.y ?? 0) + (placed.measuredHeight ?? 0));

        calBand.measuredHeight = bandBottom;
        currentPage.usedHeight = (availableHeight - detailZone()) + bandBottom;
    };

    /**
     * How far down what is already on the page pushes something designed to
     * start at `top`.
     *
     * Only what is *above* it counts, and above means the whole box is: an item
     * level with a table's rows or beside a wrapping paragraph is not under it
     * and is not moved by it.
     *
     * The shift is the difference between where those items were designed to
     * end and where they really ended - not the sum of how much each one grew.
     * Two paragraphs side by side that each wrap one extra line push what is
     * under them down by one line, not by two; and a table with fewer rows than
     * it was drawn with gives the space back rather than leaving a hole.
     *
     * @param {number} top the item's y, less the carry - so, on this page
     * @returns {number} px, negative when what is above ended early
     */
    const shiftBelow = (top) => {
        let designed = -Infinity;
        let actual = -Infinity;

        for (const box of grown) {
            if (box.designBottom > top) continue;

            designed = Math.max(designed, box.designBottom);
            actual = Math.max(actual, box.actualBottom);
        }

        return designed === -Infinity ? 0 : actual - designed;
    };

    /**
     * Where an item is drawn, in the band space of the page it lands on: the
     * `y` in the file, less the carry of a band continued onto a new page, plus
     * whatever grew above it. An item keeps the gap it was designed with - ten
     * pixels under the last row stays ten pixels under the last row, however
     * many rows there turn out to be.
     *
     * @param {number} itemY the item's y as designed
     * @returns {number}
     */
    const pageY = (itemY) => {
        const top = itemY - carry;
        return top + shiftBelow(top);
    };


    for (const band of bands) {
        let calBand = {
            ...band,
            items: []
        };

        /** the shift belongs to one band's coordinate space, not to the page */
        carry = 0;

        /** and so does what grew inside it */
        grown = [];

        /**
         * Top to bottom, not file order. Items are absolutely positioned, so
         * where one sits on the page is its `y` and nothing else - walking them
         * in declaration order let a header text written after the table get
         * carried to whatever page the table happened to end on.
         */
        const ordered = [
            ...band.items,
            ...(band.collapsed ?? []).map(space => ({ collapsed: true, y: space.y, h: space.h }))
        ].sort((a, b) => (a.y ?? 0) - (b.y ?? 0));

        for (const [index, item] of ordered.entries()) {
            const itemY = item.y ?? 0;

            /**
             * Where a hidden item would have been (group.js took it out over its
             * `visibleWhen`). It is booked as an item that grew to nothing, so
             * what sat under it floats up by its height - the same arithmetic
             * that moves things down under a table that grew. Anything beside it
             * that reaches as low still holds the line, as it would anyway.
             */
            if (item.collapsed) {
                grown.push({
                    designBottom: (itemY - carry) + item.h,
                    actualBottom: pageY(itemY)
                });
                continue;
            }

            /**
             * `keepTogether` - a table that fits one page is not split over two -
             * and `keepWithNext` - a heading does not end a page with what it
             * heads on the next. Either moves the item to a fresh page when
             * what has to stay together does not fit what is left of this one
             * but would fit an empty page. On an emptied page there is nowhere
             * better to go, and asking again would be a blank page.
             */
            const keep = keepHeight(item, ordered, index);
            if (keep !== null
                && (calBand.items.length > 0 || pageY(itemY) > 0)
                && pageY(itemY) + keep > detailZone()
                && keep <= freshPageHeight) {
                calBand = breakPage(calBand, band, itemY);
            }

            const localBottom = pageY(itemY) + item.measuredHeight;

            if (localBottom > detailZone() && item.type != "table") {
                /**
                 * An item taller than an empty zone overflows wherever it goes,
                 * so spending a page break on it only buys a blank page.
                 */
                if (item.measuredHeight > freshPageHeight) {
                    console.warn(
                        `Item "${item.id}" is ${Math.ceil(item.measuredHeight)}px tall, past the ` +
                        `${freshPageHeight}px detail zone of an empty page; it will overflow.`
                    );
                } else {
                    calBand = breakPage(calBand, band, itemY);
                }

                place(calBand, { ...structuredClone(item), y: pageY(itemY) });
            }
            /**
             * A table goes down the splitting path when it overflows - or when
             * one of its groups has to start a page, which a table placed whole
             * on the page it starts on would never do.
             */
            else if (item.type == "table"
                && (localBottom > detailZone() || breaksPages(item))) {

                /**
                 * Where the next slice of this table starts inside the band. The
                 * first slice keeps the y the designer gave it, because whatever
                 * sits above it is on this page too. A continuation slice has
                 * nothing above it, so it starts at the top of the zone rather
                 * than leaving that gap blank on every page.
                 *
                 * pageY, not the designed y less the carry: a table under
                 * another table starts under however far the first one really
                 * reached, the same as a fixed item does. Placed at its designed
                 * y it drew straight over the rows above it.
                 */
                let tableY = pageY(itemY);

                // when the table has group
                if (item.groups) {
                    /**
                     * What a fragment draws around its rows - column labels, the
                     * headers of every level it opens, the footers of every level
                     * it closes - is groupFrame's to say, the same rule measure.js
                     * sized the table by. A table grouped at one level frames every
                     * fragment the same way; a nested one does not, so the frame
                     * is asked for afresh for each slice rather than added up once.
                     */
                    const tblHeaderHgt = item.headerMeasured ?? headerHeightFor(item);
                    const levels = levelsOf(item);

                    /** what the bands and labels around one fragment's rows cost */
                    const frameOf = (grp, firstOnPage, ends) => {
                        const frame = groupFrame(item, grp, firstOnPage, ends);
                        return {
                            frame,
                            above: (frame.columnHeader ? tblHeaderHgt : 0) + bandsHeight(frame.headers),
                            below: bandsHeight(frame.footers)
                        };
                    };

                    /** the tallest row anywhere in the table, since any group may hold it */
                    const tallest = Math.max(
                        item.rowHeight ?? 0,
                        ...(item.groups ?? []).flatMap(grp =>
                            heightsFor(item, grp.rows, grp.rowHeights)));

                    /**
                     * The most a slice can need: the labels, every level's
                     * header, one row and every level's footer - a group that is
                     * the last of its region and of its city at once.
                     */
                    const reservedSpace = tblHeaderHgt + tallest
                        + total(levels.map(level => level?.header?.measuredHeight ?? 0))
                        + total(levels.map(level => level?.footer?.measuredHeight ?? 0));

                    /**
                     * same trap as the ungrouped path: if the minimum viable slice
                     * (table header + group headers + one row + group footers) is
                     * taller than an empty page we would allocate pages forever.
                     */
                    const sliceFitsAnyPage = reservedSpace <= freshPageHeight;

                    if (!sliceFitsAnyPage) {
                        console.warn(
                            `Table "${item.id}": table header + group headers + one row + group footers ` +
                            `(${reservedSpace}px) exceeds the ${freshPageHeight}px printable page. ` +
                            `Falling back to one row per page; rows will overflow their page.`
                        );
                    }

                    /**
                     * How many rows of a group fit in {room} px.
                     *
                     * The group footers only print on the fragment that finishes
                     * the group, so they are reserved only when this page could
                     * actually finish it. Without that the last slice of a group
                     * added footer height that nobody had budgeted for, and the
                     * detail band grew past its zone straight over the page footer.
                     *
                     * When the rows would fit but the footers would not, one row is
                     * deliberately held back so the footers land on the next page
                     * beside a row rather than alone.
                     * @param {number[]} heights the group's row heights, in order
                     * @param {number} from the first row of this group still unplaced
                     * @param {number} room px left in the detail zone below the table top
                     * @param {number} rowsLeft rows still unplaced in this group
                     * @param {number} above labels and headers over this slice
                     * @param {number} below footers under it, if it ends the group
                     * @returns {number} rows to place now, possibly 0
                     */
                    const fitRows = (heights, from, room, rowsLeft, above, below) => {
                        const body = room - above;

                        const withFooter = rowsThatFit(heights, from, body - below, rowsLeft);

                        /** the group ends here, so its footers have to fit here too */
                        if (rowsLeft <= withFooter) return rowsLeft;

                        return Math.min(
                            rowsThatFit(heights, from, body, rowsLeft),
                            rowsLeft - 1
                        );
                    };


                    /** the fragments placed on the page being built */
                    let calGroups = [];

                    let calItemHeight = 0; // used to cal the item hgt


                    /**
                     * Each innermost group in turn - for a one-level table, each
                     * group. A group that does not fit what is left of a page has
                     * as many rows placed as do, and carries on at the top of the
                     * next with its headers drawn again.
                     */
                    for (const [n, grp] of item.groups.entries()) {

                        /**
                         * A group at a level that says `newPage` closes the page
                         * the group before it is on, whatever room is left.
                         */
                        if (startsPage(item, grp, n) && calGroups.length > 0) {
                            place(calBand, sliceOf(item, {
                                groups: calGroups, y: tableY, measuredHeight: calItemHeight
                            }));

                            calBand = breakPage(calBand, band, itemY);
                            calGroups = [];
                            calItemHeight = 0;
                            tableY = 0;
                        }

                        /**
                         * A level that says `keepTogether` keeps each of its groups -
                         * headers, rows, footers and any groups inside - on one page.
                         * When the group starting here would not fit what is left of
                         * this page but would fit an empty one, it starts the next.
                         * One taller than an empty page splits as any group does:
                         * keeping it together is not possible, and trying forever is
                         * a hang.
                         */
                        const kept = keptBlock(item, n, freshPageHeight, frameOf);
                        if (kept !== null) {
                            const room = detailZone() - tableY - calItemHeight;
                            const pageHasSomething = calGroups.length > 0
                                || calBand.items.length > 0 || tableY > 0;

                            if (kept > room && pageHasSomething) {
                                if (calGroups.length > 0) {
                                    place(calBand, sliceOf(item, {
                                        groups: calGroups, y: tableY, measuredHeight: calItemHeight
                                    }));
                                }

                                calBand = breakPage(calBand, band, itemY);
                                calGroups = [];
                                calItemHeight = 0;
                                tableY = 0;
                            }
                        }

                        let currIdx = 0;
                        const rowLen = grp.rows.length;
                        const heights = heightsFor(item, grp.rows, grp.rowHeights);

                        /**
                         * A group with no rows to draw - a summary, which prints its
                         * footers alone - is still placed once, as its bands.
                         */
                        let placedEmpty = false;

                        while (currIdx < rowLen || (rowLen === 0 && !placedEmpty)) {

                            /** the table starts at tableY, so only what is below it is usable */
                            const roomHgt = detailZone() - tableY - calItemHeight;

                            const firstOnPage = calGroups.length === 0;

                            /** a page we have already emptied cannot be emptied again - take the slice as is */
                            const isFreshPage = firstOnPage
                                && calBand.items.length === 0
                                && tableY === 0
                                && detailZone() >= freshPageHeight;

                            const { above } = frameOf(grp, firstOnPage, false);
                            const { below } = frameOf(grp, firstOnPage, true);

                            if (rowLen === 0) {
                                if (above + below > roomHgt && !isFreshPage) {
                                    if (calGroups.length > 0) {
                                        place(calBand, sliceOf(item, {
                                            groups: calGroups, y: tableY, measuredHeight: calItemHeight
                                        }));
                                    }

                                    calBand = breakPage(calBand, band, itemY);
                                    calGroups = [];
                                    calItemHeight = 0;
                                    tableY = 0;
                                    continue;
                                }

                                const { frame } = frameOf(grp, firstOnPage, true);
                                calItemHeight += above + below;
                                calGroups.push(groupFragment(grp, frame, [], [], true));
                                placedEmpty = true;
                                continue;
                            }

                            /**
                             * Rows this page can take. fitRows reserves the group
                             * footers whenever the group would end here, so the
                             * slice it hands back always fits the detail zone.
                             */
                            let canFitRows = fitRows(
                                heights, currIdx, roomHgt, rowLen - currIdx, above, below);

                            /**
                             * A page we have already emptied cannot be emptied again,
                             * so place a row regardless - an oversized slice overflows
                             * one page, while asking for another empty page forever
                             * hangs the whole render.
                             */
                            if (canFitRows < 1 && isFreshPage) canFitRows = 1;

                            /** nothing fits in what is left - carry the group to a new page */
                            if (canFitRows < 1) {
                                if (calGroups.length > 0) {
                                    place(calBand, sliceOf(item, {
                                        groups: calGroups, y: tableY, measuredHeight: calItemHeight
                                    }));
                                }

                                calBand = breakPage(calBand, band, itemY);
                                calGroups = [];
                                calItemHeight = 0;
                                tableY = 0;
                                continue;
                            }

                            const rows = grp.rows.slice(currIdx, currIdx + canFitRows);
                            const slice = heights.slice(currIdx, currIdx + canFitRows);

                            currIdx += rows.length;

                            const hasMoreRows = currIdx < rowLen;

                            const { frame, above: drawnAbove, below: drawnBelow } =
                                frameOf(grp, firstOnPage, !hasMoreRows);

                            calItemHeight += total(slice) + drawnAbove + drawnBelow;

                            calGroups.push(groupFragment(grp, frame, rows, slice, !hasMoreRows));
                        }
                    }

                    if (calGroups.length > 0) {
                        /** measure after the push so the band height includes its own table */
                        place(calBand, sliceOf(item, {
                            groups: calGroups, y: tableY, measuredHeight: calItemHeight
                        }));

                        calGroups = [];
                    }

                } else {
                    const rowLen = item.row.length;
                    let currIdx = 0;

                    const tblHeaderHgt = item.headerMeasured ?? headerHeightFor(item);

                    /** as tall as each row wrapped to, or its declared height */
                    const heights = heightsFor(item, item.row, item.rowHeights);

                    /**
                     * a row taller than an empty page can never be placed by the normal
                     * rule, and asking for a new page forever is an infinite loop.
                     * detect it once, up front, and fall back to one row per page.
                     *
                     * The tallest one is what decides it now: with wrapping, one
                     * row of a thousand can be the one that does not fit.
                     */
                    const tallest = Math.max(item.rowHeight ?? 0, ...heights);
                    const rowFitsAnyPage = freshPageHeight - tblHeaderHgt >= tallest;

                    if (!rowFitsAnyPage) {
                        console.warn(
                            `Table "${item.id}": its tallest row is ${Math.ceil(tallest)}px, ` +
                            `which with the ${tblHeaderHgt}px header exceeds the ` +
                            `${freshPageHeight}px printable page. Falling back to one row ` +
                            `per page; rows will overflow their page.`
                        );
                    }

                    while (currIdx < rowLen) {
                        /** the table starts at tableY, so only what is below it is usable */
                        const roomHgt = detailZone() - tableY;

                        let canFitRows = rowsThatFit(
                            heights, currIdx, roomHgt - tblHeaderHgt, rowLen - currIdx);

                        /** on a page we have already emptied, take one row anyway so currIdx advances */
                        const isFreshPage = calBand.items.length === 0
                            && tableY === 0
                            && detailZone() >= freshPageHeight;

                        if (canFitRows < 1 && isFreshPage) canFitRows = 1;

                        if (canFitRows < 1) {
                            /** anything already placed on this page must land before we leave it */
                            calBand = breakPage(calBand, band, itemY);
                            tableY = 0;
                            continue;
                        }

                        canFitRows = Math.min(canFitRows, rowLen - currIdx);

                        const rows = item.row.slice(currIdx, currIdx + canFitRows);

                        const occHgt =
                            sliceHeight(heights, currIdx, canFitRows) + tblHeaderHgt;

                        place(calBand, sliceOf(item, {
                            row: rows,
                            /** the slice carries its own heights, so the renderer needs no arithmetic */
                            rowHeights: heights.slice(currIdx, currIdx + canFitRows),
                            y: tableY,
                            measuredHeight: occHgt
                        }));

                        currIdx += rows.length;
                        const hasMoreRows = currIdx < rowLen;

                        /**
                         * only push when we are leaving this page behind
                         * the final partial band is handed to the flush after the item loop
                         */
                        if (hasMoreRows) {
                            calBand = breakPage(calBand, band, itemY);
                            tableY = 0;
                        }
                    }
                }

            }
            else {
                /**
                 * a grouped table that never splits still has to reach render as
                 * fragments, otherwise its group bands only appear on reports long
                 * enough to overflow.
                 */
                const placed = item.type === "table" && item.groups
                    ? { ...item, groups: wholeGroupFragments(item) }
                    : item;

                place(calBand, { ...structuredClone(placed), y: pageY(itemY) });
            }

            /**
             * The item has landed. Whatever it turned out to be worth is what
             * the items still to be placed have to clear, so record it.
             *
             * It is read back out of the band rather than remembered, because
             * the branches above place an item by several routes - whole,
             * split, grouped - and what they all agree on is that the last
             * thing to reach the band being built is this item.
             */
            const drawn = [...calBand.items]
                .reverse()
                .find(one => one.id === item.id);

            if (drawn) {
                grown.push({
                    designBottom: (itemY - carry) + designHeight(item),
                    actualBottom: (drawn.y ?? 0) + (drawn.measuredHeight ?? 0)
                });
            }
        }

        /** after the loop if their is any kind of data is their in calBand */
        if (calBand.items.length > 0) {
            currentPage.bands.push(byLayer(calBand));
            calBand = {
                ...band, items: []
            };
        }

    }


    /**
     * The report footer takes a zone above the page footer on the last page,
     * which shrinks that page's detail zone. If the detail already filled more
     * than the smaller zone allows, the footer starts a page of its own.
     */
    if (reportFooter) {
        const zone = bandZoneHeight(reportFooter, availableHeight);

        if (currentPage.usedHeight + zone > availableHeight) {
            currentPage = newPage(pages.length + 1, context);
            pages.push(currentPage);
        }

        currentPage.bands.push(structuredClone(reportFooter));
        currentPage.usedHeight += zone;
    }

    /** the last page is only known now, so its zones are recomputed here */
    const lastPage = pages[pages.length - 1];
    lastPage.regions = context.regionsFor(lastPage.pageNO, Boolean(reportFooter));

    anchorBands(pages);

    return pages;
}


/**
 * A finished band's items in the order they are drawn, bottom to top.
 *
 * Items are placed - and so drawn - top to bottom by `y`, which puts a frame
 * behind what sits inside it. An item may say otherwise with `layer`: in a
 * band where any item has one, items are drawn by layer, lowest first, and
 * those on the same layer (0 when unset) keep their top-to-bottom order. A
 * designer that lets a person bring something to the front writes layers.
 *
 * Only done once a band is finished on its page: while it is being built, the
 * last item in it is the one just placed, which the float-down bookkeeping
 * reads.
 * @param {object} calBand the band as built for one page
 * @returns {object} calBand, sorted in place
 */
function byLayer(calBand) {
    const layerOf = (item) => (Number.isFinite(item.layer) ? item.layer : 0);
    if (calBand.items.some(item => Number.isFinite(item.layer))) {
        calBand.items.sort((a, b) => layerOf(a) - layerOf(b));
    }
    return calBand;
}


/**
 * Gives every placed band the top of its zone, in coordinates relative to the
 * printable area. This is what the renderer positions against, and it is the
 * whole point of the exercise: the page footer's top comes from the bottom of
 * the page, never from how far the detail happened to reach.
 * @param {object[]} pages
 */
function anchorBands(pages) {
    for (const page of pages) {
        for (const band of page.bands) {
            const zone = page.regions[band.type] ?? page.regions.detail;

            band.top = zone.top;
            band.zoneHeight = zone.height;
        }
    }
}

/**
 * How tall the block a `keepTogether` level wants kept on one page is, for
 * the group starting at leaf `n` - or null when no level asks for it here.
 *
 * Every level that opens a group at this leaf and says keepTogether is asked,
 * outermost first: the region whole if a page can hold it, else the city. A
 * level whose group is taller than an empty page cannot be kept together and
 * is passed over for the one inside it.
 *
 * @param {object} item the table
 * @param {number} n the leaf about to be placed
 * @param {number} fresh the detail zone of an empty page
 * @param {Function} frameOf the bands and labels around one fragment
 * @returns {number|null}
 */
function keptBlock(item, n, fresh, frameOf) {
    const levels = levelsOf(item);
    if (!levels.some(level => level?.keepTogether === true)) return null;

    const groups = item.groups;
    const leaf = groups[n];
    const opens = leaf?.opens ?? 0;

    for (let level = opens; level < levels.length; level++) {
        if (levels[level]?.keepTogether !== true) continue;

        /** the last leaf of this level's group: the first, from here, that closes it */
        let last = n;
        while (last < groups.length - 1 && (groups[last].closes ?? 0) > level) last++;

        let height = 0;
        for (let k = n; k <= last; k++) {
            const { above, below } = frameOf(groups[k], k === n, true);
            height += above + below + total(heightsFor(item, groups[k].rows, groups[k].rowHeights));
        }

        if (height <= fresh) return height;
    }

    return null;
}


/**
 * How much of the page an item asks to have below its top before it is
 * placed, or null when it asks nothing:
 *
 *   keepTogether   the item whole - a table's every row
 *   keepWithNext   the item whole, the gap under it, and the start of the
 *                  next item down: a table's labels and first row, anything
 *                  else whole
 *
 * @param {object} item
 * @param {object[]} ordered the band's items, top to bottom
 * @param {number} index the item's place among them
 * @returns {number|null}
 */
function keepHeight(item, ordered, index) {
    let need = null;

    if (item.keepTogether === true) need = item.measuredHeight ?? 0;

    if (item.keepWithNext === true) {
        const next = ordered.slice(index + 1).find(other => !other.collapsed);

        if (next) {
            const gap = Math.max(0, (next.y ?? 0) - ((item.y ?? 0) + designHeight(item)));
            need = Math.max(need ?? 0, (item.measuredHeight ?? 0) + gap + startHeight(next));
        }
    }

    return need;
}


/**
 * The least of an item that has to share a page with whatever is kept with
 * it: a table's labels, its first group's headers and its first row; anything
 * else whole.
 * @param {object} item
 * @returns {number}
 */
function startHeight(item) {
    if (item.type !== 'table') return item.measuredHeight ?? 0;

    const header = item.headerMeasured ?? headerHeightFor(item);

    if (item.groups?.length) {
        const first = item.groups[0];
        const frame = groupFrame(item, first, true, false);
        const row = heightsFor(item, first.rows, first.rowHeights)[0] ?? 0;
        return (frame.columnHeader ? header : 0) + bandsHeight(frame.headers) + row;
    }

    return header + (heightsFor(item, item.row, item.rowHeights)[0] ?? 0);
}


/**
 * Whether any group of a table has to start a page of its own.
 * @param {object} item a table
 * @returns {boolean}
 */
function breaksPages(item) {
    return Array.isArray(item.groups) && item.groups.some((grp, n) => startsPage(item, grp, n));
}


/**
 * Every group of a table that fits on one page, as unsplit fragments. Gives the
 * no-overflow path the same shape the splitting path produces.
 * @param {object} item the table item carrying groups, and its own group bands
 * @returns {object[]}
 */
function wholeGroupFragments(item) {
    return item.groups.map((grp, n) => groupFragment(
        grp, groupFrame(item, grp, n === 0, true), grp.rows, grp.rowHeights, true));
}


/**
 * One group's rows on one page, with the bands drawn around them resolved for
 * that group - which is everything render/ needs to draw it.
 *
 *   showHeader    whether the table's column labels head this fragment
 *   showFooter    whether this fragment ends its group
 *   headerBands   the group headers over the rows, outermost first
 *   footerBands   the group footers under them, innermost first
 *   headerBand    the innermost level's header, when it is drawn here, and
 *   footerBand    its footer: all of a one-level table's group bands, under
 *                 the names they have always had
 *
 * Each band in the lists carries `level`, 0 for the outermost.
 *
 * @param {object} grp the innermost group, from group.js
 * @param {{columnHeader: boolean, headers: object[], footers: object[]}} frame from groupFrame
 * @param {object[]} rows the rows placed
 * @param {number[]} rowHeights their heights
 * @param {boolean} ends whether this is the group's last fragment
 * @returns {object}
 */
function groupFragment(grp, frame, rows, rowHeights, ends) {
    const innermost = (grp.levels?.length ?? 1) - 1;

    /** a summary's groups have no rows on the page, and keep their first for this */
    const resolved = ({ level, band }) => resolveGroupBand(
        band, grp.levels?.[level] ?? grp, rows[0] ?? grp.firstRow, level);

    const headerBands = frame.headers.map(resolved);
    const footerBands = frame.footers.map(resolved);

    return {
        key: grp.key,
        path: grp.path ?? [grp.key],
        rows,
        rowHeights,
        aggregates: grp.aggregates,
        showHeader: frame.columnHeader,
        showFooter: ends,
        headerBands,
        footerBands,
        headerBand: headerBands.find(band => band.level === innermost) ?? null,
        footerBand: footerBands.find(band => band.level === innermost) ?? null
    };
}


/**
 * Fills in a groupHeader / groupFooter template for one group fragment.
 * Unlike the aggregate pass in group.js this keeps the literal text around a
 * placeholder, so "Subtotal: {sum(price)}" stays "Subtotal: 160".
 * @param {object|null} bandTemplate the table's own groupHeader / groupFooter band
 * @param {object} grp the group the band is drawn for, carrying its aggregates -
 *   for an outer level's band, that level's group
 * @param {object} sampleRow any row of the group - all share the groupBy value
 * @param {number} [level=0] the level the band is drawn for
 * @returns {object|null} a resolved clone, or null when no template exists
 */
function resolveGroupBand(bandTemplate, grp, sampleRow, level = 0) {
    if (!bandTemplate) return null;

    const resolved = structuredClone(bandTemplate);
    resolved.level = level;

    /** what this group's `visibleWhen`s turned down, as group.js found */
    if (grp.hidden?.length) {
        resolved.items = resolved.items.filter(item => !grp.hidden.includes(item.id));
    }

    for (const item of resolved.items) {
        if (item.type !== "text") continue;
        /**
         * Build on `text`, not `value` - resolve.js has already put the root
         * data in and deliberately left everything group-scoped standing.
         */
        const sole = soleKey(item.value);

        item.text = (item.text ?? item.value).replace(REGEX, (match, key) => {
            const found = groupPlaceholder(match, key.trim(), grp, sampleRow);

            /** the value itself, for an item that prints nothing else - a subtotal */
            if (sole === key.trim() && found.value !== undefined) {
                item.raw = found.value;
                if (found.share) item.rawFormat = percentFormat(item.format);
            }

            if (found.value === undefined) return found.text;
            if (found.value == null) return '';
            if (found.formula && typeof found.value === 'boolean') return found.value ? 'Yes' : 'No';
            if (found.share) return formatValue(found.value, percentFormat(item.format));
            return formatValue(found.value, found.count ? null : item.format);
        });

        /** a subtotal's rules, asked of this group's total; a field reads the group's row */
        const lit = highlightFor(item.highlight, shownValue(item), sampleRow);
        if (lit) item.highlighted = lit;
    }

    return resolved;
}


/**
 * Resolves one placeholder inside a group band. An aggregate expression reads
 * the group's own aggregates; anything else reads a field off the group's rows.
 * {page} and {totalPages} are left standing - the page they land on is not
 * known until every page exists, so resolve() fills those in at the end.
 * @param {string} match the whole `{...}` token
 * @param {string} key
 * @param {object} grp
 * @param {object} sampleRow
 * @returns {{text?: string, value?: *, count?: boolean}} `text` for a token
 *   left standing, else the `value` it stands for - formatted by the caller
 */
function groupPlaceholder(match, key, grp, sampleRow) {
    if (PAGE_KEYS.includes(key) || PAGE_TOTALS.test(key)) return { text: match };

    /** a formula, worked out for this group by group.js */
    if (formulaOf(key) !== null) {
        return { value: grp.formulas?.[key] ?? null, formula: true };
    }

    /** {row.region}: the group's row, said in so many words */
    if (key.startsWith('row.')) return { value: sampleRow?.[key.slice(4)] ?? null };

    const expr = key.match(/^(\w+)\((.*?)\)$/);

    if (expr) {
        const [, fn, field] = expr;
        return {
            value: grp.aggregates?.[field]?.[fn.trim()] ?? null,
            count: fn.trim() === 'count',
            share: fn.trim() === PERCENTAGE
        };
    }

    return { value: sampleRow?.[key] ?? null };
}


/**
 * this is fn to create new pages whenever the report need
 * so while creating the page itself we reserve the place for the
 * header and footer of the page
 * @param {Int16Array} pageNO 
 * @param {object} context 
 * @returns object
 */
function newPage(pageNO, context) {
    const { pageHeader, pageFooter, reportHeader } = context.assignedBands;

    const regions = context.regionsFor(pageNO, false);
    const bands = [];

    if (pageHeader) bands.push(structuredClone(pageHeader));
    if (pageFooter) bands.push(structuredClone(pageFooter));

    /** the report header owns a zone of its own, on the first page only */
    if (reportHeader && pageNO === 1) bands.push(structuredClone(reportHeader));

    return {
        pageNO,
        bands,
        regions,

        /**
         * Everything the header and footer zones have already taken. The loop
         * reads capacity as availableHeight - usedHeight, which is now exactly
         * the detail zone rather than whatever the stack happened to leave.
         */
        usedHeight: context.availableHeight - regions.detail.height
    };
}


/**
 * calculates the available space so assign the bands in a report
 * so the available here actually calculated as
 * page height - (every page will contain margin so) page margin
 * here for margin we only consider the top and bottom because we are calculating the hgt
 * @param {object} page 
 * @returns 
 */
function calAvailableHeight(page) {
    return page.height - (page.margin.top + page.margin.bottom);
}

/**
 * Fills in {page} and {totalPages}, which only become knowable once every page
 * exists. Spec 3.4 allows both in any band, not just the page footer.
 *
 * This works on `text`, never on `value`. Re-resolving from `value` here would
 * throw away everything resolve.js and group.js already put in, which is why
 * those stages leave these two tokens standing rather than blanking them.
 * @param {object[]} pages
 * @returns {object[]} the same pages
 */
function resolve(pages, layout) {
    const totals = pageTotals(pages, layout);

    for (const page of pages) {
        const where = { pageNO: page.pageNO, totalPages: pages.length, totals };

        for (const band of page.bands) {
            showOnPage(band, where);
            resolvePageKeys(band, page.pageNO, pages.length, where);
        }
    }
    return pages;
}


/**
 * Takes out of one page's band whatever its `showOn` keeps off this page - a
 * "Continued…" that only belongs on pages with more to come, a "Brought
 * forward" line that page 1 has nothing to bring.
 * @param {object} band
 * @param {{pageNO: number, totalPages: number}} where
 */
function showOnPage(band, { pageNO, totalPages }) {
    if (!Array.isArray(band?.items) || !band.items.some(item => item.showOn)) return;

    const first = pageNO === 1;
    const last = pageNO === totalPages;

    band.items = band.items.filter(item => {
        switch (item.showOn) {
            case 'first': return first;
            case 'last': return last;
            case 'notFirst': return !first;
            case 'notLast': return !last;
            default: return true;
        }
    });
}


/**
 * The totals a page can print of its own rows, for every field a page total
 * names: what this page's rows add up to, and what every page up to and
 * including it does.
 *
 *   {pageTotal(amount)}       this page's rows
 *   {runningTotal(amount)}    every page so far, this one included
 *   {carriedForward(amount)}  the same, printed at the foot of a page with
 *                             more to come - blank on the last page
 *   {broughtForward(amount)}  every page before this one, printed at the top
 *                             of the next - blank on the first page
 *
 * `sales.amount` totals only the tables that read `sales`; a bare field, every
 * table on the page that has it. Only what a page total names is added up.
 *
 * @param {object[]} pages
 * @param {object} layout the paginated layout, for its own dataset
 * @returns {Map<string, {page: number[], running: number[]}>}
 */
function pageTotals(pages, layout) {
    const fields = new Set();

    const collect = (band) => {
        for (const item of band?.items ?? []) {
            if (item.type === 'text') {
                for (const [, raw] of String(item.text ?? item.value ?? '').matchAll(REGEX)) {
                    const match = raw.trim().match(PAGE_TOTAL);
                    if (match) fields.add(match[2].trim());
                }
            }
            if (item.type === 'table' && item.groups) {
                for (const fragment of item.groups) {
                    const { headers, footers } = fragmentBandsOf(fragment);
                    [...headers, ...footers].forEach(collect);
                }
            }
        }
    };

    for (const page of pages) page.bands.forEach(collect);

    const totals = new Map();
    if (fields.size === 0) return totals;

    for (const field of fields) {
        const dot = field.indexOf('.');
        const dataset = dot > 0 ? field.slice(0, dot) : null;
        const name = dot > 0 ? field.slice(dot + 1) : field;

        const page = pages.map(p => sumOnPage(p, name, dataset, layout));
        let run = 0;
        const running = page.map(sum => (run = roundTotal(run + sum)));

        totals.set(field, { page, running });
    }

    return totals;
}


/** {pageTotal(amount)} and its kin: the function, and the field */
const PAGE_TOTAL = /^(pageTotal|carriedForward|broughtForward|runningTotal)\((.*)\)$/;


/** one page's rows of `field`, added up - over the tables that read `dataset`, if it is named */
function sumOnPage(page, field, dataset, layout) {
    let sum = 0;

    for (const band of page.bands) {
        for (const item of band.items ?? []) {
            if (item.type !== 'table') continue;

            if (dataset !== null && (item.dataset ?? layout?.dataset) !== dataset) continue;

            const rows = item.groups ? item.groups.flatMap(g => g.rows ?? []) : (item.row ?? []);
            for (const row of rows) {
                const value = row?.[field];
                const number = typeof value === 'number' ? value
                    : (typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN);
                if (Number.isFinite(number)) sum += number;
            }
        }
    }

    return roundTotal(sum);
}


function roundTotal(n) {
    return Number(n.toPrecision(12));
}


/**
 * A page total's value on one page, or undefined for a placeholder that is not
 * one; null where it prints blank.
 * @param {string} key
 * @param {{pageNO: number, totalPages: number, totals: Map}} where
 * @returns {number|null|undefined}
 */
function pageTotalValue(key, { pageNO, totalPages, totals }) {
    const match = key.match(PAGE_TOTAL);
    if (!match) return undefined;

    const known = totals?.get(match[2].trim());
    if (!known) return null;

    const n = pageNO - 1;

    switch (match[1]) {
        case 'pageTotal': return known.page[n];
        case 'runningTotal': return known.running[n];
        case 'carriedForward': return pageNO === totalPages ? null : known.running[n];
        case 'broughtForward': return n === 0 ? null : known.running[n - 1];
        default: return null;
    }
}


/**
 * Walks one band, including the group header and footer bands carried inside a
 * grouped table's fragments - those never appear in page.bands of their own.
 * @param {object} band
 * @param {number} pageNO
 * @param {number} totalPages
 */
function resolvePageKeys(band, pageNO, totalPages, where) {
    for (const item of (band?.items ?? [])) {
        if (item.type === "text") {
            const source = item.text ?? item.value ?? '';
            if (!source.includes('{')) continue;

            const sole = soleKey(item.value);

            item.text = source.replace(REGEX, (match, key) => {
                switch (key.trim()) {
                    case "page":
                        return pageNO;
                    case "totalPages":
                        return totalPages;
                    default: {
                        const total = where ? pageTotalValue(key.trim(), where) : undefined;
                        if (total === undefined) return match;

                        /** a page total on its own is a number to a spreadsheet, as a grand total is */
                        if (sole === key.trim()) item.raw = total;
                        return total === null ? '' : formatValue(total, item.format);
                    }
                }
            });
            continue;
        }

        if (item.type === "table" && item.groups) {
            for (const fragment of item.groups) {
                const { headers, footers } = fragmentBandsOf(fragment);
                for (const groupBand of [...headers, ...footers]) {
                    showOnPage(groupBand, where ?? { pageNO, totalPages });
                    resolvePageKeys(groupBand, pageNO, totalPages, where);
                }
            }
        }
    }
}