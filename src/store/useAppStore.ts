/**
 * @module store/useAppStore
 *
 * Central Zustand application store for FerroLensDB.
 *
 * Composed from focused domain slices under `./slices/`:
 * - `connectionSlice`: Saved connections, folders, connect/disconnect lifecycle, and schema/table metadata cache
 * - `modalSlice`: Global modals, DDL creation targets, and connection error popups
 * - `tabSlice`: Open editor tabs, binary-tree split layouts, and tab/pane focus
 * - `scriptSlice`: SQL script bookmarks, open/save/save-as, and file imports
 * - `preferencesSlice`: Transaction mode, read-only toggles, status messages, zoom, and themes
 *
 * @example
 * ```tsx
 * const activeConnectionId = useAppStore((s) => s.activeConnectionId);
 * const connect = useAppStore((s) => s.connect);
 * ```
 */
import { create } from "zustand";
import { createConnectionSlice } from "./slices/connectionSlice";
import { createModalSlice } from "./slices/modalSlice";
import { createPreferencesSlice } from "./slices/preferencesSlice";
import { createScriptSlice } from "./slices/scriptSlice";
import { createTabSlice } from "./slices/tabSlice";
import { saveSessionToStorage } from "./storage";
import type { AppState } from "./types";

export {
  getBaseConnectionId,
  getScopedDatabaseName,
  makeDbConnectionId,
} from "./storage";
export type { AppState, ModalsState } from "./types";

export const useAppStore = create<AppState>()((...args) => ({
  ...createConnectionSlice(...args),
  ...createModalSlice(...args),
  ...createTabSlice(...args),
  ...createScriptSlice(...args),
  ...createPreferencesSlice(...args),
}));

let sessionSaveTimer: ReturnType<typeof setTimeout> | null = null;

function persistCurrentSession(state: AppState) {
  const mergedConnectedIds = Array.from(
    new Set([...state.connectedIds, ...state.pendingReconnectIds])
  );
  saveSessionToStorage({
    connectedIds: mergedConnectedIds,
    activeConnectionId: state.activeConnectionId,
    tabs: state.tabs,
    layout: state.layout,
    activePaneId: state.activePaneId,
  });
}

function isPureTabContentChange(prev: AppState, next: AppState): boolean {
  if (
    prev.connectedIds !== next.connectedIds ||
    prev.pendingReconnectIds !== next.pendingReconnectIds ||
    prev.activeConnectionId !== next.activeConnectionId ||
    prev.layout !== next.layout ||
    prev.activePaneId !== next.activePaneId ||
    prev.tabs.length !== next.tabs.length
  ) {
    return false;
  }
  for (let i = 0; i < next.tabs.length; i++) {
    const a = prev.tabs[i];
    const b = next.tabs[i];
    if (
      a.id !== b.id ||
      a.connectionId !== b.connectionId ||
      a.activeSchema !== b.activeSchema ||
      a.filePath !== b.filePath ||
      a.dirty !== b.dirty ||
      a.title !== b.title
    ) {
      return false;
    }
  }
  return true;
}

// Persist workspace session eagerly so force-closing preserves tabs and DB connections.
useAppStore.subscribe((next, prev) => {
  if (!next.sessionRestored) return;
  const changed =
    prev.sessionRestored !== next.sessionRestored ||
    prev.connectedIds !== next.connectedIds ||
    prev.pendingReconnectIds !== next.pendingReconnectIds ||
    prev.activeConnectionId !== next.activeConnectionId ||
    prev.tabs !== next.tabs ||
    prev.layout !== next.layout ||
    prev.activePaneId !== next.activePaneId;
  if (!changed) return;

  if (sessionSaveTimer) {
    clearTimeout(sessionSaveTimer);
    sessionSaveTimer = null;
  }

  if (prev.sessionRestored && isPureTabContentChange(prev, next)) {
    sessionSaveTimer = setTimeout(() => {
      sessionSaveTimer = null;
      const latest = useAppStore.getState();
      if (latest.sessionRestored) persistCurrentSession(latest);
    }, 200);
  } else {
    persistCurrentSession(next);
  }
});
