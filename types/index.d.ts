/**
 * report-studio - the engine and the viewer.
 */

import type {
    Band, BandType, FormatDefaults, GroupBand, GroupFragment, GroupLevel, Layout, PaginatedReport,
    HighlightRule, Page, ReportData, TableColumn, TableItem, TextStyle, ValueFormat
} from './layout.js';

export type * from './layout.js';


/* ---------------------------------------------------------------- engine */

/**
 * Turns a layout file plus your data into a page list.
 * @throws {ReportError} when the layout or data cannot be used
 */
export function buildPages(layout: Layout, data: ReportData, options?: BuildOptions): PaginatedReport;

export interface BuildOptions {
    /** values for the layout's `params`, by name; read as `{param.name}` */
    params?: Record<string, unknown>;
    /** print every grouped table as its group footers only */
    summary?: boolean;
}

export interface BuildProgress {
    /** rows measured so far, of `total` */
    done: number;
    total: number;
    phase: 'measure' | 'paginate';
}

/**
 * buildPages a slice of rows at a time, handing the thread back between
 * slices: the same result, with progress and a way to stop it.
 */
export function buildPagesAsync(layout: Layout, data: ReportData, options?: BuildOptions & {
    onProgress?: (progress: BuildProgress) => void;
    /** stops between slices; the promise rejects with an AbortError */
    signal?: AbortSignal;
    /** rows measured between pauses; 2000 by default */
    slice?: number;
}): Promise<PaginatedReport>;

/** the data with the layout's parameters under `param`, defaults first, then `params` */
export function withParams(layout: Layout, data: ReportData, params?: Record<string, unknown>): ReportData;

/**
 * validateLayout's issues, each naming the band, item, column or group level
 * it is about, and the value that was refused:
 * `Detail band › box "frame": style.borderWidth must be … - it is 0`
 */
export function explainIssues(layout: unknown, issues: string[]): string[];

/** stage 1 of buildPages: fills in placeholders from the data */
export function resolve(layout: Layout, data: ReportData): Layout;
/**
 * stage 2: binds each table to its rows and splits every grouped table's rows
 * into groups. Grouping written the older way comes out as each table's own
 * `grouping` - see normalizeGrouping.
 */
export function group(resolved: Layout, data: ReportData): Layout;
/** stage 3: measures text and table rows */
export function measure(grouped: Layout): Layout;
/** stage 4: breaks the measured report into pages */
export function paginate(measured: Layout): PaginatedReport;

/**
 * Everything wrong with a layout, as readable messages.
 * @returns an empty array when the layout is usable
 */
export function validateLayout(layout: unknown): string[];

/** thrown for a layout or data the engine cannot work with */
export class ReportError extends Error {
    constructor(message: string, issues?: string[], explained?: string[] | null);
    name: 'ReportError';
    issues: string[];
    /** the same issues, each naming what it is about - see explainIssues */
    explained: string[];
}

export interface SearchOptions {
    caseSensitive?: boolean;
}

export interface SearchMatch {
    pageNO: number;
    bandType: BandType;
    itemId: string;
    /** the table column it was found in; null for a text item */
    field: string | null;
    text: string;
    start: number;
    end: number;
}

/** every occurrence of `query` in a built report, in page order */
export function search(pages: Page[], query: string, options?: SearchOptions): SearchMatch[];

/** the distinct page numbers a query appears on, in order */
export function searchPages(pages: Page[], query: string, options?: SearchOptions): number[];

export interface PageRegionsOptions {
    bands: Partial<Record<BandType, Band>>;
    contentHeight: number;
    isFirstPage: boolean;
    isLastPage: boolean;
}

export function pageRegions(options: PageRegionsOptions): Record<string, unknown>;
export function bandZoneHeight(band: Band | null, contentHeight: number): number;
export function resolveHeight(
    value: number | string | undefined,
    contentHeight: number,
    fallback?: number | string
): number;
export const DEFAULT_BAND_HEIGHTS: Readonly<Record<string, string>>;

