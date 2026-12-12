/**
 * report-studio - the package's main entry point.
 *
 * The engine and the viewer, and nothing that touches the document on import -
 * so an application that only builds pages, or only renders them on a server,
 * pays for nothing it does not use.
 *
 * The designer is a separate entry (`report-studio/designer`) because it is the
 * larger half and most applications ship the reports rather than the tool that
 * drew them. Each screen has a stylesheet of its own to link beside it:
 * `report-studio/viewer.css` and `report-studio/designer.css`, or
 * `report-studio/report.css` alone to draw a report with no chrome at all.
 */

export {
    buildPages,
    buildPagesAsync,
    withParams,
    resolve,
    group,
    measure,
    paginate,
    validateLayout,
    explainIssues,
    ReportError,
    search,
    searchPages,
    toCSV,
    toReportCSV,
    reportFilename,
    reportTables,
    toXLSX,
    toXLSXAsync,
    reportImageSources,
    XLSX_MIME,
    tablesOf,
    datasetOf,
    groupingOf,
    groupingsOf,
    groupBandsOf,
    levelsOf,
    isGrouped,
    normalizeGrouping,
    fragmentBandsOf,
    MAX_GROUP_LEVELS,
    formatValue,
    describeFormat,
    excelNumberFormat,
    DEFAULT_FORMAT,
    INDIAN_DEFAULTS,
    highlightFor,
    cellHighlight,
    describeHighlight,
    measureText,
    wrapLines,
    textHeight,
    LINE_HEIGHT_RATIO,
    fitText,
    graphemes,
    TEXT_OVERFLOWS,
    mm,
    toMM,
    pageSize,
    PAPER,
    PX_PER_MM,
    PT_PER_PX,
    toPDF,
    pdfImage,
    PDF_MIME
} from './engine/index.js';

export { render } from './render/render.js';
export { itemRotation } from './render/items.js';

/**
 * The same pages drawn onto a canvas instead of into markup - for a printer
 * that takes a bitmap, an image to share, a PDF of page images, a thumbnail.
 */
export { renderToCanvas, drawPage, pageImageSources, loadImage, CANVAS_DEFAULTS } from './render/canvas.js';
export { reportToPDF, reportToVectorPDF, drawingToVectorPDF, canvasImage, PDF_SCALE } from './render/pdf.js';

/** a TrueType font read once, to check it early or hand reportToVectorPDF's `fonts` a parsed font */
export { loadFont } from './engine/truetype.js';

/**
 * Which pages to draw, as a person types it - "1-3, 5, 8-" - read into page
 * numbers, with an error that says what is wrong. Every renderer above takes
 * the same range as its `pages` option.
 */
export { parsePageRange } from './render/pages.js';

/**
 * The viewer: paging, zoom, search, print, PDF, CSV and Excel over a page list.
 *
 * It takes one empty element and builds the rest, the same way createDesigner
 * does. Link `report-studio/viewer.css` beside it - the report's own stylesheet
 * is included there, so that one file is enough.
 */
export { createViewer, openViewerWindow } from './preview/viewer.js';

/**
 * One table of a report as a scrolling on-screen grid that draws only the rows
 * in view - for data too large to page through. Link `report-studio/grid.css`
 * beside it.
 */
export { createGrid, MAX_SCROLL_HEIGHT } from './grid/grid.js';

/**
 * Opens a blank window with the host's stylesheets in it, ready to be mounted
 * into - for a host that wants a screen of its own without using one of the
 * two helpers above.
 */
export { openWindow } from './shared/window.js';
