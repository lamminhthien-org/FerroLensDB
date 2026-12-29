import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionConfig, EditorTab, LayoutNode, SchemaMetadata } from "../types";
import {
  SESSION_STORAGE_KEY,
  loadSessionFromStorage,
  sanitizeLayoutForTabs,
  sanitizeTabForStorage,
  saveSessionToStorage,
} from "../store/storage";
import { createInitialLayout } from "../utils/layoutTree";

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    listConnections: vi.fn(),
    saveConnection: vi.fn(),
    deleteConnection: vi.fn(),
    connectDb: vi.fn(),
    disconnectDb: vi.fn(),
    switchDatabase: vi.fn(),
    getSchemaMetadata: vi.fn(),
    getTableMetadata: vi.fn(),
    setTransactionMode: vi.fn(),
    listScriptBookmarks: vi.fn(),
    saveScriptBookmark: vi.fn(),
    deleteScriptBookmark: vi.fn(),
    saveTmpScriptFile: vi.fn(),
    writeScriptFile: vi.fn(),
    readScriptFile: vi.fn(),
    revealInFileManager: vi.fn(),
  },
}));

vi.mock("../api/tauri", () => ({ api: apiMock }));

import { useAppStore } from "../store/useAppStore";

const pgConn: ConnectionConfig = {
  id: "conn-pg",
  name: "Local PG",
  folder: "Local",
  engine: "postgres",
  driverId: "postgres",
  host: "localhost",
  port: 5432,
  database: "appdb",
  username: "postgres",
  savePassword: true,
};

const sqliteConn: ConnectionConfig = {
  id: "conn-sq",
  name: "Local SQLite",
  folder: "",
  engine: "sqlite",
  driverId: "sqlite",
  database: "/tmp/test.db",
  savePassword: false,
};

const pgSchema: SchemaMetadata = {
  connectionId: "conn-pg",
  engine: "postgres",
  databaseName: "appdb",
  databases: ["appdb", "analytics"],
  tables: ["users"],
  views: [],
  sequences: [],
  indexes: [],
  triggers: [],
  dataTypes: [],
  extensions: [],
};

const analyticsSchema: SchemaMetadata = {
  ...pgSchema,
  connectionId: "conn-pg::analytics",
  databaseName: "analytics",
  tables: ["events"],
};

const sqliteSchema: SchemaMetadata = {
  connectionId: "conn-sq",
  engine: "sqlite",
  databaseName: "main",
  tables: ["notes"],
  views: [],
  sequences: [],
  indexes: [],
  triggers: [],
  dataTypes: [],
  extensions: [],
};

function resetStore() {
  localStorage.clear();
  vi.clearAllMocks();
  useAppStore.setState({
    connections: [],
    activeConnectionId: null,
    connectedIds: [],
    connectingIds: [],
    pendingReconnectIds: [],
    sessionRestored: false,
    connectionErrors: {},
    connectionErrorPopup: null,
    schemas: {},
    tableMetadataCache: {},
    tabs: [],
    layout: createInitialLayout(),
    activePaneId: "pane-main",
    statusMessage: null,
  });
}

