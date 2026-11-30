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
import { parseExpression } from '../engine/calculate.js';
import { LAYOUT_MODES, PARAM_TYPES } from '../engine/validate.js';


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

export const IMAGE_FITS = [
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
 *
 * Every field a column can have, whether or not it is drawn: the rail finds
 * the descriptor for a control here by its key. Which of them a given column
 * shows is columnFields' to say.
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
    },
    {
        /**
         * Text is what a column is unless it says otherwise, so choosing Text
         * takes the key off rather than writing the default down. It rebuilds
         * the card, since only a picture has a fit to choose.
         */
        key: 'type', label: 'Shows', type: 'choice', half: true, rebuilds: true,
        options: [
            { value: 'text', label: 'Text' },
            { value: 'image', label: 'Image' }
        ],
        hint: "Image prints each row's value as a picture: a URL or a data: URI",
        read: (column) => column.type === 'image' ? 'image' : 'text',
        write: (column, value) => setOptional(column, 'type', value === 'image' ? 'image' : undefined)
    },
    {
        key: 'fit', label: 'Fit', type: 'choice', options: IMAGE_FITS, half: true,
        read: (column) => column.fit ?? 'contain',
        write: (column, value) => setOptional(column, 'fit', value === 'contain' ? undefined : value)
    },
    conditionField('The whole column - heading and every cell - is left out when this ' +
        'does not hold, such as showDiscount or discount > 0. Blank always prints it')
];


/**
 * The column fields a column shows: all of them, but the picture's fit only
 * once the column prints pictures - a fit on a column of words would be a
 * control that does nothing.
 *
 * @param {object} column
 * @returns {object[]}
 */
export function columnFields(column) {
    return COLUMN_FIELDS.filter(field => field.key !== 'fit' || column?.type === 'image');
}


/* ---------------- when and where an item prints ---------------- */


/**
 * Sets a key, or takes it off when the value is undefined - for the properties
 * whose default is their absence. A layout written by the rail then reads like
 * one written by hand: `showOn` appears only on the item that is not on every
 * page, and an item that was never kept with anything says nothing about it.
 *
 * @param {object} target mutated in place
 * @param {string} key
 * @param {*} value undefined to remove the key
 * @returns {boolean} whether anything changed
 */
function setOptional(target, key, value) {
    if (value === undefined) {
        if (!(key in target)) return false;

        delete target[key];
        return true;
    }

    if (target[key] === value) return false;

    target[key] = value;
    return true;
}


/**
 * What is wrong with a condition, in the validator's own words, or null when
 * nothing is - an empty one included, which means "always". The rail shows it
 * under the box while the condition is being typed, where the toast in the
 * corner would be one more place to look.
 *
 * @param {*} text
 * @returns {string|null}
 */
export function conditionError(text) {
    if (text == null || String(text).trim() === '') return null;

    return parseExpression(String(text)).error ?? null;
}


/**
 * A `visibleWhen` box, for an item or a column. Blank takes the key off; any
 * other text is written as typed, as a calculation is, so the layout says what
 * the box says and the validator names what is wrong - `check` puts that
 * under the box as well.
 *
 * @param {string} hint
 * @returns {object} a field
 */
function conditionField(hint) {
    return {
        key: 'visibleWhen', label: 'Show when', type: 'text', hint,
        check: conditionError,
        read: (target) => target.visibleWhen ?? '',
        write: (target, value) =>
            setOptional(target, 'visibleWhen', value.trim() === '' ? undefined : value)
    };
}


/**
 * A switch whose off is the property's absence, as every one of the engine's
 * keep options is.
 */
function flag(key, label, hint) {
    return {
        key, label, type: 'toggle', hint,
        read: (target) => target[key] === true,
        write: (target, on) => setOptional(target, key, on ? true : undefined)
    };
}


/**
 * Which pages an item prints on. Named for what the person printing sees
 * rather than the file's words - "notFirst" is a key, "All but the first" is
 * a page.
 */
