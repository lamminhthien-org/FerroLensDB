/**
 * @module components/editors/datagrid/DataGridCellContextMenu
 *
 * Right-click cell context menu with Advanced Copy, Filter, Edit, and Layout submenus.
 */
import React from "react";
import { ChevronRight } from "lucide-react";
import type { QueryColumn } from "../../../types";
import type { CellVal, ViewMode } from "./types";
import {
  CONTEXT_MENU_FALLBACK_HEIGHT,
  CONTEXT_MENU_FALLBACK_WIDTH,
  CONTEXT_SUBMENU_MAX_WIDTH,
  VIEWPORT_MENU_PADDING,
} from "./types";
import { computeFloatingMenuPosition, formatFilterPreview, formatRowsAs } from "./utils";

export interface ContextMenuState {
  rowIndex: number;
  colIndex: number;
  x: number;
  y: number;
}

export type ContextSubmenu = "advancedCopy" | "filter" | "edit" | "layout" | null;

export interface DataGridCellContextMenuProps {
  contextMenu: ContextMenuState;
  contextMenuRef: React.RefObject<HTMLDivElement | null>;
  contextMenuPos: {
    left: number;
    top: number;
    submenuLeft: boolean;
    submenuUp: boolean;
  } | null;
  activeSubmenu: ContextSubmenu;
  onActiveSubmenuChange: (submenu: ContextSubmenu) => void;
  tableName: string;
  columns: QueryColumn[];
  sortedSelectedRows: number[];
  totalDisplayedRows: number;
  clipboardFilterText: string | null;
  viewMode: ViewMode;
  showFilterPanel: boolean;
  getCellValue: (rowIndex: number, colIndex: number) => CellVal;
  onApplyQuickFilter: (
    colName: string,
    op: "=" | "<>" | ">" | "<" | "LIKE",
    val?: CellVal
  ) => void;
  onApplyClipboardFilter: (colName: string, op: "=" | "<>" | ">" | "<" | "LIKE") => void;
  onOpenFilterModal: (colName: string) => void;
  onRemoveAllFilters: () => void;
  onStartEditing: (rowIndex: number, colIndex: number) => void;
  onAddRow: () => void;
  onDuplicateRows: (rowIndices: number[]) => void;
  onDeleteRows: (rowIndices: number[]) => void;
  onCopyFromAdjacentRow: (rowIndex: number, colIndex: number, delta: -1 | 1) => void;
  onViewModeChange: (mode: ViewMode) => void;
  onToggleFilterPanel: () => void;
  onClose: () => void;
  onOpenExcelModal: () => void;
  onRefresh: () => void;
}