export interface CSVOptions {
    /** the id of the table to write; the first when absent */
    table?: string;
    /** default `','`; use `';'` where Excel expects it */
    delimiter?: string;
    /** default `'\r\n'` */
    newline?: string;
    /** emit the column labels as the first row; default true */
    header?: boolean;
    /** prepend the group key on a grouped table; default true */
    groupColumn?: boolean;
    /**
     * the group column's heading; default `'Group'`. A list names one column
     * per level of a nested grouping, whose columns are otherwise named after
     * the fields they group by
     */
    groupLabel?: string | string[];
    /** stop cells starting `=`, `+`, `-` or `@` running as formulas; default true */
    neutraliseFormulas?: boolean;
    /** write each cell as printed, ₹1,00,000.00, rather than its value; default false */
    formatted?: boolean;
}

export type ReportCSVOptions = Pick<CSVOptions, 'delimiter' | 'newline' | 'neutraliseFormulas'>;

/** one table's rows as CSV text; empty when there is no such table */
export function toCSV(pages: Page[], options?: CSVOptions): string;

/** the whole report as CSV, one row per line in the order it is read */
export function toReportCSV(pages: Page[], options?: ReportCSVOptions): string;

export interface XLSXOptions {
    /** include the "Report" sheet, the report as it reads; default true */
    report?: boolean;
    /** include one sheet per table; default true */
    tables?: boolean;
    /**
     * carry the report's look: fonts, colours, alignment, table grid, row
     * heights and column widths, text placed where it sits on the page, and
     * pictures, lines and boxes drawn. False writes plain data with bold
     * headers. Default true
     */
    styled?: boolean;
    /**
     * the bytes of pictures given as URLs, keyed by their src; `data:` URIs
     * need none. A picture with no bytes is left out. toXLSXAsync fills this in
     */
    images?: Record<string, Uint8Array | ArrayBuffer> | Map<string, Uint8Array | ArrayBuffer>;
    /** default `'Report'` */
    reportSheetName?: string;
    /** prepend the group key on a grouped table's sheet; default true */
    groupColumn?: boolean;
    /**
     * the group column's heading; default `'Group'`. A list names one column
     * per level of a nested grouping, whose columns are otherwise named after
     * the fields they group by
     */
    groupLabel?: string | string[];
}

/**
 * the report as an .xlsx workbook; empty when the report writes nothing.
 * Throws a RangeError when a sheet would pass Excel's row or column limit
 */
export function toXLSX(pages: Page[], options?: XLSXOptions): Uint8Array;

export interface XLSXAsyncOptions extends XLSXOptions {
    /** what fetches a picture's URL; the global fetch by default */
    fetch?: (url: string) => Promise<{ ok: boolean; arrayBuffer(): Promise<ArrayBuffer> }>;
}

/**
 * toXLSX with the report's URL pictures fetched first; a picture that cannot
 * be fetched is left out rather than failing the workbook
 */
export function toXLSXAsync(pages: Page[], options?: XLSXAsyncOptions): Promise<Uint8Array>;

/** the picture URLs a report shows that need fetching to be embedded */
export function reportImageSources(pages: Page[]): string[];

/** the MIME type to give a Blob of toXLSX's bytes */
export const XLSX_MIME: string;

/** a download filename from the report's name */
export function reportFilename(paginated: { name?: string }, extension?: string): string;

/** the tables a built report holds, in the order they first appear */
export function reportTables(pages: Page[]): Array<{ id: string; columns: string[] }>;

/** every table item in a layout, in the order they are drawn */
export function tablesOf(layout: Layout): TableItem[];

/** the dataset a table reads: its own, or the layout's */
export function datasetOf(table: TableItem, layout: Layout): string | null;

/** a grouped table, its field, and the bands its groups are drawn with */
export interface TableGrouping {
    table: TableItem;
    by: string;
    header: GroupBand | Band | null;
    footer: GroupBand | Band | null;
    /** every level, outermost first; the fields above are the first's */
    levels: Array<{ by: string; header: GroupBand | Band | null; footer: GroupBand | Band | null }>;
}

/** every grouped table, in the order they are drawn, either way it is grouped */
export function groupingsOf(layout: Layout): TableGrouping[];

/** the first grouped table, or null when nothing is grouped */
export function groupingOf(layout: Layout): TableGrouping | null;

/** the text a value prints as, under a format and the report's defaults */
export function formatValue(value: unknown, format?: ValueFormat | null, defaults?: FormatDefaults | null): string;

