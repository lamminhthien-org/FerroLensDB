/**
 * @module store/types
 *
 * Shared TypeScript interfaces for the Zustand application store slices.
 */
import type { StateCreator } from "zustand";
import type { ThemeDefinition } from "../themes/themeCatalog";
import type { FeatureFlags } from "./storage";
import type {
  ConnectionConfig,
  DropPosition,
  EditorTab,
  LayoutNode,
  SchemaMetadata,
  ScriptBookmark,
  SplitDirection,
  SubscriptionInfo,
  TableMetadata,
  TransactionMode,
} from "../types";

export interface ModalsState {
  newConnection: boolean;
  driverManager: boolean;
  transactionLog: boolean;
  globalSearch: boolean;
  themePicker: boolean;
  featureFlags: boolean;
  about: boolean;
}

export interface ConnectionSlice {
  connections: ConnectionConfig[];
  folders: string[];
  activeConnectionId: string | null;
  connectedIds: string[];
  connectingIds: string[];
  pendingReconnectIds: string[];
  sessionRestored: boolean;
  connectionErrors: Record<string, string>;
  schemas: Record<string, SchemaMetadata>;
  tableMetadataCache: Record<string, TableMetadata>;

  loadConnections: () => Promise<void>;
  restoreSession: () => Promise<void>;
  createFolder: (name: string) => boolean;
  renameFolder: (oldName: string, newName: string) => Promise<boolean>;
  deleteFolder: (name: string) => Promise<void>;
  moveConnectionToFolder: (connectionId: string, folder: string) => Promise<void>;
  setActiveConnectionId: (id: string | null) => void;
  connect: (connectionId: string, options?: { silent?: boolean }) => Promise<boolean>;
  disconnect: (connectionId: string) => Promise<void>;
  switchDatabase: (
    connectionId: string,
    database: string,
    options?: { silent?: boolean }
  ) => Promise<boolean>;
  deleteConnection: (connectionId: string) => Promise<void>;
  refreshSchema: (connectionId: string) => Promise<void>;
  loadTableMetadata: (
    connectionId: string,
    tableName: string,
    force?: boolean
  ) => Promise<TableMetadata | null>;
}

export interface ModalSlice {
  newConnectionDefaultFolder: string;
  editingConnection: ConnectionConfig | null;
  installExtensionsConnectionId: string | null;
  createRoleConnectionId: string | null;
  createTablespaceConnectionId: string | null;
  createEventTriggerConnectionId: string | null;
  createFunctionTarget: { connectionId: string; schema?: string | null } | null;
  createTriggerTarget: {
    connectionId: string;
    schema?: string | null;
    tableName?: string | null;
  } | null;
  createViewTarget: {
    connectionId: string;
    schema?: string | null;
    editingViewName?: string | null;
  } | null;
  createPublicationConnectionId: string | null;
  createSubscriptionTarget: {
    connectionId: string;
    editingSubscription?: SubscriptionInfo | null;
  } | null;
  connectionErrorPopup: {
    connectionId: string;
    connectionName: string;
    error: string;
  } | null;
  modals: ModalsState;

  openNewConnectionModal: (defaultFolder?: string) => void;
  openEditConnectionModal: (conn: ConnectionConfig) => void;
  openInstallExtensionsModal: (connectionId: string) => void;
  closeInstallExtensionsModal: () => void;
  openCreateRoleModal: (connectionId: string) => void;
  closeCreateRoleModal: () => void;
  openCreateTablespaceModal: (connectionId: string) => void;
  closeCreateTablespaceModal: () => void;
  openCreateEventTriggerModal: (connectionId: string) => void;
  closeCreateEventTriggerModal: () => void;
  openCreateFunctionModal: (connectionId: string, schema?: string | null) => void;
  closeCreateFunctionModal: () => void;
  openCreateTriggerModal: (
    connectionId: string,
    tableName?: string | null,
    schema?: string | null
  ) => void;
  closeCreateTriggerModal: () => void;
  openCreateViewModal: (
    connectionId: string,
    schema?: string | null,
    editingViewName?: string | null
  ) => void;
  closeCreateViewModal: () => void;
  openCreatePublicationModal: (connectionId: string) => void;
  closeCreatePublicationModal: () => void;
  openCreateSubscriptionModal: (
    connectionId: string,
    editingSubscription?: SubscriptionInfo | null
  ) => void;
  closeCreateSubscriptionModal: () => void;
  showConnectionErrorPopup: (
    connectionId: string,
    connectionName: string,
    error: string
  ) => void;
  dismissConnectionErrorPopup: () => void;
  setModal: (modal: keyof ModalsState, open: boolean) => void;
}

