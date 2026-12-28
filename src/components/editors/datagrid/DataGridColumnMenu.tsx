/**
 * @module components/editors/datagrid/DataGridColumnMenu
 *
 * Floating column header dropdown menu for sorting and quick filtering.
 */
import React from "react";
import type { CellVal } from "./types";
import { HEADER_MENU_FALLBACK_HEIGHT, HEADER_MENU_FALLBACK_WIDTH } from "./types";
import { computeFloatingMenuPosition, formatFilterPreview } from "./utils";

export interface HeaderMenuState {
  colName: string;
  x: number;
  y: number;
  anchorRight?: number;
  anchorTop?: number;
}

export interface DataGridColumnMenuProps {
  headerMenu: HeaderMenuState;
  headerMenuRef: React.RefObject<HTMLDivElement | null>;
  headerMenuPos: { left: number; top: number } | null;
  selectedCell: { rowIndex: number; colIndex: number } | null;
  selectedValue: CellVal;
  clipboardFilterText: string | null;
  onSort: (colName: string, dir: "ASC" | "DESC") => void;
  onOpenFilterModal: (colName: string) => void;
  onApplyQuickFilter: (
    colName: string,
    op: "=" | "<>" | ">" | "<" | "LIKE",
    val?: CellVal
  ) => void;
  onApplyClipboardFilter: (colName: string, op: "=" | "<>" | ">" | "<" | "LIKE") => void;
  onCustomFilter: (colName: string) => void;
  onRemoveAllFilters: () => void;
}

/** Column header dropdown menu for sorting and cell/clipboard/custom filtering. */
export const DataGridColumnMenu: React.FC<DataGridColumnMenuProps> = ({
  headerMenu,
  headerMenuRef,
  headerMenuPos,
  selectedCell,
  selectedValue,
  clipboardFilterText,
  onSort,
  onOpenFilterModal,
  onApplyQuickFilter,
  onApplyClipboardFilter,
  onCustomFilter,
  onRemoveAllFilters,
}) => {
  const pos =
    headerMenuPos ??
    computeFloatingMenuPosition(
      headerMenu,
      HEADER_MENU_FALLBACK_WIDTH,
      HEADER_MENU_FALLBACK_HEIGHT,
      window.innerWidth,
      window.innerHeight
    );

  return (
    <div
      ref={headerMenuRef}
      style={{ left: pos.left, top: pos.top }}
      className="fixed w-56 max-w-[calc(100vw-16px)] max-h-[calc(100vh-16px)] overflow-y-auto bg-[#2b2d30] border border-[#393b40] rounded shadow-2xl py-1 text-xs z-50"
    >
      <button
        onClick={() => onSort(headerMenu.colName, "ASC")}
        className="w-full text-left px-3 py-1.5 hover:bg-[#3574f0] cursor-pointer truncate"
      >
        Order by {headerMenu.colName} ASC
      </button>
      <button
        onClick={() => onSort(headerMenu.colName, "DESC")}
        className="w-full text-left px-3 py-1.5 hover:bg-[#3574f0] cursor-pointer truncate"
      >
        Order by {headerMenu.colName} DESC
      </button>
      <div className="my-1 border-t border-[#393b40]" />
      <button
        onClick={() => onOpenFilterModal(headerMenu.colName)}
        className="w-full text-left px-3 py-1.5 hover:bg-[#3574f0] cursor-pointer"
      >
        Filter by value
      </button>
      <div className="px-3 py-1 text-[10px] uppercase tracking-wider text-[#8c919b] flex items-center justify-between gap-2">
        <span>Cell value</span>
        {!selectedCell && <span className="normal-case text-[9px] text-[#6c7079]">none</span>}
      </div>
      {(["=", "<>", ">", "<", "LIKE"] as const).map((op) => {
        const isNullVal = selectedCell !== null && selectedValue === null;
        const disabled = !selectedCell || (isNullVal && op !== "=" && op !== "<>");
        const label = !selectedCell
          ? `${headerMenu.colName} ${op} ...`
          : isNullVal
          ? op === "="
            ? `${headerMenu.colName} IS NULL`
            : op === "<>"
            ? `${headerMenu.colName} IS NOT NULL`
            : `${headerMenu.colName} ${op} NULL`
          : `${headerMenu.colName} ${op} ${formatFilterPreview(selectedValue)}`;
        return (
          <button
            key={`cell-${op}`}
            disabled={disabled}
            onClick={() => onApplyQuickFilter(headerMenu.colName, op, selectedValue)}
            className="w-full text-left pl-5 pr-3 py-1 hover:bg-[#3574f0] disabled:opacity-40 disabled:hover:bg-transparent disabled:cursor-not-allowed cursor-pointer font-mono truncate"
            title={label}
          >
            {label}
          </button>
        );
      })}
      <div className="my-1 border-t border-[#393b40]" />
      <div className="px-3 py-1 text-[10px] uppercase tracking-wider text-[#8c919b] flex items-center justify-between gap-2">
        <span>Clipboard</span>
        {clipboardFilterText === null && (
          <span className="normal-case text-[9px] text-[#6c7079]">empty</span>
        )}
      </div>
      {(["=", "<>", ">", "<", "LIKE"] as const).map((op) => {
        const disabled = clipboardFilterText === null;
        const label = disabled
          ? `${headerMenu.colName} ${op} ...`
          : `${headerMenu.colName} ${op} ${formatFilterPreview(clipboardFilterText)}`;
        return (
          <button
            key={`clip-${op}`}
            disabled={disabled}
            onClick={() => onApplyClipboardFilter(headerMenu.colName, op)}
            className="w-full text-left pl-5 pr-3 py-1 hover:bg-[#3574f0] disabled:opacity-40 disabled:hover:bg-transparent disabled:cursor-not-allowed cursor-pointer font-mono truncate"
            title={label}
          >
            {label}
          </button>
        );
      })}
      <button
        onClick={() => onCustomFilter(headerMenu.colName)}
        className="w-full text-left px-3 py-1.5 hover:bg-[#3574f0] cursor-pointer"
      >
        Custom...
      </button>
      <div className="my-1 border-t border-[#393b40]" />
      <button
        onClick={onRemoveAllFilters}
        className="w-full text-left px-3 py-1.5 hover:bg-[#3574f0] text-red-300 cursor-pointer"
      >
        Remove all filters/orderings
      </button>
    </div>
  );
};