/** a format in one line, such as "Currency · ₹12,34,567.89" */
export function describeFormat(format?: ValueFormat | null, defaults?: FormatDefaults | null): string;

/** the Excel number format code that shows a value as formatValue prints it, or null */
export function excelNumberFormat(format?: ValueFormat | null, defaults?: FormatDefaults | null): string | null;

/** international digit groups, no symbol, ISO dates */
export const DEFAULT_FORMAT: Readonly<Required<ValueFormat>>;

/** the style the first rule that holds gives a value, or null */
export function highlightFor(
    rules: HighlightRule[] | null | undefined, value: unknown, row?: Record<string, unknown> | null
): HighlightRule['style'] | null;

/** a table cell's style: its row's rules, then its column's own on top */
export function cellHighlight(
    table: TableItem, column: TableColumn, row: Record<string, unknown>
): HighlightRule['style'] | null;

/** "None", "1 rule", "3 rules" */
export function describeHighlight(rules: HighlightRule[] | null | undefined): string;

/** ₹, 1,00,000 and dd/MM/yyyy - what the designer's one-click Indian button sets */
export const INDIAN_DEFAULTS: Readonly<FormatDefaults>;

/** the most levels a table may be grouped at; validateLayout refuses more */
export const MAX_GROUP_LEVELS: number;

/** a table's grouping levels as the layout states them; empty when it has none */
export function levelsOf(table: TableItem): GroupLevel[];

/** whether a table is grouped, by `grouping` or by the older `groupBy` */
export function isGrouped(table: TableItem): boolean;

/**
 * the bands one level of a table's groups are drawn with - the outermost's
 * when no level is named - from a layout past normalizeGrouping
 */
export function groupBandsOf(
    table: TableItem, level?: number
): { header: GroupBand | null; footer: GroupBand | null };

/**
 * a built group fragment's bands in drawing order: headers outermost first,
 * footers innermost first
 */
export function fragmentBandsOf(
    fragment: GroupFragment
): { headers: Array<GroupBand & { level?: number }>; footers: Array<GroupBand & { level?: number }> };

/**
 * A copy of a layout with grouping written one way only: `layout.groupBy`,
 * `table.groupBy` and the report's groupHeader/groupFooter bands become that
 * table's own `grouping`. Idempotent; the layout given is not changed.
 */
export function normalizeGrouping<T extends Layout>(layout: T): T;

/** width of one line of text, in pixels */
export function measureText(text: string, style?: TextStyle): number;

/** greedy word wrap to `width` pixels */
export function wrapLines(text: string, width: number, style?: TextStyle): string[];

/** rendered height of wrapped text, in pixels */
export function textHeight(text: string, width: number, style?: TextStyle): number;

/** CSS line-height multiplier the report draws text at */
export const LINE_HEIGHT_RATIO: number;

/** the overflow modes a text item may ask for */
export const TEXT_OVERFLOWS: ReadonlyArray<'wrap' | 'shrink' | 'ellipsis'>;

/** text fitted into a fixed box: the lines to draw and the size to draw them at */
export function fitText(
    text: string, width: number, height: number, style: TextStyle | undefined, mode: 'shrink' | 'ellipsis'
): { fontSize: number; lines: string[]; truncated: boolean };

/** a string as the characters a reader sees (grapheme clusters) */
export function graphemes(text: string): string[];

/* ----------------------------------------------------------------- units */

/** CSS pixels in a millimetre (96 dpi) */
export const PX_PER_MM: number;
/** PDF points in a CSS pixel */
export const PT_PER_PX: number;
/** millimetres as layout pixels */
export function mm(value: number): number;
/** layout pixels as millimetres */
export function toMM(value: number): number;
/** paper sizes, portrait, in millimetres */
export const PAPER: Readonly<Record<'A4' | 'A5' | 'A6' | 'Letter' | 'Legal', Readonly<{ width: number; height: number }>>>;

type Sides = { top?: number; right?: number; bottom?: number; left?: number };

/** a layout's page block for a paper name or a size in millimetres; margins in millimetres */
export function pageSize(
    size: keyof typeof PAPER | { width: number; height: number },
    options?: { orientation?: 'portrait' | 'landscape'; margin?: number | Sides }
): { width: number; height: number; margin: Required<Sides> };

