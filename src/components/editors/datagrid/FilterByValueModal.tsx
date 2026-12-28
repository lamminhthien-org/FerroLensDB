/**
 * @module components/editors/datagrid/FilterByValueModal
 *
 * Modal dialog for selecting distinct column values to build a filter expression.
 */
import React from "react";
import { Search, X } from "lucide-react";

export interface DistinctValueOption {
  value: string | null;
  count: number;
}

export interface FilterByValueModalProps {
  columnName: string;
  distinctSearch: string;
  onDistinctSearchChange: (value: string) => void;
  distinctLoading: boolean;
  distinctValues: DistinctValueOption[];
  selectedDistinct: Set<string>;
  onSelectedDistinctChange: React.Dispatch<React.SetStateAction<Set<string>>>;
  filterReadFromServer: boolean;
  onFilterReadFromServerChange: (checked: boolean) => void;
  filterShowRowCount: boolean;
  onFilterShowRowCountChange: (checked: boolean) => void;
  filterShowDistinctCount: boolean;
  onFilterShowDistinctCountChange: (checked: boolean) => void;
  onClose: () => void;
  onApply: () => void;
}

/** Modal dialog for picking distinct values to filter a table column. */
export const FilterByValueModal: React.FC<FilterByValueModalProps> = ({
  columnName,
  distinctSearch,
  onDistinctSearchChange,
  distinctLoading,
  distinctValues,
  selectedDistinct,
  onSelectedDistinctChange,
  filterReadFromServer,
  onFilterReadFromServerChange,
  filterShowRowCount,
  onFilterShowRowCountChange,
  filterShowDistinctCount,
  onFilterShowDistinctCountChange,
  onClose,
  onApply,
}) => {
  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
      <div className="w-[440px] max-h-[80vh] bg-[#2b2d30] border border-[#393b40] rounded-lg shadow-2xl flex flex-col">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#393b40]">
          <span className="text-sm font-medium">
            Filter by value: <span className="font-mono text-[#6cb6ff]">{columnName}</span>
          </span>
          <button
            onClick={onClose}
            className="text-[#8c919b] hover:text-[#dfe1e5] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 border-b border-[#393b40]">
          <div className="flex items-center bg-[#1e1f22] border border-[#393b40] rounded px-2 py-1">
            <Search className="w-3.5 h-3.5 text-[#8c919b] mr-1.5" />
            <input
              value={distinctSearch}
              onChange={(e) => onDistinctSearchChange(e.target.value)}
              placeholder="Search values..."
              className="w-full bg-transparent text-xs outline-none"
            />
          </div>
        </div>

        <div className="flex-1 overflow-auto min-h-[200px] bg-[#1e1f22]">
          {distinctLoading ? (
            <div className="p-6 text-center text-xs text-[#8c919b]">Loading distinct values...</div>
          ) : (
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 bg-[#2b2d30] text-[#b5bac1] border-b border-[#393b40]">
                <tr>
                  <th className="w-8 px-2 py-1.5" />
                  <th className="px-2 py-1.5 text-left">
                    Value{filterShowDistinctCount ? ` (${distinctValues.length})` : ""}
                  </th>
                  {filterShowRowCount && (
                    <th className="px-2 py-1.5 text-right w-20">Count</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {distinctValues
                  .filter((d) =>
                    !distinctSearch
                      ? true
                      : (d.value ?? "[NULL]")
                          .toLowerCase()
                          .includes(distinctSearch.toLowerCase())
                  )
                  .map((d, idx) => {
                    const key = d.value === null ? "__NULL__" : d.value;
                    const checked = selectedDistinct.has(key);
                    return (
                      <tr
                        key={`${key}-${idx}`}
                        onClick={() => {
                          onSelectedDistinctChange((prev) => {
                            const next = new Set(prev);
                            if (next.has(key)) next.delete(key);
                            else next.add(key);
                            return next;
                          });
                        }}
                        className="border-b border-[#2b2d30] hover:bg-[#2b2d30] cursor-pointer"
                      >
                        <td className="px-2 py-1 text-center">
                          <input type="checkbox" checked={checked} readOnly />
                        </td>
                        <td className="px-2 py-1 font-mono truncate max-w-[240px]">
                          {d.value === null ? (
                            <span className="text-[#6c7079] italic">[NULL]</span>
                          ) : (
                            d.value
                          )}
                        </td>
                        {filterShowRowCount && (
                          <td className="px-2 py-1 text-right font-mono text-[#8c919b]">
                            {d.count}
                          </td>
                        )}
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          )}
        </div>

        {/* Options section */}
        <div className="px-4 py-2 border-t border-[#393b40] bg-[#25272a] flex flex-col gap-1 text-[11px] text-[#b5bac1]">
          <div className="text-[10px] uppercase tracking-wider text-[#8c919b] mb-0.5">
            Options
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={filterReadFromServer}
              onChange={(e) => onFilterReadFromServerChange(e.target.checked)}
            />
            <span>Read from server</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={filterShowRowCount}
              onChange={(e) => onFilterShowRowCountChange(e.target.checked)}
            />
            <span>Show row count</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={filterShowDistinctCount}
              onChange={(e) => onFilterShowDistinctCountChange(e.target.checked)}
            />
            <span>Show distinct values count</span>
          </label>
        </div>

        <div className="flex items-center justify-between px-4 py-2.5 border-t border-[#393b40]">
          <button
            onClick={() => onSelectedDistinctChange(new Set())}
            className="px-2.5 py-1 rounded text-xs bg-[#1e1f22] border border-[#393b40] hover:bg-[#393b40] cursor-pointer"
          >
            Clear All
          </button>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-2.5 py-1 rounded text-xs bg-[#1e1f22] border border-[#393b40] hover:bg-[#393b40] cursor-pointer"
            >
              Cancel
            </button>
            <button
              onClick={onApply}
              className="px-3 py-1 rounded text-xs bg-[#3574f0] hover:bg-[#2b65d9] text-white font-medium cursor-pointer"
            >
              Apply filter criteria
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
