/**
 * @module store/slices/tabSlice
 *
 * Manages open editor tabs, the binary-tree split pane layout, active pane/tab
 * focus, and drag-and-drop tab movement between panes.
 */
import { api } from "../../api/tauri";
import type { EditorTab } from "../../types";
import {
  addTabToPane,
  collapseAllSplits,
  createInitialLayout,
  findLeaf,
  findLeafContainingTab,
  getFirstLeaf,
  isSplitLayout,
  moveTabBetweenPanes,
  removeTabFromLayout,
  resizeSplitNode,
  splitPaneEmpty,
  splitPaneWithTab,
  updateLeaf,
} from "../../utils/layoutTree";
import { buildDefaultScriptFileName, getBaseFileName } from "../../utils/scriptFiles";
import { getBaseConnectionId, getScopedDatabaseName } from "../storage";
import type { AppSliceCreator, AppState, ModalsState, TabSlice } from "../types";

let sqlCounter = 1;

/**
 * Shared helper for opening or focusing singleton tabs (table, extensions,
 * database, role) without duplicating leaf lookup and pane-activation logic.
 */
function openOrFocusTab(
  s: AppState,
  id: string,
  connectionId: string,
  paneId: string | undefined,
  buildTab: () => EditorTab,
  patchExisting?: (tab: EditorTab) => EditorTab
): Partial<AppState> {
  const existing = s.tabs.find((t) => t.id === id);
  const updatedTabs =
    existing && patchExisting
      ? s.tabs.map((t) => (t.id === id ? patchExisting(t) : t))
      : s.tabs;
  if (existing) {
    const existingLeaf = findLeafContainingTab(s.layout, id);
    if (existingLeaf) {
      return {
        tabs: updatedTabs,
        layout: updateLeaf(s.layout, existingLeaf.id, (leaf) => ({
          ...leaf,
          activeTabId: id,
        })),
        activePaneId: existingLeaf.id,
        activeConnectionId: connectionId,
      };
    }
  }
  const targetPaneId =
    (paneId && findLeaf(s.layout, paneId)?.id) ??
    findLeaf(s.layout, s.activePaneId)?.id ??
    getFirstLeaf(s.layout).id;
  return {
    tabs: existing ? updatedTabs : [...s.tabs, buildTab()],
    layout: addTabToPane(s.layout, targetPaneId, id),
    activePaneId: targetPaneId,
    activeConnectionId: connectionId,
  };
}

