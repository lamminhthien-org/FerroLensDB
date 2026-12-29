/**
 * @module components/editors/datagrid/DataGridFooterToolbar
 *
 * Bottom toolbar for refresh/auto-refresh, save/preview, row actions, record status, batch size, and exports.
 */
import React from "react";
import { useAppStore } from "../../../store/useAppStore";
import {
  BarChart3,
  ChevronDown,
  Copy,
  Download,
  FileSpreadsheet,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
} from "lucide-react";
import type { QueryColumn, QueryResult } from "../../../types";
import type { CellVal } from "./types";
import { downloadFile, formatRowsAs } from "./utils";

export interface DataGridFooterToolbarProps {
  tableName: string;
  columns: QueryColumn[];
  baseRows: CellVal[][];
  result: QueryResult | null;
  totalCount: number | null;
  loading: boolean;
  loadingMore: boolean;
  saving: boolean;
  hasPendingChanges: boolean;
  pageSize: number;
  onPageSizeChange: (size: number) => void;
  autoRefreshSec: number | null;
  onAutoRefreshSecChange: (sec: number | null) => void;
  refreshMenuOpen: boolean;
  onToggleRefreshMenu: () => void;
  onRefresh: () => void;
  saveMenuOpen: boolean;
  onToggleSaveMenu: () => void;
  onCloseSaveMenu: () => void;
  showConfirmBeforeSave: boolean;
  onShowConfirmBeforeSaveChange: (checked: boolean) => void;
  onSave: () => void;
  onOpenPreviewModal: () => void;
  onCancelChanges: () => void;
  sortedSelectedRows: number[];
  selectedCell: { rowIndex: number; colIndex: number } | null;
  onAddRow: () => void;
  onDuplicateRows: (rowIndices: number[]) => void;
  onDeleteRows: (rowIndices: number[]) => void;
  exportMenuOpen: boolean;
  onToggleExportMenu: () => void;
  onCloseExportMenu: () => void;
  onOpenChartModal: () => void;
  onOpenExcelModal: () => void;
}

