/**
 * @module components/layout/sidebar/ScriptsBranch
 *
 * Renders the bookmarked SQL scripts folder branch under a connection/database.
 */
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileUp,
  Folder,
  FolderOpen,
  Plus,
  Trash2,
} from "lucide-react";
import {
  getBaseConnectionId,
  getScopedDatabaseName,
} from "../../../store/useAppStore";
import type {
  ConnectionConfig,
  SchemaMetadata,
  ScriptBookmark,
} from "../../../types";
import type { ActiveSubmenu, ContextMenuState } from "./types";

export interface ScriptsBranchProps {
  conn: ConnectionConfig;
  schema: SchemaMetadata;
  scriptBookmarks: ScriptBookmark[];
  isOpen: boolean;
  onToggle: (key: string) => void;
  onExpandBranch: (key: string) => void;
  onOpenSqlTab: (connectionId: string) => void;
  onOpenBookmarkedScript: (bookmark: ScriptBookmark) => Promise<void>;
  onImportScriptFiles: (
    connectionId: string,
    databaseName?: string
  ) => Promise<ScriptBookmark[]>;
  onRemoveScriptBookmark: (bookmarkId: string) => Promise<void>;
  onOpenContextMenu: (menu: ContextMenuState, submenu?: ActiveSubmenu) => void;
}

/** Renders the bookmarked SQL scripts branch for a connection/database. */
export function ScriptsBranch({
  conn,
  schema,
  scriptBookmarks,
  isOpen,
  onToggle,
  onExpandBranch,
  onOpenSqlTab,
  onOpenBookmarkedScript,
  onImportScriptFiles,
  onRemoveScriptBookmark,
  onOpenContextMenu,
}: ScriptsBranchProps) {
  const baseConnId = getBaseConnectionId(conn.id);
  const dbName =
    getScopedDatabaseName(conn.id) ?? schema.databaseName ?? conn.database;
  const dbScripts = (scriptBookmarks ?? []).filter(
    (b) =>
      b.connectionId === baseConnId &&
      (!b.databaseName || b.databaseName === dbName)
  );
  const branchKey = `${conn.id}:scripts`;

  return (
    <div>
      <div
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onOpenContextMenu(
            {
              kind: "scripts",
              conn,
              x: e.clientX,
              y: e.clientY,
            },
            null
          );
        }}
        className="group flex items-center gap-1.5 pl-5 pr-2 py-0.5 hover:bg-[#2a2d2e] text-[#cccccc] cursor-pointer"
        onClick={() => onToggle(branchKey)}
      >
        {isOpen ? (
          <ChevronDown className="w-3 h-3 text-[#858585] shrink-0" />
        ) : (
          <ChevronRight className="w-3 h-3 text-[#858585] shrink-0" />
        )}
        {isOpen ? (
          <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
        ) : (
          <Folder className="w-3.5 h-3.5 text-amber-400 shrink-0" />
        )}
        <span className="truncate flex-1">Scripts</span>
        <button
          type="button"
          title="Import Script File to Bookmarks"
          onClick={(e) => {
            e.stopPropagation();
            void onImportScriptFiles(conn.id, dbName).then((res) => {
              if (res.length > 0) {
                onExpandBranch(branchKey);
              }
            });
          }}
          className="p-0.5 rounded hover:bg-[#3e3e42] text-[#969696] hover:text-white opacity-0 group-hover:opacity-100 transition-opacity"
        >
          <FileUp className="w-3 h-3" />
        </button>
        <button
          type="button"
          title="Create Script in Scripts Folder"
          onClick={(e) => {
            e.stopPropagation();
            onOpenSqlTab(conn.id);
          }}
          className="p-0.5 rounded hover:bg-[#3e3e42] text-[#969696] hover:text-white opacity-0 group-hover:opacity-100 transition-opacity"
        >
          <Plus className="w-3 h-3" />
        </button>
        <span className="text-[10px] text-[#7a7a7a]">{dbScripts.length}</span>
      </div>

      {isOpen && (
        <div>
          {dbScripts.length === 0 ? (
            <div className="pl-10 pr-2 py-0.5 text-[11px] text-[#7a7a7a] italic">
              No bookmarked scripts
            </div>
          ) : (
            dbScripts.map((bm) => (
              <div
                key={bm.id}
                onClick={() => void onOpenBookmarkedScript(bm)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onOpenContextMenu(
                    {
                      kind: "scriptBookmark",
                      bookmark: bm,
                      x: e.clientX,
                      y: e.clientY,
                    },
                    null
                  );
                }}
                title={bm.filePath}
                className="group flex items-center gap-1.5 pl-10 pr-2 py-0.5 text-[11px] text-[#d4d4d4] hover:bg-[#2a2d2e] cursor-pointer"
              >
                <FileCode2 className="w-3 h-3 text-amber-400 shrink-0" />
                <span className="truncate flex-1">{bm.name}</span>
                <button
                  type="button"
                  title="Remove Bookmark"
                  onClick={(e) => {
                    e.stopPropagation();
                    void onRemoveScriptBookmark(bm.id);
                  }}
                  className="p-0.5 rounded hover:bg-red-500/20 text-[#858585] hover:text-red-300 opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
