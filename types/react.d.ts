/**
 * report-studio/react - the viewer, and the grid, as React components.
 */

import type { CSSProperties, ForwardRefExoticComponent, RefAttributes } from 'react';
import type { Layout, PaginatedReport, ReportData } from './layout.js';
import type { GridHandle, GridRow, ViewerHandle } from './index.js';

export type * from './layout.js';


export interface ReportViewerProps {
    /** a layout the designer saved */
    layout?: Layout;
    /** the data for it, keyed by dataset name. Keep it stable between renders */
    data?: ReportData;
    /** a buildPages result, in place of layout and data */
    paginated?: PaginatedReport;
    title?: string;
    className?: string;
    /** give the viewer a height; it fills it and scrolls inside */
    style?: CSSProperties;
}

/** what a ref on ReportViewer receives */
export type ReportViewerHandle = Omit<ViewerHandle, 'destroy' | 'exportOpen' | 'printDialogOpen'>;

export const ReportViewer: ForwardRefExoticComponent<
    ReportViewerProps & RefAttributes<ReportViewerHandle>
>;


export interface ReportGridProps {
    /** a layout the designer saved */
    layout: Layout;
    /**
     * the payload keyed by dataset name, or the table's rows themselves. Keep
     * it stable between renders; new data is shown with the grid's setData
     */
    data: ReportData | GridRow[];
    /** the id of the table to show; the first when absent */
    table?: string;
    rowHeight?: number;
    groupFooters?: boolean;
    onRowClick?: (row: GridRow, index: number) => void;
    className?: string;
    /** give the grid a height; it fills it and scrolls inside */
    style?: CSSProperties;
}

/** what a ref on ReportGrid receives */
export type ReportGridHandle = Pick<GridHandle, 'scrollToRow' | 'refresh' | 'rowCount'>;

export const ReportGrid: ForwardRefExoticComponent<
    ReportGridProps & RefAttributes<ReportGridHandle>
>;
