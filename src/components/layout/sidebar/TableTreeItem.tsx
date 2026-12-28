/**
 * @module components/layout/sidebar/TableTreeItem
 *
 * Expandable table row showing columns, keys, foreign keys, indexes,
 * references, and triggers for a database table.
 */
import {
  ChevronDown,
  ChevronRight,
  GitBranch,
  KeyRound,
  Link2,
  ListTree,
  Loader2,
  Table2,
  Zap,
} from "lucide-react";
import type { ConnectionConfig, EditorTab, TableMetadata } from "../../../types";
import { TreeBranch } from "./TreeBranch";
import type { ContextMenuState } from "./types";
import { getColumnBadge } from "./utils";

export interface TableTreeItemProps {
  conn: ConnectionConfig;
  tableName: string;
  extraIndent?: number;
  expanded: Record<string, boolean>;
  meta?: TableMetadata;
  onToggle: (key: string) => void;
  onToggleTable: (connectionId: string, tableName: string) => void;
  onOpenTableTab: (
    connectionId: string,
    tableName: string,
    paneId?: string,
    options?: {
      subTab?: EditorTab["initialSubTab"];
      propSection?: EditorTab["initialPropSection"];
      highlightedIndexName?: string;
      highlightedTriggerName?: string;
    }
  ) => void;
  onSetContextMenu: (menu: ContextMenuState) => void;
}