export interface TabSlice {
  tabs: EditorTab[];
  layout: LayoutNode;
  activePaneId: string;

  openTableTab: (
    connectionId: string,
    tableName: string,
    paneId?: string,
    options?: {
      subTab?: EditorTab["initialSubTab"];
      propSection?: EditorTab["initialPropSection"];
      highlightedIndexName?: string;
      highlightedTriggerName?: string;
    }
  ) => void;
  openSqlTab: (
    connectionId?: string,
    initialSql?: string,
    title?: string,
    paneId?: string,
    options?: {
      filePath?: string;
      isTempFile?: boolean;
    }
  ) => void;
  openExtensionsTab: (connectionId: string, paneId?: string) => void;
  /** Opens or focuses the database properties tab at the requested section. */
  openDatabaseTab: (
    connectionId: string,
    initialDbSection?: EditorTab["initialDbSection"],
    paneId?: string,
    options?: {
      highlightedTriggerName?: string;
      highlightedSubscriptionName?: string;
    }
  ) => void;
  openRoleTab: (
    connectionId: string,
    roleName: string,
    paneId?: string
  ) => void;
  openMonitoringTab: (connectionId?: string, paneId?: string) => void;
  closeTab: (tabId: string) => void;
  closeActiveModalOrTab: () => void;
  setActiveTab: (tabId: string, paneId?: string) => void;
  setActivePane: (paneId: string) => void;
  updateTab: (tabId: string, patch: Partial<EditorTab>) => void;
  setSqlTabContext: (
    tabId: string,
    connectionId: string,
    activeSchema?: string
  ) => void;
  dropTabOnPane: (
    tabId: string,
    targetPaneId: string,
    position: DropPosition,
    insertIndex?: number
  ) => void;
  splitPane: (direction: SplitDirection, paneId?: string) => void;
  resizeSplit: (splitId: string, ratio: number) => void;
  collapseSplits: () => void;
}

export interface ScriptSlice {
  scriptBookmarks: ScriptBookmark[];

  loadScriptBookmarks: () => Promise<void>;
  openSqlFileFromDisk: (connectionId?: string, paneId?: string) => Promise<void>;
  openBookmarkedScript: (
    bookmark: ScriptBookmark,
    paneId?: string
  ) => Promise<void>;
  saveSqlTab: (tabId: string, content?: string) => Promise<string | null>;
  saveSqlTabAs: (tabId: string, content?: string) => Promise<string | null>;
  saveBookmarkedScriptAs: (bookmark: ScriptBookmark) => Promise<string | null>;
  revealScriptInFinder: (bookmark: ScriptBookmark) => Promise<void>;
  importScriptFilesToBookmark: (
    connectionId: string,
    databaseName?: string
  ) => Promise<ScriptBookmark[]>;
  bookmarkSqlScript: (params: {
    tabId?: string;
    name: string;
    filePath?: string;
    content?: string;
    connectionId: string;
    databaseName: string;
  }) => Promise<ScriptBookmark | null>;
  removeScriptBookmark: (bookmarkId: string) => Promise<void>;
}

export interface PreferencesSlice {
  transactionModes: Record<string, TransactionMode>;
  readOnlyMap: Record<string, boolean>;
  statusMessage: string | null;
  zoomLevel: number;
  themeId: string;
  customThemes: ThemeDefinition[];
  featureFlags: FeatureFlags;

  setTransactionMode: (
    connectionId: string,
    mode: TransactionMode
  ) => Promise<void>;
  toggleReadOnly: (connectionId: string) => void;
  setStatusMessage: (msg: string | null) => void;
  setZoomLevel: (level: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
  setTheme: (themeId: string) => void;
  addCustomTheme: (theme: ThemeDefinition) => void;
  removeCustomTheme: (themeId: string) => void;
  setFeatureFlag: (flag: keyof FeatureFlags, enabled: boolean) => void;
}

export type AppState = ConnectionSlice &
  ModalSlice &
  TabSlice &
  ScriptSlice &
  PreferencesSlice;

export type AppSliceCreator<T> = StateCreator<AppState, [], [], T>;