/* ------------------------------------------------------------------- pdf */

export type PdfImage =
    | { width: number; height: number; data: Uint8ClampedArray | Uint8Array }
    | { width: number; height: number; jpeg: Uint8Array };

export const PDF_MIME: 'application/pdf';

/** a PDF whose pages are images; page sizes in layout pixels */
export function toPDF(
    pages: Array<{ width: number; height: number; image: PdfImage | Awaited<ReturnType<typeof pdfImage>> }>,
    options?: { title?: string; producer?: string }
): Promise<Uint8Array>;

/** compresses a page image now, so its pixels can be let go of; toPDF takes the result */
export function pdfImage(image: PdfImage): Promise<
    { width: number; height: number; flate: Uint8Array } | { width: number; height: number; jpeg: Uint8Array }
>;


/* ---------------------------------------------------------------- render */

/**
 * Which pages to draw: indexes into the report's `pages` array (0 is the
 * first, as in 1.4.0), drawn in the order given, or a range of printed page
 * numbers as a person types it - "1-3, 5, 8-", "all" - drawn in page order. A
 * page keeps the number the engine printed on it.
 */
export type PageSelection = number[] | string;

/**
 * A range as a person types it - "1-3, 5, 8-", "-4", "" or "all" for every
 * page - as sorted, unrepeated, 1-based page numbers.
 * @throws RangeError naming the part that is wrong and the pages there are
 */
export function parsePageRange(range: string, totalPages: number): number[];

/** how far a long run has got; `phase` is 'pages', or 'images' while renderToCanvas loads a page's pictures */
export interface RenderProgress {
    done: number;
    total: number;
    phase?: 'pages' | 'images';
}

/**
 * What the asynchronous renderers take for a long run: onProgress after each
 * step, and a signal that cancels between pages - the promise then rejects
 * with an AbortError DOMException (or the reason abort() was given).
 */
export interface RenderControl {
    onProgress?: (progress: RenderProgress) => void;
    signal?: AbortSignal;
}

/**
 * a built report as HTML markup, with no viewer around it; `pages` picks some
 * of them. Synchronous, so it takes no onProgress or signal
 */
export function render(paginated: PaginatedReport, options?: { pages?: PageSelection }): string;

/** how far an item is turned: its `rotation` as -180 to 180 degrees clockwise, 0 for none or for a table */
export function itemRotation(item: { type?: string; rotation?: unknown }): number;

/** colours for what report.css leaves to its variables; a canvas has no stylesheet */
export interface CanvasTheme {
    /** the paper; null leaves the canvas transparent. Default '#ffffff' */
    background?: string | null;
    /** text with no colour of its own. Default '#000000' */
    color?: string;
    /** a table's grid when it names no colour. Default '#cdd4db' */
    ruleColor?: string;
    /** a table's header row when it names no fill. Default '#f1f3f5' */
    headerBackground?: string;
}

export const CANVAS_DEFAULTS: Readonly<Required<CanvasTheme>>;

export interface RenderToCanvasOptions extends RenderControl {
    /** which page, 0-based. Default 0 */
    page?: number;
    /** device pixels per page pixel: 2 for a sharp thumbnail, 203 / 96 for a 203 dpi printer. Default 1 */
    scale?: number;
    /** draw into this canvas rather than a new one; it is resized to the page */
    canvas?: HTMLCanvasElement | OffscreenCanvas;
    /** how a picture is fetched; resolve null to leave its frame empty */
    loadImage?: (src: string) => Promise<CanvasImageSource | null>;
    /** wait for document.fonts to load every face the page uses. Default true */
    waitForFonts?: boolean;
    theme?: CanvasTheme;
}

/**
 * One page of a built report drawn onto a canvas, once its pictures and fonts
 * have loaded. Needs a browser, or an OffscreenCanvas, or `options.canvas`.
 */
export function renderToCanvas(
    paginated: PaginatedReport, options?: RenderToCanvasOptions & { pages?: undefined }
): Promise<HTMLCanvasElement | OffscreenCanvas>;

/**
 * Several pages, each on a canvas of its own, in order. They are all held at
 * once: for hundreds of pages at print resolution, draw one at a time with
 * `page`, or use reportToPDF.
 */