export const SHOW_ON_CHOICES = [
    { value: 'all', label: 'Every page' },
    { value: 'first', label: 'First page only' },
    { value: 'last', label: 'Last page only' },
    { value: 'notFirst', label: 'All but the first' },
    { value: 'notLast', label: 'All but the last' }
];


/**
 * When and where an item prints: on a condition, on some pages and not
 * others, and kept with what follows it or in one piece.
 *
 * Drawn at the bottom of the rail, after everything about how the item looks
 * (`bottom`). These are what a report needs once it is otherwise finished -
 * the address only some customers have, the "Continued" line that is not on
 * the last page - and the rail is read top down by somebody styling the item.
 *
 * @param {object} item
 * @returns {object} a section
 */
function printingSection(item) {
    return {
        title: 'Printing',
        bottom: true,
        fields: [
            conditionField('Blank always prints it. A condition on the data - ' +
                'header.withAddress, total > 0 - prints it only when that holds, ' +
                'and the space it leaves in the detail band closes up'),
            {
                key: 'showOn', label: 'Print on', type: 'choice', options: SHOW_ON_CHOICES,
                hint: 'Which pages it prints on. Mostly for a page header or footer: ' +
                    '"Continued" on all but the last, a signature on the last',
                read: (target) => target.showOn ?? 'all',
                write: (target, value) =>
                    setOptional(target, 'showOn', value === 'all' ? undefined : value)
            },
            flag('keepWithNext', 'Keep with next',
                'Never ends a page: when what follows will not fit under it, both ' +
                'move to the next page - for a heading over a table'),
            ...(item.type === 'table' ? [flag('keepTogether', 'Keep on one page',
                'A table that fits on one page starts a new page rather than ' +
                'being split over two')] : [])
        ]
    };
}


/**
 * A grouped table's *Summary only*: its group footers alone, one line per
 * group, and none of the rows. Drawn in the table's Grouping section rather
 * than with its other properties, since it means nothing until the table is
 * grouped - but bound like any other field, so allFields lists it.
 */
