/**
 * @module components/layout/sidebar/SidebarContextMenu
 *
 * Right-click context menu for all Database Navigator sidebar node types
 * (empty area, folder, connection, database, extensions, roles, tablespaces,
 * event triggers, publications, subscriptions, functions, triggers, views,
 * scripts folder, and script bookmarks).
 */
import {
  ChevronRight,
  Database,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FileUp,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Pencil,
  Plug,
  Plus,
  Puzzle,
  Radio,
  RefreshCw,
  Rss,
  Save,
  Settings,
  Sigma,
  Terminal,
  Trash2,
  Unplug,
  Users,
  Zap,
} from "lucide-react";
import { api } from "../../../api/tauri";
import {
  getScopedDatabaseName,
  makeDbConnectionId,
  useAppStore,
} from "../../../store/useAppStore";
import type { ConnectionConfig, SchemaMetadata } from "../../../types";
import type { ActiveSubmenu, ContextMenuState } from "./types";

export interface SidebarContextMenuProps {
  contextMenu: ContextMenuState;
  activeSubmenu: ActiveSubmenu;
  setActiveSubmenu: (submenu: ActiveSubmenu) => void;
  closeMenu: () => void;
  setExpanded: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  startCreateFolder: () => void;
  startRenameFolder: (folderName: string) => void;
  selectedFolder: string | null;
  setSelectedFolder: (folder: string | null) => void;
}

