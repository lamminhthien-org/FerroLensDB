/**
 * @module components/editors/datagrid/DataGridValuePanel
 *
 * Right-side cell value inspector panel and vertical Panels toggle strip.
 */
import React from "react";
import { Copy, PanelRight } from "lucide-react";
import type { QueryColumn } from "../../../types";

export interface DataGridValuePanelProps {
  open: boolean;
  onToggleOpen: () => void;
  valueFormat: "text" | "json";
  onValueFormatChange: (format: "text" | "json") => void;
  selectedCell: { rowIndex: number; colIndex: number } | null;
  columns: QueryColumn[];
  formattedPanelValue: string;
}

/** Right value side panel and vertical toggle strip for inspecting the selected cell value. */
export const DataGridValuePanel: React.FC<DataGridValuePanelProps> = ({
  open,
  onToggleOpen,
  valueFormat,
  onValueFormatChange,
  selectedCell,
  columns,
  formattedPanelValue,
}) => {
  return (
    <>
      {/* Right Value Side Panel */}
      {open && (
        <div className="w-72 bg-[#2b2d30] border-l border-[#393b40] flex flex-col shrink-0">
          <div className="flex items-center justify-between px-3 py-1.5 border-b border-[#393b40]">
            <span className="text-xs font-medium">Value</span>
            <div className="flex items-center gap-1">
              <button
                onClick={() => onValueFormatChange("text")}
                className={`px-1.5 py-0.5 rounded text-[10px] cursor-pointer ${
                  valueFormat === "text" ? "bg-[#3574f0] text-white" : "text-[#8c919b]"
                }`}
              >
                Text
              </button>
              <button
                onClick={() => onValueFormatChange("json")}
                className={`px-1.5 py-0.5 rounded text-[10px] cursor-pointer ${
                  valueFormat === "json" ? "bg-[#3574f0] text-white" : "text-[#8c919b]"
                }`}
              >
                JSON
              </button>
              <button
                onClick={() => navigator.clipboard.writeText(formattedPanelValue)}
                className="p-1 text-[#8c919b] hover:text-[#dfe1e5] cursor-pointer"
                title="Copy value"
              >
                <Copy className="w-3 h-3" />
              </button>
            </div>
          </div>
          <div className="px-3 py-1 text-[10px] text-[#8c919b] border-b border-[#393b40] font-mono">
            {selectedCell
              ? `${columns[selectedCell.colIndex]?.name ?? ""} (Row ${selectedCell.rowIndex + 1})`
              : "No cell selected"}
          </div>
          <pre className="flex-1 p-3 font-mono text-xs text-[#dfe1e5] overflow-auto whitespace-pre-wrap break-all select-text bg-[#1e1f22]">
            {selectedCell ? formattedPanelValue : ""}
          </pre>
        </div>
      )}

      {/* Right vertical Panels toggle strip */}
      <div className="w-7 bg-[#2b2d30] border-l border-[#393b40] flex flex-col items-center py-2 shrink-0">
        <button
          onClick={onToggleOpen}
          title="Toggle Value Panel"
          className={`flex flex-col items-center gap-1.5 px-1 py-2 rounded cursor-pointer ${
            open
              ? "bg-[#3574f0] text-white"
              : "text-[#8c919b] hover:text-[#dfe1e5] hover:bg-[#393b40]"
          }`}
        >
          <PanelRight className="w-3.5 h-3.5" />
          <span
            className="text-[10px] font-medium tracking-wide"
            style={{ writingMode: "vertical-rl" }}
          >
            Panels
          </span>
        </button>
      </div>
    </>
  );
};
