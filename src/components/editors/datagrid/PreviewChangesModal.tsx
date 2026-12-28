/**
 * @module components/editors/datagrid/PreviewChangesModal
 *
 * Modal dialog that previews pending INSERT/UPDATE/DELETE SQL statements
 * with syntax highlighting before executing them.
 */
import React from "react";
import { Copy, FileCode2, Play, X } from "lucide-react";
import { highlightPreviewSql } from "./utils";

export interface PreviewChangesModalProps {
  statements: string[];
  saving: boolean;
  useFullyQualifiedNames: boolean;
  onUseFullyQualifiedNamesChange: (checked: boolean) => void;
  onClose: () => void;
  onExecute: () => void;
}

/** Modal dialog displaying syntax-highlighted pending SQL changes. */
export const PreviewChangesModal: React.FC<PreviewChangesModalProps> = ({
  statements,
  saving,
  useFullyQualifiedNames,
  onUseFullyQualifiedNamesChange,
  onClose,
  onExecute,
}) => {
  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
      <div className="w-[620px] max-h-[75vh] bg-[#2b2d30] border border-[#393b40] rounded-lg shadow-2xl flex flex-col">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#393b40]">
          <div className="flex items-center gap-2 text-sm font-medium">
            <FileCode2 className="w-4 h-4 text-[#3574f0]" />
            <span>Preview Changes ({statements.length} statements)</span>
          </div>
          <button
            onClick={onClose}
            className="text-[#8c919b] hover:text-[#dfe1e5] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <pre className="flex-1 p-4 bg-[#1e1f22] font-mono text-xs text-[#dfe1e5] overflow-auto whitespace-pre-wrap select-text min-h-[180px]">
          {statements.length > 0
            ? highlightPreviewSql(statements.join("\n"))
            : "-- No pending changes"}
        </pre>
        <div className="flex items-center justify-between px-4 py-2.5 border-t border-[#393b40]">
          <label className="flex items-center gap-2 text-xs text-[#b5bac1] cursor-pointer">
            <input
              type="checkbox"
              checked={useFullyQualifiedNames}
              onChange={(e) => onUseFullyQualifiedNamesChange(e.target.checked)}
            />
            <span>Use fully qualified names</span>
          </label>
          <div className="flex items-center gap-2">
            <button
              onClick={() =>
                navigator.clipboard.writeText(statements.join("\n"))
              }
              className="flex items-center gap-1 px-2.5 py-1 rounded text-xs bg-[#1e1f22] border border-[#393b40] hover:bg-[#393b40] cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy</span>
            </button>
            <button
              onClick={onClose}
              className="px-2.5 py-1 rounded text-xs bg-[#1e1f22] border border-[#393b40] hover:bg-[#393b40] cursor-pointer"
            >
              Close
            </button>
            <button
              disabled={saving || statements.length === 0}
              onClick={onExecute}
              className="flex items-center gap-1 px-3 py-1 rounded text-xs bg-[#3574f0] hover:bg-[#2b65d9] text-white font-medium disabled:opacity-40 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{saving ? "Executing..." : "Execute"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
