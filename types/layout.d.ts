/**
 * The layout file the designer saves, and the page list buildPages makes of it.
 *
 * Hand-written to match src/engine/validate.js. Every object also accepts
 * properties not named here, because the designer adds its own (guides, for
 * one) and a layout from a newer version should still type-check.
 */

export type BandType =
    | 'reportHeader'
    | 'pageHeader'
    | 'groupHeader'
    | 'detail'
    | 'groupFooter'
    | 'pageFooter'
    | 'reportFooter';

export type ItemType = 'text' | 'table' | 'line' | 'box' | 'image';

export type Align = 'left' | 'center' | 'right';

/** a text item may also be justified: every line but a paragraph's last spread to the full width */
export type TextAlign = Align | 'justify';

export type LineStyle = 'solid' | 'dashed' | 'dotted' | 'double';

/** a table's grid and a box's border may also be turned off */
export type RuleStyle = LineStyle | 'none';

export type ImageFit = 'contain' | 'cover' | 'fill';

export type FormatType = 'text' | 'number' | 'currency' | 'percent' | 'date' | 'datetime' | 'words';

/**
 * How values print, and how a workbook shows them. Every key is optional; what
 * a format leaves unsaid comes from the report's own `format`, then from the
 * neutral defaults: international digit groups, no symbol, ISO dates.
 */
export interface FormatDefaults {
    /** places after the point, 0 to 6; default 2 */
    decimals?: number;
    /** 1,234,567 | 12,34,567 | 1234567; default 'international' */
    grouping?: 'international' | 'indian' | 'none';
    /** -1,234 | (1,234) | 1,234-; default 'minus' */
    negative?: 'minus' | 'brackets' | 'trailing';
    /** 0.00 | - | nothing; default 'zero' */
    zero?: 'zero' | 'dash' | 'blank';
    /** what a currency format prints with it, such as '₹'; default none */
    symbol?: string;
    /** default 'before' */
    symbolPosition?: 'before' | 'after';
    /**
     * a date's layout from yyyy yy MMMM MMM MM M dd d HH H hh h mm ss a;
     * default 'yyyy-MM-dd'
     */
    pattern?: string;
    /** 'words': the currency's name, such as 'Rupees'; placed by symbolPosition */
    unit?: string;
    /** 'words': its hundredths, such as 'Paise'; without one a fraction prints as "and 50/100" */
    subunit?: string;
    /** 'words': what closes the line, such as 'Only' */
    suffix?: string;
    /** 'words': One Hundred | ONE HUNDRED | one hundred | One hundred; default 'title' */
    letterCase?: 'title' | 'upper' | 'lower' | 'sentence';
}

/** what a highlight rule tests for */
export type HighlightOp =
    | '=' | '!=' | '<' | '<=' | '>' | '>=' | 'between'
    | 'contains' | 'startsWith' | 'empty' | 'notEmpty';

/**
 * One conditional formatting rule. Rules are checked in order and the first
 * that holds is used. Numbers compare as numbers, dates by their day, and
 * text without regard to case; a word never orders against a number.
 */
export interface HighlightRule {
    when: {
        /** a field of the row, or of the data for a text item; the value itself when absent */
        field?: string;
        op: HighlightOp;
        value?: string | number;
        /** the upper end, for 'between'; both ends are included */
        to?: string | number;
    };
    /** only what is named changes */
    style: {
        color?: string;
        background?: string;
        fontWeight?: string;
        fontStyle?: string;
    };
}

/** a text item's or a column's format */
export interface ValueFormat extends FormatDefaults {
    /** 'text', or none, prints a value as it comes */
    type: FormatType;
}

export interface Margin {
    top: number;
    right: number;
    bottom: number;
    left: number;
}

/** sizes in CSS pixels; A4 at 96dpi is 794 x 1123 */
export interface PageSetup {
    width: number;
    height: number;
    /** the margins that print; a side switched off is 0 here */
    margin: Margin;
    /**
     * The margins switched off in the designer, each with the value it comes
     * back as when switched on again. Absent when every margin is on.
     */
    marginOff?: Partial<Margin>;
    /** the designer's lock: a value typed into one side is written to all four */
    marginLinked?: boolean;
    /**
     * A picture across the whole sheet, margins too, under everything else,
     * on every page. PDF, canvas and HTML draw it; the Excel export leaves it out.
     */
    background?: PageBackground | null;
    /**
     * How items' `layer`s count. 'band' (the default): only against the
     * other items in the same band, and the bands are drawn one after another
     * - page header, report header, detail, report footer, page footer.
     * 'page': against every item on the page, so a picture in the report
     * header can be brought in front of the detail's table.
     */
    stacking?: 'band' | 'page';
    [key: string]: unknown;
}

export interface PageBackground {
    /** the picture: an https address or a data: URL */
    src: string;
    /** how it fills the sheet; 'cover' (the default) fills it and trims the overflow */
    fit?: 'contain' | 'cover' | 'fill';
    /** from 0 (invisible) to 1 (solid, the default) */
    opacity?: number;
    /**
     * A box of its own, from the sheet's top-left corner (not the margin):
     * all four or none. Without one the picture fills the whole sheet.
     * What passes the sheet's edge is not drawn.
     */
    x?: number;
    y?: number;
    w?: number;
    h?: number;
}

