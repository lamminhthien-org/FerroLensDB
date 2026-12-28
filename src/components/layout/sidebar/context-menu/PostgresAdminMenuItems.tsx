/**
 * @module components/layout/sidebar/context-menu/PostgresAdminMenuItems
 *
 * Context menu items for PostgreSQL admin nodes: extensions, roles, tablespaces,
 * event triggers, publications, and subscriptions.
 */
import {
  Eye,
  FileCode2,
  HardDrive,
  Pencil,
  Plus,
  Puzzle,
  Radio,
  RefreshCw,
  Rss,
  Trash2,
  Users,
  Zap,
} from "lucide-react";
import { api } from "../../../../api/tauri";
import { useAppStore } from "../../../../store/useAppStore";
import type { ContextMenuState } from "../types";

export interface PostgresAdminMenuItemsProps {
  contextMenu: ContextMenuState;
  closeMenu: () => void;
}

export function PostgresAdminMenuItems({
  contextMenu,
  closeMenu,
}: PostgresAdminMenuItemsProps) {
  const {
    schemas,
    openInstallExtensionsModal,
    openCreateRoleModal,
    openCreateTablespaceModal,
    openCreateEventTriggerModal,
    openCreatePublicationModal,
    openCreateSubscriptionModal,
    refreshSchema,
    openDatabaseTab,
    openSqlTab,
    setStatusMessage,
  } = useAppStore();

  return (
    <>
      {contextMenu.kind === "extensions" && (
        <>
          <button
            type="button"
            onClick={() => {
              const id = contextMenu.conn.id;
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
              closeMenu();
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
    </>
  );
}
