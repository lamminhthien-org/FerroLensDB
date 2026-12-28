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
