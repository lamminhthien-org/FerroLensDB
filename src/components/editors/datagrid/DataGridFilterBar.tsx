/**
 * @module components/editors/datagrid/DataGridFilterBar
 *
 * Top WHERE filter bar with column autocomplete, metadata tooltip, and collapsible SQL preview.
 */
import React from "react";
import { Code, Copy, FileCode2, Filter, X } from "lucide-react";
import type { QueryColumn, TableMetadata } from "../../../types";
import { getTypeBadge } from "./utils";

export interface AutocompleteColumn extends QueryColumn {
  meta?: TableMetadata["columns"][number];
}

export interface DataGridFilterBarProps {
  connectionId: string;
  tableName: string;
  showFilterPanel: boolean;
  showSql: boolean;
  onToggleShowSql: () => void;
  whereInput: string;
  onWhereInputChange: (value: string) => void;
  appliedWhere: string;
  onApplyFilter: (value: string) => void;
  onClearFilter: () => void;
  whereInputRef: React.RefObject<HTMLInputElement | null>;
  showAutocomplete: boolean;
  onShowAutocompleteChange: (show: boolean) => void;
  autocompleteHoverIdx: number;
  onAutocompleteHoverIdxChange: (idx: number) => void;
  autocompleteCols: AutocompleteColumn[];
  currentSql: string | undefined;
  onOpenAsScript?: (connectionId: string, sqlText: string) => void;
}

