import React from "react";
import { useAppStore } from "../../../store/useAppStore";
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Clock,
  Columns2,
  Download,
  FileCode,
  FileJson,
  FileSpreadsheet,
  Grid,
  GripVertical,
  Highlighter,
  Loader2,
  Rows2,
  Rows3,
  TableProperties,
  X,
} from "lucide-react";
import type { QueryResult } from "../../../types";
import {
  getMatchingWhereConditions,
  type WhereCondition,
} from "../../../utils/whereHighlight";
import { RESULT_DRAG_MIME, type ResultDock } from "./utils";

interface SqlResultsPaneProps {
  tabId: string;
  result: QueryResult | null;
  scriptSummary: string | null;
  error: string | null;
  isExecuting: boolean;
  isHorizontalDock: boolean;
  resultViewMode: "grid" | "record";
  setResultViewMode: React.Dispatch<React.SetStateAction<"grid" | "record">>;
  setResultDock: React.Dispatch<React.SetStateAction<ResultDock>>;
  setIsDraggingResult: React.Dispatch<React.SetStateAction<boolean>>;
  setResultDropPreview: React.Dispatch<React.SetStateAction<ResultDock | null>>;
  selectedRows: Set<number>;
  setSelectedRows: React.Dispatch<React.SetStateAction<Set<number>>>;
  setSelectionAnchorRow: React.Dispatch<React.SetStateAction<number | null>>;
  sortedSelectedRows: number[];
  recordRowIndices: number[];
  whereConditions: WhereCondition[];
  activeWhereConditions: WhereCondition[];
  columnWhereMap: Map<string, WhereCondition[]>;
  whereHighlightEnabled: boolean;
  setWhereHighlightEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  disabledWhereIds: Set<string>;
  onToggleWhereConditionId: (id: string) => void;
  onResultRowClick: (rowIdx: number, e: React.MouseEvent) => void;
  onDismissError: () => void;
  onExportCsv: () => void;
  onExportJson: () => void;
  onExportHtml: () => void;
  onOpenChartModal: () => void;
  onOpenExcelModal: () => void;
}