/** Right-click cell context menu containing Advanced Copy, Filter, Edit, and Layout actions. */
export const DataGridCellContextMenu: React.FC<DataGridCellContextMenuProps> = ({
  contextMenu,
  contextMenuRef,
  contextMenuPos,
  activeSubmenu,
  onActiveSubmenuChange,
  tableName,
  columns,
  sortedSelectedRows,
  totalDisplayedRows,
  clipboardFilterText,
  viewMode,
  showFilterPanel,
  getCellValue,
  onApplyQuickFilter,
  onApplyClipboardFilter,
  onOpenFilterModal,
  onRemoveAllFilters,
  onStartEditing,
  onAddRow,
  onDuplicateRows,
  onDeleteRows,
  onCopyFromAdjacentRow,
  onViewModeChange,
  onToggleFilterPanel,
  onClose,
  onOpenExcelModal,
  onRefresh,
}) => {
  const pos =
    contextMenuPos ?? {
      ...computeFloatingMenuPosition(
        contextMenu,
        CONTEXT_MENU_FALLBACK_WIDTH,
        CONTEXT_MENU_FALLBACK_HEIGHT,
        window.innerWidth,
        window.innerHeight
      ),
      submenuLeft:
        contextMenu.x + CONTEXT_MENU_FALLBACK_WIDTH + CONTEXT_SUBMENU_MAX_WIDTH >
        window.innerWidth - VIEWPORT_MENU_PADDING,
      submenuUp:
        contextMenu.y + CONTEXT_MENU_FALLBACK_HEIGHT + 120 >
        window.innerHeight - VIEWPORT_MENU_PADDING,
    };
  const submenuPositionClass = `${pos.submenuLeft ? "right-full" : "left-full"} ${
    pos.submenuUp ? "bottom-0" : "top-0"
  }`;

  return (
    <div
      ref={contextMenuRef}
      style={{ left: pos.left, top: pos.top }}
      className="fixed w-52 max-w-[calc(100vw-16px)] bg-[#2b2d30] border border-[#393b40] rounded shadow-2xl py-1 text-xs z-50"
    >
      <button
        onClick={() => {
          const v = getCellValue(contextMenu.rowIndex, contextMenu.colIndex);
          navigator.clipboard.writeText(v === null ? "" : String(v));
        }}
        className="w-full text-left px-3 py-1.5 hover:bg-[#3574f0] cursor-pointer"
      >
        Copy
      </button>

      {/* Advanced Copy > */}
      <div className="relative" onMouseEnter={() => onActiveSubmenuChange("advancedCopy")}>
        <div className="flex items-center justify-between px-3 py-1.5 hover:bg-[#3574f0] cursor-default">
          <span>Advanced Copy</span>
          <ChevronRight className="w-3 h-3" />
        </div>
        {activeSubmenu === "advancedCopy" && (
          <div
            className={`absolute ${submenuPositionClass} w-36 bg-[#2b2d30] border border-[#393b40] rounded shadow-2xl py-1 z-50`}
          >
            {(["csv", "json", "sql", "markdown", "html", "xml", "txt"] as const).map((fmt) => (
              <button
                key={fmt}
                onClick={() => {
                  const targetRows =
                    sortedSelectedRows.length > 0 ? sortedSelectedRows : [contextMenu.rowIndex];
                  const rowsVals = targetRows.map((rIdx) =>
                    columns.map((_, ci) => getCellValue(rIdx, ci))
                  );
                  navigator.clipboard.writeText(formatRowsAs(fmt, tableName, columns, rowsVals));
                }}
                className="w-full text-left px-3 py-1 hover:bg-[#3574f0] cursor-pointer uppercase text-[11px]"
              >
                {fmt}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Filter > */}
      <div className="relative" onMouseEnter={() => onActiveSubmenuChange("filter")}>
        <div className="flex items-center justify-between px-3 py-1.5 hover:bg-[#3574f0] cursor-default">
          <span>Filter</span>
          <ChevronRight className="w-3 h-3" />
        </div>
        {activeSubmenu === "filter" && (
          <div
            className={`absolute ${submenuPositionClass} w-48 bg-[#2b2d30] border border-[#393b40] rounded shadow-2xl py-1 z-50`}
          >
            {(["=", "<>", ">", "<", "LIKE"] as const).map((op) => (
              <button
                key={op}
                onClick={() => {
                  const col = columns[contextMenu.colIndex];
                  if (!col) return;
                  const v = getCellValue(contextMenu.rowIndex, contextMenu.colIndex);
                  onApplyQuickFilter(col.name, op, v);
                }}
                className="w-full text-left px-3 py-1 hover:bg-[#3574f0] cursor-pointer font-mono"
              >
                Cell value {op}
              </button>
            ))}
            <div className="my-1 border-t border-[#393b40]" />
            {(["=", "<>", ">", "<", "LIKE"] as const).map((op) => (
              <button
                key={`ctx-clip-${op}`}
                disabled={clipboardFilterText === null}
                onClick={() => {
                  const col = columns[contextMenu.colIndex];
                  if (!col) return;
                  onApplyClipboardFilter(col.name, op);
                }}
                className="w-full text-left px-3 py-1 hover:bg-[#3574f0] disabled:opacity-40 disabled:hover:bg-transparent disabled:cursor-not-allowed cursor-pointer font-mono truncate"
                title={
                  clipboardFilterText !== null
                    ? `Clipboard ${op} ${formatFilterPreview(clipboardFilterText)}`
                    : "Clipboard is empty"
                }
              >
                Clipboard {op}
              </button>
            ))}
            <div className="my-1 border-t border-[#393b40]" />
            <button
              onClick={() => {
                const col = columns[contextMenu.colIndex];
                if (col) onOpenFilterModal(col.name);
              }}
              className="w-full text-left px-3 py-1 hover:bg-[#3574f0] cursor-pointer"
            >
              Filter by value...
            </button>
            <button
              onClick={onRemoveAllFilters}
              className="w-full text-left px-3 py-1 hover:bg-[#3574f0] text-red-300 cursor-pointer"
            >
              Remove all filters/orderings
            </button>
          </div>
        )}
      </div>

      {/* Edit > */}
      <div className="relative" onMouseEnter={() => onActiveSubmenuChange("edit")}>
        <div className="flex items-center justify-between px-3 py-1.5 hover:bg-[#3574f0] cursor-default">
          <span>Edit</span>
          <ChevronRight className="w-3 h-3" />
        </div>
        {activeSubmenu === "edit" && (
          <div
            className={`absolute ${submenuPositionClass} w-48 bg-[#2b2d30] border border-[#393b40] rounded shadow-2xl py-1 z-50`}
          >
            <button
              onClick={() => onStartEditing(contextMenu.rowIndex, contextMenu.colIndex)}
              className="w-full text-left px-3 py-1 hover:bg-[#3574f0] cursor-pointer"
            >
              Edit cell
            </button>
            <button
              onClick={onAddRow}
              className="w-full text-left px-3 py-1 hover:bg-[#3574f0] cursor-pointer"
            >
              Add row
            </button>
            <button
              onClick={() =>
                onDuplicateRows(
                  sortedSelectedRows.length > 0 ? sortedSelectedRows : [contextMenu.rowIndex]
                )
              }
              className="w-full text-left px-3 py-1 hover:bg-[#3574f0] cursor-pointer"
            >
              Duplicate{" "}
              {sortedSelectedRows.length > 1 ? `${sortedSelectedRows.length} rows` : "row"}
            </button>
            <button
              onClick={() =>
                onDeleteRows(
                  sortedSelectedRows.length > 0 ? sortedSelectedRows : [contextMenu.rowIndex]
                )
              }
              className="w-full text-left px-3 py-1 hover:bg-[#3574f0] text-red-300 cursor-pointer"
            >
              Delete{" "}
              {sortedSelectedRows.length > 1 ? `${sortedSelectedRows.length} rows` : "current row"}
            </button>
            <div className="my-1 border-t border-[#393b40]" />
            <button
              disabled={contextMenu.rowIndex <= 0}
              onClick={() =>
                onCopyFromAdjacentRow(contextMenu.rowIndex, contextMenu.colIndex, -1)
              }
              className="w-full text-left px-3 py-1 hover:bg-[#3574f0] disabled:opacity-40 cursor-pointer"
            >
              Copy from row above
            </button>
            <button
              disabled={contextMenu.rowIndex >= totalDisplayedRows - 1}
              onClick={() =>
                onCopyFromAdjacentRow(contextMenu.rowIndex, contextMenu.colIndex, 1)
              }
              className="w-full text-left px-3 py-1 hover:bg-[#3574f0] disabled:opacity-40 cursor-pointer"
            >
              Copy from row below
            </button>
          </div>
        )}
      </div>

      {/* Layout > */}
      <div className="relative" onMouseEnter={() => onActiveSubmenuChange("layout")}>
        <div className="flex items-center justify-between px-3 py-1.5 hover:bg-[#3574f0] cursor-default">
          <span>Layout</span>
          <ChevronRight className="w-3 h-3" />
        </div>
        {activeSubmenu === "layout" && (
          <div
            className={`absolute ${submenuPositionClass} w-44 bg-[#2b2d30] border border-[#393b40] rounded shadow-2xl py-1 z-50`}
          >
            {(
              [
                { id: "record", label: "Record" },
                { id: "grid", label: "Grid" },
                { id: "text", label: "Text" },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                onClick={() => onViewModeChange(m.id)}
                className={`w-full text-left px-3 py-1 hover:bg-[#3574f0] cursor-pointer ${
                  viewMode === m.id ? "text-[#6cb6ff] font-semibold" : ""
                }`}
              >
                {m.label}
              </button>
            ))}
            <div className="my-1 border-t border-[#393b40]" />
            <button
              onClick={onToggleFilterPanel}
              className="w-full text-left px-3 py-1 hover:bg-[#3574f0] cursor-pointer"
            >
              {showFilterPanel ? "✓ " : ""}Show filter panel
            </button>
          </div>
        )}
      </div>

      <div className="my-1 border-t border-[#393b40]" />
      <button
        onClick={() => {
          onClose();
          onOpenExcelModal();
        }}
        className="w-full text-left px-3 py-1.5 hover:bg-[#3574f0] cursor-pointer"
      >
        Export data (Excel / HTML)...
      </button>
      <button
        onClick={onRefresh}
        className="w-full text-left px-3 py-1.5 hover:bg-[#3574f0] cursor-pointer"
      >
        Refresh
      </button>
    </div>
  );
};