describe("session storage helpers", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("strips transient query results and errors when sanitizing tabs", () => {
    const tab: EditorTab = {
      id: "sql:1",
      type: "sql",
      title: "Query 1",
      connectionId: "conn-pg::appdb",
      activeSchema: "public",
      sqlContent: "SELECT * FROM users;",
      dirty: true,
      sqlResult: {
        columns: [{ name: "id", dataType: "int4" }],
        rows: [[1]],
        rowCount: 1,
        durationMs: 4,
        sql: "SELECT * FROM users;",
      },
      sqlError: "syntax error",
      sqlScriptSummary: "1 statement",
      sqlExecutedSql: "SELECT * FROM users;",
    };

    const sanitized = sanitizeTabForStorage(tab);
    expect(sanitized.sqlContent).toBe("SELECT * FROM users;");
    expect(sanitized.activeSchema).toBe("public");
    expect(sanitized.dirty).toBe(true);
    expect("sqlResult" in sanitized).toBe(false);
    expect("sqlError" in sanitized).toBe(false);
    expect("sqlScriptSummary" in sanitized).toBe(false);
    expect("sqlExecutedSql" in sanitized).toBe(false);
  });

  it("removes stale tab IDs and collapses empty splits in layout", () => {
    const layout: LayoutNode = {
      type: "split",
      id: "split-1",
      direction: "horizontal",
      ratio: 0.5,
      first: {
        type: "leaf",
        id: "pane-left",
        tabIds: ["tab-keep"],
        activeTabId: "tab-keep",
      },
      second: {
        type: "leaf",
        id: "pane-right",
        tabIds: ["tab-stale"],
        activeTabId: "tab-stale",
      },
    };

    const sanitized = sanitizeLayoutForTabs(layout, new Set(["tab-keep"]));
    expect(sanitized).toEqual({
      type: "leaf",
      id: "pane-left",
      tabIds: ["tab-keep"],
      activeTabId: "tab-keep",
    });
  });

  it("falls back to initial layout on invalid persisted layout", () => {
    const sanitized = sanitizeLayoutForTabs(null, new Set());
    expect(sanitized.type).toBe("leaf");
    expect(sanitized.id).toBe("pane-main");
  });

  it("round-trips persisted session via localStorage", () => {
    const tab: EditorTab = {
      id: "table:conn-pg::appdb:users",
      type: "table",
      title: "users",
      connectionId: "conn-pg::appdb",
      tableName: "users",
      initialSubTab: "data",
    };

    saveSessionToStorage({
      connectedIds: ["conn-pg", "conn-pg::appdb"],
      activeConnectionId: "conn-pg::appdb",
      tabs: [tab],
      layout: {
        type: "leaf",
        id: "pane-main",
        tabIds: [tab.id],
        activeTabId: tab.id,
      },
      activePaneId: "pane-main",
    });

    const loaded = loadSessionFromStorage();
    expect(loaded).not.toBeNull();
    expect(loaded?.version).toBe(1);
    expect(loaded?.connectedIds).toEqual(["conn-pg", "conn-pg::appdb"]);
    expect(loaded?.activeConnectionId).toBe("conn-pg::appdb");
    expect(loaded?.tabs).toHaveLength(1);
    expect(loaded?.tabs[0].id).toBe(tab.id);
  });
});

