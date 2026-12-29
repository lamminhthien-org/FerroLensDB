/**
 * @module store/storage
 *
 * `localStorage` persistence helpers and database-scoped connection ID utilities
 * shared across Zustand store slices.
 */
import type { ThemeDefinition } from "../themes/themeCatalog";
import type { EditorTab, LayoutNode } from "../types";
import {
  collectAllTabIds,
  createInitialLayout,
  findLeaf,
  getFirstLeaf,
  removeTabFromLayout,
} from "../utils/layoutTree";

export const ZOOM_STORAGE_KEY = "db-client-zoom";
export const THEME_STORAGE_KEY = "ferrolensdb-theme";
export const CUSTOM_THEMES_STORAGE_KEY = "ferrolensdb-custom-themes";
export const FOLDERS_STORAGE_KEY = "ferrolensdb-connection-folders";
export const FEATURE_FLAGS_STORAGE_KEY = "ferrolensdb-feature-flags";
export const SESSION_STORAGE_KEY = "ferrolensdb-session-v1";
export const MIN_ZOOM = 0.7;
export const MAX_ZOOM = 2.0;
export const ZOOM_STEP = 0.1;

export interface PersistedSession {
  version: 1;
  connectedIds: string[];
  activeConnectionId: string | null;
  tabs: EditorTab[];
  layout: LayoutNode;
  activePaneId: string;
}

/** Strips large/transient query results and errors from a tab before persisting. */
export function sanitizeTabForStorage(tab: EditorTab): EditorTab {
  const {
    sqlResult: _sqlResult,
    sqlError: _sqlError,
    sqlScriptSummary: _sqlScriptSummary,
    sqlExecutedSql: _sqlExecutedSql,
    ...rest
  } = tab;
  return rest;
}

/** Validates a persisted layout tree against surviving tab IDs, removing stale entries. */
export function sanitizeLayoutForTabs(
  layout: unknown,
  validTabIds: Set<string>
): LayoutNode {
  if (
    !layout ||
    typeof layout !== "object" ||
    !("type" in layout) ||
    (layout.type !== "leaf" && layout.type !== "split")
  ) {
    return createInitialLayout();
  }
  let sanitized = layout as LayoutNode;
  const allIds = collectAllTabIds(sanitized);
  for (const id of allIds) {
    if (!validTabIds.has(id)) {
      sanitized = removeTabFromLayout(sanitized, id, true);
    }
  }
  // Ensure any valid tab missing from the tree isn't orphaned
  const presentIds = new Set(collectAllTabIds(sanitized));
  const firstLeaf = getFirstLeaf(sanitized);
  const missingIds = Array.from(validTabIds).filter((id) => !presentIds.has(id));
  if (missingIds.length > 0 && sanitized.type === "leaf") {
    return {
      ...sanitized,
      tabIds: [...sanitized.tabIds, ...missingIds],
      activeTabId: sanitized.activeTabId ?? missingIds[0] ?? null,
    };
  }
  if (missingIds.length > 0 && findLeaf(sanitized, firstLeaf.id)) {
    const appendMissing = (node: LayoutNode): LayoutNode => {
      if (node.type === "leaf") {
        if (node.id !== firstLeaf.id) return node;
        return {
          ...node,
          tabIds: [...node.tabIds, ...missingIds],
          activeTabId: node.activeTabId ?? missingIds[0] ?? null,
        };
      }
      return {
        ...node,
        first: appendMissing(node.first),
        second: appendMissing(node.second),
      };
    };
    sanitized = appendMissing(sanitized);
  }
  return sanitized;
}

/** Loads the persisted workspace session from `localStorage`, or returns `null`. */
export function loadSessionFromStorage(): PersistedSession | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const tabs = Array.isArray(parsed.tabs)
      ? (parsed.tabs as EditorTab[]).filter(
          (t) =>
            t &&
            typeof t === "object" &&
            typeof t.id === "string" &&
            typeof t.type === "string" &&
            typeof t.connectionId === "string"
        )
      : [];
    const connectedIds: string[] = Array.isArray(parsed.connectedIds)
      ? Array.from(
          new Set<string>(
            parsed.connectedIds.filter(
              (id: unknown): id is string => typeof id === "string" && Boolean(id)
            )
          )
        )
      : [];
    const activeConnectionId =
      typeof parsed.activeConnectionId === "string"
        ? parsed.activeConnectionId
        : null;
    const activePaneId =
      typeof parsed.activePaneId === "string" ? parsed.activePaneId : "pane-main";
    const layout =
      parsed.layout && typeof parsed.layout === "object"
        ? (parsed.layout as LayoutNode)
        : createInitialLayout();
    return {
      version: 1,
      connectedIds,
      activeConnectionId,
      tabs,
      layout,
      activePaneId,
    };
  } catch {
    return null;
  }
}