export function renderToCanvas(
    paginated: PaginatedReport,
    options: Omit<RenderToCanvasOptions, 'page' | 'canvas'> & { pages: PageSelection }
): Promise<Array<HTMLCanvasElement | OffscreenCanvas>>;

/**
 * One page drawn into a 2D context synchronously, in page pixels, under the
 * context's current transform. Pictures must already be loaded, keyed by the
 * address the engine resolved.
 */
export function drawPage(
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    paginated: PaginatedReport,
    page?: number,
    options?: { images?: Map<string, CanvasImageSource>; theme?: CanvasTheme }
): void;


/** every picture address one built page draws, so they can be loaded before drawPage */
export function pageImageSources(page: Page): Set<string>;

/** the default picture loader renderToCanvas uses: CORS for http(s), null when it fails */
export function loadImage(src: string): Promise<CanvasImageSource | null>;

/** device pixels per layout pixel reportToPDF draws at by default (192 dpi) */
export const PDF_SCALE: number;

/** a built report as PDF bytes, each page drawn with renderToCanvas */
export function reportToPDF(
    paginated: PaginatedReport,
    options?: Omit<RenderToCanvasOptions, 'page' | 'canvas' | 'waitForFonts'> & { title?: string; pages?: PageSelection }
): Promise<Uint8Array>;

/**
 * A TrueType font read from its file (truetype.js). Only TrueType outlines
 * (`glyf`) are read; a CFF-outline .otf, WOFF or WOFF2 throws an Error saying so.
 */
export interface TrueTypeFont {
    /** the file's bytes, as given - to load the same font into a shaper */
    readonly data: Uint8Array;
    /** which font of a collection (.ttc) this is; 0 for a single font */
    readonly index: number;
    readonly family: string;
    readonly postscriptName: string;
    readonly unitsPerEm: number;
    readonly numGlyphs: number;
    /** OS/2 usWeightClass: 400 regular, 700 bold */
    readonly weight: number;
    readonly italicAngle: number;
    /** OS/2 fsType; 0x0002 asks that the font not be embedded (reported, not enforced) */
    readonly embedding: number;
    /** the glyph a code point is drawn with; 0 when the font has none */
    glyphFor(codePoint: number): number;
    /** a glyph's advance, in font units */
    advance(glyph: number): number;
    /** whether the font has every (visible) character of a text */
    covers(text: string): boolean;
    /** the font cut down to these glyphs (and their composites' parts), numbering kept */
    subset(glyphs: Iterable<number>): Uint8Array;
}

/**
 * A TrueType font from its file's bytes, parsed once per buffer: the same
 * ArrayBuffer or Uint8Array gives back the same font. `index` picks a font of a
 * collection (.ttc).
 */
export function loadFont(data: ArrayBuffer | Uint8Array, options?: { index?: number }): TrueTypeFont;

/** one glyph of shaped text, in font units */
export interface ShapedGlyph {
    /** the glyph id in the font */
    glyph: number;
    /** the UTF-16 index in the text of the first character this glyph is for (harfbuzz's cluster) */
    cluster: number;
    /** how far the pen moves after it */
    xAdvance: number;
    /** where the glyph sits from the pen, right and up. Default 0 */
    xOffset?: number;
    yOffset?: number;
}

/**
 * Glyphs for a text in a font, left to right as they sit on the line, in font
 * units - harfbuzz, as the host loads it (see the README for a harfbuzzjs
 * adapter). Return null to leave the text to the package. harfbuzzjs's
 * harfbuzzjs 0.x buffer.json() records ({ g, cl, ax, dx, dy }) are accepted as well.
 */
export type PdfShaper = (text: string, font: TrueTypeFont) => ShapedGlyph[] | null | undefined;

/** a TrueType font for the vector PDF to write text in */
export interface PdfFont {
    /** the CSS family it is, matched case-insensitively against a text's font-family stack */
    family: string;
    /** the .ttf (or .ttc, with index) file's bytes */
    data?: ArrayBuffer | Uint8Array;
    /** or a font loadFont already read */
    font?: TrueTypeFont;
    /** 'bold' or 600 and over for a bold face. Default: what the font says of itself */
    weight?: 'normal' | 'bold' | number | string;
    /** 'italic' for an italic face. Default: what the font says of itself */
    style?: 'normal' | 'italic' | string;
    /** which font of a collection (.ttc). Default 0 */
    index?: number;
}