describe("restoreSession and persistence", () => {
  beforeEach(() => {
    resetStore();
  });

  it("restores tabs, split layout, active connection, and reconnects base + secondary databases", async () => {
    apiMock.connectDb.mockImplementation(async (id: string) => {
      if (id === "conn-pg") return pgSchema;
      if (id === "conn-sq") return sqliteSchema;
      throw new Error(`Unknown connection ${id}`);
    });
    apiMock.switchDatabase.mockResolvedValue(analyticsSchema);

    const tabs: EditorTab[] = [
      {
        id: "table:conn-pg::analytics:events",
        type: "table",
        title: "events",
        connectionId: "conn-pg::analytics",
        tableName: "events",
      },
      {
        id: "sql:1",
        type: "sql",
        title: "Scratch.sql",
        connectionId: "conn-sq::main",
        sqlContent: "SELECT * FROM notes;",
        dirty: true,
      },
    ];

    saveSessionToStorage({
      connectedIds: [
        "conn-pg",
        "conn-pg::appdb",
        "conn-pg::analytics",
        "conn-sq",
        "conn-sq::main",
      ],
      activeConnectionId: "conn-pg::analytics",
      tabs,
      layout: {
        type: "split",
        id: "split-1",
        direction: "horizontal",
        ratio: 0.6,
        first: {
          type: "leaf",
          id: "pane-1",
          tabIds: [tabs[0].id],
          activeTabId: tabs[0].id,
        },
        second: {
          type: "leaf",
          id: "pane-2",
          tabIds: [tabs[1].id],
          activeTabId: tabs[1].id,
        },
      },
      activePaneId: "pane-2",
    });

    useAppStore.setState({ connections: [pgConn, sqliteConn] });
    await useAppStore.getState().restoreSession();

    const state = useAppStore.getState();
    expect(state.sessionRestored).toBe(true);
    expect(state.tabs.map((t) => t.id)).toEqual(tabs.map((t) => t.id));
    expect(state.layout.type).toBe("split");
    expect(state.activePaneId).toBe("pane-2");
    expect(state.activeConnectionId).toBe("conn-pg::analytics");
    expect(apiMock.connectDb).toHaveBeenCalledWith("conn-pg");
    expect(apiMock.connectDb).toHaveBeenCalledWith("conn-sq");
    expect(apiMock.switchDatabase).toHaveBeenCalledWith("conn-pg", "analytics");
    expect(state.connectedIds).toContain("conn-pg::analytics");
    expect(state.connectedIds).toContain("conn-sq::main");
    expect(state.pendingReconnectIds).toEqual([]);
  });

  it("drops tabs and connections referencing deleted connections", async () => {
    apiMock.connectDb.mockResolvedValue(sqliteSchema);

    saveSessionToStorage({
      connectedIds: ["conn-deleted", "conn-sq"],
      activeConnectionId: "conn-deleted",
      tabs: [
        {
          id: "table:conn-deleted:foo",
          type: "table",
          title: "foo",
          connectionId: "conn-deleted",
          tableName: "foo",
        },
        {
          id: "table:conn-sq::main:notes",
          type: "table",
          title: "notes",
          connectionId: "conn-sq::main",
          tableName: "notes",
        },
      ],
      layout: {
        type: "leaf",
        id: "pane-main",
        tabIds: ["table:conn-deleted:foo", "table:conn-sq::main:notes"],
        activeTabId: "table:conn-deleted:foo",
      },
      activePaneId: "pane-main",
    });

    useAppStore.setState({ connections: [sqliteConn], activeConnectionId: "conn-sq" });
    await useAppStore.getState().restoreSession();

    const state = useAppStore.getState();
    expect(state.tabs.map((t) => t.id)).toEqual(["table:conn-sq::main:notes"]);
    expect(apiMock.connectDb).toHaveBeenCalledTimes(1);
    expect(apiMock.connectDb).toHaveBeenCalledWith("conn-sq");
    expect(state.activeConnectionId).toBe("conn-sq");
  });

  it("records reconnect errors silently without opening the blocking error modal", async () => {
    apiMock.connectDb.mockRejectedValue(new Error("Connection refused"));

    saveSessionToStorage({
      connectedIds: ["conn-pg", "conn-pg::appdb"],
      activeConnectionId: "conn-pg::appdb",
      tabs: [
        {
          id: "table:conn-pg::appdb:users",
          type: "table",
          title: "users",
          connectionId: "conn-pg::appdb",
          tableName: "users",
        },
      ],
      layout: {
        type: "leaf",
        id: "pane-main",
        tabIds: ["table:conn-pg::appdb:users"],
        activeTabId: "table:conn-pg::appdb:users",
      },
      activePaneId: "pane-main",
    });

    useAppStore.setState({ connections: [pgConn] });
    await useAppStore.getState().restoreSession();

    const state = useAppStore.getState();
    expect(state.connectionErrors["conn-pg"]).toBe("Connection refused");
    expect(state.connectionErrorPopup).toBeNull();
    expect(state.connectedIds).toEqual([]);
    expect(state.pendingReconnectIds).toEqual([]);
    expect(state.tabs).toHaveLength(1);
  });

  it("is idempotent when called twice (StrictMode safe)", async () => {
    apiMock.connectDb.mockResolvedValue(pgSchema);
    saveSessionToStorage({
      connectedIds: ["conn-pg"],
      activeConnectionId: "conn-pg",
      tabs: [],
      layout: createInitialLayout(),
      activePaneId: "pane-main",
    });

    useAppStore.setState({ connections: [pgConn] });
    await useAppStore.getState().restoreSession();
    await useAppStore.getState().restoreSession();

    expect(apiMock.connectDb).toHaveBeenCalledTimes(1);
  });

  it("does not overwrite saved session before restoreSession runs, and persists immediately after", async () => {
    saveSessionToStorage({
      connectedIds: ["conn-pg"],
      activeConnectionId: "conn-pg",
      tabs: [
        {
          id: "sql:saved",
          type: "sql",
          title: "Saved.sql",
          connectionId: "conn-pg",
          sqlContent: "SELECT 42;",
        },
      ],
      layout: {
        type: "leaf",
        id: "pane-main",
        tabIds: ["sql:saved"],
        activeTabId: "sql:saved",
      },
      activePaneId: "pane-main",
    });

    // Updating state before restoreSession must NOT clobber localStorage
    useAppStore.setState({ tabs: [], connectedIds: [] });
    expect(loadSessionFromStorage()?.tabs.map((t) => t.id)).toEqual(["sql:saved"]);

    // After restoreSession, structural changes persist immediately
    apiMock.connectDb.mockResolvedValue(pgSchema);
    useAppStore.setState({ connections: [pgConn] });
    await useAppStore.getState().restoreSession();
    useAppStore.getState().openTableTab("conn-pg::appdb", "users");

    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    expect(raw).toBeTruthy();
    const persisted = loadSessionFromStorage();
    expect(persisted?.tabs.map((t) => t.id)).toContain("table:conn-pg::appdb:users");
    expect(persisted?.connectedIds).toContain("conn-pg::appdb");
  });
});
