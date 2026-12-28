/**
 * @module components/layout/sidebar/SchemaGroup
 *
 * Renders a PostgreSQL/Redshift schema group and its child object branches
 * (tables, foreign tables, views, materialized views, indexes, functions,
 * sequences, triggers, data types, aggregate functions).
 */
import type { ReactNode } from "react";
import {
  Braces,
  ChevronDown,
  ChevronRight,
  Eye,
  FileSpreadsheet,
  GitBranch,
  Hash,
  Link2,
  Sigma,
  Table2,
  Type,
  Zap,
} from "lucide-react";
import type { ConnectionConfig, SchemaObjectGroup } from "../../../types";
import { TreeBranch } from "./TreeBranch";
import type { ActiveSubmenu, ContextMenuState } from "./types";

export interface SchemaGroupProps {
  conn: ConnectionConfig;
  sg: SchemaObjectGroup;
  expanded: Record<string, boolean>;
  onToggle: (key: string) => void;
  renderTableItem: (
    conn: ConnectionConfig,
    tbl: string,
    extraIndent?: number
  ) => ReactNode;
  openTableTab: (
    connectionId: string,
    tableName: string,
    database?: string,
    options?: {
      subTab?: "data" | "properties";
      propSection?: "columns" | "keys" | "foreignKeys" | "indexes" | "references" | "triggers";
      highlightedIndexName?: string;
      highlightedTriggerName?: string;
    }
  ) => void;
  openSqlTab: (connectionId: string, initialSql?: string, title?: string) => void;
  onSetContextMenu: (menu: ContextMenuState) => void;
  onSetActiveSubmenu: (submenu: ActiveSubmenu) => void;
}

