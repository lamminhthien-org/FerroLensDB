/**
 * @module components/layout/sidebar/PostgresTree
 *
 * Renders the hierarchical object tree for PostgreSQL and Redshift connections.
 */
import type { ReactNode } from "react";
import {
  Box,
  ChevronDown,
  ChevronRight,
  Folder,
  HardDrive,
  Layers,
  Plus,
  Puzzle,
  Radio,
  Rss,
  Server,
  Settings,
  Table2,
  Users,
  Zap,
} from "lucide-react";
import type {
  ConnectionConfig,
  SchemaMetadata,
  SchemaObjectGroup,
} from "../../../types";
import { TreeBranch } from "./TreeBranch";
import type { ActiveSubmenu, ContextMenuState } from "./types";

export interface PostgresTreeProps {
  conn: ConnectionConfig;
  schema: SchemaMetadata;
  expanded: Record<string, boolean>;
  onToggle: (key: string) => void;
  renderSchemaGroup: (conn: ConnectionConfig, sg: SchemaObjectGroup) => ReactNode;
  renderScriptsBranch: (conn: ConnectionConfig, schema: SchemaMetadata) => ReactNode;
  openDatabaseTab: (
    connectionId: string,
    section:
      | "extensions"
      | "roles"
      | "storage"
      | "eventTriggers"
      | "publications"
      | "subscriptions",
    database?: string,
    options?: {
      highlightedTriggerName?: string;
      highlightedSubscriptionName?: string;
    }
  ) => void;
  openInstallExtensionsModal: (connectionId: string) => void;
  openSqlTab: (connectionId: string, initialSql?: string, title?: string) => void;
  openRoleTab: (connectionId: string, roleName: string) => void;
  onSetContextMenu: (menu: ContextMenuState) => void;
  onSetActiveSubmenu: (submenu: ActiveSubmenu) => void;
}