export const createTabSlice: AppSliceCreator<TabSlice> = (set, get) => ({
  tabs: [],
  layout: createInitialLayout(),
  activePaneId: "pane-main",

  /** Opens or focuses a table viewer tab, optionally jumping to a specific sub-tab or highlighted object. */
  openTableTab: (connectionId, tableName, paneId, options) => {
    const id = `table:${connectionId}:${tableName}`;
    set((s) =>
      openOrFocusTab(
        s,
        id,
        connectionId,
        paneId,
        () => ({
          id,
          type: "table",
          title: tableName,
          connectionId,
          tableName,
          initialSubTab: options?.subTab,
          initialPropSection: options?.propSection,
          highlightedIndexName: options?.highlightedIndexName,
          highlightedTriggerName: options?.highlightedTriggerName,
          navNonce: options ? 1 : 0,
        }),
        options
          ? (t) => ({
              ...t,
              initialSubTab: options.subTab ?? t.initialSubTab,
              initialPropSection: options.propSection ?? t.initialPropSection,
              highlightedIndexName: options.highlightedIndexName,
              highlightedTriggerName: options.highlightedTriggerName,
              navNonce: (t.navNonce ?? 0) + 1,
            })
          : undefined
      )
    );
  },

  /** Opens a new SQL editor tab (or focuses an existing one if `options.filePath` is already open). */
  openSqlTab: (connectionId, initialSql = "", title, paneId, options) => {
    const state = get();
    const connId =
      connectionId ??
      state.activeConnectionId ??
      state.connectedIds[0] ??
      state.connections[0]?.id;
    if (!connId) {
      set({ statusMessage: "Create or select a connection first" });
      return;
    }

    // If opening a specific file path that is already open in a tab, focus it
    if (options?.filePath) {
      const existing = state.tabs.find(
        (t) => t.type === "sql" && t.filePath === options.filePath
      );
      if (existing) {
        state.setActiveTab(existing.id);
        return;
      }
    }

    const baseConnId = getBaseConnectionId(connId);
    const baseConn = state.connections.find((c) => c.id === baseConnId);
    const meta = state.schemas[connId] ?? state.schemas[baseConnId];
    const dbName =
      getScopedDatabaseName(connId) ??
      meta?.databaseName ??
      baseConn?.database ??
      "db";
    const hostName =
      baseConn?.host ||
      (baseConn?.engine === "sqlite" ? "sqlite" : baseConn?.name || "local");

    const id = `sql:${Date.now()}:${sqlCounter++}`;
    const isTempFile =
      options?.isTempFile !== undefined
        ? options.isTempFile
        : !options?.filePath;
    const tabTitle =
      title ??
      (options?.filePath
        ? getBaseFileName(options.filePath)
        : buildDefaultScriptFileName({ host: hostName, databaseName: dbName }));
    const defaultSchema =
      meta?.schemas && meta.schemas.length > 0
        ? meta.schemas.find((sc) => sc.name === "public")?.name ??
          meta.schemas[0].name
        : undefined;

    set((s) => {
      const targetPaneId =
        (paneId && findLeaf(s.layout, paneId)?.id) ??
        findLeaf(s.layout, s.activePaneId)?.id ??
        getFirstLeaf(s.layout).id;
      const newTab: EditorTab = {
        id,
        type: "sql",
        title: tabTitle,
        connectionId: connId,
        activeSchema: defaultSchema,
        sqlContent: initialSql,
        filePath: options?.filePath,
        isTempFile,
        dirty: false,
      };
      return {
        tabs: [...s.tabs, newTab],
        layout: addTabToPane(s.layout, targetPaneId, id),
        activePaneId: targetPaneId,
        activeConnectionId: connId,
      };
    });

    // Auto-save new scripts to a tmp file by default
    if (!options?.filePath && typeof api.saveTmpScriptFile === "function") {
      void api
        .saveTmpScriptFile(tabTitle, initialSql)
        .then((tmpPath) => {
          if (!tmpPath) return;
          set((s) => ({
            tabs: s.tabs.map((t) =>
              t.id === id && !t.filePath
                ? { ...t, filePath: tmpPath, isTempFile: true }
                : t
            ),
          }));
        })
        .catch(() => {
          // Ignore tmp file creation failure in non-Tauri / test environments
        });
    }
  },

  /** Opens or focuses the extensions manager tab for the given connection. */
  openExtensionsTab: (connectionId, paneId) => {
    const id = `extensions:${connectionId}`;
    const conn = get().connections.find((c) => c.id === getBaseConnectionId(connectionId));
    set((s) =>
      openOrFocusTab(s, id, connectionId, paneId, () => ({
        id,
        type: "extensions",
        title: `Extensions (${conn?.name ?? connectionId})`,
        connectionId,
      }))
    );
  },

  /** Opens or focuses the live database monitoring tab for the active or given connection. */
  openMonitoringTab: (connectionId, paneId) => {
    const state = get();
    const connId =
      connectionId ??
      state.activeConnectionId ??
      state.connectedIds[0] ??
      state.connections[0]?.id;
    if (!connId) {
      set({ statusMessage: "Connect to a database first to open Monitoring" });
      return;
    }
    const baseId = getBaseConnectionId(connId);
    const conn = state.connections.find((c) => c.id === baseId);
    const dbName =
      getScopedDatabaseName(connId) ??
      state.schemas[connId]?.databaseName ??
      conn?.name ??
      connId;
    const id = `monitoring:${connId}`;
    set((s) =>
      openOrFocusTab(s, id, connId, paneId, () => ({
        id,
        type: "monitoring",
        title: `Monitor (${dbName})`,
        connectionId: connId,
      }))
    );
  },

  /** Opens or focuses the database properties tab at the requested section. */
  openDatabaseTab: (
    connectionId,
    initialDbSection = "extensions",
    paneId,
    options
  ) => {
    const id = `database:${connectionId}`;
    const conn = get().connections.find((c) => c.id === getBaseConnectionId(connectionId));
    const dbName =
      get().schemas[connectionId]?.databaseName ?? conn?.database ?? connectionId;
    set((s) =>
      openOrFocusTab(
        s,
        id,
        connectionId,
        paneId,
        () => ({
          id,
          type: "database",
          title: dbName,
          connectionId,
          initialDbSection,
          highlightedTriggerName: options?.highlightedTriggerName,
          highlightedSubscriptionName: options?.highlightedSubscriptionName,
          navNonce: 1,
        }),
        (t) => ({
          ...t,
          initialDbSection,
          highlightedTriggerName: options?.highlightedTriggerName,
          highlightedSubscriptionName: options?.highlightedSubscriptionName,
          navNonce: (t.navNonce ?? 0) + 1,
        })
      )
    );
  },

  /** Opens or focuses a PostgreSQL role inspector tab. */
  openRoleTab: (connectionId, roleName, paneId) => {
    const id = `role:${connectionId}:${roleName}`;
    set((s) =>
      openOrFocusTab(s, id, connectionId, paneId, () => ({
        id,
        type: "role",
        title: roleName,
        connectionId,
        roleName,
      }))
    );
  },

  /** Closes an editor tab and removes it from the split layout tree. */
  closeTab: (tabId) => {
    set((s) => {
      const closing = s.tabs.find((t) => t.id === tabId);
      if (!closing) return s;
      const nextTabs = s.tabs.filter((t) => t.id !== tabId);
      const nextLayout = removeTabFromLayout(s.layout, tabId, true);
      const nextActivePaneId =
        findLeaf(nextLayout, s.activePaneId)?.id ?? getFirstLeaf(nextLayout).id;
      return {
        tabs: nextTabs,
        layout: nextLayout,
        activePaneId: nextActivePaneId,
      };
    });
  },

  /** Closes the topmost open modal/popup, or the active editor tab if no modal is open. */
  closeActiveModalOrTab: () => {
    const state = get();
    if (state.connectionErrorPopup) {
      state.dismissConnectionErrorPopup();
      return;
    }
    if (state.createSubscriptionTarget) {
      state.closeCreateSubscriptionModal();
      return;
    }
    if (state.createPublicationConnectionId) {
      state.closeCreatePublicationModal();
      return;
    }
    if (state.createViewTarget) {
      state.closeCreateViewModal();
      return;
    }
    if (state.createTriggerTarget) {
      state.closeCreateTriggerModal();
      return;
    }
    if (state.createFunctionTarget) {
      state.closeCreateFunctionModal();
      return;
    }
    if (state.createEventTriggerConnectionId) {
      state.closeCreateEventTriggerModal();
      return;
    }
    if (state.createTablespaceConnectionId) {
      state.closeCreateTablespaceModal();
      return;
    }
    if (state.createRoleConnectionId) {
      state.closeCreateRoleModal();
      return;
    }
    if (state.installExtensionsConnectionId) {
      state.closeInstallExtensionsModal();
      return;
    }
    const modalOrder: (keyof ModalsState)[] = [
      "about",
      "themePicker",
      "globalSearch",
      "transactionLog",
      "driverManager",
      "newConnection",
    ];
    for (const modalKey of modalOrder) {
      if (state.modals[modalKey]) {
        state.setModal(modalKey, false);
        return;
      }
    }
    const activeLeaf =
      findLeaf(state.layout, state.activePaneId) ?? getFirstLeaf(state.layout);
    if (activeLeaf.activeTabId) {
      state.closeTab(activeLeaf.activeTabId);
    }
  },

  /** Focuses a tab within its pane (or a specified pane) and updates the active connection. */
  setActiveTab: (tabId, paneId) => {
    set((s) => {
      const tab = s.tabs.find((t) => t.id === tabId);
      if (!tab) return s;
      const leaf =
        (paneId && findLeaf(s.layout, paneId)) ??
        findLeafContainingTab(s.layout, tabId);
      if (!leaf) return s;
      return {
        activeConnectionId: tab.connectionId,
        activePaneId: leaf.id,
        layout: updateLeaf(s.layout, leaf.id, (l) => ({
          ...l,
          activeTabId: tabId,
        })),
      };
    });
  },

  /** Marks a layout pane as active and syncs `activeConnectionId` to its active tab. */
  setActivePane: (paneId) => {
    set((s) => {
      const leaf = findLeaf(s.layout, paneId);
      if (!leaf) return s;
      const activeTab = s.tabs.find((t) => t.id === leaf.activeTabId);
      return {
        activePaneId: paneId,
        ...(activeTab ? { activeConnectionId: activeTab.connectionId } : {}),
      };
    });
  },

  /** Patches fields on an open editor tab by ID. */
  updateTab: (tabId, patch) => {
    set((s) => ({
      tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, ...patch } : t)),
    }));
  },

  /** Updates a SQL tab's target connection and active schema, syncing `activeConnectionId`. */
  setSqlTabContext: (tabId, connectionId, activeSchema) => {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === tabId
          ? {
              ...t,
              connectionId,
              activeSchema,
            }
          : t
      ),
      activeConnectionId: connectionId,
    }));
  },

  /** Moves a tab into the center of a target pane or splits the target pane in the drop direction. */
  dropTabOnPane: (tabId, targetPaneId, position, insertIndex) => {
    set((s) => {
      const tab = s.tabs.find((t) => t.id === tabId);
      if (!tab) return s;
      if (position === "center") {
        const nextLayout = moveTabBetweenPanes(
          s.layout,
          tabId,
          targetPaneId,
          insertIndex
        );
        const targetLeaf =
          findLeaf(nextLayout, targetPaneId) ??
          findLeafContainingTab(nextLayout, tabId) ??
          getFirstLeaf(nextLayout);
        return {
          layout: nextLayout,
          activePaneId: targetLeaf.id,
          activeConnectionId: tab.connectionId,
        };
      } else {
        const { layout: nextLayout, newPaneId } = splitPaneWithTab(
          s.layout,
          targetPaneId,
          tabId,
          position
        );
        const resolvedPaneId =
          findLeaf(nextLayout, newPaneId)?.id ??
          findLeafContainingTab(nextLayout, tabId)?.id ??
          getFirstLeaf(nextLayout).id;
        return {
          layout: nextLayout,
          activePaneId: resolvedPaneId,
          activeConnectionId: tab.connectionId,
        };
      }
    });
  },

  /** Splits the target (or active) pane in the given direction with a new empty pane. */
  splitPane: (direction, paneId) => {
    set((s) => {
      const targetId = paneId ?? s.activePaneId;
      const { layout: nextLayout, newPaneId } = splitPaneEmpty(
        s.layout,
        targetId,
        direction
      );
      return {
        layout: nextLayout,
        activePaneId: newPaneId,
      };
    });
  },

  /** Updates the size ratio of a split node in the layout tree. */
  resizeSplit: (splitId, ratio) => {
    set((s) => ({
      layout: resizeSplitNode(s.layout, splitId, ratio),
    }));
  },

  /** Collapses all split panes into a single pane while preserving the active tab. */
  collapseSplits: () => {
    set((s) => {
      if (!isSplitLayout(s.layout)) return s;
      const activeLeaf = findLeaf(s.layout, s.activePaneId);
      const nextLayout = collapseAllSplits(
        s.layout,
        activeLeaf?.activeTabId ?? null
      );
      return {
        layout: nextLayout,
        activePaneId: nextLayout.id,
      };
    });
  },
});