export interface VectorPDFOptions extends Pick<RenderToCanvasOptions, 'theme' | 'loadImage' | 'waitForFonts'> {
    title?: string;
    pages?: PageSelection;
    /**
     * fonts to write text in, embedded as real text (only the glyphs used).
     * A text whose family stack names one is set in it, character by
     * character down the stack as a browser picks; text the built-in fonts lack
     * (the ₹ in a Helvetica line) falls back to any of these that has it
     */
    fonts?: PdfFont[];
    /**
     * shapes the scripts that need it (Kannada, Tamil, Malayalam, Devanagari,
     * Arabic, Thai ...). Without one, those stay pictures drawn by the browser;
     * Latin, Greek, Cyrillic and symbols need none
     */
    shaper?: PdfShaper;
}

/**
 * a built report as a vector PDF: selectable text in the built-in Helvetica,
 * Times or Courier, rules and boxes as lines, pictures embedded once. What the
 * built-in fonts cannot show (the rupee sign, a Tamil or Malayalam word) is
 * written in one of `fonts` when one has it (and, for a script that needs
 * shaping, there is a `shaper`); otherwise it is drawn by the browser and
 * placed in the line as a picture, once per document. A line in a web font
 * that is not one of `fonts` is a picture whole
 */
export function reportToVectorPDF(
    paginated: PaginatedReport,
    options?: VectorPDFOptions & RenderControl
): Promise<Uint8Array>;

/**
 * any drawing as a vector PDF: pages of one size, each drawn by `draw` on a
 * canvas-like context that records PDF. For pages that are not one built page
 * each, such as labels laid out on a sticker sheet with drawPage, translate
 * and scale. Pictures drawn are embedded as they are met
 */
export function drawingToVectorPDF(
    drawing: {
        /** layout pixels, 96 to the inch */
        width: number;
        height: number;
        pageCount: number;
        draw(ctx: CanvasRenderingContext2D, page: number): void;
    },
    options?: { title?: string; pages?: number[]; onProgress?(done: number, total: number): void }
): Promise<Uint8Array>;

/** a canvas's pixels as toPDF takes them */
export function canvasImage(canvas: HTMLCanvasElement | OffscreenCanvas): { width: number; height: number; data: Uint8ClampedArray };


/* ---------------------------------------------------------------- viewer */

export interface ViewerOptions {
    /** the element to take over, or a selector for it */
    mount: Element | string;
    /** a buildPages result */
    paginated: PaginatedReport;
    /** shown in the viewer's toolbar */
    title?: string;
    /** passed on to reportToVectorPDF by the PDF export and print */
    pdf?: Pick<VectorPDFOptions, 'fonts' | 'shaper'>;
    /**
     * Fetches a picture the page cannot load itself - one behind a login. Its
     * answer is shown on screen and drawn in the PDF: a Blob, an address (a
     * blob: URL, say), an <img>, or a canvas or ImageBitmap; null leaves the
     * picture as it was.
     */
    loadImage?: (src: string) => Promise<Blob | string | CanvasImageSource | null>;
}