export const TABLE_SUMMARY = flag('summary', 'Summary only',
    'Print one line per group: the group footers only');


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
            },
            printingSection(item)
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
            box,
            printingSection(item)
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
            },
            printingSection(item)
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
            },
            printingSection(item)
        ];
    }

    return [
        {
            title: 'Content',
            fields: [{
                key: 'value', label: 'Value', type: 'textarea',
                hint: 'Placeholders in braces: {customer.name}, {page}, {sum(amount)}, ' +
                    'a parameter {param.name}, a page total {pageTotal(amount)}, ' +
                    'or a formula {= if(total > 1000, "High", "Low")}'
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
        },
        printingSection(item)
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


/* ---------------- what the layout prints ---------------- */


/**
 * What a label is drawn at until somebody measures their sheet: the figure the
 * engine's own examples use, a little under a third of an A4's width.
 */
export const DEFAULT_LABEL = { width: 240, height: 120 };


/** which of the three a layout is; no `mode` is a report */
export function modeOf(layout) {
    return LAYOUT_MODES.includes(layout?.mode) ? layout.mode : 'report';
}


/**
 * Makes a layout a report, a sheet of labels or a letter per record.
 *
 * A report is the default and is written as no `mode` at all. A sheet of
 * labels cannot print without a label size - validate.js refuses one - so
 * choosing Labels for a layout that has none gives it one to start from.
 * The size is kept when the layout goes back to being a report, so changing
 * one's mind and back does not lose a sheet somebody measured.
 *
 * @param {object} layout mutated in place
 * @param {string} value
 * @returns {boolean} whether anything changed
 */
export function setMode(layout, value) {
    const mode = LAYOUT_MODES.includes(value) ? value : 'report';
    if (modeOf(layout) === mode && (mode !== 'report' || !('mode' in layout))) return false;

    if (mode === 'report') {
        delete layout.mode;
        return true;
    }

    layout.mode = mode;

    if (mode === 'labels' && (layout.labels == null || typeof layout.labels !== 'object')) {
        layout.labels = { ...DEFAULT_LABEL };
    }

    return true;
}


const MODE = {
    key: 'mode', label: 'Prints', type: 'choice', rebuilds: true,
    options: [
        { value: 'report', label: 'A report' },
        { value: 'labels', label: 'Labels, one per record' },
        { value: 'letter', label: 'A letter per record' }
    ],
    hint: 'Labels draws the detail band once per record, across and down the ' +
        'sheet. A letter prints every band afresh for each record',
    read: (layout) => modeOf(layout),
    write: (layout, value) => setMode(layout, value)
};


/**
 * The label sheet. The size is the label's, and is what the detail band is
 * drawn at; how many go across and down is worked out from the page unless it
 * is given, so those two are blank-able, as is the count of labels to skip on
 * a sheet that is already partly used.
 *
 * @returns {object[]}
 */
function labelFields() {
    const whole = { min: 1, step: 1, integer: true, optional: true, placeholder: 'auto' };

    return [
        num('labels.width', 'Label width', { min: 1 }),
        num('labels.height', 'Label height', { min: 1 }),
        num('labels.gapX', 'Gap across', { min: 0, optional: true, placeholder: '0' }),
        num('labels.gapY', 'Gap down', { min: 0, optional: true, placeholder: '0' }),
        num('labels.across', 'Across', {
            ...whole,
            hint: 'Labels in a row. Blank fits as many as the page has room for'
        }),
        num('labels.down', 'Down', {
            ...whole,
            hint: 'Rows of labels on a sheet. Blank fits as many as the page has room for'
        }),
        num('labels.skip', 'Skip', {
            min: 0, step: 1, integer: true, optional: true, placeholder: '0',
            hint: 'Labels to leave blank at the start of the first sheet, ' +
                'for a sheet that is already partly used'
        })
    ];
}


/* ---------------- parameters ---------------- */


/** what a parameter can hold, as the rail names them */
const PARAM_TYPE_CHOICES = PARAM_TYPES.map(value => ({
    value,
    label: { text: 'Text', number: 'Number', date: 'Date' }[value] ?? value
}));


/** a parameter's type, text when it does not say */
function paramTypeOf(param) {
    return PARAM_TYPES.includes(param?.type) ? param.type : 'text';
}


/**
 * Changes a parameter's type, and its default with it where the default can
 * be read as the new type - "12" becomes 12 for a number - and takes off a
 * default that cannot, rather than leave a number parameter defaulting to a
 * word.
 *
 * @param {object} param mutated in place
 * @param {string} value
 * @returns {boolean} whether anything changed
 */
function setParamType(param, value) {
    const type = PARAM_TYPES.includes(value) ? value : 'text';
    if (paramTypeOf(param) === type && (type !== 'text' || !('type' in param))) return false;

    if (type === 'text') delete param.type;
    else param.type = type;

    if (param.default !== undefined) {
        if (type === 'number') {
            const number = Number(param.default);
            if (param.default === '' || !Number.isFinite(number)) delete param.default;
            else param.default = number;
        } else if (typeof param.default !== 'string') {
            param.default = String(param.default);
        }
    }

    return true;
}


/**
 * What a parameter carries: a name, which is what `{param.name}` reads, a
 * label for whoever is asked for it, a type and a default. The default's box
 * follows the type - a number box for a number - so the rail is rebuilt when
 * the type changes.
 *
 * @param {object} param
 * @returns {object[]} fields, read and written against the parameter
 */
export function paramFields(param) {
    const type = paramTypeOf(param);

    const fallback = type === 'number'
        ? num('default', 'Default', { optional: true, step: 'any' })
        : {
            key: 'default', label: 'Default', type: 'text', half: true,
            ...(type === 'date' ? { placeholder: 'yyyy-MM-dd' } : {}),
            write: (target, value) => setOptional(target, 'default', value === '' ? undefined : value)
        };

    return [
        {
            key: 'name', label: 'Name', type: 'text', half: true,
            hint: 'Read in the report as {param.name}: letters, digits and _'
        },
        {
            key: 'label', label: 'Label', type: 'text', half: true,
            hint: 'What the person printing the report is asked for',
            write: (target, value) => setOptional(target, 'label', value === '' ? undefined : value)
        },
        {
            key: 'type', label: 'Type', type: 'choice', options: PARAM_TYPE_CHOICES,
            half: true, rebuilds: true,
            read: (target) => paramTypeOf(target),
            write: (target, value) => setParamType(target, value)
        },
        {
            ...fallback,
            hint: 'What it prints when nobody chooses a value'
        }
    ];
}


/**
 * The values a preview is run with, from what was typed into the rail's
 * Preview with boxes: only the layout's own parameters, only the ones given a
 * value - a blank box means "the default", which the engine supplies - and a
 * number parameter's value as a number, so `{= param.limit * 2}` previews as
 * it will print.
 *
 * @param {object} layout
 * @param {object} typed what each box holds, by parameter name
 * @returns {object} `buildPages`' `params`
 */
export function paramValues(layout, typed) {
    const values = {};

    for (const param of Array.isArray(layout?.params) ? layout.params : []) {
        const text = typed?.[param?.name];
        if (text == null || String(text).trim() === '') continue;

        if (paramTypeOf(param) === 'number') {
            const number = Number(text);
            if (Number.isFinite(number)) values[param.name] = number;
        } else {
            values[param.name] = String(text);
        }
    }

    return values;
}


/**
 * Adds a parameter, named so as not to collide with one already there.
 * @param {object} layout mutated in place
 * @returns {object} the new parameter
 */
export function addParam(layout) {
    if (!Array.isArray(layout.params)) layout.params = [];

    const taken = new Set(layout.params.map(p => p?.name));
    let n = layout.params.length + 1;
    while (taken.has(`param${n}`)) n++;

    const param = { name: `param${n}` };
    layout.params.push(param);
    return param;
}


/**
 * Takes a parameter out, and the list with it when it was the last - an empty
 * `params` says nothing, so it is not written.
 * @param {object} layout mutated in place
 * @param {number} index
 * @returns {boolean} whether there was such a parameter
 */
export function removeParam(layout, index) {
    if (!Array.isArray(layout.params) || !(index >= 0 && index < layout.params.length)) return false;

    layout.params.splice(index, 1);
    if (layout.params.length === 0) delete layout.params;
    return true;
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

    const mode = modeOf(layout);

    return [
        {
            title: 'Report',
            fields: [
                { key: 'name', label: 'Name', type: 'text' },
                MODE,
                {
                    key: 'dataset', label: mode === 'report' ? 'Dataset' : 'Records', type: 'text', nullable: true,
                    hint: mode === 'report'
                        ? 'The key in the data object that drives the rows, ' +
                            'for every table that does not name its own'
                        : `The list in the data to print one ${mode === 'labels' ? 'label' : 'letter'} ` +
                            'for each record of. A record\'s fields are read as {name}'
                }
            ]
        },
        ...(mode === 'labels' ? [{
            title: 'Labels',
            fields: labelFields()
        }] : []),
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


/**
 * Every field of every section, flat - and the ones drawn in a section of the
 * panel's own, which are bound the same way: a grouped table's Summary only.
 */
export function allFields(item) {
    const drawn = fieldsFor(item).flatMap(section => section.fields);
    return item?.type === 'table' ? [...drawn, TABLE_SUMMARY] : drawn;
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

    return clearPath(item, path, last);
}


/** takes `last` off the object at `path`, saying whether there was one to take */
function clearPath(item, path, last) {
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

    /**
     * An optional number emptied is a request to take it off - a label sheet
     * with no `across` works the count out from the page - so null here is
     * the key removed, not written.
     */
    if (value === null && field.optional) return clearPath(item, path, last);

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
        if (raw === '' || raw === null || raw === undefined) return field.optional ? null : undefined;

        const typed = Number(raw);
        if (!Number.isFinite(typed)) return undefined;

        /** a count of labels is a whole number; 2.5 across is not a sheet */
        const value = field.integer ? Math.round(typed) : typed;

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