export interface TextStyle {
    fontFamily?: string;
    fontSize?: number;
    fontWeight?: string;
    fontStyle?: string;
    color?: string;
    align?: TextAlign;
    background?: string | null;
    border?: string | null;
    padding?: number;
    [key: string]: unknown;
}

interface ItemBase {
    id: string;
    x?: number;
    y?: number;
    w?: number;
    h?: number;
    /**
     * Where the item stacks. Items are drawn top to bottom by `y`; in a band
     * where any item has a layer, they are drawn by layer instead, lowest
     * first - a higher layer covers a lower one. Unset counts as 0. With
     * `page.stacking: 'page'` layers count across every band of the page.
     */
    layer?: number;
    /**
     * Degrees the item is turned clockwise about its middle; 0 or unset for
     * none. A table is never turned.
     */
    rotation?: number;
    /**
     * Drawn only when this holds - an expression over the report's data, such
     * as `header.withAddress` or `count() > 0` (in a group band, over the
     * group's row). A hidden item in the detail band closes up its space.
     */
    visibleWhen?: string | null;
    /** which pages it is drawn on; every page by default */
    showOn?: 'all' | 'first' | 'last' | 'notFirst' | 'notLast';
    /** starts a new page rather than end this one apart from the item under it */
    keepWithNext?: boolean;
    /** a table: not split over two pages when it fits on one */
    keepTogether?: boolean;
    [key: string]: unknown;
}

export interface TextItem extends ItemBase {
    type: 'text';
    /** literal text and `{placeholders}`, such as `Total: {sum(amount)}` */
    value: string;
    style?: TextStyle;
    /** how the values its placeholders stand for print */
    format?: ValueFormat | null;
    /** styles the item by the one value it prints, or by a field of the data */
    highlight?: HighlightRule[] | null;
    /**
     * What happens when the text does not fit `w` x `h`. 'wrap' (the default)
     * grows the item; 'shrink' makes the font smaller, down to half its size;
     * 'ellipsis' cuts it after the last line that fits. The last two keep the
     * box its declared size - what a fixed-size label needs.
     */
    overflow?: 'wrap' | 'shrink' | 'ellipsis' | null;
}

export interface TableColumn {
    /** the row property this column shows */
    field: string;
    label?: string;
    /** 'image': the field holds a picture's address, drawn fitted into the cell */
    type?: 'text' | 'image';
    /** how an image column's picture sits in its cell; default 'contain' */
    fit?: ImageFit;
    /** shown only when this holds, an expression over the report's data; the others share its width */
    visibleWhen?: string | null;
    width?: number;
    align?: Align;
    /**
     * Makes this a calculated column: worked out for each row and stored under
     * `field`, e.g. `{qty} * {price}`, `round({amount} * 0.18, 2)` or
     * `percentage({amount}, group)`.
     */
    expression?: string | null;
    /** how this column's values print; the workbook keeps them as numbers and dates */
    format?: ValueFormat | null;
    /** styles each cell by its value, or by another field of its row */
    highlight?: HighlightRule[] | null;
    [key: string]: unknown;
}

export interface TableStyle extends TextStyle {
    borderStyle?: RuleStyle;
    borderWidth?: number;
    borderColor?: string;
    headerColor?: string;
    headerBackground?: string;
}

export interface TableItem extends ItemBase {
    type: 'table';
    columns: TableColumn[];
    rowHeight: number;
    headerHeight?: number;
    showHeader?: boolean;
    /** the dataset this table reads rows from; the layout's when absent */
    dataset?: string | null;
    /**
     * How this table's rows are grouped: the field, and the bands each group
     * is drawn with. Outermost level first; each further level groups within
     * the groups of the one before - by region, then by city. Each level
     * groups by a different field. Any number of tables in a report may be
     * grouped.
     */
    grouping?: GroupLevel[] | null;
    /**
     * The older way to group: by this field, drawn with the report's own
     * groupHeader and groupFooter bands, so only one table may use it.
     * Read for layouts that have it; prefer `grouping`.
     */
    groupBy?: string | null;
    /** false keeps each cell to one line with an ellipsis */
    wrap?: boolean;
    /** styles whole rows by a field of the row; a column's own rules go on top */
    rowHighlight?: HighlightRule[] | null;
    /** a grouped table: print its group footers only, one line per group */
    summary?: boolean;
    style?: TableStyle;
}

export interface LineItem extends ItemBase {
    type: 'line';
    orientation?: 'horizontal' | 'vertical';
    style?: {
        thickness?: number;
        lineStyle?: LineStyle;
        color?: string;
        [key: string]: unknown;
    };
}

export interface BoxItem extends ItemBase {
    type: 'box';
    style?: {
        borderStyle?: RuleStyle;
        borderWidth?: number;
        borderColor?: string;
        radius?: number;
        background?: string | null;
        [key: string]: unknown;
    };
}