/** Persists the current workspace session to `localStorage`. */
export function saveSessionToStorage(session: Omit<PersistedSession, "version">) {
  try {
    const payload: PersistedSession = {
      version: 1,
      connectedIds: session.connectedIds,
      activeConnectionId: session.activeConnectionId,
      tabs: session.tabs.map(sanitizeTabForStorage),
      layout: session.layout,
      activePaneId: session.activePaneId,
    };
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota/access errors
  }
}

export interface FeatureFlags {
  excelPivot: boolean;
  databaseMonitoring: boolean;
}

export const DEFAULT_FEATURE_FLAGS: FeatureFlags = {
  excelPivot: false,
  databaseMonitoring: false,
};

/** Loads persisted feature flags from `localStorage`, defaulting to `DEFAULT_FEATURE_FLAGS`. */
export function loadInitialFeatureFlags(): FeatureFlags {
  try {
    const raw = localStorage.getItem(FEATURE_FLAGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        return {
          ...DEFAULT_FEATURE_FLAGS,
          excelPivot: Boolean(parsed.excelPivot),
          databaseMonitoring: Boolean(parsed.databaseMonitoring),
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_FEATURE_FLAGS };
}

/** Loads saved connection folder names from `localStorage`. */
export function loadInitialFolders(): string[] {
  try {
    const raw = localStorage.getItem(FOLDERS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return Array.from(
          new Set(
            parsed
              .filter((f): f is string => typeof f === "string")
              .map((f) => f.trim())
              .filter(Boolean)
          )
        );
      }
    }
  } catch {
    // ignore storage errors
  }
  return [];
}

/** Persists the list of connection folder names to `localStorage`. */
export function saveFoldersToStorage(folders: string[]) {
  try {
    localStorage.setItem(FOLDERS_STORAGE_KEY, JSON.stringify(folders));
  } catch {
    // ignore storage errors
  }
}

/** Loads the persisted theme ID from `localStorage`, defaulting to `"ferrolensdb-dark"`. */
export function loadInitialTheme(): string {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) || "ferrolensdb-dark";
  } catch {
    return "ferrolensdb-dark";
  }
}

/** Loads imported custom theme definitions from `localStorage`. */
export function loadCustomThemes(): ThemeDefinition[] {
  try {
    const raw = localStorage.getItem(CUSTOM_THEMES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as ThemeDefinition[];
    }
  } catch {
    // ignore storage errors
  }
  return [];
}

/** Clamps a zoom factor to `[MIN_ZOOM, MAX_ZOOM]` rounded to two decimal places. */
export function clampZoom(level: number): number {
  return Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, level)) * 100) / 100;
}

/** Loads the persisted zoom level from `localStorage`, defaulting to `1`. */
export function loadInitialZoom(): number {
  try {
    const raw = localStorage.getItem(ZOOM_STORAGE_KEY);
    if (raw) {
      const parsed = Number(raw);
      if (!Number.isNaN(parsed)) return clampZoom(parsed);
    }
  } catch {
    // ignore storage errors
  }
  return 1;
}

/** Builds a database-scoped connection ID in the form `"<connectionId>::<database>"`. */
export const makeDbConnectionId = (connectionId: string, database: string) =>
  `${connectionId}::${database}`;

/** Extracts the base connection ID by stripping any `"::<database>"` suffix. */
export const getBaseConnectionId = (connectionId: string) => {
  const idx = connectionId.indexOf("::");
  return idx === -1 ? connectionId : connectionId.slice(0, idx);
};

/** Extracts the database name from a scoped connection ID, or returns `null` if unscoped. */
export const getScopedDatabaseName = (connectionId: string): string | null => {
  const idx = connectionId.indexOf("::");
  return idx === -1 ? null : connectionId.slice(idx + 2) || null;
};
