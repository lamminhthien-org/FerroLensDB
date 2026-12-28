/**
 * @module components/layout/sidebar/SidebarContextMenu
 *
 * Right-click context menu for all Database Navigator sidebar node types
 * (empty area, folder, connection, database, extensions, roles, tablespaces,
 * event triggers, publications, subscriptions, functions, triggers, views,
 * scripts folder, and script bookmarks).
 */
import type { ActiveSubmenu, ContextMenuState } from "./types";
import { ConnectionMenuItems } from "./context-menu/ConnectionMenuItems";
import { PostgresAdminMenuItems } from "./context-menu/PostgresAdminMenuItems";
import { SchemaObjectMenuItems } from "./context-menu/SchemaObjectMenuItems";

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
}: SidebarContextMenuProps) {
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
      <ConnectionMenuItems
        contextMenu={contextMenu}
        activeSubmenu={activeSubmenu}
        setActiveSubmenu={setActiveSubmenu}
        closeMenu={closeMenu}
        setExpanded={setExpanded}
        startCreateFolder={startCreateFolder}
        startRenameFolder={startRenameFolder}
      />
      <PostgresAdminMenuItems contextMenu={contextMenu} closeMenu={closeMenu} />
      <SchemaObjectMenuItems
        contextMenu={contextMenu}
        closeMenu={closeMenu}
        setExpanded={setExpanded}
      />
    </div>
  );
}