/** Dockable SQL results pane with toolbar, WHERE legend, error banner, and grid/record views. */
export const SqlResultsPane: React.FC<SqlResultsPaneProps> = ({
  tabId,
  result,
  scriptSummary,
  error,
  isExecuting,
  isHorizontalDock,
  resultViewMode,
  setResultViewMode,
  setResultDock,
  setIsDraggingResult,
  setResultDropPreview,
  selectedRows,
  setSelectedRows,
  setSelectionAnchorRow,
  sortedSelectedRows,
  recordRowIndices,
  whereConditions,
  activeWhereConditions,
  columnWhereMap,
  whereHighlightEnabled,
  setWhereHighlightEnabled,
  disabledWhereIds,
  onToggleWhereConditionId,
  onResultRowClick,
  onDismissError,
  onExportCsv,
  onExportJson,
  onExportHtml,
  onOpenChartModal,
  onOpenExcelModal,
}) => {
  const excelPivotEnabled = useAppStore((s) => s.featureFlags.excelPivot);
  return (
    <div
      tabIndex={0}
      onKeyDown={(e) => {
        if (!result || result.columns.length === 0) return;
        if (e.key === "Tab") {
          e.preventDefault();
          setResultViewMode((m) => (m === "record" ? "grid" : "record"));
          return;
        }
        if (
          (e.metaKey || e.ctrlKey) &&
          e.key.toLowerCase() === "a" &&
          resultViewMode === "grid"
        ) {
          e.preventDefault();
          setSelectedRows(
            new Set(Array.from({ length: result.rows.length }, (_, i) => i))
          );
        }
      }}
      className="flex flex-col flex-1 min-h-0 min-w-0 bg-[#1e1f22] outline-none"
    >
      {/* Results Toolbar (draggable to dock Left/Right/Top/Bottom) */}
      <div
        draggable
        onDragStart={(e) => {
          e.stopPropagation();
          e.dataTransfer.setData(RESULT_DRAG_MIME, tabId);
          e.dataTransfer.effectAllowed = "move";
          setIsDraggingResult(true);
        }}
        onDragEnd={() => {
          setIsDraggingResult(false);
          setResultDropPreview(null);
        }}
        title="Drag to dock Results panel Left, Right, Top, or Bottom"
        className="flex items-center justify-between px-2.5 py-1.5 bg-[#2b2d30] border-b border-[#393b40] text-xs shrink-0 cursor-grab active:cursor-grabbing"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="flex items-center gap-1 font-medium text-[#dfe1e5] shrink-0">
            <GripVertical className="w-3.5 h-3.5 text-[#6f737a]" />
            Results
          </span>
          {result && (
            <>
              <span className="flex items-center gap-1 text-[#9da0a8] shrink-0">
                <Rows3 className="w-3.5 h-3.5 text-[#3574f0]" />
                {result.columns.length > 0
                  ? `${result.rowCount} row${result.rowCount === 1 ? "" : "s"}`
                  : `${result.affectedRows ?? 0} affected`}
              </span>
              <span className="flex items-center gap-1 text-[#9da0a8] shrink-0">
                <Clock className="w-3.5 h-3.5 text-[#59a869]" />
                {result.durationMs} ms
              </span>
              {sortedSelectedRows.length > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-[#3574f0]/20 text-[#6cb6ff] text-[11px] font-medium shrink-0">
                  {sortedSelectedRows.length} selected
                </span>
              )}
            </>
          )}
          {scriptSummary && (
            <span className="flex items-center gap-1 text-[#59a869] truncate">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{scriptSummary}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* WHERE Condition Highlight Toggle */}
          {result && result.columns.length > 0 && whereConditions.length > 0 && (
            <button
              type="button"
              onClick={() => setWhereHighlightEnabled((v) => !v)}
              title={
                whereHighlightEnabled
                  ? "Disable WHERE condition cell highlighting"
                  : "Enable WHERE condition cell highlighting"
              }
              className={`flex items-center gap-1 px-2 py-1 rounded border text-[11px] transition-colors cursor-pointer ${
                whereHighlightEnabled
                  ? "bg-amber-500/15 border-amber-500/45 text-amber-300 hover:bg-amber-500/25"
                  : "bg-[#1e1f22] border-[#393b40] text-[#9da0a8] hover:text-[#dfe1e5]"
              }`}
            >
              <Highlighter className="w-3 h-3" />
              <span>WHERE ({whereConditions.length})</span>
            </button>
          )}

          {/* Grid / Column Record View Toggle */}
          {result && result.columns.length > 0 && (
            <div className="flex items-center rounded bg-[#1e1f22] border border-[#393b40] p-0.5">
              <button
                type="button"
                onClick={() => setResultViewMode("grid")}
                title="Grid view (Tab)"
                className={`p-1 rounded transition-colors cursor-pointer ${
                  resultViewMode === "grid"
                    ? "bg-[#3574f0] text-white"
                    : "text-[#9da0a8] hover:text-[#dfe1e5]"
                }`}
              >
                <Grid className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => setResultViewMode("record")}
                title="Column / Record view (Tab)"
                className={`p-1 rounded transition-colors cursor-pointer ${
                  resultViewMode === "record"
                    ? "bg-[#3574f0] text-white"
                    : "text-[#9da0a8] hover:text-[#dfe1e5]"
                }`}
              >
                <TableProperties className="w-3 h-3" />
              </button>
            </div>
          )}

          {/* Quick Dock Layout Toggle */}
          <div className="flex items-center rounded bg-[#1e1f22] border border-[#393b40] p-0.5">
            <button
              type="button"
              onClick={() => setResultDock("bottom")}
              title="Split Vertically (Results on Bottom)"
              className={`p-1 rounded transition-colors ${
                !isHorizontalDock
                  ? "bg-[#3574f0] text-white"
                  : "text-[#9da0a8] hover:text-[#dfe1e5]"
              }`}
            >
              <Rows2 className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => setResultDock("right")}
              title="Split Horizontally (Results on Right)"
              className={`p-1 rounded transition-colors ${
                isHorizontalDock
                  ? "bg-[#3574f0] text-white"
                  : "text-[#9da0a8] hover:text-[#dfe1e5]"
              }`}
            >
              <Columns2 className="w-3 h-3" />
            </button>
          </div>

          <button
            type="button"
            onClick={onExportCsv}
            disabled={!result || result.columns.length === 0}
            className="flex items-center gap-1 px-2 py-1 rounded bg-[#1e1f22] border border-[#393b40] text-[#dfe1e5] hover:border-[#3574f0] disabled:opacity-40 transition-colors"
            title="Export results to CSV"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
          <button
            type="button"
            onClick={onExportJson}
            disabled={!result || result.columns.length === 0}
            className="flex items-center gap-1 px-2 py-1 rounded bg-[#1e1f22] border border-[#393b40] text-[#dfe1e5] hover:border-[#3574f0] disabled:opacity-40 transition-colors"
            title="Export results to JSON"
          >
            <FileJson className="w-3.5 h-3.5" />
            JSON
          </button>
          <button
            type="button"
            onClick={onExportHtml}
            disabled={!result || result.columns.length === 0}
            className="flex items-center gap-1 px-2 py-1 rounded bg-[#1e1f22] border border-[#393b40] text-[#dfe1e5] hover:border-[#3574f0] disabled:opacity-40 transition-colors"
            title="Export results to HTML"
          >
            <FileCode className="w-3.5 h-3.5 text-sky-400" />
            HTML
          </button>
          {excelPivotEnabled && (
            <button
              type="button"
              onClick={onOpenChartModal}
              disabled={!result || result.columns.length === 0}
              className="flex items-center gap-1 px-2 py-1 rounded bg-[#1e1f22] border border-[#393b40] text-[#dfe1e5] hover:border-sky-400 disabled:opacity-40 transition-colors"
              title="Visualize results with Pivot & Auto Charts"
            >
              <BarChart3 className="w-3.5 h-3.5 text-sky-400" />
              Chart
            </button>
          )}
          <button
            type="button"
            onClick={onOpenExcelModal}
            disabled={!result || result.columns.length === 0}
            className="flex items-center gap-1 px-2 py-1 rounded bg-[#1e1f22] border border-[#393b40] text-[#dfe1e5] hover:border-emerald-400 disabled:opacity-40 transition-colors"
            title="Export results to Excel (.xlsx) with custom highlight rules"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
            Excel
          </button>
        </div>
      </div>

      {/* WHERE Condition Color Legend Bar */}
      {result &&
        result.columns.length > 0 &&
        whereConditions.length > 0 &&
        whereHighlightEnabled && (
          <div
            data-testid="where-highlight-legend"
            className="flex items-center flex-wrap gap-1.5 px-2.5 py-1 bg-[#25272b] border-b border-[#393b40] text-[11px] shrink-0"
          >
            <span className="text-[#858585] font-medium mr-0.5 select-none">
              WHERE:
            </span>
            {whereConditions.map((cond) => {
              const isDisabled = disabledWhereIds.has(cond.id);
  return (
                <button
                  key={cond.id}
                  type="button"
                  onClick={() => onToggleWhereConditionId(cond.id)}
                  title={
                    isDisabled
                      ? `Click to enable highlight for: ${cond.raw}`
                      : `Click to hide highlight for: ${cond.raw}`
                  }
                  style={
                    isDisabled
                      ? undefined
                      : {
                          backgroundColor: cond.color.badgeBg,
                          borderColor: cond.color.badgeBorder,
                          color: cond.color.badgeText,
                        }
                  }
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border font-mono text-[11px] transition-opacity cursor-pointer ${
                    isDisabled
                      ? "bg-[#1e1f22] border-[#393b40] text-[#6f737a] opacity-50 line-through"
                      : "hover:opacity-90"
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{
                      backgroundColor: isDisabled ? "#6f737a" : cond.color.dot,
                    }}
                  />
                  <span className="max-w-[240px] truncate">{cond.raw}</span>
                </button>
              );
            })}
          </div>
        )}

      {/* Error Banner */}
      {error && (
        <div className="flex items-start justify-between gap-2 px-3 py-2 bg-[#402529] border-b border-[#f75464]/50 text-[#f75464] text-xs select-text shrink-0">
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <pre className="whitespace-pre-wrap font-mono break-words">
              {error}
            </pre>
          </div>
          <button
            type="button"
            onClick={onDismissError}
            className="p-0.5 rounded hover:bg-[#f75464]/20 shrink-0"
            aria-label="Dismiss error"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Result Table / Empty State */}
      <div className="flex-1 overflow-auto select-text">
        {isExecuting ? (
          <div className="flex items-center justify-center h-full gap-2 text-xs text-[#9da0a8]">
            <Loader2 className="w-4 h-4 animate-spin text-[#3574f0]" />
            Executing query...
          </div>
        ) : !result ? (
          <div className="flex flex-col items-center justify-center h-full text-xs text-[#6f737a] gap-1">
            <span>No results yet.</span>
            <span>
              Press{" "}
              <kbd className="px-1.5 py-0.5 rounded bg-[#2b2d30] border border-[#393b40] text-[#dfe1e5] font-mono text-[11px]">
                Cmd/Ctrl + Enter
              </kbd>{" "}
              or click Play to execute.
            </span>
          </div>
        ) : result.columns.length === 0 ? (
          <div className="flex items-center gap-2 p-4 text-xs text-[#59a869]">
            <CheckCircle2 className="w-4 h-4" />
            <span>
              Query executed successfully. Affected rows:{" "}
              <strong>{result.affectedRows ?? 0}</strong> ({result.durationMs} ms)
            </span>
          </div>
        ) : resultViewMode === "record" ? (
          <div className="p-3 select-none">
            <div className="flex items-center justify-between mb-2 text-xs text-[#9da0a8]">
              <div className="flex items-center gap-2">
                <span className="text-[#dfe1e5] font-medium">
                  {recordRowIndices.length > 1
                    ? `Viewing ${recordRowIndices.length} selected rows by column`
                    : `Record ${(recordRowIndices[0] ?? 0) + 1} of ${result.rows.length}`}
                </span>
                <span className="text-[11px] text-[#6f737a]">
                  (Press{" "}
                  <kbd className="px-1 py-0.5 rounded bg-[#2b2d30] border border-[#393b40] text-[#b5bac1] font-mono text-[10px]">
                    Tab
                  </kbd>{" "}
                  to return to Grid)
                </span>
              </div>
              {recordRowIndices.length <= 1 && result.rows.length > 1 && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={(recordRowIndices[0] ?? 0) <= 0}
                    onClick={() => {
                      const prevRow = Math.max(0, (recordRowIndices[0] ?? 0) - 1);
                      setSelectedRows(new Set([prevRow]));
                      setSelectionAnchorRow(prevRow);
                    }}
                    className="px-2 py-0.5 rounded bg-[#2b2d30] border border-[#393b40] disabled:opacity-40 cursor-pointer"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={(recordRowIndices[0] ?? 0) >= result.rows.length - 1}
                    onClick={() => {
                      const nextRow = Math.min(
                        result.rows.length - 1,
                        (recordRowIndices[0] ?? 0) + 1
                      );
                      setSelectedRows(new Set([nextRow]));
                      setSelectionAnchorRow(nextRow);
                    }}
                    className="px-2 py-0.5 rounded bg-[#2b2d30] border border-[#393b40] disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              )}
            </div>
            <div className="overflow-auto border border-[#393b40] rounded">
              <table className="w-full border-collapse text-xs font-mono">
                <thead className="sticky top-0 z-10 bg-[#2b2d30] text-[#b5bac1]">
                  <tr>
                    <th className="px-3 py-1.5 text-left border-b border-r border-[#393b40] w-56 min-w-[180px] sticky left-0 bg-[#2b2d30] z-20">
                      Column
                    </th>
                    {recordRowIndices.map((rIdx) => (
                      <th
                        key={rIdx}
                        className="px-3 py-1.5 text-left border-b border-r border-[#393b40] min-w-[180px]"
                      >
                        Row #{rIdx + 1}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.columns.map((col, colIdx) => (
                    <tr
                      key={`${col.name}-${colIdx}`}
                      className="border-b border-[#393b40]/70 hover:bg-[#2b2d30]/40"
                    >
                      <td className="px-3 py-1.5 bg-[#25272a] border-r border-[#393b40] sticky left-0 z-10">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[#dfe1e5] font-semibold">
                            {col.name}
                          </span>
                          {col.dataType && (
                            <span className="text-[10px] font-normal text-[#6f737a]">
                              {col.dataType}
                            </span>
                          )}
                        </div>
                      </td>
                      {recordRowIndices.map((rIdx) => {
                        const cell = result.rows[rIdx]?.[colIdx];
                        const isNull = cell === null || cell === undefined;
                        const matchedConds = getMatchingWhereConditions(
                          col.name,
                          cell,
                          activeWhereConditions
                        );
                        const primaryMatch = matchedConds[0];
  return (
                          <td
                            key={rIdx}
                            data-where-highlight={
                              matchedConds.length > 0
                                ? matchedConds.map((c) => c.id).join(",")
                                : undefined
                            }
                            style={
                              primaryMatch
                                ? {
                                    backgroundColor: primaryMatch.color.cellBg,
                                    boxShadow: `inset 3px 0 0 ${primaryMatch.color.cellBorder}`,
                                  }
                                : undefined
                            }
                            title={
                              matchedConds.length > 0
                                ? `${isNull ? "NULL" : String(cell)} — WHERE: ${matchedConds
                                    .map((c) => c.raw)
                                    .join(" & ")}`
                                : isNull
                                ? "NULL"
                                : String(cell)
                            }
                            className="px-3 py-1.5 border-r border-[#393b40]/70 select-text whitespace-pre-wrap break-all"
                          >
                            {isNull ? (
                              <span className="italic text-[#6f737a] bg-[#2b2d30] px-1 py-0.5 rounded text-[11px]">
                                [NULL]
                              </span>
                            ) : typeof cell === "boolean" ? (
                              <span className="text-[#cf8e6d]">
                                {String(cell)}
                              </span>
                            ) : typeof cell === "number" ? (
                              <span className="text-[#2aacb8]">{cell}</span>
                            ) : (
                              <span className="text-[#dfe1e5]">
                                {String(cell)}
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <table className="w-full border-collapse text-xs font-mono">
            <thead className="sticky top-0 z-10 bg-[#2b2d30]">
              <tr>
                <th className="w-10 px-2 py-1.5 text-right text-[#6f737a] font-normal border-b border-r border-[#393b40] select-none">
                  #
                </th>
                {result.columns.map((col, idx) => {
                  const colConds = columnWhereMap.get(col.name.toLowerCase());
  return (
                    <th
                      key={`${col.name}-${idx}`}
                      className="px-2.5 py-1.5 text-left font-semibold text-[#dfe1e5] border-b border-r border-[#393b40] whitespace-nowrap"
                      title={
                        colConds && colConds.length > 0
                          ? `${col.dataType ? `${col.dataType} — ` : ""}WHERE: ${colConds
                              .map((c) => c.raw)
                              .join(", ")}`
                          : col.dataType
                      }
                    >
                      <div className="flex items-center gap-1.5">
                        {colConds && colConds.length > 0 && (
                          <span className="inline-flex items-center gap-0.5 shrink-0">
                            {colConds.map((c) => (
                              <span
                                key={c.id}
                                className="w-2 h-2 rounded-full"
                                style={{ backgroundColor: c.color.dot }}
                              />
                            ))}
                          </span>
                        )}
                        <span>{col.name}</span>
                        {col.dataType && (
                          <span className="text-[10px] font-normal text-[#6f737a]">
                            {col.dataType}
                          </span>
                        )}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {result.rows.map((row, rowIdx) => {
                const isRowSelected = selectedRows.has(rowIdx);
  return (
                  <tr
                    key={rowIdx}
                    onClick={(e) => onResultRowClick(rowIdx, e)}
                    className={`transition-colors cursor-default select-none ${
                      isRowSelected
                        ? "bg-[#3574f0]/25 hover:bg-[#3574f0]/30"
                        : "odd:bg-[#1e1f22] even:bg-[#232529] hover:bg-[#2e436e]/40"
                    }`}
                  >
                    <td
                      className={`px-2 py-1 text-right border-b border-r border-[#393b40]/70 select-none cursor-pointer ${
                        isRowSelected
                          ? "bg-[#3574f0]/35 text-[#dfe1e5] font-semibold"
                          : "text-[#6f737a]"
                      }`}
                    >
                      {rowIdx + 1}
                    </td>
                    {result.columns.map((col, colIdx) => {
                      const cell = row[colIdx];
                      const isNull = cell === null || cell === undefined;
                      const matchedConds = getMatchingWhereConditions(
                        col.name,
                        cell,
                        activeWhereConditions
                      );
                      const primaryMatch = matchedConds[0];
  return (
                        <td
                          key={`${rowIdx}-${col.name}-${colIdx}`}
                          data-where-highlight={
                            matchedConds.length > 0
                              ? matchedConds.map((c) => c.id).join(",")
                              : undefined
                          }
                          style={
                            primaryMatch
                              ? {
                                  backgroundColor: primaryMatch.color.cellBg,
                                  boxShadow: `inset 3px 0 0 ${primaryMatch.color.cellBorder}`,
                                }
                              : undefined
                          }
                          className="px-2.5 py-1 border-b border-r border-[#393b40]/70 whitespace-nowrap max-w-[360px] truncate"
                          title={
                            matchedConds.length > 0
                              ? `${isNull ? "NULL" : String(cell)} — WHERE: ${matchedConds
                                  .map((c) => c.raw)
                                  .join(" & ")}`
                              : isNull
                              ? "NULL"
                              : String(cell)
                          }
                        >
                          {isNull ? (
                            <span className="italic text-[#6f737a] bg-[#2b2d30] px-1 py-0.5 rounded text-[11px]">
                              [NULL]
                            </span>
                          ) : typeof cell === "boolean" ? (
                            <span className="text-[#cf8e6d]">
                              {String(cell)}
                            </span>
                          ) : typeof cell === "number" ? (
                            <span className="text-[#2aacb8]">{cell}</span>
                          ) : (
                            <span className="text-[#dfe1e5]">
                              {String(cell)}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