export function PostgresTree({
  conn,
  schema,
  expanded,
  onToggle,
  renderSchemaGroup,
  renderScriptsBranch,
  openDatabaseTab,
  openInstallExtensionsModal,
  openSqlTab,
  openRoleTab,
  onSetContextMenu,
  onSetActiveSubmenu,
}: PostgresTreeProps) {
  const installedExtensions = schema.extensions.filter((e) => e.installed);
  const eventTriggers = schema.eventTriggers ?? [];
  const publications = schema.publications ?? [];
  const subscriptions = schema.subscriptions ?? [];
  const tablespaces = schema.tablespaces ?? [];
  const foreignDataWrappers = schema.foreignDataWrappers ?? [];
  const foreignServers = schema.foreignServers ?? [];
  const settings = schema.settings ?? [];
  const roles = schema.roles ?? [];

  return (
    <>
      {/* Schemas */}
      <TreeBranch
        label="Schemas"
        count={schema.schemas?.length ?? 0}
        icon={<Layers className="w-3.5 h-3.5 text-sky-400" />}
        isOpen={Boolean(expanded[`${conn.id}:schemas`] ?? true)}
        onToggle={() => onToggle(`${conn.id}:schemas`)}
      >
        {(schema.schemas ?? []).map((sg) => renderSchemaGroup(conn, sg))}
      </TreeBranch>

      {/* Event Triggers */}
      <TreeBranch
        label="Event Triggers"
        count={eventTriggers.length}
        icon={<Zap className="w-3.5 h-3.5 text-orange-400" />}
        isOpen={Boolean(expanded[`${conn.id}:eventTriggers`])}
        onToggle={() => onToggle(`${conn.id}:eventTriggers`)}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onSetContextMenu({
            kind: "eventTriggers",
            conn,
            x: e.clientX,
            y: e.clientY,
          });
          onSetActiveSubmenu(null);
        }}
      >
        {eventTriggers.map((et) => (
          <div
            key={et}
            onClick={() =>
              openDatabaseTab(conn.id, "eventTriggers", undefined, {
                highlightedTriggerName: et,
              })
            }
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onSetContextMenu({
                kind: "eventTrigger",
                conn,
                triggerName: et,
                x: e.clientX,
                y: e.clientY,
              });
              onSetActiveSubmenu(null);
            }}
            title={`View event trigger ${et}`}
            className="pl-10 pr-2 py-0.5 text-[11px] text-[#cccccc] hover:bg-[#2a2d2e] cursor-pointer truncate"
          >
            {et}
          </div>
        ))}
      </TreeBranch>

      {/* Publications */}
      <TreeBranch
        label="Publications"
        count={publications.length}
        icon={<Radio className="w-3.5 h-3.5 text-sky-400" />}
        isOpen={Boolean(expanded[`${conn.id}:publications`])}
        onToggle={() => onToggle(`${conn.id}:publications`)}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onSetContextMenu({
            kind: "publications",
            conn,
            x: e.clientX,
            y: e.clientY,
          });
          onSetActiveSubmenu(null);
        }}
      >
        {publications.map((pub) => (
          <div
            key={pub}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onSetContextMenu({
                kind: "publication",
                conn,
                pubName: pub,
                x: e.clientX,
                y: e.clientY,
              });
              onSetActiveSubmenu(null);
            }}
            className="pl-10 pr-2 py-0.5 text-[11px] text-[#cccccc] hover:bg-[#2a2d2e] cursor-pointer truncate"
          >
            {pub}
          </div>
        ))}
      </TreeBranch>

      {/* Subscriptions */}
      <TreeBranch
        label="Subscriptions"
        count={subscriptions.length}
        icon={<Rss className="w-3.5 h-3.5 text-emerald-400" />}
        isOpen={Boolean(expanded[`${conn.id}:subscriptions`])}
        onToggle={() => onToggle(`${conn.id}:subscriptions`)}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onSetContextMenu({
            kind: "subscriptions",
            conn,
            x: e.clientX,
            y: e.clientY,
          });
          onSetActiveSubmenu(null);
        }}
      >
        {subscriptions.map((sub) => (
          <div
            key={sub}
            onClick={() =>
              openDatabaseTab(conn.id, "subscriptions", undefined, {
                highlightedSubscriptionName: sub,
              })
            }
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onSetContextMenu({
                kind: "subscription",
                conn,
                subName: sub,
                x: e.clientX,
                y: e.clientY,
              });
              onSetActiveSubmenu(null);
            }}
            title={`View subscription ${sub}`}
            className="pl-10 pr-2 py-0.5 text-[11px] text-[#cccccc] hover:bg-[#2a2d2e] cursor-pointer truncate"
          >
            {sub}
          </div>
        ))}
      </TreeBranch>

      {/* Extensions (expandable installed list + right-click / '+' to install) */}
      <div>
        <div
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onSetContextMenu({
              kind: "extensions",
              conn,
              x: e.clientX,
              y: e.clientY,
            });
            onSetActiveSubmenu(null);
          }}
          className="group flex items-center gap-1.5 pl-5 pr-2 py-0.5 hover:bg-[#2a2d2e] text-[#cccccc] cursor-pointer"
          onClick={() => onToggle(`${conn.id}:extensions`)}
        >
          {expanded[`${conn.id}:extensions`] ? (
            <ChevronDown className="w-3 h-3 text-[#858585] shrink-0" />
          ) : (
            <ChevronRight className="w-3 h-3 text-[#858585] shrink-0" />
          )}
          <Puzzle className="w-3.5 h-3.5 text-purple-400 shrink-0" />
          <span className="truncate flex-1">Extensions</span>
          <button
            type="button"
            title="Install Extension..."
            onClick={(e) => {
              e.stopPropagation();
              openInstallExtensionsModal(conn.id);
            }}
            className="p-0.5 rounded hover:bg-[#3e3e42] text-[#969696] hover:text-white opacity-0 group-hover:opacity-100 transition-opacity"
          >
            <Plus className="w-3 h-3" />
          </button>
          <span className="text-[10px] text-[#7a7a7a]">
            {installedExtensions.length}
          </span>
        </div>
        {expanded[`${conn.id}:extensions`] && (
          <div>
            {installedExtensions.map((ext) => (
              <div
                key={ext.name}
                onClick={() => openDatabaseTab(conn.id, "extensions")}
                title={`${ext.name} ${ext.installedVersion ?? ""}${ext.description ? ` — ${ext.description}` : ""}`}
                className="flex items-center gap-1.5 pl-10 pr-2 py-0.5 text-[11px] text-[#d4d4d4] hover:bg-[#2a2d2e] cursor-pointer"
              >
                <Box className="w-3 h-3 text-sky-400 shrink-0" />
                <span className="truncate">{ext.name}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Storage -> Tablespaces */}
      <TreeBranch
        label="Storage"
        count={tablespaces.length}
        icon={<HardDrive className="w-3.5 h-3.5 text-amber-400" />}
        isOpen={Boolean(expanded[`${conn.id}:storage`])}
        onToggle={() => onToggle(`${conn.id}:storage`)}
      >
        <TreeBranch
          label="Tablespaces"
          count={tablespaces.length}
          icon={<Folder className="w-3.5 h-3.5 text-sky-400" />}
          isOpen={Boolean(expanded[`${conn.id}:tablespaces`] ?? true)}
          onToggle={() => onToggle(`${conn.id}:tablespaces`)}
          indent={2}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onSetContextMenu({
              kind: "tablespaces",
              conn,
              x: e.clientX,
              y: e.clientY,
            });
            onSetActiveSubmenu(null);
          }}
        >
          {tablespaces.map((ts) => (
            <div
              key={ts}
              onClick={() =>
                openSqlTab(
                  conn.id,
                  `SELECT spcname, pg_tablespace_location(oid) AS location, pg_size_pretty(pg_tablespace_size(oid)) AS size\nFROM pg_tablespace\nWHERE spcname = '${ts.replace(/'/g, "''")}';`,
                  `${ts}.sql`
                )
              }
              className="flex items-center gap-1.5 pl-14 pr-2 py-0.5 text-[11px] text-[#d4d4d4] hover:bg-[#2a2d2e] cursor-pointer"
            >
              <Table2 className="w-3 h-3 text-sky-300 shrink-0" />
              <span className="truncate">{ts}</span>
            </div>
          ))}
        </TreeBranch>
      </TreeBranch>

      {/* System Info */}
      <TreeBranch
        label="System Info"
        count={
          foreignDataWrappers.length + foreignServers.length + settings.length
        }
        icon={<Server className="w-3.5 h-3.5 text-teal-400" />}
        isOpen={Boolean(expanded[`${conn.id}:sysinfo`])}
        onToggle={() => onToggle(`${conn.id}:sysinfo`)}
      >
        <TreeBranch
          label="Foreign data wrappers"
          count={foreignDataWrappers.length}
          icon={<Folder className="w-3.5 h-3.5 text-[#969696]" />}
          isOpen={Boolean(expanded[`${conn.id}:fdw`])}
          onToggle={() => onToggle(`${conn.id}:fdw`)}
          indent={2}
        >
          {foreignDataWrappers.map((fdw) => (
            <div
              key={fdw}
              className="pl-14 pr-2 py-0.5 text-[11px] text-[#cccccc] truncate"
            >
              {fdw}
            </div>
          ))}
        </TreeBranch>

        <TreeBranch
          label="Foreign servers"
          count={foreignServers.length}
          icon={<Folder className="w-3.5 h-3.5 text-[#969696]" />}
          isOpen={Boolean(expanded[`${conn.id}:fservers`])}
          onToggle={() => onToggle(`${conn.id}:fservers`)}
          indent={2}
        >
          {foreignServers.map((fs) => (
            <div
              key={fs}
              className="pl-14 pr-2 py-0.5 text-[11px] text-[#cccccc] truncate"
            >
              {fs}
            </div>
          ))}
        </TreeBranch>

        <TreeBranch
          label="Settings"
          count={settings.length}
          icon={<Settings className="w-3.5 h-3.5 text-[#969696]" />}
          isOpen={Boolean(expanded[`${conn.id}:settings`])}
          onToggle={() => onToggle(`${conn.id}:settings`)}
          indent={2}
        >
          {settings.map((st) => (
            <div
              key={st.name}
              onClick={() =>
                openSqlTab(
                  conn.id,
                  `SELECT name, setting, unit, category, short_desc\nFROM pg_settings\nWHERE name = '${st.name.replace(/'/g, "''")}';`,
                  `setting_${st.name}.sql`
                )
              }
              title={`${st.name} = ${st.value}`}
              className="flex items-center gap-1.5 pl-14 pr-2 py-0.5 text-[11px] text-[#cccccc] hover:bg-[#2a2d2e] cursor-pointer"
            >
              <span className="truncate">{st.name}</span>
              <span className="ml-auto text-[10px] text-[#7a7a7a] truncate max-w-[70px]">
                {st.value}
              </span>
            </div>
          ))}
        </TreeBranch>
      </TreeBranch>

      {/* Roles */}
      <TreeBranch
        label="Roles"
        count={roles.length}
        icon={<Users className="w-3.5 h-3.5 text-emerald-400" />}
        isOpen={Boolean(expanded[`${conn.id}:roles`])}
        onToggle={() => onToggle(`${conn.id}:roles`)}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onSetContextMenu({
            kind: "roles",
            conn,
            x: e.clientX,
            y: e.clientY,
          });
          onSetActiveSubmenu(null);
        }}
      >
        {roles.map((role) => (
          <div
            key={role.name}
            onClick={() => openRoleTab(conn.id, role.name)}
            title={`${role.name}${role.isSuperuser ? " (superuser)" : ""}${role.canLogin ? " (login)" : ""}`}
            className="flex items-center gap-1.5 pl-10 pr-2 py-0.5 text-[11px] text-[#d4d4d4] hover:bg-[#2a2d2e] cursor-pointer"
          >
            <Users className="w-3 h-3 text-emerald-300 shrink-0" />
            <span className="truncate">{role.name}</span>
            {role.isSuperuser && (
              <span className="ml-auto text-[9px] px-1 rounded bg-amber-500/20 text-amber-300">
                SU
              </span>
            )}
          </div>
        ))}
      </TreeBranch>

      {/* Bookmarked Scripts */}
      {renderScriptsBranch(conn, schema)}
    </>
  );
}