export function SchemaGroup({
  conn,
  sg,
  expanded,
  onToggle,
  renderTableItem,
  openTableTab,
  openSqlTab,
  onSetContextMenu,
  onSetActiveSubmenu,
}: SchemaGroupProps) {
  const sKey = `${conn.id}:schema:${sg.name}`;
  const isSchemaOpen = Boolean(expanded[sKey]);
  return (
    <div key={sg.name}>
      <button
        onClick={() => onToggle(sKey)}
        className="w-full flex items-center gap-1.5 pl-8 pr-2 py-0.5 hover:bg-[#2a2d2e] text-[#d4d4d4]"
      >
        {isSchemaOpen ? (
          <ChevronDown className="w-3 h-3 text-[#858585] shrink-0" />
        ) : (
          <ChevronRight className="w-3 h-3 text-[#858585] shrink-0" />
        )}
        <FileSpreadsheet className="w-3.5 h-3.5 text-sky-400 shrink-0" />
        <span
          className={`truncate ${
            sg.name === "public" ? "font-semibold text-white" : ""
          }`}
        >
          {sg.name}
        </span>
      </button>

      {isSchemaOpen && (
        <div>
          {/* Tables */}
          <TreeBranch
            label="Tables"
            count={sg.tables.length}
            icon={<Table2 className="w-3.5 h-3.5 text-sky-400" />}
            isOpen={Boolean(expanded[`${sKey}:tables`])}
            onToggle={() => onToggle(`${sKey}:tables`)}
            indent={2}
          >
            {sg.tables.map((tbl) => renderTableItem(conn, tbl, 1))}
          </TreeBranch>

          {/* Foreign Tables */}
          <TreeBranch
            label="Foreign Tables"
            count={sg.foreignTables.length}
            icon={<Link2 className="w-3.5 h-3.5 text-sky-300" />}
            isOpen={Boolean(expanded[`${sKey}:foreignTables`])}
            onToggle={() => onToggle(`${sKey}:foreignTables`)}
            indent={2}
          >
            {sg.foreignTables.map((ft) => (
              <div
                key={ft}
                onClick={() => openTableTab(conn.id, ft)}
                className="pl-14 pr-2 py-0.5 text-[11px] text-[#cccccc] hover:bg-[#2a2d2e] cursor-pointer truncate"
              >
                {ft}
              </div>
            ))}
          </TreeBranch>

          {/* Views */}
          <TreeBranch
            label="Views"
            count={sg.views.length}
            icon={<Eye className="w-3.5 h-3.5 text-indigo-400" />}
            isOpen={Boolean(expanded[`${sKey}:views`])}
            onToggle={() => onToggle(`${sKey}:views`)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onSetContextMenu({
                kind: "views",
                conn,
                schemaName: sg.name,
                x: e.clientX,
                y: e.clientY,
              });
            }}
            indent={2}
          >
            {sg.views.map((v) => (
              <div
                key={v}
                onClick={() => openTableTab(conn.id, v)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onSetContextMenu({
                    kind: "view",
                    conn,
                    schemaName: sg.name,
                    viewName: v,
                    x: e.clientX,
                    y: e.clientY,
                  });
                }}
                className="flex items-center gap-1.5 pl-14 pr-2 py-0.5 hover:bg-[#2a2d2e] cursor-pointer text-[#d4d4d4]"
              >
                <Eye className="w-3 h-3 text-indigo-300 shrink-0" />
                <span className="truncate">{v}</span>
              </div>
            ))}
          </TreeBranch>

          {/* Materialized Views */}
          <TreeBranch
            label="Materialized Views"
            count={sg.materializedViews.length}
            icon={<Eye className="w-3.5 h-3.5 text-cyan-400" />}
            isOpen={Boolean(expanded[`${sKey}:matviews`])}
            onToggle={() => onToggle(`${sKey}:matviews`)}
            indent={2}
          >
            {sg.materializedViews.map((mv) => (
              <div
                key={mv}
                onClick={() => openTableTab(conn.id, mv)}
                className="flex items-center gap-1.5 pl-14 pr-2 py-0.5 hover:bg-[#2a2d2e] cursor-pointer text-[#d4d4d4]"
              >
                <Eye className="w-3 h-3 text-cyan-300 shrink-0" />
                <span className="truncate">{mv}</span>
              </div>
            ))}
          </TreeBranch>

          {/* Indexes */}
          <TreeBranch
            label="Indexes"
            count={sg.indexes.length}
            icon={<GitBranch className="w-3.5 h-3.5 text-cyan-400" />}
            isOpen={Boolean(expanded[`${sKey}:indexes`])}
            onToggle={() => onToggle(`${sKey}:indexes`)}
            indent={2}
          >
            {sg.indexes.map((idx) => (
              <div
                key={`${idx.tableName}:${idx.name}`}
                onClick={() =>
                  openTableTab(conn.id, idx.tableName, undefined, {
                    subTab: "properties",
                    propSection: "indexes",
                    highlightedIndexName: idx.name,
                  })
                }
                title={`View index ${idx.name} on ${idx.tableName}`}
                className="pl-14 pr-2 py-0.5 text-[11px] text-[#cccccc] hover:bg-[#2a2d2e] cursor-pointer truncate"
              >
                {idx.name}
              </div>
            ))}
          </TreeBranch>

          {/* Functions */}
          <TreeBranch
            label="Functions"
            count={sg.functions.length}
            icon={<Braces className="w-3.5 h-3.5 text-amber-400" />}
            isOpen={Boolean(expanded[`${sKey}:functions`])}
            onToggle={() => onToggle(`${sKey}:functions`)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onSetContextMenu({
                kind: "functions",
                conn,
                schemaName: sg.name,
                x: e.clientX,
                y: e.clientY,
              });
            }}
            indent={2}
          >
            {sg.functions.map((fn) => (
              <div
                key={fn}
                onClick={() =>
                  openSqlTab(
                    conn.id,
                    `SELECT pg_get_functiondef(p.oid)\nFROM pg_proc p\nJOIN pg_namespace n ON n.oid = p.pronamespace\nWHERE n.nspname = '${sg.name.replace(/'/g, "''")}' AND p.proname = '${fn.replace(/'/g, "''")}';`,
                    `${fn}.sql`
                  )
                }
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onSetContextMenu({
                    kind: "function",
                    conn,
                    schemaName: sg.name,
                    fnName: fn,
                    x: e.clientX,
                    y: e.clientY,
                  });
                }}
                className="pl-14 pr-2 py-0.5 text-[11px] text-[#cccccc] hover:bg-[#2a2d2e] cursor-pointer truncate"
              >
                {fn}
              </div>
            ))}
          </TreeBranch>

          {/* Sequences */}
          <TreeBranch
            label="Sequences"
            count={sg.sequences.length}
            icon={<Hash className="w-3.5 h-3.5 text-teal-400" />}
            isOpen={Boolean(expanded[`${sKey}:sequences`])}
            onToggle={() => onToggle(`${sKey}:sequences`)}
            indent={2}
          >
            {sg.sequences.map((seq) => (
              <div
                key={seq.name}
                onClick={() =>
                  openSqlTab(
                    conn.id,
                    `SELECT * FROM "${sg.name.replace(/"/g, '""')}"."${seq.name.replace(/"/g, '""')}";\n\n-- Sequence metadata\nSELECT * FROM pg_sequences WHERE schemaname = '${sg.name.replace(/'/g, "''")}' AND sequencename = '${seq.name.replace(/'/g, "''")}';`,
                    `${seq.name}.sql`
                  )
                }
                title={`Inspect sequence ${seq.name}`}
                className="pl-14 pr-2 py-0.5 text-[11px] text-[#cccccc] hover:bg-[#2a2d2e] cursor-pointer truncate"
              >
                {seq.name}
              </div>
            ))}
          </TreeBranch>

          {/* Triggers */}
          <TreeBranch
            label="Triggers"
            count={(sg.triggers ?? []).length}
            icon={<Zap className="w-3.5 h-3.5 text-orange-400" />}
            isOpen={Boolean(expanded[`${sKey}:triggers`])}
            onToggle={() => onToggle(`${sKey}:triggers`)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onSetContextMenu({
                kind: "triggers",
                conn,
                schemaName: sg.name,
                x: e.clientX,
                y: e.clientY,
              });
              onSetActiveSubmenu(null);
            }}
            indent={2}
          >
            {(sg.triggers ?? []).map((tr, idx) => {
              const qualifiedTable =
                sg.name !== "public" && !tr.tableName.includes(".")
                  ? `${sg.name}.${tr.tableName}`
                  : tr.tableName;
              return (
                <div
                  key={`${tr.tableName}:${tr.name}:${tr.event ?? ""}:${idx}`}
                  onClick={() =>
                    openTableTab(conn.id, qualifiedTable, undefined, {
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
                      tableName: qualifiedTable,
                      triggerName: tr.name,
                      schemaName: sg.name,
                      x: e.clientX,
                      y: e.clientY,
                    });
                    onSetActiveSubmenu(null);
                  }}
                  title={`View trigger ${tr.name} on ${qualifiedTable}`}
                  className="pl-14 pr-2 py-0.5 text-[11px] text-[#cccccc] hover:bg-[#2a2d2e] cursor-pointer truncate"
                >
                  {tr.name}
                </div>
              );
            })}
          </TreeBranch>

          {/* Data types */}
          <TreeBranch
            label="Data types"
            count={sg.dataTypes.length}
            icon={<Type className="w-3.5 h-3.5 text-pink-400" />}
            isOpen={Boolean(expanded[`${sKey}:datatypes`])}
            onToggle={() => onToggle(`${sKey}:datatypes`)}
            indent={2}
          >
            {sg.dataTypes.map((dt) => (
              <div
                key={dt.name}
                className="pl-14 pr-2 py-0.5 text-[11px] text-[#cccccc] truncate"
              >
                {dt.name}
              </div>
            ))}
          </TreeBranch>

          {/* Aggregate functions */}
          <TreeBranch
            label="Aggregate functions"
            count={sg.aggregateFunctions.length}
            icon={<Sigma className="w-3.5 h-3.5 text-violet-400" />}
            isOpen={Boolean(expanded[`${sKey}:aggregates`])}
            onToggle={() => onToggle(`${sKey}:aggregates`)}
            indent={2}
          >
            {sg.aggregateFunctions.map((agg) => (
              <div
                key={agg}
                className="pl-14 pr-2 py-0.5 text-[11px] text-[#cccccc] truncate"
              >
                {agg}
              </div>
            ))}
          </TreeBranch>
        </div>
      )}
    </div>
  );
}