export interface ImageItem extends ItemBase {
    type: 'image';
    /** a picture stored in the layout: a URL or a `data:` URI */
    src?: string | null;
    /** a data path, such as `company.logo`, whose value is the picture's URL */
    field?: string | null;
    fit?: ImageFit;
    alt?: string;
    /** how solid the picture is drawn, from 0 (invisible) to 1 (solid, the default) */
    opacity?: number;
}

export type ReportItem = TextItem | TableItem | LineItem | BoxItem | ImageItem;

/**
 * A band drawn once per group, inside the table it belongs to. Any item but a
 * table. A group band's `{field}` reads the group's rows, and its
 * `{sum(field)}` totals that group alone.
 */
export interface GroupBand {
    /** a colour the band is shaded with, across the table's width */
    background?: string | null;
    /** pixels; grows to fit what is in it */
    height?: number;
    items: Array<TextItem | LineItem | BoxItem | ImageItem>;
    [key: string]: unknown;
}

/** one level of a table's grouping */
export interface GroupLevel {
    /** the row field whose value decides which group a row is in */
    by: string;
    /** drawn above each group's rows; at least one of header and footer */
    header?: GroupBand | null;
    /** drawn under each group's last row */
    footer?: GroupBand | null;
    /**
     * the order of this level's groups, by their value; numbers sort as
     * numbers. Absent or null keeps the order the values are first seen in
     */
    sort?: 'asc' | 'desc' | null;
    /** start each of this level's groups, after the table's first, on a new page */
    newPage?: boolean;
    /** keep each of this level's groups on one page when it fits one */
    keepTogether?: boolean;
    [key: string]: unknown;
}

export interface Band {
    type: BandType;
    /** pixels, or a percentage of the printable height such as `'10%'` */
    height?: number | string;
    items: ReportItem[];
    [key: string]: unknown;
}

/** what the designer saves as `<name>.json` */
export interface Layout {
    version?: number;
    name?: string;
    page: PageSetup;
    /** the dataset tables read from when they name none of their own */
    dataset?: string | null;
    /**
     * The older way to group: the first table's rows by this field, drawn
     * with the report's groupHeader and groupFooter bands. Prefer a table's
     * own `grouping`.
     */
    groupBy?: string | null;
    /** what every item's and column's format falls back on */
    format?: FormatDefaults | null;
    bands: Band[];
    /** values chosen when the report is printed, read as `{param.name}` */
    params?: LayoutParam[] | null;
    /**
     * 'labels': one record of `dataset` per label, several to a sheet, the
     * detail band drawn as one label. 'letter': every band built afresh for
     * each record of `dataset`. 'report' (the default) is a report.
     */
    mode?: 'report' | 'labels' | 'letter';
    /** the label sheet, for mode 'labels'; pixels */
    labels?: LabelSheet | null;
    [key: string]: unknown;
}

/** one of a report's parameters */
export interface LayoutParam {
    /** what follows `param.` in a placeholder: letters, digits and _ */
    name: string;
    label?: string;
    type?: 'text' | 'number' | 'date';
    /** what it prints when nobody sets it */
    default?: unknown;
}

/** a sheet of labels, in pixels */
export interface LabelSheet {
    width: number;
    height: number;
    gapX?: number;
    gapY?: number;
    /** how many fit across and down; worked out from the page when left out */
    across?: number;
    down?: number;
    /** labels left blank at the start of the first sheet, for one already partly used */
    skip?: number;
}

/**
 * The host application's data, keyed by dataset name: arrays of rows for
 * tables, and objects or values for text placeholders.
 */
export type ReportData = Record<string, unknown>;

/**
 * One group's rows on one page - an entry of a built table's `groups`. For a
 * table grouped at more than one level it is one of the innermost groups, with
 * the bands of every outer group it starts or ends.
 */
export interface GroupFragment {
    /** the innermost level's group key */
    key: string;
    /** the group key at every level, outermost first */
    path: string[];
    rows: Array<Record<string, unknown>>;
    rowHeights: number[];
    /** whether the table's column labels head this fragment */
    showHeader: boolean;
    /** whether this fragment holds its group's last row */
    showFooter: boolean;
    /** group headers drawn over the rows, outermost first, each with its `level` */
    headerBands: Array<GroupBand & { level: number }>;
    /** group footers drawn under them, innermost first, each with its `level` */
    footerBands: Array<GroupBand & { level: number }>;
    /** the innermost level's header, when drawn here */
    headerBand: (GroupBand & { level: number }) | null;
    /** the innermost level's footer, when drawn here */
    footerBand: (GroupBand & { level: number }) | null;
    [key: string]: unknown;
}

/** one page of a built report */
export interface Page {
    /** 1-based */
    pageNO: number;
    bands: Array<Band & Record<string, unknown>>;
    regions: Record<string, unknown>;
    [key: string]: unknown;
}

/** what buildPages returns: the layout, with every page laid out */
export interface PaginatedReport extends Layout {
    pages: Page[];
}