/** Top filter bar, autocomplete/metadata tooltip, and collapsible SQL preview for the data grid. */
export const DataGridFilterBar: React.FC<DataGridFilterBarProps> = ({
  connectionId,
  tableName,
  showFilterPanel,
  showSql,
  onToggleShowSql,
  whereInput,
  onWhereInputChange,
  appliedWhere,
  onApplyFilter,
  onClearFilter,
  whereInputRef,
  showAutocomplete,
  onShowAutocompleteChange,
  autocompleteHoverIdx,
  onAutocompleteHoverIdxChange,
  autocompleteCols,
  currentSql,
  onOpenAsScript,
}) => {
  const sqlText = currentSql || `SELECT * FROM "${tableName}"`;

  return (
    <>
      {/* Top Filter Bar */}
      {showFilterPanel && (
        <div className="flex items-center gap-2 px-2 py-1.5 bg-[#2b2d30] border-b border-[#393b40] shrink-0">
          <button
            onClick={onToggleShowSql}
            className={`flex items-center gap-1 px-2 py-1 rounded text-xs border cursor-pointer shrink-0 ${
              showSql
                ? "bg-[#3574f0]/20 border-[#3574f0] text-[#dfe1e5]"
                : "bg-[#1e1f22] border-[#393b40] text-[#b5bac1] hover:text-[#dfe1e5]"
            }`}
            title="Show current SQL"
          >
            <Code className="w-3.5 h-3.5" />
            <span>Show SQL</span>
          </button>

          <div className="relative flex-1 min-w-0">
            <div className="flex items-center bg-[#1e1f22] border border-[#393b40] focus-within:border-[#3574f0] rounded px-2 py-1">
              <Filter className="w-3.5 h-3.5 text-[#8c919b] mr-1.5 shrink-0" />
              <input
                ref={whereInputRef}
                value={whereInput}
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                onChange={(e) => {
                  onWhereInputChange(e.target.value);
                  onShowAutocompleteChange(true);
                  onAutocompleteHoverIdxChange(0);
                }}
                onFocus={() => onShowAutocompleteChange(true)}
                onBlur={() => setTimeout(() => onShowAutocompleteChange(false), 180)}
                onKeyDown={(e) => {
                  if (e.ctrlKey && e.code === "Space") {
                    e.preventDefault();
                    onShowAutocompleteChange(true);
                    return;
                  }
                  if (e.key === "ArrowDown" && showAutocomplete && autocompleteCols.length > 0) {
                    e.preventDefault();
                    onAutocompleteHoverIdxChange(
                      (autocompleteHoverIdx + 1) % autocompleteCols.length
                    );
                    return;
                  }
                  if (e.key === "ArrowUp" && showAutocomplete && autocompleteCols.length > 0) {
                    e.preventDefault();
                    onAutocompleteHoverIdxChange(
                      (autocompleteHoverIdx - 1 + autocompleteCols.length) % autocompleteCols.length
                    );
                    return;
                  }
                  if (e.key === "Escape") {
                    onShowAutocompleteChange(false);
                    return;
                  }
                  if (
                    (e.key === "Enter" || e.key === "Tab") &&
                    showAutocomplete &&
                    autocompleteCols.length > 0
                  ) {
                    const selected =
                      autocompleteCols[autocompleteHoverIdx] ?? autocompleteCols[0];
                    if (selected) {
                      e.preventDefault();
                      const parts = whereInput.split(/(\s+)/);
                      parts[parts.length - 1] = selected.name + " ";
                      onWhereInputChange(parts.join(""));
                      onShowAutocompleteChange(false);
                      onAutocompleteHoverIdxChange(0);
                      return;
                    }
                  }
                  if (e.key === "Enter") {
                    onApplyFilter(whereInput);
                    onShowAutocompleteChange(false);
                  }
                }}
                placeholder="Enter a SQL expression to filter results (use Ctrl+Space)"
                className="w-full bg-transparent text-xs font-mono text-[#dfe1e5] placeholder-[#6c7079] outline-none"
              />
              {whereInput && (
                <button
                  onClick={onClearFilter}
                  className="text-[#8c919b] hover:text-[#dfe1e5] ml-1 cursor-pointer"
                  title="Clear filter"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {showAutocomplete &&
              autocompleteCols.length > 0 &&
              (() => {
                const hovered =
                  autocompleteCols[autocompleteHoverIdx] ?? autocompleteCols[0];
                return (
                  <div className="absolute left-0 top-full mt-1 flex bg-[#2b2d30] border border-[#393b40] rounded shadow-2xl z-40 overflow-hidden">
                    <div className="w-60 py-1 max-h-56 overflow-auto border-r border-[#393b40]">
                      {autocompleteCols.map((col, idx) => {
                        const badge = getTypeBadge(col.dataType);
                        const isActive = idx === autocompleteHoverIdx;
                        return (
                          <button
                            key={col.name}
                            onMouseEnter={() => onAutocompleteHoverIdxChange(idx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              const parts = whereInput.split(/(\s+)/);
                              parts[parts.length - 1] = col.name + " ";
                              onWhereInputChange(parts.join(""));
                              onShowAutocompleteChange(false);
                            }}
                            className={`w-full flex items-center justify-between gap-2 px-2.5 py-1 text-xs font-mono cursor-pointer ${
                              isActive
                                ? "bg-[#3574f0] text-white"
                                : "text-[#dfe1e5] hover:bg-[#33363b]"
                            }`}
                          >
                            <span className="flex items-center gap-1.5 truncate">
                              <span
                                className={`text-[9px] font-bold ${
                                  isActive ? "text-white/90" : badge.color
                                }`}
                              >
                                {badge.label}
                              </span>
                              <span className="truncate">{col.name}</span>
                            </span>
                            <span
                              className={`text-[10px] shrink-0 ${
                                isActive ? "text-white/80" : "text-[#8c919b]"
                              }`}
                            >
                              {col.dataType}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {/* Right-side metadata detail tooltip */}
                    {hovered && (
                      <div className="w-56 p-2.5 bg-[#1e1f22] text-[11px] flex flex-col gap-1">
                        <div className="font-mono font-semibold text-[#dfe1e5] truncate">
                          {hovered.name}
                        </div>
                        <div className="text-[#6cb6ff] font-mono text-[10px]">
                          {hovered.dataType}
                          {hovered.meta?.length ? `(${hovered.meta.length})` : ""}
                        </div>
                        <div className="border-t border-[#393b40] my-1" />
                        <div className="flex justify-between text-[#8c919b]">
                          <span>Table:</span>
                          <span className="font-mono text-[#b5bac1]">{tableName}</span>
                        </div>
                        <div className="flex justify-between text-[#8c919b]">
                          <span>Not Null:</span>
                          <span className="text-[#b5bac1]">
                            {hovered.meta?.notNull ? "Yes" : "No"}
                          </span>
                        </div>
                        {(hovered.isPrimaryKey || hovered.isForeignKey) && (
                          <div className="flex items-center gap-1 mt-0.5">
                            {hovered.isPrimaryKey && (
                              <span className="px-1 py-0.2 rounded text-[9px] font-semibold bg-amber-500/20 text-amber-300">
                                PK
                              </span>
                            )}
                            {hovered.isForeignKey && (
                              <span className="px-1 py-0.2 rounded text-[9px] font-semibold bg-sky-500/20 text-sky-300">
                                FK
                              </span>
                            )}
                          </div>
                        )}
                        {hovered.meta?.defaultValue && (
                          <div className="flex justify-between text-[#8c919b]">
                            <span>Default:</span>
                            <span className="font-mono text-[#b5bac1] truncate max-w-[120px]">
                              {hovered.meta.defaultValue}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}
          </div>

          <button
            onClick={() => onApplyFilter(whereInput)}
            className="px-2.5 py-1 rounded text-xs bg-[#3574f0] hover:bg-[#2b65d9] text-white font-medium cursor-pointer"
          >
            Apply
          </button>
          {appliedWhere && (
            <button
              onClick={onClearFilter}
              className="px-2 py-1 rounded text-xs bg-[#1e1f22] border border-[#393b40] hover:bg-[#393b40] text-[#b5bac1] cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
      )}

      {/* Collapsible SQL Preview */}
      {showSql && (
        <div className="px-3 py-1.5 bg-[#191a1c] border-b border-[#393b40] font-mono text-[11px] text-[#9cdcfe] flex items-center justify-between gap-2 shrink-0">
          <span className="truncate">{sqlText}</span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onOpenAsScript?.(connectionId, sqlText)}
              className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#2b2d30] hover:bg-[#393b40] border border-[#393b40] text-[#dfe1e5] font-sans text-[11px] cursor-pointer transition-colors"
              title="Open query as new SQL script file"
            >
              <FileCode2 className="w-3 h-3 text-amber-400" />
              <span>Open as Script</span>
            </button>
            <button
              type="button"
              onClick={() => navigator.clipboard.writeText(sqlText)}
              className="p-1 rounded hover:bg-[#2b2d30] text-[#8c919b] hover:text-[#dfe1e5] shrink-0 cursor-pointer"
              title="Copy SQL"
            >
              <Copy className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}
    </>
  );
};
