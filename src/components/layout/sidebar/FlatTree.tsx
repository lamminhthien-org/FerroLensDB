/**
 * @module components/layout/sidebar/FlatTree
 *
 * Renders the flat object tree (tables, views, indexes, sequences, triggers,
 * data types, extensions, scripts) for non-Postgres engines.
 */
import type { ReactNode } from "react";
import { Eye, GitBranch, Hash, Puzzle, Table2, Type, Zap } from "lucide-react";
import type { ConnectionConfig, SchemaMetadata } from "../../../types";
import { TreeBranch } from "./TreeBranch";
import type { ContextMenuState } from "./types";

export interface FlatTreeProps {
  conn: ConnectionConfig;
  schema: SchemaMetadata;
  expanded: Record<string, boolean>;
  onToggle: (key: string) => void;
  renderTableItem: (
    conn: ConnectionConfig,
    tbl: string,
    extraIndent?: number
  ) => ReactNode;
  renderScriptsBranch: (conn: ConnectionConfig, schema: SchemaMetadata) => ReactNode;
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
  openExtensionsTab: (connectionId: string) => void;
  onSetContextMenu: (menu: ContextMenuState) => void;
}

export function FlatTree({
  conn,
  schema,
  expanded,
  onToggle,
  renderTableItem,
  renderScriptsBranch,
  openTableTab,
  openSqlTab,
  openExtensionsTab,
  onSetContextMenu,
}: FlatTreeProps) {
  const supportsExtensions =
    conn.engine === "postgres" || conn.engine === "mysql";
  return (
    <>
      <TreeBranch
        label="Tables"
        count={schema.tables.length}
        icon={<Table2 className="w-3.5 h-3.5 text-sky-400" />}
        isOpen={Boolean(expanded[`${conn.id}:tables`])}
        onToggle={() => onToggle(`${conn.id}:tables`)}
      >
        {schema.tables.map((tbl) => renderTableItem(conn, tbl, 0))}
      </TreeBranch>

      <TreeBranch
        label="Views"
        count={schema.views.length}
        icon={<Eye className="w-3.5 h-3.5 text-indigo-400" />}
        isOpen={Boolean(expanded[`${conn.id}:views`])}
        onToggle={() => onToggle(`${conn.id}:views`)}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onSetContextMenu({
            kind: "views",
            conn,
            x: e.clientX,
            y: e.clientY,
          });
        }}
      >
        {schema.views.map((v) => (
          <div
            key={v}
            onClick={() => openTableTab(conn.id, v)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onSetContextMenu({
                kind: "view",
                conn,
                viewName: v,
                x: e.clientX,
                y: e.clientY,
              });
            }}
            className="flex items-center gap-1.5 pl-10 pr-2 py-0.5 hover:bg-[#2a2d2e] cursor-pointer text-[#d4d4d4]"
          >
            <Eye className="w-3 h-3 text-indigo-300" />
            <span className="truncate">{v}</span>
          </div>
        ))}
      </TreeBranch>

      <TreeBranch
        label="Indexes"
        count={schema.indexes.length}
        icon={<GitBranch className="w-3.5 h-3.5 text-cyan-400" />}
        isOpen={Boolean(expanded[`${conn.id}:indexes`])}
        onToggle={() => onToggle(`${conn.id}:indexes`)}
      >
        {schema.indexes.map((idx) => (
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
            className="pl-10 pr-2 py-0.5 text-[11px] text-[#cccccc] hover:bg-[#2a2d2e] cursor-pointer truncate"
          >
            {idx.name}
          </div>
        ))}
      </TreeBranch>

      <TreeBranch
        label="Sequences"
        count={schema.sequences.length}
        icon={<Hash className="w-3.5 h-3.5 text-teal-400" />}
        isOpen={Boolean(expanded[`${conn.id}:sequences`])}
        onToggle={() => onToggle(`${conn.id}:sequences`)}
      >
        {schema.sequences.map((seq) => (
          <div
            key={seq.name}
            onClick={() => {
              const sql =
                conn.engine === "sqlite"
                  ? `SELECT * FROM sqlite_sequence WHERE name = '${seq.name.replace(/'/g, "''")}';`
                  : `SELECT * FROM \`${seq.name.replace(/`/g, "``")}\`;`;
              openSqlTab(conn.id, sql, `${seq.name}.sql`);
            }}
            title={`Inspect sequence ${seq.name}`}
            className="pl-10 pr-2 py-0.5 text-[11px] text-[#cccccc] hover:bg-[#2a2d2e] cursor-pointer truncate"
          >
            {seq.name}
          </div>
        ))}
      </TreeBranch>

      <TreeBranch
        label="Table Triggers"
        count={schema.triggers.length}
        icon={<Zap className="w-3.5 h-3.5 text-orange-400" />}
        isOpen={Boolean(expanded[`${conn.id}:triggers`])}
        onToggle={() => onToggle(`${conn.id}:triggers`)}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onSetContextMenu({
            kind: "triggers",
            conn,
            x: e.clientX,
            y: e.clientY,
          });
        }}
      >
        {schema.triggers.map((tr, idx) => (
          <div
            key={`${tr.tableName}:${tr.name}:${tr.event ?? ""}:${idx}`}
            onClick={() =>
              openTableTab(conn.id, tr.tableName, undefined, {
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
                tableName: tr.tableName,
                triggerName: tr.name,
                x: e.clientX,
                y: e.clientY,
              });
            }}
            title={`View trigger ${tr.name} on ${tr.tableName}`}
            className="pl-10 pr-2 py-0.5 text-[11px] text-[#cccccc] hover:bg-[#2a2d2e] cursor-pointer truncate"
          >
            {tr.name}
          </div>
        ))}
      </TreeBranch>

      <TreeBranch
        label="Data Types"
        count={schema.dataTypes.length}
        icon={<Type className="w-3.5 h-3.5 text-pink-400" />}
        isOpen={Boolean(expanded[`${conn.id}:datatypes`])}
        onToggle={() => onToggle(`${conn.id}:datatypes`)}
      >
        {schema.dataTypes.map((dt) => (
          <div
            key={dt.name}
            className="pl-10 pr-2 py-0.5 text-[11px] text-[#cccccc] truncate"
          >
            {dt.name}
          </div>
        ))}
      </TreeBranch>

      {supportsExtensions && (
        <button
          onClick={() => openExtensionsTab(conn.id)}
          className="w-full flex items-center gap-1.5 pl-6 pr-2 py-1 mt-0.5 rounded-sm bg-purple-500/10 hover:bg-purple-500/20 text-purple-300 font-medium border-l-2 border-purple-400"
        >
          <Puzzle className="w-3.5 h-3.5 text-purple-400 shrink-0" />
          <span>Extensions</span>
          <span className="ml-auto text-[10px] px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-200">
            {schema.extensions.length}
          </span>
        </button>
      )}

      {/* Bookmarked Scripts */}
      {renderScriptsBranch(conn, schema)}
    </>
  );
}
