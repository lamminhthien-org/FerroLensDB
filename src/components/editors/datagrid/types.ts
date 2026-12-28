/**
 * @module components/editors/datagrid/types
 *
 * Shared types and floating menu layout constants for the data grid.
 */
import type { TableMetadata } from "../../../types";

export type CellVal = string | number | boolean | null;
export type ViewMode = "grid" | "text" | "record";

export interface DataGridTabProps {
  connectionId: string;
  tableName: string;
  metadata: TableMetadata | null;
}

export const VIEWPORT_MENU_PADDING = 8;
export const HEADER_MENU_FALLBACK_WIDTH = 224;
export const HEADER_MENU_FALLBACK_HEIGHT = 320;
export const CONTEXT_MENU_FALLBACK_WIDTH = 208;
export const CONTEXT_MENU_FALLBACK_HEIGHT = 240;
export const CONTEXT_SUBMENU_MAX_WIDTH = 192;
