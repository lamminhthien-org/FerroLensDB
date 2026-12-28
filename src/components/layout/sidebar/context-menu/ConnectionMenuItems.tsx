/**
 * @module components/layout/sidebar/context-menu/ConnectionMenuItems
 *
 * Context menu items for empty area, folder, connection, and database nodes.
 */
import {
  ChevronRight,
  Database,
  FileCode2,
  Folder,
  FolderInput,
  FolderPlus,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Terminal,
  Trash2,
  Unplug,
} from "lucide-react";
import { useAppStore } from "../../../../store/useAppStore";
import type { ActiveSubmenu, ContextMenuState } from "../types";

export interface ConnectionMenuItemsProps {
  contextMenu: ContextMenuState;
  activeSubmenu: ActiveSubmenu;
  setActiveSubmenu: (submenu: ActiveSubmenu) => void;
  closeMenu: () => void;
  setExpanded: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  startCreateFolder: () => void;
  startRenameFolder: (folderName: string) => void;
}

export function ConnectionMenuItems({
  contextMenu,
  activeSubmenu,
  setActiveSubmenu,
  closeMenu,
  setExpanded,
  startCreateFolder,
  startRenameFolder,
}: ConnectionMenuItemsProps) {
  const {
    folders,
    connectedIds,
    schemas,
    loadConnections,
    deleteFolder,
    openNewConnectionModal,
    openEditConnectionModal,
    moveConnectionToFolder,
    connect,
    disconnect,
    switchDatabase,
    deleteConnection,
    refreshSchema,
    openDatabaseTab,
    openSqlTab,
  } = useAppStore();

  return (
    <>
      {(contextMenu.kind === "empty" || contextMenu.kind === "folder") && (
        <>
          {/* Create Submenu */}
          <div
            className="relative"
            onMouseEnter={() => setActiveSubmenu("create")}
            onMouseLeave={() => setActiveSubmenu(null)}
          >
            <button
              type="button"
              className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
            >
              <span className="flex items-center gap-2">
                <Plus className="w-3.5 h-3.5 text-[#3794ff]" />
                <span>Create</span>
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-[#858585]" />
            </button>

            {activeSubmenu === "create" && (
              <div className="absolute left-full top-0 ml-0.5 w-44 py-1 rounded-md bg-[#252526] border border-[#454545] shadow-2xl">
                <button
                  type="button"
                  onClick={() => {
                    const targetFolder =
                      contextMenu.kind === "folder"
                        ? contextMenu.folderName
                        : "";
                    closeMenu();
                    openNewConnectionModal(targetFolder);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
                >
                  <Database className="w-3.5 h-3.5 text-sky-400" />
                  <span>Connection</span>
                </button>
                <button
                  type="button"
                  onClick={startCreateFolder}
                  className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-amber-400" />
                  <span>New Folder</span>
                </button>
              </div>
            )}
          </div>

          {contextMenu.kind === "folder" && (
            <>
              <div className="my-1 border-t border-[#3c3c3c]" />
              <button
                type="button"
                onClick={() => startRenameFolder(contextMenu.folderName)}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <Pencil className="w-3.5 h-3.5 text-[#cccccc]" />
                  <span>Rename</span>
                </span>
                <span className="text-[10px] text-[#858585]">F2</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = contextMenu.folderName;
                  closeMenu();
                  void deleteFolder(target);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-rose-600/80 hover:text-white text-rose-400 text-left"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete folder</span>
              </button>
            </>
          )}

          <div className="my-1 border-t border-[#3c3c3c]" />
          <button
            type="button"
            onClick={() => {
              closeMenu();
              void loadConnections();
            }}
            className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
          >
            <span className="flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 text-[#cccccc]" />
              <span>Refresh</span>
            </span>
            <span className="text-[10px] text-[#858585]">F5</span>
          </button>
        </>
      )}

      {contextMenu.kind === "connection" && (
        <>
          {/* SQL Editor Submenu */}
          <div
            className="relative"
            onMouseEnter={() => setActiveSubmenu("sql")}
            onMouseLeave={() => setActiveSubmenu(null)}
          >
            <button
              type="button"
              className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
            >
              <span className="flex items-center gap-2">
                <FileCode2 className="w-3.5 h-3.5 text-sky-400" />
                <span>SQL Editor</span>
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-[#858585]" />
            </button>

            {activeSubmenu === "sql" && (
              <div className="absolute left-full top-0 ml-0.5 w-56 py-1 rounded-md bg-[#252526] border border-[#454545] shadow-2xl">
                <button
                  type="button"
                  onClick={() => {
                    const id = contextMenu.conn.id;
                    closeMenu();
                    openSqlTab(id);
                  }}
                  className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
                >
                  <span className="flex items-center gap-2">
                    <FileCode2 className="w-3.5 h-3.5 text-sky-400" />
                    <span>Open SQL script</span>
                  </span>
                  <span className="text-[10px] text-[#858585]">F3</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const { id, name } = contextMenu.conn;
                    closeMenu();
                    openSqlTab(
                      id,
                      "-- Last edited SQL script\nSELECT 1;",
                      `Last Script (${name})`
                    );
                  }}
                  className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
                >
                  <span className="flex items-center gap-2">
                    <FileCode2 className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Last edited SQL script</span>
                  </span>
                  <span className="text-[10px] text-[#858585]">⌘↵</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const id = contextMenu.conn.id;
                    closeMenu();
                    openSqlTab(id);
                  }}
                  className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
                >
                  <span className="flex items-center gap-2">
                    <Plus className="w-3.5 h-3.5 text-emerald-400" />
                    <span>New SQL script</span>
                  </span>
                  <span className="text-[10px] text-[#858585]">⌃]</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const { id, name } = contextMenu.conn;
                    closeMenu();
                    openSqlTab(
                      id,
                      "-- SQL Console\nSELECT 1;",
                      `Console (${name})`
                    );
                  }}
                  className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
                >
                  <span className="flex items-center gap-2">
                    <Terminal className="w-3.5 h-3.5 text-sky-400" />
                    <span>Open SQL console</span>
                  </span>
                  <span className="text-[10px] text-[#858585]">⌃⌥↵</span>
                </button>
              </div>
            )}
          </div>

          <div className="my-1 border-t border-[#3c3c3c]" />

          {connectedIds.includes(contextMenu.conn.id) ? (
            <>
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.conn.id;
                  closeMenu();
                  void disconnect(id);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <Unplug className="w-3.5 h-3.5 text-rose-400" />
                <span>Disconnect</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.conn.id;
                  closeMenu();
                  void refreshSchema(id);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#cccccc]" />
                <span>Refresh Schema</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.conn.id;
                  closeMenu();
                  openDatabaseTab(id, "extensions");
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <Database className="w-3.5 h-3.5 text-sky-400" />
                <span>Database Properties</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                const id = contextMenu.conn.id;
                closeMenu();
                void connect(id);
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
            >
              <Plug className="w-3.5 h-3.5 text-emerald-400" />
              <span>Connect</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              const target = contextMenu.conn;
              closeMenu();
              openEditConnectionModal(target);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
          >
            <Pencil className="w-3.5 h-3.5 text-sky-400" />
            <span>Edit Connection</span>
          </button>

          <div className="my-1 border-t border-[#3c3c3c]" />

          {/* Move to Folder Submenu */}
          <div
            className="relative"
            onMouseEnter={() => setActiveSubmenu("move")}
            onMouseLeave={() => setActiveSubmenu(null)}
          >
            <button
              type="button"
              className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
            >
              <span className="flex items-center gap-2">
                <FolderInput className="w-3.5 h-3.5 text-amber-400" />
                <span>Move to Folder</span>
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-[#858585]" />
            </button>

            {activeSubmenu === "move" && (
              <div className="absolute left-full top-0 ml-0.5 w-44 py-1 rounded-md bg-[#252526] border border-[#454545] shadow-2xl max-h-52 overflow-y-auto">
                <button
                  type="button"
                  onClick={() => {
                    const id = contextMenu.conn.id;
                    closeMenu();
                    void moveConnectionToFolder(id, "");
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
                >
                  <span className="text-[#969696]">(None / Root)</span>
                </button>
                {folders.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => {
                      const id = contextMenu.conn.id;
                      closeMenu();
                      void moveConnectionToFolder(id, f);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
                  >
                    <Folder className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span className="truncate">{f}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="my-1 border-t border-[#3c3c3c]" />

          <button
            type="button"
            onClick={() => {
              const id = contextMenu.conn.id;
              closeMenu();
              void deleteConnection(id);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-rose-600/80 hover:text-white text-rose-400 text-left"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete Connection</span>
          </button>
        </>
      )}

      {contextMenu.kind === "database" && (() => {
        const { conn, dbName, dbConnId } = contextMenu;
        const isDbConnected =
          connectedIds.includes(dbConnId) && Boolean(schemas[dbConnId]);
        const dbKey = `${conn.id}:db:${dbName}`;
        const ensureConnectedAndOpenSql = async (
          initialSql = "",
          title?: string
        ) => {
          closeMenu();
          if (!isDbConnected) {
            const ok = await switchDatabase(conn.id, dbName);
            if (!ok) return;
            setExpanded((prev) => ({
              ...prev,
              [dbKey]: true,
              [`${dbConnId}:schemas`]: true,
              [`${dbConnId}:tables`]: true,
              [`${dbConnId}:schema:public`]: true,
            }));
          }
          openSqlTab(dbConnId, initialSql, title);
        };
        return (
          <>
            {/* SQL Editor Submenu */}
            <div
              className="relative"
              onMouseEnter={() => setActiveSubmenu("sql")}
              onMouseLeave={() => setActiveSubmenu(null)}
            >
              <button
                type="button"
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <FileCode2 className="w-3.5 h-3.5 text-sky-400" />
                  <span>SQL Editor</span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-[#858585]" />
              </button>

              {activeSubmenu === "sql" && (
                <div className="absolute left-full top-0 ml-0.5 w-56 py-1 rounded-md bg-[#252526] border border-[#454545] shadow-2xl">
                  <button
                    type="button"
                    onClick={() => void ensureConnectedAndOpenSql()}
                    className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
                  >
                    <span className="flex items-center gap-2">
                      <FileCode2 className="w-3.5 h-3.5 text-sky-400" />
                      <span>Open SQL script</span>
                    </span>
                    <span className="text-[10px] text-[#858585]">F3</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void ensureConnectedAndOpenSql(
                        "-- Last edited SQL script\nSELECT 1;",
                        `Last Script (${dbName})`
                      )
                    }
                    className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
                  >
                    <span className="flex items-center gap-2">
                      <FileCode2 className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Last edited SQL script</span>
                    </span>
                    <span className="text-[10px] text-[#858585]">⌘↵</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void ensureConnectedAndOpenSql()}
                    className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
                  >
                    <span className="flex items-center gap-2">
                      <Plus className="w-3.5 h-3.5 text-emerald-400" />
                      <span>New SQL script</span>
                    </span>
                    <span className="text-[10px] text-[#858585]">⌃]</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void ensureConnectedAndOpenSql(
                        "-- SQL Console\nSELECT 1;",
                        `Console (${dbName})`
                      )
                    }
                    className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
                  >
                    <span className="flex items-center gap-2">
                      <Terminal className="w-3.5 h-3.5 text-sky-400" />
                      <span>Open SQL console</span>
                    </span>
                    <span className="text-[10px] text-[#858585]">⌃⌥↵</span>
                  </button>
                </div>
              )}
            </div>

            <div className="my-1 border-t border-[#3c3c3c]" />

            {isDbConnected ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    closeMenu();
                    void disconnect(dbConnId);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
                >
                  <Unplug className="w-3.5 h-3.5 text-rose-400" />
                  <span>Disconnect</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    closeMenu();
                    void (async () => {
                      await disconnect(dbConnId);
                      const ok = await switchDatabase(conn.id, dbName);
                      if (ok) {
                        setExpanded((prev) => ({
                          ...prev,
                          [dbKey]: true,
                          [`${dbConnId}:schemas`]: true,
                          [`${dbConnId}:tables`]: true,
                          [`${dbConnId}:schema:public`]: true,
                        }));
                      }
                    })();
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Reconnect</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    closeMenu();
                    void refreshSchema(dbConnId);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-[#cccccc]" />
                  <span>Refresh Schema</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    closeMenu();
                    openDatabaseTab(dbConnId, "extensions");
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
                >
                  <Database className="w-3.5 h-3.5 text-sky-400" />
                  <span>Database Properties</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  closeMenu();
                  void (async () => {
                    const ok = await switchDatabase(conn.id, dbName);
                    if (ok) {
                      setExpanded((prev) => ({
                        ...prev,
                        [dbKey]: true,
                        [`${dbConnId}:schemas`]: true,
                        [`${dbConnId}:tables`]: true,
                        [`${dbConnId}:schema:public`]: true,
                      }));
                    }
                  })();
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <Plug className="w-3.5 h-3.5 text-emerald-400" />
                <span>Connect</span>
              </button>
            )}
          </>
        );
      })()}
    </>
  );
}
