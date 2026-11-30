/**
 * fields.js says what can be edited about an item, and how a typed value gets
 * onto it.
 *
 * It is plain data and pure functions, so the fiddly half - which fields a
 * table has, what an empty box means, what happens when someone types "abc"
 * into a font size - is specified without a browser. panel.js draws these and
 * decides nothing, the same division select.js has with geometry.js.
 *
 * The paths ("style.fontSize") are the layout file's own shape from spec 3.3.
 * Nothing here invents a field the engine does not read.
 */

import { levelsOf } from '../engine/tables.js';
import { setGroupBy } from './grouping.js';
import { formatValue, DATE_PATTERNS, CURRENCY_SYMBOLS } from '../engine/format.js';


/**
 * Spec 10 left the font list open, and closes it here: web-safe families only.
 *
 * The engine measures text with canvas measureText against this exact string
 * (spec 4.3), so a family the browser does not have is measured as a fallback
 * and paginates to a different page count than it prints. Web-safe stacks
 * remove loading, embedding, and that whole class of bug at once.
 */
export const FONT_STACKS = [
    { label: 'Helvetica', value: 'Helvetica, Arial, sans-serif' },
    { label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
    { label: 'Verdana', value: 'Verdana, Geneva, sans-serif' },
    { label: 'Trebuchet', value: '"Trebuchet MS", Helvetica, sans-serif' },
    { label: 'Georgia', value: 'Georgia, "Times New Roman", serif' },
    { label: 'Times', value: '"Times New Roman", Times, serif' },
    { label: 'Courier', value: '"Courier New", Courier, monospace' }
];

const WEIGHTS = [
    { label: 'Regular', value: 'normal' },
    { label: 'Bold', value: 'bold' }
];

const STYLES = [
    { label: 'Upright', value: 'normal' },
    { label: 'Italic', value: 'italic' }
];

/**
 * A choice with an `icon` on every option can be drawn as a row of glyph
 * buttons rather than a dropdown, as a design tool draws text alignment - the
 * field asks for that with `segmented`. The label is still each button's name.
 */
const ALIGNMENTS = [
    { label: 'Left', value: 'left', icon: 'alignLeft' },
    { label: 'Centre', value: 'center', icon: 'alignCenter' },
    { label: 'Right', value: 'right', icon: 'alignRight' }
];

/** a paragraph can also be justified; a table cell, one line of a figure, cannot sensibly */
const TEXT_ALIGNMENTS = [
    ...ALIGNMENTS,
    { label: 'Justify', value: 'justify', icon: 'alignJustify' }
];

const IMAGE_FITS = [
    { label: 'Fit inside', value: 'contain' },
    { label: 'Fill and crop', value: 'cover' },
    { label: 'Stretch', value: 'fill' }
];

const ORIENTATIONS = [
    { label: 'Horizontal', value: 'horizontal', icon: 'horizontal' },
    { label: 'Vertical', value: 'vertical', icon: 'vertical' }
];

/**
 * The four CSS border styles that read as a rule. `double` needs 3px before a
 * browser can draw two lines and a gap, which the thickness field allows for.
 */
const LINE_STYLES = [
    { label: 'Solid', value: 'solid' },
    { label: 'Dashed', value: 'dashed' },
    { label: 'Dotted', value: 'dotted' },
    { label: 'Double', value: 'double' }
];

/**
 * The same, plus off. A table's grid is often better away entirely - a column
 * of figures usually reads more easily without one - which is not a thing a
 * line can be, so the two lists are not shared.
 */
const RULE_STYLES = [...LINE_STYLES, { label: 'None', value: 'none' }];


/**
 * Two hints for the rail's layout, which say nothing about the value:
 *
 *   short  a letter drawn inside the box in place of a label above it, as X,
 *          Y, W and H are in every design tool. The full label is still there
 *          for a screen reader and a tooltip
 *   half   the control takes one of the rail's two columns rather than both.
 *          Numbers and colours always do; a choice or a text box asks, when
 *          what it holds is short enough to read at half the width
 */
/**
 * The thinnest rule the rail offers, and the step its width boxes move by: a
 * quarter pixel, so 0.5 - the hairline a printed form is ruled with - is two
 * steps from it rather than out of reach below a minimum of 1.
 */
const HAIRLINE = 0.25;

const num = (key, label, extra = {}) =>
    ({ key, label, type: 'number', ...extra });


/**
 * The widest rule a table can be drawn with and still measure what it declares.
 * The same figure items.js clamps to - see maxRuleWidth there for why half the
 * shallowest row is where it stops.
 *
 * @param {object} item a table
 * @returns {number} pixels
 */
function maxRuleWidth(item) {
    const rowHeight = item.rowHeight ?? 0;
    const headerHeight = item.showHeader ? (item.headerHeight ?? rowHeight) : rowHeight;

    const shallowest = Math.min(rowHeight || Infinity, headerHeight || Infinity);

    return Number.isFinite(shallowest) ? Math.max(1, Math.floor(shallowest / 2)) : 1;
}


/**
 * What a table column carries (spec 3.3). The same descriptor shape again, read
 * and written against the column object rather than the item - which is all
 * readField and writeField need, since they walk a path on whatever they get.
 */
export const COLUMN_FIELDS = [
    { key: 'field', label: 'Field', type: 'text', half: true },
    { key: 'label', label: 'Label', type: 'text', half: true },
    { key: 'width', label: 'Width', type: 'number', min: 1 },
    { key: 'align', label: 'Align', type: 'choice', options: ALIGNMENTS, half: true, segmented: true },
    {
        key: 'expression', label: 'Calculation', type: 'text',
        hint: 'Blank shows the field as it is. A calculation - {qty} * {price}, ' +
            'round({amount} * 0.18, 2), percentage({amount}) - is worked out for ' +
            "each row and saved under this column's field"
    }
];


/**
 * The editable properties of an item, grouped the way the panel shows them.
 *
 * A table has no height row: its height is the header plus its rows (spec 3.3),
 * so a box to type one into would be a promise the layout file cannot keep -
 * the same reason geometry.js gives it no south handle.
 *
 * @param {object} item a layout item
 * @returns {object[]} `{ title, fields }` sections
 */
export function fieldsFor(item) {
    if (!item) return [];

    const box = {
        title: 'Position and size',
        fields: [
            num('x', 'X', { short: 'X' }),
            num('y', 'Y', { short: 'Y' }),
            num('w', 'Width', { min: 1, short: 'W' }),
            ...(item.type === 'table' ? [] : [num('h', 'Height', { min: 1, short: 'H' })])
        ]
    };

    if (item.type === 'box') {
        return [
            box,
            {
                title: 'Border',
                fields: [
                    {
                        key: 'style.borderStyle', label: 'Style', type: 'choice',
                        options: RULE_STYLES, half: true
                    },
                    num('style.borderWidth', 'Width', { min: HAIRLINE, step: HAIRLINE }),
                    { key: 'style.borderColor', label: 'Colour', type: 'color' },
                    num('style.radius', 'Corner', { min: 0 })
                ]
            },
            {
                title: 'Fill',
                fields: [
                    {
                        key: 'style.background', label: 'Background', type: 'color',
                        hint: 'Leave a box unfilled to frame what is behind it'
                    }
                ]
            }
        ];
    }

    if (item.type === 'image') {
        return [
            {
                title: 'Picture',
                fields: [
                    {
                        key: 'src', label: 'Image', type: 'image',
                        hint: 'Stored in the layout file. Keep it small - a logo, ' +
                            'not a photograph'
                    },
                    {
                        key: 'field', label: 'From data', type: 'text', nullable: true,
                        hint: 'A data path such as company.logo, whose value is the ' +
                            "picture's URL. It replaces the stored image when present"
                    },
                    { key: 'fit', label: 'Fit', type: 'choice', options: IMAGE_FITS },
                    {
                        key: 'alt', label: 'Description', type: 'text',
                        hint: 'Read out by a screen reader in place of the picture'
                    }
                ]
            },
            box
        ];
    }

    if (item.type === 'line') {
        return [
            box,
            {
                title: 'Line',
                fields: [
                    {
                        key: 'orientation', label: 'Runs', type: 'choice',
                        options: ORIENTATIONS, half: true, segmented: true
                    },
                    num('style.thickness', 'Thickness', { min: HAIRLINE, step: HAIRLINE }),
                    {
                        key: 'style.lineStyle', label: 'Style', type: 'choice',
                        options: LINE_STYLES, half: true
                    },
                    { key: 'style.color', label: 'Colour', type: 'color' }
                ]
            }
        ];
    }

    if (item.type === 'table') {
        return [
            box,
            {
                title: 'Data',
                fields: [
                    {
                        key: 'dataset', label: 'Dataset', type: 'text', nullable: true,
                        hint: "The key in the data object whose rows this table " +
                            "draws. Blank reads the report's dataset"
                    },
                    GROUP_BY
                ]
            },
            {
                title: 'Rows',
                fields: [num('rowHeight', 'Row height', { min: 1 })]
            },
            {
                /**
                 * The header is the part of a table anyone styles first, and
                 * its height was buried among the rows' - which is also the one
                 * figure that is not a row's, since the engine paginates a
                 * table as headerHeight + rows x rowHeight.
                 */
                title: 'Header',
                fields: [
                    { key: 'showHeader', label: 'Show header', type: 'toggle' },
                    num('headerHeight', 'Height', { min: 1 }),
                    { key: 'style.headerBackground', label: 'Fill', type: 'color' },
                    {
                        key: 'style.headerColor', label: 'Text', type: 'color',
                        hint: "Leave these alone to keep the stylesheet's own header"
                    }
                ]
            },
            {
                title: 'Appearance',
                fields: [
                    {
                        key: 'style.fontFamily', label: 'Font', type: 'choice',
                        options: FONT_STACKS
                    },
                    num('style.fontSize', 'Font size', { min: 1 }),
                    { key: 'style.color', label: 'Text', type: 'color' },
                    {
                        key: 'wrap', label: 'Wrap cells', type: 'toggle',
                        hint: 'A cell wider than its column runs onto another ' +
                            'line and the row grows; turn this off to keep ' +
                            'every row one line, cut off with an ellipsis'
                    },
                    {
                        key: 'style.borderStyle', label: 'Borders', type: 'choice',
                        options: RULE_STYLES, half: true
                    },
                    num('style.borderWidth', 'Border width', {
                        min: HAIRLINE,
                        step: HAIRLINE,
                        /**
                         * A rule taller than half a row makes the cell grow, and
                         * a table that outgrows headerHeight + rows x rowHeight
                         * is a table pagination has measured wrongly. The rail
                         * will not offer the figure that does it.
                         */
                        max: maxRuleWidth(item)
                    }),
                    { key: 'style.borderColor', label: 'Border colour', type: 'color' }
                ]
            }
        ];
    }

    return [
        {
            title: 'Content',
            fields: [{
                key: 'value', label: 'Value', type: 'textarea',
                hint: 'Placeholders in braces: {customer.name}, {page}, {sum(amount)}'
            }]
        },
        box,
        {
            title: 'Type',
            fields: [
                { key: 'style.fontFamily', label: 'Font', type: 'choice', options: FONT_STACKS },
                num('style.fontSize', 'Size', { min: 1 }),
                { key: 'style.fontWeight', label: 'Weight', type: 'choice', options: WEIGHTS, half: true },
                { key: 'style.fontStyle', label: 'Style', type: 'choice', options: STYLES, half: true },
                { key: 'style.align', label: 'Align', type: 'choice', options: TEXT_ALIGNMENTS, half: true, segmented: true },
                { key: 'style.color', label: 'Colour', type: 'color' }
            ]
        }
    ];
}


/**
 * Page sizes worth having by name. Spec 6.2: pixels throughout, and these are
 * the two figures it gives - A4 and Letter at screen resolution, which is what
 * browser print produces.
 */
export const PAGE_PRESETS = [
    { label: 'A2', width: 1587, height: 2245 },
    { label: 'A3', width: 1123, height: 1587 },
    { label: 'A4', width: 794, height: 1123 },
    { label: 'A5', width: 559, height: 794 },
    { label: 'A6', width: 397, height: 559 },
    { label: 'Letter', width: 816, height: 1056 },
    { label: 'Legal', width: 816, height: 1344 },
    { label: 'Tabloid', width: 1056, height: 1632 }
];

/** what the dropdown says for a page that is not one of them */
export const CUSTOM_PAPER = 'custom';


/**
 * Which sheet a page is, by its size.
 *
 * Either way round, because a landscape A4 is still A4 - and a dropdown that
 * said "Custom" the moment somebody turned the page would be one nobody could
 * use to turn it back.
 *
 * Derived rather than stored: the size is the fact, the name is a reading of
 * it. A layout hand-edited to 794 x 1123 reads as A4 without anyone having had
 * to also write the word down, and the two can never disagree.
 *
 * The one thing that cannot be derived is somebody having *asked* for the
 * boxes on a page that is currently a named size, so that alone is remembered.
 * Only the absence of a name is ever written down - never a name - so the file
 * has nothing in it that can contradict the size beside it.
 *
 * @param {object} page the layout's page
 * @returns {string} a preset label, or CUSTOM_PAPER
 */
export function paperOf(page) {
    if (page?.paper === CUSTOM_PAPER) return CUSTOM_PAPER;

    const w = page?.width;
    const h = page?.height;

    const found = PAGE_PRESETS.find(sheet =>
        (sheet.width === w && sheet.height === h)
        || (sheet.height === w && sheet.width === h));

    return found ? found.label : CUSTOM_PAPER;
}


/** which way up it is, which only means anything once it has a size */
function orientationOf(page) {
    return (page?.width ?? 0) > (page?.height ?? 0) ? 'landscape' : 'portrait';
}


/**
 * Puts a named sheet on the layout, keeping the way up it already had.
 *
 * @param {object} layout mutated in place
 * @param {string} label
 * @returns {boolean} whether anything changed
 */
function setPaper(layout, label) {
    const sheet = PAGE_PRESETS.find(one => one.label === label);

    /**
     * Custom is not a size, it is the absence of one - so choosing it leaves the
     * page exactly as it is and only reveals the two boxes. Throwing the
     * dimensions away at the moment somebody asked to edit them would be a
     * strange way to help.
     *
     * It has to stick, though. Without the flag, a page that happens to be A4
     * would read as A4 again the instant the rail was rebuilt, and the boxes
     * would vanish before anyone could type in them.
     */
    if (!sheet) {
        if (layout.page.paper === CUSTOM_PAPER) return false;

        layout.page.paper = CUSTOM_PAPER;
        return true;
    }

    const landscape = orientationOf(layout.page) === 'landscape';

    const width = landscape ? sheet.height : sheet.width;
    const height = landscape ? sheet.width : sheet.height;

    const wasCustom = layout.page.paper === CUSTOM_PAPER;

    /** a named sheet is a name again; the flag is only ever the lack of one */
    delete layout.page.paper;

    if (layout.page.width === width && layout.page.height === height) {
        return wasCustom;
    }

    layout.page.width = width;
    layout.page.height = height;
    return true;
}


/** turns the page, whatever size it is */
function setOrientation(layout, value) {
    const wanted = value === 'landscape';

    if (wanted === (orientationOf(layout.page) === 'landscape')) return false;

    const { width, height } = layout.page;

    layout.page.width = height;
    layout.page.height = width;
    return true;
}


/**
 * The Page section: which sheet, which way up, and - only when the sheet is
 * Custom - the two numbers themselves.
 *
 * The boxes are hidden rather than disabled for a named sheet, because a
 * disabled 794 invites somebody to try to change it and then wonder why they
 * cannot. The number is in the dropdown's own label instead, so nothing is
 * hidden that anyone needed to read.
 *
 * @param {object} layout
 * @returns {object[]}
 */
function pageFields(layout) {
    const custom = paperOf(layout.page) === CUSTOM_PAPER;

    const paper = {
        key: 'paper',
        label: 'Paper',
        type: 'choice',
        /** the controls below it differ per sheet, so the rail is rebuilt */
        rebuilds: true,
        options: [
            ...PAGE_PRESETS.map(sheet => ({
                value: sheet.label,
                label: `${sheet.label}  ${sheet.width} x ${sheet.height}`
            })),
            { value: CUSTOM_PAPER, label: 'Custom' }
        ],
        read: (target) => paperOf(target.page),
        write: (target, value) => setPaper(target, value)
    };

    const orientation = {
        key: 'orientation',
        label: 'Orientation',
        type: 'choice',
        rebuilds: true,
        half: true,
        segmented: true,
        options: [
            { value: 'portrait', label: 'Portrait', icon: 'portrait' },
            { value: 'landscape', label: 'Landscape', icon: 'landscape' }
        ],
        read: (target) => orientationOf(target.page),
        write: (target, value) => setOrientation(target, value)
    };

    return custom
        ? [paper, num('page.width', 'Width', { min: 1 }),
            num('page.height', 'Height', { min: 1 })]
        : [paper, orientation];
}


/* ---------------- margins ---------------- */

export const MARGIN_SIDES = ['top', 'right', 'bottom', 'left'];

const SIDE_LABELS = { top: 'Top', right: 'Right', bottom: 'Bottom', left: 'Left' };


/**
 * A margin is switched off by printing it as 0 and keeping what it was beside
 * it, in `page.marginOff` - `{ left: 40 }` for a left margin switched off at
 * 40px. Switching it back on puts the 40 back.
 *
 * `page.margin` therefore always holds the margins that print, and the engine,
 * the renderer and the canvas - which all read it directly - never have to
 * know a margin can be off. Only the rail and the validator do.
 *
 * `page.marginLinked` is the lock a design tool has on padding: while it is
 * set, a number typed into any side is written to all four.
 *
 * Both keys are left off the file entirely when they say nothing, as `paper`
 * is: a report with every margin on and no lock looks as it always did.
 */


/** @returns {boolean} whether the side prints its margin */
export function marginIsOn(page, side) {
    return !(page?.marginOff && side in page.marginOff);
}


/** the side's number - what it prints, or what it will print once back on */
function marginValue(page, side) {
    return marginIsOn(page, side) ? page?.margin?.[side] : page.marginOff[side];
}


/** an empty `marginOff` says nothing, so it is not written */
function tidyMarginOff(page) {
    if (page.marginOff && !Object.keys(page.marginOff).length) delete page.marginOff;
}


/**
 * Switches one side's margin off or back on.
 *
 * @param {object} page mutated in place
 * @param {string} side
 * @param {boolean} on
 * @returns {boolean} whether anything changed
 */
export function setMarginOn(page, side, on) {
    if (marginIsOn(page, side) === on) return false;

    if (on) {
        page.margin[side] = page.marginOff[side];
        delete page.marginOff[side];
        tidyMarginOff(page);
    } else {
        page.marginOff = { ...page.marginOff, [side]: page.margin[side] };
        page.margin[side] = 0;
    }

    return true;
}


/**
 * The section's own switch: off takes every margin away, on puts every one
 * back. It reads as on while any side is, so one click on a page with some
 * margins switched off clears the rest, and the next brings them all back.
 *
 * @param {object} page mutated in place
 * @param {boolean} on
 * @returns {boolean} whether anything changed
 */
export function setMarginsOn(page, on) {
    let changed = false;
    for (const side of MARGIN_SIDES) changed = setMarginOn(page, side, on) || changed;
    return changed;
}


/**
 * Sets a side's number. A side that is off keeps the number for when it is
 * switched on, and still prints nothing. With the lock on, every side takes it.
 *
 * @param {object} page mutated in place
 * @param {string} side
 * @param {number} value
 * @returns {boolean} whether anything changed
 */
export function setMarginValue(page, side, value) {
    const sides = page.marginLinked ? MARGIN_SIDES : [side];
    let changed = false;

    for (const one of sides) {
        const store = marginIsOn(page, one) ? page.margin : page.marginOff;
        if (store[one] === value) continue;

        store[one] = value;
        changed = true;
    }

    return changed;
}


/**
 * Turns the lock on or off. Locking makes the four sides one number, so they
 * all take the first side that is printing one - the top, usually - or the
 * top's own if none is.
 *
 * @param {object} page mutated in place
 * @param {boolean} linked
 * @returns {boolean} whether anything changed
 */
export function setMarginLinked(page, linked) {
    if (Boolean(page.marginLinked) === linked) return false;

    if (!linked) {
        delete page.marginLinked;
        return true;
    }

    page.marginLinked = true;

    const lead = MARGIN_SIDES.find(side => marginIsOn(page, side)) ?? 'top';
    setMarginValue(page, lead, marginValue(page, lead));

    return true;
}


/**
 * The Margins section: a switch for all of them and the lock across the top,
 * then a row per side - its switch on the left, its number on the right. A
 * side that is off shows the number it will come back with, greyed and not
 * editable; the switches rebuild the rail so the boxes follow them.
 *
 * The number boxes keep the paths they always had, so anything that finds a
 * margin's box by `page.margin.top` still does.
 *
 * @param {object} layout
 * @returns {object[]}
 */
function marginFields(layout) {
    const all = {
        key: 'page.marginsOn', label: 'All sides', type: 'toggle', half: true,
        rebuilds: true,
        read: (target) => MARGIN_SIDES.some(side => marginIsOn(target.page, side)),
        write: (target, on) => setMarginsOn(target.page, on)
    };

    const linked = {
        key: 'page.marginLinked', label: 'Same value', type: 'toggle', half: true,
        rebuilds: true,
        read: (target) => Boolean(target.page?.marginLinked),
        write: (target, on) => setMarginLinked(target.page, on)
    };

    const rows = MARGIN_SIDES.flatMap(side => [
        {
            key: `page.marginOn.${side}`, label: SIDE_LABELS[side], type: 'toggle', half: true,
            rebuilds: true,
            read: (target) => marginIsOn(target.page, side),
            write: (target, on) => setMarginOn(target.page, side, on)
        },
        num(`page.margin.${side}`, `${SIDE_LABELS[side]} margin`, {
            min: 0,
            short: SIDE_LABELS[side][0],
            disabled: !marginIsOn(layout.page, side),
            read: (target) => marginValue(target.page, side),
            write: (target, value) => setMarginValue(target.page, side, value)
        })
    ]);

    return [all, linked, ...rows];
}


/**
 * The report's own properties - what the rail shows when no item is selected.
 *
 * Deliberately the same descriptor shape as an item's, so panel.js draws both
 * with one set of controls. readField and writeField walk a path on whatever
 * object they are handed, and a layout is just another object.
 *
 * @param {object|null} layout
 * @returns {object[]} `{ title, fields }` sections
 */
export function reportFields(layout) {
    /**
     * No *Group by* here any more. Grouping is a table's own - each grouped
     * table carries its field and the bands its groups are drawn with - so it
     * is set on the table, where there is no question which one it means.
     */
    if (!layout) return [];

    return [
        {
            title: 'Report',
            fields: [
                { key: 'name', label: 'Name', type: 'text' },
                {
                    key: 'dataset', label: 'Dataset', type: 'text', nullable: true,
                    hint: 'The key in the data object that drives the rows, ' +
                        'for every table that does not name its own'
                }
            ]
        },
        {
            title: 'Page',
            fields: pageFields(layout)
        },
        {
            title: 'Margins',
            fields: marginFields(layout)
        },
        {
            /**
             * What every number and date format in the report falls back on.
             * A text item or a column says it is money or a date; how money
             * and dates are written is said once, here.
             */
            title: 'Numbers and dates',
            fields: [
                {
                    key: 'format.grouping', label: 'Digit groups', type: 'choice',
                    options: [
                        { value: 'international', label: '1,234,567' },
                        { value: 'indian', label: '12,34,567 (Indian)' },
                        { value: 'none', label: '1234567' }
                    ]
                },
                {
                    key: 'format.symbol', label: 'Currency', type: 'choice',
                    options: CURRENCY_SYMBOLS, custom: true,
                    hint: 'The symbol currency formats print; Custom… for one not listed'
                },
                {
                    key: 'format.symbolPosition', label: 'Symbol goes', type: 'choice',
                    options: [
                        { value: 'before', label: 'Before ₹100' },
                        { value: 'after', label: 'After 100 ₹' }
                    ]
                },
                {
                    key: 'format.pattern', label: 'Dates', type: 'choice',
                    options: datePatternChoices(layout.format?.pattern),
                    hint: 'How a date prints unless its own format says otherwise'
                }
            ],
            actions: [{
                action: 'format-india', label: 'Use Indian: ₹, 1,00,000, dd/MM/yyyy',
                title: 'Indian digit groups, the rupee and day/month/year dates'
            }]
        }
    ];
}


/**
 * The date layouts a choice offers, each shown as the date it prints - ISO
 * first, being the default. A pattern the report already has that is not one
 * of them is offered too, so the choice can show it.
 * @param {string|undefined} current
 * @returns {{value: string, label: string}[]}
 */
export function datePatternChoices(current) {
    const patterns = ['yyyy-MM-dd', ...DATE_PATTERNS.filter(p => p !== 'yyyy-MM-dd')];
    if (typeof current === 'string' && current && !patterns.includes(current)) patterns.push(current);

    return patterns.map(pattern => ({
        value: pattern,
        label: formatValue(SAMPLE_DATE, { type: 'date', pattern })
    }));
}


/** the day the format choices are shown with */
const SAMPLE_DATE = '2026-06-17';


export function allReportFields(layout) {
    return reportFields(layout).flatMap(section => section.fields);
}


/** every field of every section, flat */
export function allFields(item) {
    return fieldsFor(item).flatMap(section => section.fields);
}


/**
 * A table's *Group by*: the field its own grouping splits the rows by.
 *
 * Derived rather than a path, because there is more to turning grouping on
 * than one value - a table that was not grouped gets a header to show its
 * groups in, and clearing the box takes the grouping away. setGroupBy is where
 * that is decided. It rebuilds the rail when it turns grouping on or off,
 * since that is when the table's group band controls come and go.
 */
const GROUP_BY = {
    key: 'groupBy', label: 'Group by', type: 'text', nullable: true,
    hint: 'A field to group these rows by, or blank. Each grouped table has ' +
        'its own group header and footer',
    read: (table) => levelsOf(table)[0]?.by ?? table.groupBy ?? null,
    write: (table, value) => setGroupBy(table, value),
    rebuilds: (table) => levelsOf(table).length > 0
};


function pathOf(key) {
    return key.split('.');
}


/**
 * The value to show in a field's control.
 * @param {object} item
 * @param {object} field
 * @returns {*} undefined when the item does not carry it
 */
export function readField(item, field) {
    /**
     * A field that is a reading of the object rather than a place on it - the
     * paper size is the width and the height, said as a name. It has no path to
     * walk, so it says how to be read instead.
     */
    if (field.read) return field.read(item);

    let node = item;

    for (const step of pathOf(field.key)) {
        if (node == null) return undefined;
        node = node[step];
    }

    return node;
}


/**
 * Takes a value off an item, so it is as if it had never been set - which for
 * a colour is "none": a box with no fill, text in the stylesheet's colour.
 *
 * Removed rather than written as null, because absent is what an item that was
 * never given one says, and the engine and the renderer read the two alike.
 *
 * @param {object} item mutated in place
 * @param {object} field
 * @returns {boolean} true when there was a value to take off
 */
export function clearField(item, field) {
    if (field.read || field.write) return false;

    const path = pathOf(field.key);
    const last = path.pop();

    let node = item;
    for (const step of path) {
        if (node?.[step] == null || typeof node[step] !== 'object') return false;
        node = node[step];
    }

    /** a null standing in the file is already none */
    if (node[last] == null) return false;

    delete node[last];
    return true;
}


/**
 * Puts a typed value onto an item, and says whether anything changed.
 *
 * Refusing a value rather than storing a bad one is deliberate: these controls
 * are bound live, so an empty box is a half-typed number, not a request for
 * NaN. The field keeps its last good value and the canvas stops flickering
 * between drawn and blank while someone retypes a width.
 *
 * @param {object} item mutated in place; it is the layout the host will be given
 * @param {object} field
 * @param {*} raw whatever the control produced
 * @returns {boolean} true when the item changed
 */
export function writeField(item, field, raw) {
    const value = coerce(field, raw);
    if (value === undefined) return false;

    /** the other half of a derived field: it says how to be written, too */
    if (field.write) return field.write(item, value);

    const path = pathOf(field.key);
    const last = path.pop();

    let node = item;
    for (const step of path) {
        if (node[step] == null || typeof node[step] !== 'object') node[step] = {};
        node = node[step];
    }

    if (node[last] === value) return false;

    node[last] = value;
    return true;
}


/**
 * @returns {*} undefined for a value the field will not accept
 */
function coerce(field, raw) {
    if (field.type === 'toggle') return Boolean(raw);

    if (field.type === 'number') {
        if (raw === '' || raw === null || raw === undefined) return undefined;

        const value = Number(raw);
        if (!Number.isFinite(value)) return undefined;

        const floored = field.min != null ? Math.max(value, field.min) : value;

        return field.max != null ? Math.min(floored, field.max) : floored;
    }

    if (raw === null || raw === undefined) return undefined;

    /**
     * `groupBy` and `dataset` are "a field name, or nothing" (spec 3.1), and
     * nothing is null - an empty string would be a dataset named "", which the
     * engine would then go looking for.
     */
    if (field.nullable && raw === '') return null;

    return String(raw);
}