export interface ViewerHandle {
    /** go to a page, 0-based */
    show(index: number): void;
    next(): void;
    prev(): void;
    find(query: string): void;
    /**
     * opens the print dialog - with the report's PDF in desktop Chromium
     * browsers, the page itself elsewhere - for every page or the `pages`
     * given, without asking which (the Print button and ctrl+P ask). The Print
     * button spins meanwhile; settles once the dialog has been asked for, and
     * rejects for pages the report does not have
     */
    print(options?: { pages?: PageSelection } & RenderControl): Promise<void>;
    /**
     * writes the report, or the `pages` given, as a vector PDF
     * (reportToVectorPDF) and downloads it; the file follows a moment later.
     * Opens the print dialog should writing fail.
     * @throws RangeError for pages the report does not have
     */
    downloadPDF(options?: { pages?: PageSelection } & RenderControl): boolean;
    /**
     * asks which pages to print ('print') or download as a PDF ('pdf') - all,
     * the current one, or a range - then shows the PDF being written, page by
     * page, with a Cancel that stops it
     */
    openPrintDialog(mode?: 'print' | 'pdf'): void;
    /** closes the print dialog, cancelling the PDF it was writing */
    closePrintDialog(): void;
    /** whether the print dialog is open */
    readonly printDialogOpen: boolean;
    /**
     * false when the report has nothing to write. The file follows a moment
     * later, once the Export button's spinner is on screen
     */
    downloadCSV(): boolean;
    /**
     * false when the report has nothing to write. The file follows a moment
     * later, once the Export button's spinner is on screen; a report with
     * pictures from URLs fetches them first
     */
    downloadXLSX(): boolean;
    /** opens the export menu under the toolbar's Export button */
    openExport(): void;
    closeExport(): void;
    /**
     * exports in a format and closes the menu: the one named, or the item the
     * keyboard is on, or PDF. Does nothing for a format the report has
     * nothing to write in
     */
    confirmExport(format?: 'pdf' | 'csv' | 'xlsx'): void;
    setZoom(zoom: number): void;
    zoomIn(): void;
    zoomOut(): void;
    fitWidth(): void;
    destroy(): void;
    /** the current page, 1-based */
    readonly page: number;
    readonly pageCount: number;
    readonly zoom: number;
    /** whether the export menu is open */
    readonly exportOpen: boolean;
}

export interface WindowOptions {
    width?: number;
    height?: number;
    /** passed to window.open as given */
    features?: string;
}

/** mounts the report viewer into an element */
export function createViewer(options: ViewerOptions): ViewerHandle;

/**
 * Opens the viewer in a window of its own. Call it from a click or a keypress.
 * @returns null when the browser blocked the window
 */
export function openViewerWindow(
    options: Omit<ViewerOptions, 'mount'> & WindowOptions
): (ViewerHandle & { window: Window }) | null;


/* ---------------------------------------------------------------- grid */

/** a row of data, as the host passed it */
export type GridRow = Record<string, unknown>;

export interface GridOptions {
    /** the id of the table to show; the first table in the layout when absent */
    table?: string;
    /** every line's height in pixels; the table's own rowHeight when absent */
    rowHeight?: number;
    /** the grid's height: pixels, or any CSS length. Absent, it fills its container */
    height?: number | string;
    /**
     * called with a data row and its index in the grid's order - group lines
     * are not rows and are not counted
     */
    onRowClick?: (row: GridRow, index: number) => void;
    /** added to the grid's own element */
    className?: string;
    /** draw each group's footer line where the layout has one; default true */
    groupFooters?: boolean;
}

export interface GridHandle {
    /** brings a data row (0-based, group lines not counted) to the top of the view */
    scrollToRow(n: number): void;
    /** new data for the same layout: regroups and redraws, keeping the scroll position */
    setData(data: ReportData | GridRow[]): void;
    /** redraws the rows in view, for rows changed in place, and re-reads the view's height */
    refresh(): void;
    /** removes the grid from its container and stops listening */
    destroy(): void;
    /** how many data rows the grid holds */
    readonly rowCount: number;
    /** the grid's own element, inside the container */
    readonly element: HTMLElement;
}

/**
 * The tallest the grid's scroll area is made, in pixels. A list taller than
 * this - over ~357,000 rows of 28px - has its scroll position scaled, since
 * browsers clip elements past 16-33 million pixels.
 */
export const MAX_SCROLL_HEIGHT: number;

/**
 * One table of a layout as a scrolling grid that draws only the rows in view,
 * for data too large to page through. Link `report-studio/grid.css` beside it.
 *
 * @param data the payload keyed by dataset name, as buildPages takes it, or
 *   the table's rows themselves
 * @throws {ReportError} when there is no such table or no rows for it
 */
export function createGrid(
    container: Element | string,
    layout: Layout,
    data: ReportData | GridRow[],
    options?: GridOptions
): GridHandle;

export interface OpenedWindow {
    window: Window;
    document: Document;
    mount: Element;
    close(): void;
}

/**
 * Opens a blank window carrying this page's stylesheets, ready to mount into.
 * @returns null when the browser blocked the window
 */
export function openWindow(
    options?: WindowOptions & { title?: string; opener?: Window }
): OpenedWindow | null;
