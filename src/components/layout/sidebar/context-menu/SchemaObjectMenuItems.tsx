/**
 * @module components/layout/sidebar/context-menu/SchemaObjectMenuItems
 *
 * Context menu items for schema object nodes (functions, triggers, views)
 * and script bookmarks.
 */
import {
  Eye,
  FileCode2,
  FileUp,
  FolderOpen,
  Pencil,
  Plus,
  Save,
  Trash2,
  Zap,
} from "lucide-react";
import { api } from "../../../../api/tauri";
import { useAppStore } from "../../../../store/useAppStore";
import type { ContextMenuState } from "../types";

export interface SchemaObjectMenuItemsProps {
  contextMenu: ContextMenuState;
  closeMenu: () => void;
  setExpanded: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
}

export function SchemaObjectMenuItems({
  contextMenu,
  closeMenu,
  setExpanded,
}: SchemaObjectMenuItemsProps) {
  const {
    loadTableMetadata,
    openTableTab,
    openCreateFunctionModal,
    openCreateTriggerModal,
    openCreateViewModal,
    refreshSchema,
    openSqlTab,
    openSqlFileFromDisk,
    openBookmarkedScript,
    saveBookmarkedScriptAs,
    revealScriptInFinder,
    importScriptFilesToBookmark,
    removeScriptBookmark,
    setStatusMessage,
  } = useAppStore();

  return (
    <>
      {contextMenu.kind === "functions" && (
        <button
          type="button"
          onClick={() => {
            const { conn, schemaName } = contextMenu;
            closeMenu();
            openCreateFunctionModal(conn.id, schemaName);
          }}
          className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
        >
          <span className="flex items-center gap-2">
            <Plus className="w-3.5 h-3.5 text-amber-400" />
            <span>Create New Function</span>
          </span>
        </button>
      )}

      {contextMenu.kind === "function" && (
        <>
          <button
            type="button"
            onClick={() => {
              const { conn, schemaName, fnName } = contextMenu;
              closeMenu();
              openSqlTab(
                conn.id,
                `SELECT pg_get_functiondef(p.oid)\nFROM pg_proc p\nJOIN pg_namespace n ON n.oid = p.pronamespace\nWHERE n.nspname = '${(schemaName || "public").replace(/'/g, "''")}' AND p.proname = '${fnName.replace(/'/g, "''")}';`,
                `${fnName}.sql`
              );
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
          >
            <FileCode2 className="w-3.5 h-3.5 text-sky-400" />
            <span>View Function DDL</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              const { conn, schemaName, fnName } = contextMenu;
              closeMenu();
              try {
                await api.dropFunction(conn.id, fnName, schemaName, true);
                await refreshSchema(conn.id);
                setStatusMessage(`Dropped function "${fnName}"`);
              } catch (err) {
                setStatusMessage(
                  `Drop function failed: ${err instanceof Error ? err.message : String(err)}`
                );
              }
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-red-900/60 text-red-300 text-left"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Drop Function (CASCADE)</span>
          </button>
        </>
      )}

      {contextMenu.kind === "triggers" && (
        <button
          type="button"
          onClick={() => {
            const { conn, tableName, schemaName } = contextMenu;
            closeMenu();
            openCreateTriggerModal(conn.id, tableName, schemaName);
          }}
          className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
        >
          <span className="flex items-center gap-2">
            <Plus className="w-3.5 h-3.5 text-orange-400" />
            <span>Create New Trigger</span>
          </span>
        </button>
      )}

      {contextMenu.kind === "trigger" && (
        <>
          <button
            type="button"
            onClick={() => {
              const { conn, tableName, triggerName } = contextMenu;
              closeMenu();
              openTableTab(conn.id, tableName, undefined, {
                subTab: "properties",
                propSection: "triggers",
                highlightedTriggerName: triggerName,
              });
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
          >
            <Zap className="w-3.5 h-3.5 text-orange-400" />
            <span>View Trigger</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              const { conn, tableName, triggerName, schemaName } = contextMenu;
              closeMenu();
              try {
                await api.dropTrigger(
                  conn.id,
                  tableName,
                  triggerName,
                  schemaName,
                  false
                );
                await refreshSchema(conn.id);
                await loadTableMetadata(conn.id, tableName, true);
                setStatusMessage(`Dropped trigger "${triggerName}"`);
              } catch (err) {
                setStatusMessage(
                  `Drop trigger failed: ${err instanceof Error ? err.message : String(err)}`
                );
              }
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-red-900/60 text-red-300 text-left"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Drop Trigger</span>
          </button>
        </>
      )}

      {contextMenu.kind === "views" && (
        <button
          type="button"
          onClick={() => {
            const { conn, schemaName } = contextMenu;
            closeMenu();
            openCreateViewModal(conn.id, schemaName, null);
          }}
          className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
        >
          <span className="flex items-center gap-2">
            <Plus className="w-3.5 h-3.5 text-indigo-400" />
            <span>Create New View</span>
          </span>
        </button>
      )}

      {contextMenu.kind === "view" && (
        <>
          <button
            type="button"
            onClick={() => {
              const { conn, viewName } = contextMenu;
              closeMenu();
              openTableTab(conn.id, viewName);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
          >
            <Eye className="w-3.5 h-3.5 text-indigo-400" />
            <span>View Data</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const { conn, schemaName, viewName } = contextMenu;
              closeMenu();
              openCreateViewModal(conn.id, schemaName, viewName);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
          >
            <Pencil className="w-3.5 h-3.5 text-amber-400" />
            <span>Edit View</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              const { conn, schemaName, viewName } = contextMenu;
              closeMenu();
              try {
                const def = await api.getViewDefinition(
                  conn.id,
                  viewName,
                  schemaName
                );
                const qualified =
                  conn.engine === "postgres" || conn.engine === "redshift"
                    ? schemaName && !viewName.includes(".")
                      ? `"${schemaName}"."${viewName}"`
                      : `"${viewName}"`
                    : viewName;
                openSqlTab(
                  conn.id,
                  `CREATE OR REPLACE VIEW ${qualified} AS\n${def};`,
                  `${viewName}.sql`
                );
              } catch (err) {
                setStatusMessage(
                  `Failed to load view DDL: ${err instanceof Error ? err.message : String(err)}`
                );
              }
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
          >
            <FileCode2 className="w-3.5 h-3.5 text-sky-400" />
            <span>Open DDL in SQL Editor</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              const { conn, schemaName, viewName } = contextMenu;
              closeMenu();
              try {
                await api.dropView(conn.id, viewName, schemaName, true);
                await refreshSchema(conn.id);
                setStatusMessage(`Dropped view "${viewName}"`);
              } catch (err) {
                setStatusMessage(
                  `Drop view failed: ${err instanceof Error ? err.message : String(err)}`
                );
              }
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-red-900/60 text-red-300 text-left"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Drop View</span>
          </button>
        </>
      )}

      {contextMenu.kind === "scripts" && (
        <>
          <button
            type="button"
            onClick={() => {
              const connId = contextMenu.conn.id;
              closeMenu();
              openSqlTab(connId);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
          >
            <Plus className="w-3.5 h-3.5 text-amber-400" />
            <span>New SQL Script</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const connId = contextMenu.conn.id;
              closeMenu();
              void openSqlFileFromDisk(connId);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
          >
            <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
            <span>Open SQL File...</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const connId = contextMenu.conn.id;
              const branchKey = `${connId}:scripts`;
              closeMenu();
              void importScriptFilesToBookmark(connId).then((res) => {
                if (res.length > 0) {
                  setExpanded((prev) => ({ ...prev, [branchKey]: true }));
                }
              });
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
          >
            <FileUp className="w-3.5 h-3.5 text-emerald-400" />
            <span>Import Script File...</span>
          </button>
        </>
      )}

      {contextMenu.kind === "scriptBookmark" && (
        <>
          <button
            type="button"
            onClick={() => {
              const bm = contextMenu.bookmark;
              closeMenu();
              void openBookmarkedScript(bm);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
          >
            <FileCode2 className="w-3.5 h-3.5 text-amber-400" />
            <span>Open Script</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const bm = contextMenu.bookmark;
              closeMenu();
              void revealScriptInFinder(bm);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
          >
            <FolderOpen className="w-3.5 h-3.5 text-sky-400" />
            <span>Open in Finder</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const bm = contextMenu.bookmark;
              closeMenu();
              void saveBookmarkedScriptAs(bm);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
          >
            <Save className="w-3.5 h-3.5 text-emerald-400" />
            <span>Save as File...</span>
          </button>
          <div className="my-1 border-t border-[#3c3c3c]" />
          <button
            type="button"
            onClick={() => {
              const bmId = contextMenu.bookmark.id;
              closeMenu();
              void removeScriptBookmark(bmId);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-red-900/60 text-red-300 text-left"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Remove Bookmark</span>
          </button>
        </>
      )}
    </>
  );
}
