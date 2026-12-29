import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TopToolbar } from "../components/layout/TopToolbar";
import { MonitoringTab } from "../components/editors/MonitoringTab";
import { useAppStore } from "../store/useAppStore";
import { api } from "../api/tauri";
import type { ConnectionConfig, DatabaseMonitoringSnapshot, EditorTab } from "../types";

vi.mock("../api/tauri", () => ({
  api: {
    getMonitoringSnapshot: vi.fn(),
    cancelSessionQuery: vi.fn(),
    commitTransaction: vi.fn(),
    rollbackTransaction: vi.fn(),
    setTransactionMode: vi.fn(),
    saveTmpScriptFile: vi.fn().mockResolvedValue("/tmp/mock.sql"),
  },
}));

const pgConn: ConnectionConfig = {
  id: "conn-pg",
  name: "Prod Postgres",
  folder: "Online",
  engine: "postgres",
  driverId: "postgres",
  host: "localhost",
  port: 5432,
  database: "analytics",
  username: "postgres",
  savePassword: true,
};

const sampleSnapshot: DatabaseMonitoringSnapshot = {
  engine: "postgres",
  databaseName: "analytics",
  serverVersion: "PostgreSQL 16.2",
  uptimeSeconds: 7265,
  capturedAt: "2026-12-29T09:30:00Z",
  connectionsActive: 4,
  connectionsIdle: 8,
  connectionsTotal: 12,
  connectionsMax: 100,
  transactionsCommitted: 1500,
  transactionsRolledBack: 3,
  queriesTotal: null,
  cacheHitRatio: 99.42,
  memoryUsedBytes: 134217728,
  memoryLabel: "Shared Buffers",
  databaseSizeBytes: 52428800,
  blockedQueries: 1,
  cpuPercent: null,
  canCancelQuery: true,
  activeSessions: [
    {
      pid: "4210",
      user: "postgres",
      database: "analytics",
      state: "active",
      durationMs: 2450,
      waitEvent: "Lock:relation",
      clientAddr: "127.0.0.1",
      query: "SELECT * FROM orders WHERE status = 'pending'",
      blockedBy: "4101",
    },
    {
      pid: "4211",
      user: "reader",
      database: "analytics",
      state: "idle",
      durationMs: 120,
      waitEvent: null,
      clientAddr: "127.0.0.1",
      query: "SELECT 1",
      blockedBy: null,
    },
  ],
  extraMetrics: [
    { label: "shared_buffers", value: "128MB", category: "Memory" },
    { label: "Deadlocks", value: "0", category: "Locks" },
  ],
  notes: ["Host OS CPU% is not exposed by PostgreSQL over SQL by default."],
};

describe("Database Monitoring feature", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({
      connections: [pgConn],
      activeConnectionId: "conn-pg",
      connectedIds: ["conn-pg"],
      connectingIds: [],
      schemas: {},
      tabs: [],
      layout: { type: "leaf", id: "pane-main", tabIds: [], activeTabId: null },
      activePaneId: "pane-main",
      featureFlags: { excelPivot: false, databaseMonitoring: false },
      statusMessage: null,
    });
  });

  it("shows the Monitoring button in TopToolbar only when databaseMonitoring flag is enabled and opens a monitoring tab", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<TopToolbar />);

    expect(
      screen.queryByRole("button", { name: "Database Monitoring" })
    ).not.toBeInTheDocument();

    useAppStore.getState().setFeatureFlag("databaseMonitoring", true);
    rerender(<TopToolbar />);

    const btn = screen.getByRole("button", { name: "Database Monitoring" });
    expect(btn).toBeInTheDocument();

    await user.click(btn);
    const tabs = useAppStore.getState().tabs;
    expect(tabs).toHaveLength(1);
    expect(tabs[0].type).toBe("monitoring");
    expect(tabs[0].connectionId).toBe("conn-pg");
  });

  it("renders live monitoring KPIs, sessions, and supports canceling a query", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getMonitoringSnapshot).mockResolvedValue(sampleSnapshot);
    vi.mocked(api.cancelSessionQuery).mockResolvedValue(
      "Canceled PostgreSQL backend PID 4210"
    );

    const tab: EditorTab = {
      id: "monitoring:conn-pg",
      type: "monitoring",
      title: "Monitor (analytics)",
      connectionId: "conn-pg",
    };

    render(<MonitoringTab tab={tab} />);

    await waitFor(() => {
      expect(screen.getByText("128.0 MB")).toBeInTheDocument();
    });

    expect(screen.getByText(/Cache Hit: 99\.42%/)).toBeInTheDocument();
    expect(screen.getByText("50.0 MB")).toBeInTheDocument();
    expect(screen.getByText("Blocked Queries: 1")).toBeInTheDocument();
    expect(screen.getByText("4210")).toBeInTheDocument();
    expect(screen.getByText("Blocked by 4101")).toBeInTheDocument();

    // Hide idle sessions
    await user.click(screen.getByLabelText("Hide idle"));
    expect(screen.queryByText("4211")).not.toBeInTheDocument();
    expect(screen.getByText("4210")).toBeInTheDocument();

    // Cancel running query
    const cancelBtn = screen.getByTitle("Cancel running query");
    await user.click(cancelBtn);
    await waitFor(() => {
      expect(api.cancelSessionQuery).toHaveBeenCalledWith("conn-pg", "4210", false);
    });
  });
});