/** Renders a table row with expandable columns, keys, foreign keys, indexes, references, and triggers. */
export function TableTreeItem({
  conn,
  tableName: tbl,
  extraIndent = 0,
  expanded,
  meta,
  onToggle,
  onToggleTable,
  onOpenTableTab,
  onSetContextMenu,
}: TableTreeItemProps) {
  const tKey = `table:${conn.id}:${tbl}`;
  const tOpen = Boolean(expanded[tKey]);
  const rowPad = extraIndent > 0 ? "pl-12" : "pl-8";
  const childIndent = extraIndent > 0 ? 3 : 2;
  const leafPad = extraIndent > 0 ? "pl-16" : "pl-14";

  return (
    <div>
      <div
        onClick={() => onOpenTableTab(conn.id, tbl)}
        className={`flex items-center gap-1.5 ${rowPad} pr-2 py-0.5 hover:bg-[#2a2d2e] cursor-pointer text-[#d4d4d4]`}
      >
        <button
          onClick={(e) => {
            e.stopPropagation();
            onToggleTable(conn.id, tbl);
          }}
          className="p-0.5 -ml-1 hover:bg-white/10 rounded"
        >
          {tOpen ? (
            <ChevronDown className="w-3 h-3 text-[#858585]" />
          ) : (
            <ChevronRight className="w-3 h-3 text-[#858585]" />
          )}
        </button>
        <Table2 className="w-3.5 h-3.5 text-sky-300 shrink-0" />
        <span className="truncate">{tbl}</span>
      </div>

      {tOpen && (
        <div className={extraIndent > 0 ? "pl-3" : "pl-5"}>
          {!meta ? (
            <div className="pl-8 py-1 text-[11px] text-[#858585] flex items-center gap-1.5">
              <Loader2 className="w-3 h-3 animate-spin" />
              Loading...
            </div>
          ) : (
            <>
              <TreeBranch
                label="Columns"
                count={meta.columns.length}
                icon={<ListTree className="w-3 h-3 text-emerald-400" />}
                isOpen={Boolean(expanded[`${tKey}:cols`] ?? true)}
                onToggle={() => onToggle(`${tKey}:cols`)}
                indent={childIndent}
              >
                {meta.columns.map((col) => {
                  const badge = getColumnBadge(col);
                  return (
                    <div
                      key={col.name}
                      className={`flex items-center gap-1.5 ${leafPad} pr-2 py-0.5 text-[11px] text-[#cccccc] hover:bg-[#2a2d2e]`}
                    >
                      <span
                        className={`px-1 rounded text-[9px] font-mono font-semibold ${badge.color}`}
                      >
                        {badge.label}
                      </span>
                      <span className="truncate">{col.name}</span>
                      {col.isPrimaryKey && (
                        <KeyRound className="w-2.5 h-2.5 text-amber-400 shrink-0" />
                      )}
                      <span className="ml-auto text-[10px] text-[#7a7a7a] truncate max-w-[70px]">
                        {col.dataType}
                      </span>
                    </div>
                  );
                })}
              </TreeBranch>

              <TreeBranch
                label="Keys"
                count={meta.keys.length}
                icon={<KeyRound className="w-3 h-3 text-amber-400" />}
                isOpen={Boolean(expanded[`${tKey}:keys`])}
                onToggle={() => onToggle(`${tKey}:keys`)}
                indent={childIndent}
              >
                {meta.keys.map((k) => (
                  <div
                    key={k.name}
                    className={`${leafPad} pr-2 py-0.5 text-[11px] text-[#cccccc] truncate`}
                  >
                    {k.name} ({k.columns.join(", ")})
                  </div>
                ))}
              </TreeBranch>

              <TreeBranch
                label="Foreign Keys"
                count={meta.foreignKeys.length}
                icon={<Link2 className="w-3 h-3 text-purple-400" />}
                isOpen={Boolean(expanded[`${tKey}:fks`])}
                onToggle={() => onToggle(`${tKey}:fks`)}
                indent={childIndent}
              >
                {meta.foreignKeys.map((fk) => (
                  <div
                    key={fk.name}
                    className={`${leafPad} pr-2 py-0.5 text-[11px] text-[#cccccc] truncate`}
                  >
                    {fk.name} → {fk.referencedTable}
                  </div>
                ))}
              </TreeBranch>

              <TreeBranch
                label="Indexes"
                count={meta.indexes.length}
                icon={<GitBranch className="w-3 h-3 text-cyan-400" />}
                isOpen={Boolean(expanded[`${tKey}:idx`])}
                onToggle={() => onToggle(`${tKey}:idx`)}
                indent={childIndent}
              >
                {meta.indexes.map((idx) => (
                  <div
                    key={idx.name}
                    onClick={() =>
                      onOpenTableTab(conn.id, tbl, undefined, {
                        subTab: "properties",
                        propSection: "indexes",
                        highlightedIndexName: idx.name,
                      })
                    }
                    title={`View index ${idx.name} on ${tbl}`}
                    className={`${leafPad} pr-2 py-0.5 text-[11px] text-[#cccccc] hover:bg-[#2a2d2e] cursor-pointer truncate`}
                  >
                    {idx.name}
                  </div>
                ))}
              </TreeBranch>

              <TreeBranch
                label="References"
                count={meta.references.length}
                icon={<Link2 className="w-3 h-3 text-teal-400" />}
                isOpen={Boolean(expanded[`${tKey}:refs`])}
                onToggle={() => onToggle(`${tKey}:refs`)}
                indent={childIndent}
              >
                {meta.references.map((r) => (
                  <div
                    key={r.name}
                    className={`${leafPad} pr-2 py-0.5 text-[11px] text-[#cccccc] truncate`}
                  >
                    {r.name}
                  </div>
                ))}
              </TreeBranch>

              <TreeBranch
                label="Triggers"
                count={meta.triggers.length}
                icon={<Zap className="w-3 h-3 text-orange-400" />}
                isOpen={Boolean(expanded[`${tKey}:trigs`])}
                onToggle={() => onToggle(`${tKey}:trigs`)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onSetContextMenu({
                    kind: "triggers",
                    conn,
                    tableName: tbl,
                    schemaName: tbl.includes(".") ? tbl.split(".")[0] : undefined,
                    x: e.clientX,
                    y: e.clientY,
                  });
                }}
                indent={childIndent}
              >
                {meta.triggers.map((tr, idx) => (
                  <div
                    key={`${tr.name}:${tr.event ?? ""}:${idx}`}
                    onClick={() =>
                      onOpenTableTab(conn.id, tbl, undefined, {
                        subTab: "properties",
                        propSection: "triggers",
                        highlightedTriggerName: tr.name,
                      })
                    }
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onSetContextMenu({
                        kind: "trigger",
                        conn,
                        tableName: tbl,
                        triggerName: tr.name,
                        schemaName: tbl.includes(".") ? tbl.split(".")[0] : undefined,
                        x: e.clientX,
                        y: e.clientY,
                      });
                    }}
                    title={`View trigger ${tr.name} on ${tbl}`}
                    className={`${leafPad} pr-2 py-0.5 text-[11px] text-[#cccccc] hover:bg-[#2a2d2e] cursor-pointer truncate`}
                  >
                    {tr.name}
                  </div>
                ))}
              </TreeBranch>
            </>
          )}
        </div>
      )}
    </div>
  );
}