export function SidebarContextMenu({
  contextMenu,
  activeSubmenu,
  setActiveSubmenu,
  closeMenu,
  setExpanded,
  startCreateFolder,
  startRenameFolder,
  selectedFolder,
  setSelectedFolder,
}: SidebarContextMenuProps) {
  const {
    connections,
    folders,
    connectedIds,
    schemas,
    loadConnections,
    deleteFolder,
    loadTableMetadata,
    openTableTab,
    openNewConnectionModal,
    openEditConnectionModal,
    openInstallExtensionsModal,
    openCreateRoleModal,
    openCreateTablespaceModal,
    openCreateEventTriggerModal,
    openCreateFunctionModal,
    openCreateTriggerModal,
    openCreateViewModal,
    openCreatePublicationModal,
    openCreateSubscriptionModal,
    moveConnectionToFolder,
    connect,
    disconnect,
    switchDatabase,
    deleteConnection,
    refreshSchema,
    openExtensionsTab,
    openDatabaseTab,
    openSqlTab,
    openSqlFileFromDisk,
    openBookmarkedScript,
    saveBookmarkedScriptAs,
    revealScriptInFinder,
    importScriptFilesToBookmark,
    removeScriptBookmark,
    setStatusMessage,
  } = useAppStore();

  const setContextMenu = (val: ContextMenuState | null) => {
    if (val === null) closeMenu();
  };

  return (
        <div
          style={{
            position: "fixed",
            left: Math.min(contextMenu.x, window.innerWidth - 220),
            top: Math.min(contextMenu.y, window.innerHeight - 280),
          }}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          className="z-50 w-48 py-1 rounded-md bg-[#252526] border border-[#454545] shadow-2xl text-xs text-[#d4d4d4] select-none"
        >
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
                        setContextMenu(null);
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
                      setContextMenu(null);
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
                  setContextMenu(null);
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
                        setContextMenu(null);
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
                        setContextMenu(null);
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
                        setContextMenu(null);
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
                        setContextMenu(null);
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
                      setContextMenu(null);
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
                      setContextMenu(null);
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
                      setContextMenu(null);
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
                    setContextMenu(null);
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
                  setContextMenu(null);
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
                        setContextMenu(null);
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
                          setContextMenu(null);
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
                  setContextMenu(null);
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
              setContextMenu(null);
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
                        setContextMenu(null);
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
                        setContextMenu(null);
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
                        setContextMenu(null);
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
                        setContextMenu(null);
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
                      setContextMenu(null);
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

          {contextMenu.kind === "extensions" && (
            <>
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.conn.id;
                  setContextMenu(null);
                  openInstallExtensionsModal(id);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <Plus className="w-3.5 h-3.5 text-purple-400" />
                <span>Install Extension...</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.conn.id;
                  setContextMenu(null);
                  openDatabaseTab(id, "extensions");
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <Puzzle className="w-3.5 h-3.5 text-sky-400" />
                <span>Manage Extensions</span>
              </button>
              <div className="my-1 border-t border-[#3c3c3c]" />
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.conn.id;
                  setContextMenu(null);
                  void refreshSchema(id);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#cccccc]" />
                <span>Refresh</span>
              </button>
            </>
          )}

          {contextMenu.kind === "roles" && (
            <>
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.conn.id;
                  setContextMenu(null);
                  openCreateRoleModal(id);
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <Plus className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Create New Role</span>
                </span>
                <span className="text-[10px] text-[#858585]">⌘N</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.conn.id;
                  setContextMenu(null);
                  openDatabaseTab(id, "roles");
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <Users className="w-3.5 h-3.5 text-sky-400" />
                  <span>View Roles</span>
                </span>
                <span className="text-[10px] text-[#858585]">F4</span>
              </button>
            </>
          )}

          {contextMenu.kind === "tablespaces" && (
            <>
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.conn.id;
                  setContextMenu(null);
                  openCreateTablespaceModal(id);
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <Plus className="w-3.5 h-3.5 text-amber-400" />
                  <span>Create New Tablespace</span>
                </span>
                <span className="text-[10px] text-[#858585]">⌘N</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.conn.id;
                  setContextMenu(null);
                  openDatabaseTab(id, "storage");
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <HardDrive className="w-3.5 h-3.5 text-sky-400" />
                  <span>View Tablespaces</span>
                </span>
                <span className="text-[10px] text-[#858585]">F4</span>
              </button>
            </>
          )}

          {contextMenu.kind === "eventTriggers" && (
            <>
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.conn.id;
                  setContextMenu(null);
                  openCreateEventTriggerModal(id);
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <Plus className="w-3.5 h-3.5 text-orange-400" />
                  <span>Create New Event Trigger</span>
                </span>
                <span className="text-[10px] text-[#858585]">⌘N</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.conn.id;
                  setContextMenu(null);
                  openDatabaseTab(id, "eventTriggers");
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <Zap className="w-3.5 h-3.5 text-sky-400" />
                  <span>View Event Triggers</span>
                </span>
                <span className="text-[10px] text-[#858585]">F4</span>
              </button>
            </>
          )}

          {contextMenu.kind === "eventTrigger" && (
            <>
              <button
                type="button"
                onClick={() => {
                  const { conn, triggerName } = contextMenu;
                  setContextMenu(null);
                  openDatabaseTab(conn.id, "eventTriggers", undefined, {
                    highlightedTriggerName: triggerName,
                  });
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <Zap className="w-3.5 h-3.5 text-orange-400" />
                <span>View Event Trigger</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const { conn, triggerName } = contextMenu;
                  setContextMenu(null);
                  try {
                    await api.dropEventTrigger(conn.id, triggerName);
                    await refreshSchema(conn.id);
                    setStatusMessage(`Dropped event trigger "${triggerName}"`);
                  } catch (err) {
                    setStatusMessage(
                      `Drop event trigger failed: ${err instanceof Error ? err.message : String(err)}`
                    );
                  }
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#5a1d1d] hover:text-red-200 text-red-400 text-left"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Drop Event Trigger</span>
              </button>
            </>
          )}

          {contextMenu.kind === "publications" && (
            <>
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.conn.id;
                  setContextMenu(null);
                  openCreatePublicationModal(id);
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <Plus className="w-3.5 h-3.5 text-sky-400" />
                  <span>Create New Publication</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.conn.id;
                  setContextMenu(null);
                  openDatabaseTab(id, "publications");
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <Radio className="w-3.5 h-3.5 text-sky-400" />
                  <span>View Publications</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.conn.id;
                  setContextMenu(null);
                  void refreshSchema(id);
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 text-[#cccccc]" />
                  <span>Refresh</span>
                </span>
              </button>
            </>
          )}

          {contextMenu.kind === "publication" && (
            <>
              <button
                type="button"
                onClick={async () => {
                  const { conn, pubName } = contextMenu;
                  setContextMenu(null);
                  try {
                    const ddl = await api.getPublicationDdl(conn.id, pubName);
                    openSqlTab(conn.id, ddl, `${pubName}.sql`);
                  } catch (err) {
                    setStatusMessage(
                      `Failed to load publication DDL: ${err instanceof Error ? err.message : String(err)}`
                    );
                  }
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <FileCode2 className="w-3.5 h-3.5 text-sky-400" />
                  <span>View DDL</span>
                </span>
              </button>
              <div className="my-1 border-t border-[#3c3c3c]" />
              <button
                type="button"
                onClick={async () => {
                  const { conn, pubName } = contextMenu;
                  setContextMenu(null);
                  if (!window.confirm(`Drop publication "${pubName}"?`)) return;
                  try {
                    await api.dropPublication(conn.id, pubName, false);
                    await refreshSchema(conn.id);
                    setStatusMessage(`Dropped publication "${pubName}"`);
                  } catch (err) {
                    setStatusMessage(
                      `Failed to drop publication: ${err instanceof Error ? err.message : String(err)}`
                    );
                  }
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left text-rose-300"
              >
                <span className="flex items-center gap-2">
                  <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                  <span>Drop Publication</span>
                </span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const { conn, pubName } = contextMenu;
                  setContextMenu(null);
                  if (!window.confirm(`Drop publication "${pubName}" CASCADE?`))
                    return;
                  try {
                    await api.dropPublication(conn.id, pubName, true);
                    await refreshSchema(conn.id);
                    setStatusMessage(`Dropped publication "${pubName}" (CASCADE)`);
                  } catch (err) {
                    setStatusMessage(
                      `Failed to drop publication: ${err instanceof Error ? err.message : String(err)}`
                    );
                  }
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left text-rose-300"
              >
                <span className="flex items-center gap-2">
                  <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                  <span>Drop Publication (CASCADE)</span>
                </span>
              </button>
            </>
          )}

          {contextMenu.kind === "subscriptions" && (
            <>
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.conn.id;
                  setContextMenu(null);
                  openCreateSubscriptionModal(id);
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <Plus className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Create New Subscription</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.conn.id;
                  setContextMenu(null);
                  openDatabaseTab(id, "subscriptions");
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <Rss className="w-3.5 h-3.5 text-emerald-400" />
                  <span>View Subscriptions</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.conn.id;
                  setContextMenu(null);
                  void refreshSchema(id);
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 text-[#cccccc]" />
                  <span>Refresh</span>
                </span>
              </button>
            </>
          )}

          {contextMenu.kind === "subscription" && (
            <>
              <button
                type="button"
                onClick={() => {
                  const { conn, subName } = contextMenu;
                  setContextMenu(null);
                  openDatabaseTab(conn.id, "subscriptions", undefined, {
                    highlightedSubscriptionName: subName,
                  });
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <Eye className="w-3.5 h-3.5 text-emerald-400" />
                  <span>View Details</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const { conn, subName } = contextMenu;
                  setContextMenu(null);
                  const detail = schemas[conn.id]?.subscriptionDetails?.find(
                    (s) => s.name === subName
                  ) ?? {
                    name: subName,
                    enabled: true,
                    connectionInfo: null,
                    slotName: null,
                    publications: [],
                    owner: null,
                    syncCommit: null,
                  };
                  openCreateSubscriptionModal(conn.id, detail);
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <Pencil className="w-3.5 h-3.5 text-sky-400" />
                  <span>Edit Subscription</span>
                </span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const { conn, subName } = contextMenu;
                  setContextMenu(null);
                  try {
                    const ddl = await api.getSubscriptionDdl(conn.id, subName);
                    openSqlTab(conn.id, ddl, `${subName}.sql`);
                  } catch (err) {
                    setStatusMessage(
                      `Failed to load subscription DDL: ${err instanceof Error ? err.message : String(err)}`
                    );
                  }
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <FileCode2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span>View DDL</span>
                </span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const { conn, subName } = contextMenu;
                  setContextMenu(null);
                  try {
                    await api.setSubscriptionEnabled(conn.id, subName, true);
                    await refreshSchema(conn.id);
                    setStatusMessage(`Enabled subscription "${subName}"`);
                  } catch (err) {
                    setStatusMessage(
                      `Failed to enable subscription: ${err instanceof Error ? err.message : String(err)}`
                    );
                  }
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <Rss className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Enable Subscription</span>
                </span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const { conn, subName } = contextMenu;
                  setContextMenu(null);
                  try {
                    await api.setSubscriptionEnabled(conn.id, subName, false);
                    await refreshSchema(conn.id);
                    setStatusMessage(`Disabled subscription "${subName}"`);
                  } catch (err) {
                    setStatusMessage(
                      `Failed to disable subscription: ${err instanceof Error ? err.message : String(err)}`
                    );
                  }
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <Rss className="w-3.5 h-3.5 text-amber-400" />
                  <span>Disable Subscription</span>
                </span>
              </button>
              <div className="my-1 border-t border-[#3c3c3c]" />
              <button
                type="button"
                onClick={async () => {
                  const { conn, subName } = contextMenu;
                  setContextMenu(null);
                  if (!window.confirm(`Drop subscription "${subName}"?`)) return;
                  try {
                    await api.dropSubscription(conn.id, subName, false);
                    await refreshSchema(conn.id);
                    setStatusMessage(`Dropped subscription "${subName}"`);
                  } catch (err) {
                    setStatusMessage(
                      `Failed to drop subscription: ${err instanceof Error ? err.message : String(err)}`
                    );
                  }
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left text-rose-300"
              >
                <span className="flex items-center gap-2">
                  <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                  <span>Drop Subscription</span>
                </span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const { conn, subName } = contextMenu;
                  setContextMenu(null);
                  if (
                    !window.confirm(`Drop subscription "${subName}" CASCADE?`)
                  )
                    return;
                  try {
                    await api.dropSubscription(conn.id, subName, true);
                    await refreshSchema(conn.id);
                    setStatusMessage(
                      `Dropped subscription "${subName}" (CASCADE)`
                    );
                  } catch (err) {
                    setStatusMessage(
                      `Failed to drop subscription: ${err instanceof Error ? err.message : String(err)}`
                    );
                  }
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#094771] hover:text-white text-left text-rose-300"
              >
                <span className="flex items-center gap-2">
                  <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                  <span>Drop Subscription (CASCADE)</span>
                </span>
              </button>
            </>
          )}

          {contextMenu.kind === "functions" && (
            <button
              type="button"
              onClick={() => {
                const { conn, schemaName } = contextMenu;
                setContextMenu(null);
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
                  setContextMenu(null);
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
                  setContextMenu(null);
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
                setContextMenu(null);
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
                  setContextMenu(null);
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
                  setContextMenu(null);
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
                setContextMenu(null);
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
                  setContextMenu(null);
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
                  setContextMenu(null);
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
                  setContextMenu(null);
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
                  setContextMenu(null);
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
                  setContextMenu(null);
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
                  setContextMenu(null);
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
                  setContextMenu(null);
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
                  setContextMenu(null);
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
                  setContextMenu(null);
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
                  setContextMenu(null);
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
                  setContextMenu(null);
                  void removeScriptBookmark(bmId);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-red-900/60 text-red-300 text-left"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove Bookmark</span>
              </button>
            </>
          )}
        </div>
  );
}