/** Bottom toolbar containing refresh, save/preview, row editing actions, status, batch size, and exports. */
export const DataGridFooterToolbar: React.FC<DataGridFooterToolbarProps> = ({
  tableName,
  columns,
  baseRows,
  result,
  totalCount,
  loading,
  loadingMore,
  saving,
  hasPendingChanges,
  pageSize,
  onPageSizeChange,
  autoRefreshSec,
  onAutoRefreshSecChange,
  refreshMenuOpen,
  onToggleRefreshMenu,
  onRefresh,
  saveMenuOpen,
  onToggleSaveMenu,
  onCloseSaveMenu,
  showConfirmBeforeSave,
  onShowConfirmBeforeSaveChange,
  onSave,
  onOpenPreviewModal,
  onCancelChanges,
  sortedSelectedRows,
  selectedCell,
  onAddRow,
  onDuplicateRows,
  onDeleteRows,
  exportMenuOpen,
  onToggleExportMenu,
  onCloseExportMenu,
  onOpenChartModal,
  onOpenExcelModal,
}) => {
  const excelPivotEnabled = useAppStore((s) => s.featureFlags.excelPivot);
  return (
    <div className="flex flex-wrap items-center justify-between px-2 py-1 bg-[#2b2d30] border-t border-[#393b40] text-xs shrink-0 gap-x-2 gap-y-1">
      <div className="flex items-center gap-1 shrink-0 whitespace-nowrap">
        {/* Refresh + Auto-refresh */}
        <div className="relative flex items-center">
          <button
            onClick={onRefresh}
            className="flex items-center gap-1 px-2 py-1 rounded-l bg-[#1e1f22] border border-[#393b40] hover:bg-[#393b40] cursor-pointer"
            title="Refresh data"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>{autoRefreshSec ? `${autoRefreshSec}s` : "Refresh"}</span>
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onToggleRefreshMenu();
            }}
            className="px-1 py-1 rounded-r bg-[#1e1f22] border-y border-r border-[#393b40] hover:bg-[#393b40] cursor-pointer"
          >
            <ChevronDown className="w-3 h-3" />
          </button>
          {refreshMenuOpen && (
            <div className="absolute bottom-full left-0 mb-1 w-36 bg-[#2b2d30] border border-[#393b40] rounded shadow-xl py-1 z-50">
              {[1, 5, 10, 15, 30, 60].map((sec) => (
                <button
                  key={sec}
                  onClick={() => onAutoRefreshSecChange(sec)}
                  className={`w-full text-left px-3 py-1 hover:bg-[#3574f0] cursor-pointer ${
                    autoRefreshSec === sec ? "text-[#6cb6ff] font-semibold" : ""
                  }`}
                >
                  Every {sec}s
                </button>
              ))}
              <div className="my-1 border-t border-[#393b40]" />
              <button
                onClick={() => onAutoRefreshSecChange(null)}
                className="w-full text-left px-3 py-1 hover:bg-[#3574f0] text-red-300 cursor-pointer"
              >
                Stop
              </button>
            </div>
          )}
        </div>

        {/* Save / Preview */}
        <div className="relative flex items-center">
          <button
            disabled={!hasPendingChanges || saving}
            onClick={() => {
              if (showConfirmBeforeSave) onOpenPreviewModal();
              else onSave();
            }}
            className="flex items-center gap-1 px-2 py-1 rounded-l bg-[#1e1f22] border border-[#393b40] hover:bg-[#393b40] disabled:opacity-40 cursor-pointer text-emerald-400"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save</span>
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onToggleSaveMenu();
            }}
            className="px-1 py-1 rounded-r bg-[#1e1f22] border-y border-r border-[#393b40] hover:bg-[#393b40] cursor-pointer"
          >
            <ChevronDown className="w-3 h-3" />
          </button>
          {saveMenuOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute bottom-full left-0 mb-1 w-56 bg-[#2b2d30] border border-[#393b40] rounded shadow-xl py-1 z-50"
            >
              <button
                disabled={!hasPendingChanges}
                onClick={() => {
                  onOpenPreviewModal();
                  onCloseSaveMenu();
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-[#3574f0] disabled:opacity-40 cursor-pointer"
              >
                Generate script
              </button>
              <label className="flex items-center gap-2 px-3 py-1.5 hover:bg-[#33363b] cursor-pointer">
                <input
                  type="checkbox"
                  checked={showConfirmBeforeSave}
                  onChange={(e) => onShowConfirmBeforeSaveChange(e.target.checked)}
                />
                <span>Show confirmation before save</span>
              </label>
            </div>
          )}
        </div>

        <button
          disabled={!hasPendingChanges}
          onClick={onCancelChanges}
          className="flex items-center gap-1 px-2 py-1 rounded bg-[#1e1f22] border border-[#393b40] hover:bg-[#393b40] disabled:opacity-40 cursor-pointer"
          title="Cancel pending changes"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Cancel</span>
        </button>

        <div className="h-4 w-px bg-[#393b40] mx-1" />

        {/* Row actions */}
        <button
          onClick={onAddRow}
          className="p-1 rounded hover:bg-[#393b40] text-emerald-400 cursor-pointer"
          title="Add row"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button
          disabled={sortedSelectedRows.length === 0 && !selectedCell}
          onClick={() =>
            onDuplicateRows(
              sortedSelectedRows.length > 0
                ? sortedSelectedRows
                : selectedCell
                ? [selectedCell.rowIndex]
                : []
            )
          }
          className="p-1 rounded hover:bg-[#393b40] disabled:opacity-40 cursor-pointer"
          title="Duplicate selected row(s)"
        >
          <Copy className="w-3.5 h-3.5" />
        </button>
        <button
          disabled={sortedSelectedRows.length === 0 && !selectedCell}
          onClick={() =>
            onDeleteRows(
              sortedSelectedRows.length > 0
                ? sortedSelectedRows
                : selectedCell
                ? [selectedCell.rowIndex]
                : []
            )
          }
          className="p-1 rounded hover:bg-[#393b40] text-red-400 disabled:opacity-40 cursor-pointer"
          title="Delete selected row(s)"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
        {sortedSelectedRows.length > 0 && (
          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#3574f0]/20 text-[#6cb6ff] text-[11px] font-medium">
            {sortedSelectedRows.length} selected
          </span>
        )}
      </div>

      {/* Center Record Status & Batch Size */}
      <div className="flex items-center gap-2 shrink-0 whitespace-nowrap">
        <span className="text-[#dfe1e5] font-mono text-[11px]">
          {result ? (
            <>
              <span className="text-[#8c919b]">Loaded </span>
              <span className="font-semibold">{baseRows.length.toLocaleString()}</span>
              {totalCount !== null && (
                <>
                  <span className="text-[#8c919b]"> / </span>
                  <span className="font-semibold">{totalCount.toLocaleString()}</span>
                </>
              )}
              <span className="text-[#8c919b]"> records ({result.durationMs} ms)</span>
            </>
          ) : (
            "—"
          )}
        </span>

        {loadingMore && <span className="text-[#6cb6ff] text-[11px]">Loading more...</span>}

        <div className="flex items-center gap-1 ml-1">
          <span className="text-[#8c919b] text-[11px]">Batch:</span>
          <input
            type="number"
            min={1}
            max={1000}
            value={pageSize}
            onChange={(e) => {
              const n = Math.max(1, Math.min(1000, Number(e.target.value) || 50));
              onPageSizeChange(n);
            }}
            className="w-14 px-1.5 py-0.5 rounded bg-[#1e1f22] border border-[#393b40] text-center font-mono text-xs outline-none focus:border-[#3574f0]"
            title="Batch size (rows per load)"
          />
        </div>
      </div>

      {/* Right Export */}
      <div className="relative shrink-0 whitespace-nowrap">
        <button
          onClick={(e) => {
            e.stopPropagation();
            onToggleExportMenu();
          }}
          className="flex items-center gap-1 px-2 py-1 rounded bg-[#1e1f22] border border-[#393b40] hover:bg-[#393b40] cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export data</span>
          <ChevronDown className="w-3 h-3" />
        </button>
        {exportMenuOpen && (
          <div className="absolute bottom-full right-0 mb-1 w-48 bg-[#2b2d30] border border-[#393b40] rounded shadow-xl py-1 z-[100] flex flex-col">
            {excelPivotEnabled && (
              <button
                onClick={() => {
                  onCloseExportMenu();
                  onOpenChartModal();
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-[#3574f0] cursor-pointer flex items-center gap-2 font-medium text-sky-300 hover:text-white"
              >
                <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                <span>Chart &amp; Pivot Studio...</span>
              </button>
            )}
            <button
              onClick={() => {
                onCloseExportMenu();
                onOpenExcelModal();
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-[#3574f0] cursor-pointer flex items-center gap-2 font-medium text-emerald-300 hover:text-white"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
              <span>Export as Excel (.xlsx)...</span>
            </button>
            <div className="my-1 border-t border-[#393b40]" />
            {(
              [
                {
                  fmt: "html",
                  label: "Export as HTML",
                  ext: "html",
                  mime: "text/html;charset=utf-8;",
                },
                { fmt: "csv", label: "Export as CSV", ext: "csv", mime: "text/csv" },
                { fmt: "json", label: "Export as JSON", ext: "json", mime: "application/json" },
                { fmt: "sql", label: "Export as SQL", ext: "sql", mime: "text/sql" },
              ] as const
            ).map((item) => (
              <button
                key={item.fmt}
                onClick={() => {
                  onCloseExportMenu();
                  const out = formatRowsAs(item.fmt, tableName, columns, baseRows);
                  downloadFile(`${tableName}.${item.ext}`, out, item.mime);
                }}
                className="w-full text-left px-3 py-1 hover:bg-[#3574f0] cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
