import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  RefreshCw,
  Pause,
  Play,
  Trash2,
  Database,
  Cpu,
  HardDrive,
  Users,
  Zap,
  ShieldAlert,
  XCircle,
  Ban,
  Info,
  Clock,
  Plug,
  Search,
} from "lucide-react";
import { api } from "../../api/tauri";
import {
  useAppStore,
  getBaseConnectionId,
} from "../../store/useAppStore";
import type {
  ActiveSessionInfo,
  DatabaseMonitoringSnapshot,
  EditorTab,
} from "../../types";

interface MetricSample {
  ts: number;
  connectionsActive: number;
  connectionsTotal: number;
  ratePerSec: number | null;
  cacheHitRatio: number | null;
}

const MAX_SAMPLES = 30;

function formatBytes(bytes?: number | null): string {
  if (bytes == null || Number.isNaN(bytes)) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatUptime(seconds?: number | null): string {
  if (seconds == null || seconds < 0) return "—";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${seconds % 60}s`;
}

function formatDurationMs(ms?: number | null): string {
  if (ms == null) return "—";
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.floor((ms % 60_000) / 1000);
  return `${mins}m ${secs}s`;
}

function formatNumber(n?: number | null): string {
  if (n == null) return "—";
  return n.toLocaleString();
}

function SparklineChart({
  title,
  values,
  secondaryValues,
  unit,
  color,
  secondaryColor,
  legend,
  maxHint,
}: {
  title: string;
  values: (number | null)[];
  secondaryValues?: (number | null)[];
  unit?: string;
  color: string;
  secondaryColor?: string;
  legend?: string;
  maxHint?: number;
}) {
  const width = 320;
  const height = 78;
  const pad = 6;

  const numericPrimary = values.filter((v): v is number => v != null);
  const numericSecondary = (secondaryValues ?? []).filter(
    (v): v is number => v != null
  );
  const allNums = [...numericPrimary, ...numericSecondary];
  const latest = numericPrimary.length
    ? numericPrimary[numericPrimary.length - 1]
    : null;
  const maxVal = Math.max(maxHint ?? 1, ...allNums, 1);

  const buildPath = (series: (number | null)[]) => {
    const pts: string[] = [];
    const count = Math.max(series.length - 1, 1);
    series.forEach((v, idx) => {
      if (v == null) return;
      const x = pad + (idx / count) * (width - pad * 2);
      const y = height - pad - (Math.min(v, maxVal) / maxVal) * (height - pad * 2);
      pts.push(`${pts.length === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`);
    });
    return pts.join(" ");
  };

  const primaryPath = buildPath(values);
  const secondaryPath = secondaryValues ? buildPath(secondaryValues) : "";

  return (
    <div className="rounded border border-[#3c3c3c] bg-[#252526] p-3 flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] font-medium text-[#cccccc] truncate">
          {title}
        </div>
        <div className="text-xs font-mono font-semibold text-white shrink-0">
          {latest != null
            ? `${latest >= 100 ? Math.round(latest).toLocaleString() : latest.toFixed(1)}${unit ?? ""}`
            : "—"}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-20 bg-[#1e1e1e] rounded border border-[#333333]"
        preserveAspectRatio="none"
      >
        <line
          x1={pad}
          y1={height / 2}
          x2={width - pad}
          y2={height / 2}
          stroke="#2f2f32"
          strokeDasharray="3 3"
          strokeWidth="1"
        />
        {secondaryPath && (
          <path
            d={secondaryPath}
            fill="none"
            stroke={secondaryColor ?? "#64748b"}
            strokeWidth="1.5"
            strokeOpacity="0.7"
          />
        )}
        {primaryPath && (
          <path
            d={primaryPath}
            fill="none"
            stroke={color}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>

      <div className="flex items-center justify-between text-[10px] text-[#858585]">
        <span>{legend ?? `Last ${values.length} samples`}</span>
        <span>
          Peak: {allNums.length ? `${Math.max(...allNums).toFixed(1)}${unit ?? ""}` : "—"}
        </span>
      </div>
    </div>
  );
}

/**
 * Live Database Monitoring dashboard tab showing connections, throughput (TPS/QPS),
 * memory/cache hit ratio, database size, locks, active sessions, and engine metrics.
 */
export const MonitoringTab: React.FC<{ tab: EditorTab }> = ({ tab }) => {
  const { connections, connectedIds, connect, setStatusMessage } = useAppStore();

  const baseId = getBaseConnectionId(tab.connectionId);
  const conn = connections.find((c) => c.id === baseId) ?? null;
  const isConnected =
    connectedIds.includes(tab.connectionId) || connectedIds.includes(baseId);

  const [snapshot, setSnapshot] = useState<DatabaseMonitoringSnapshot | null>(
    null
  );
  const [samples, setSamples] = useState<MetricSample[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [intervalMs, setIntervalMs] = useState<number>(3000);
  const [sessionFilter, setSessionFilter] = useState("");
  const [hideIdle, setHideIdle] = useState(false);
  const [cancelingPid, setCancelingPid] = useState<string | null>(null);

  const prevCounterRef = useRef<{ ts: number; total: number } | null>(null);

  const fetchSnapshot = useCallback(async () => {
    if (!isConnected) return;
    setLoading(true);
    try {
      const snap = await api.getMonitoringSnapshot(tab.connectionId);
      const now = Date.now();

      const txTotal =
        snap.transactionsCommitted != null || snap.transactionsRolledBack != null
          ? (snap.transactionsCommitted ?? 0) + (snap.transactionsRolledBack ?? 0)
          : snap.queriesTotal ?? null;

      let ratePerSec: number | null = null;
      if (txTotal != null && prevCounterRef.current) {
        const dtSec = (now - prevCounterRef.current.ts) / 1000;
        const delta = txTotal - prevCounterRef.current.total;
        if (dtSec > 0.2 && delta >= 0) {
          ratePerSec = delta / dtSec;
        }
      }
      if (txTotal != null) {
        prevCounterRef.current = { ts: now, total: txTotal };
      }

      setSnapshot(snap);
      setError(null);
      setSamples((prev) => {
        const next: MetricSample[] = [
          ...prev,
          {
            ts: now,
            connectionsActive: snap.connectionsActive ?? 0,
            connectionsTotal: snap.connectionsTotal ?? 0,
            ratePerSec,
            cacheHitRatio: snap.cacheHitRatio ?? null,
          },
        ];
        return next.length > MAX_SAMPLES
          ? next.slice(next.length - MAX_SAMPLES)
          : next;
      });
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }, [isConnected, tab.connectionId]);

  useEffect(() => {
    if (!isConnected) return;
    void fetchSnapshot();
  }, [fetchSnapshot, isConnected]);

  useEffect(() => {
    if (!isConnected || paused) return;
    const timer = window.setInterval(() => {
      void fetchSnapshot();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [fetchSnapshot, isConnected, paused, intervalMs]);

  const handleCancelQuery = async (
    session: ActiveSessionInfo,
    terminate: boolean
  ) => {
    setCancelingPid(session.pid);
    try {
      const msg = await api.cancelSessionQuery(
        tab.connectionId,
        session.pid,
        terminate
      );
      setStatusMessage(msg);
      void fetchSnapshot();
    } catch (err) {
      setStatusMessage(`Action failed: ${String(err)}`);
    } finally {
      setCancelingPid(null);
    }
  };

  const filteredSessions = useMemo(() => {
    const list = snapshot?.activeSessions ?? [];
    const q = sessionFilter.trim().toLowerCase();
    return list.filter((s) => {
      if (hideIdle) {
        const st = (s.state ?? "").toLowerCase();
        if (st === "idle" || st === "sleep") return false;
      }
      if (!q) return true;
      return (
        s.pid.toLowerCase().includes(q) ||
        (s.user ?? "").toLowerCase().includes(q) ||
        (s.database ?? "").toLowerCase().includes(q) ||
        (s.state ?? "").toLowerCase().includes(q) ||
        s.query.toLowerCase().includes(q)
      );
    });
  }, [snapshot, sessionFilter, hideIdle]);

  const latestSample = samples.length ? samples[samples.length - 1] : null;
  const throughputLabel =
    snapshot?.transactionsCommitted != null ? "Transactions / sec" : "Ops / sec";
  const connPct =
    snapshot?.connectionsTotal != null &&
    snapshot?.connectionsMax != null &&
    snapshot.connectionsMax > 0
      ? Math.min(100, (snapshot.connectionsTotal / snapshot.connectionsMax) * 100)
      : null;

  if (!isConnected) {
    return (
      <div className="h-full flex flex-col items-center justify-center bg-[#1e1e1e] text-[#969696] gap-3 p-6">
        <Activity className="w-10 h-10 text-emerald-400/40" />
        <div className="text-sm font-medium text-[#d4d4d4]">
          Connection Not Active
        </div>
        <p className="text-xs text-center max-w-sm">
          Connect to{" "}
          <span className="text-white font-medium">
            {conn?.name ?? tab.connectionId}
          </span>{" "}
          to start live database monitoring.
        </p>
        <button
          type="button"
          onClick={() => void connect(tab.connectionId)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#0e639c] hover:bg-[#1177bb] text-white text-xs font-medium"
        >
          <Plug className="w-3.5 h-3.5" />
          Connect Now
        </button>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-[#1e1e1e] text-[#d4d4d4] overflow-hidden">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-[#252526] border-b border-[#3c3c3c] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Activity className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-xs font-semibold text-white truncate">
            {conn?.name ?? tab.connectionId}
          </span>
          {snapshot && (
            <>
              <span className="px-1.5 py-0.5 rounded bg-[#1e1e1e] border border-[#3c3c3c] text-[10px] font-mono uppercase text-sky-400">
                {snapshot.engine}
              </span>
              {snapshot.uptimeSeconds != null && (
                <span className="hidden md:inline-flex items-center gap-1 text-[11px] text-[#969696]">
                  <Clock className="w-3 h-3" />
                  Uptime: {formatUptime(snapshot.uptimeSeconds)}
                </span>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <select
            aria-label="Polling Interval"
            value={intervalMs}
            onChange={(e) => setIntervalMs(Number(e.target.value))}
            className="h-6 bg-[#1e1e1e] border border-[#3c3c3c] rounded px-1.5 text-[11px] text-[#d4d4d4] focus:outline-none focus:border-[#007acc]"
          >
            <option value={2000}>Every 2s</option>
            <option value={3000}>Every 3s</option>
            <option value={5000}>Every 5s</option>
            <option value={10000}>Every 10s</option>
            <option value={30000}>Every 30s</option>
          </select>

          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] border transition-colors ${
              paused
                ? "bg-amber-500/20 border-amber-500/40 text-amber-300"
                : "bg-[#1e1e1e] border-[#3c3c3c] hover:bg-[#333337] text-[#d4d4d4]"
            }`}
          >
            {paused ? (
              <>
                <Play className="w-3 h-3" />
                Resume
              </>
            ) : (
              <>
                <Pause className="w-3 h-3" />
                Pause
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void fetchSnapshot()}
            disabled={loading}
            title="Refresh Now"
            className="flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-[#1e1e1e] border border-[#3c3c3c] hover:bg-[#333337] text-[#d4d4d4] disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={() => {
              setSamples([]);
              prevCounterRef.current = null;
            }}
            title="Clear Chart History"
            className="p-1 rounded bg-[#1e1e1e] border border-[#3c3c3c] hover:bg-[#333337] text-[#969696] hover:text-white"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Scrollable Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {error && (
          <div className="p-3 rounded border border-rose-500/40 bg-rose-500/10 text-rose-300 text-xs flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span className="break-all">{error}</span>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {/* Connections */}
          <div className="rounded border border-[#3c3c3c] bg-[#252526] p-3 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[#969696]">
              <span>Open Connections</span>
              <Users className="w-3.5 h-3.5 text-sky-400" />
            </div>
            <div className="text-lg font-mono font-semibold text-white">
              {snapshot?.connectionsTotal != null
                ? snapshot.connectionsTotal
                : "—"}
              {snapshot?.connectionsMax != null && (
                <span className="text-xs font-normal text-[#858585]">
                  {" "}
                  / {snapshot.connectionsMax}
                </span>
              )}
            </div>
            {connPct != null && (
              <div className="w-full h-1.5 rounded bg-[#1e1e1e] overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    connPct > 85
                      ? "bg-rose-500"
                      : connPct > 65
                      ? "bg-amber-400"
                      : "bg-sky-400"
                  }`}
                  style={{ width: `${connPct}%` }}
                />
              </div>
            )}
            <div className="text-[10px] text-[#858585]">
              Active: {snapshot?.connectionsActive ?? "—"} · Idle:{" "}
              {snapshot?.connectionsIdle ?? "—"}
            </div>
          </div>

          {/* Transactions / Throughput */}
          <div className="rounded border border-[#3c3c3c] bg-[#252526] p-3 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[#969696]">
              <span>{throughputLabel}</span>
              <Zap className="w-3.5 h-3.5 text-amber-400" />
            </div>
            <div className="text-lg font-mono font-semibold text-white">
              {latestSample?.ratePerSec != null
                ? `${latestSample.ratePerSec.toFixed(1)}/s`
                : "—"}
            </div>
            <div className="text-[10px] text-[#858585] truncate">
              {snapshot?.transactionsCommitted != null ? (
                <>
                  Commits: {formatNumber(snapshot.transactionsCommitted)} ·
                  Rollbacks: {formatNumber(snapshot.transactionsRolledBack)}
                </>
              ) : snapshot?.queriesTotal != null ? (
                <>Total Ops: {formatNumber(snapshot.queriesTotal)}</>
              ) : (
                "Sampling cumulative counters..."
              )}
            </div>
          </div>

          {/* Memory & Cache */}
          <div className="rounded border border-[#3c3c3c] bg-[#252526] p-3 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[#969696]">
              <span>{snapshot?.memoryLabel ?? "DB Memory"}</span>
              <Cpu className="w-3.5 h-3.5 text-purple-400" />
            </div>
            <div className="text-lg font-mono font-semibold text-white">
              {formatBytes(snapshot?.memoryUsedBytes)}
            </div>
            <div className="text-[10px] text-[#858585] flex items-center justify-between">
              <span>
                Cache Hit:{" "}
                {snapshot?.cacheHitRatio != null
                  ? `${snapshot.cacheHitRatio.toFixed(2)}%`
                  : "—"}
              </span>
              {snapshot?.cpuPercent != null && (
                <span className="text-emerald-400">
                  CPU: {snapshot.cpuPercent.toFixed(1)}%
                </span>
              )}
            </div>
          </div>

          {/* Storage & Locks */}
          <div className="rounded border border-[#3c3c3c] bg-[#252526] p-3 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[#969696]">
              <span>Database Size &amp; Locks</span>
              <HardDrive className="w-3.5 h-3.5 text-emerald-400" />
            </div>
            <div className="text-lg font-mono font-semibold text-white">
              {formatBytes(snapshot?.databaseSizeBytes)}
            </div>
            <div className="text-[10px] flex items-center gap-2">
              <span
                className={
                  (snapshot?.blockedQueries ?? 0) > 0
                    ? "text-rose-400 font-medium"
                    : "text-[#858585]"
                }
              >
                Blocked Queries: {snapshot?.blockedQueries ?? 0}
              </span>
            </div>
          </div>
        </div>

        {/* Live Charts */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          <SparklineChart
            title="Connections (Active / Total)"
            values={samples.map((s) => s.connectionsActive)}
            secondaryValues={samples.map((s) => s.connectionsTotal)}
            color="#38bdf8"
            secondaryColor="#64748b"
            legend="Blue: Active · Gray: Total"
          />
          <SparklineChart
            title={throughputLabel}
            values={samples.map((s) => s.ratePerSec)}
            unit="/s"
            color="#fbbf24"
            legend="Live rate from counter deltas"
          />
          <SparklineChart
            title="Buffer / Cache Hit Ratio"
            values={samples.map((s) => s.cacheHitRatio)}
            unit="%"
            color="#34d399"
            maxHint={100}
            legend="Target: > 95%"
          />
        </div>

        {/* Active Sessions Table */}
        <div className="rounded border border-[#3c3c3c] bg-[#252526] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#3c3c3c] bg-[#2d2d30]">
            <div className="flex items-center gap-2">
              <Database className="w-3.5 h-3.5 text-sky-400" />
              <span className="text-xs font-semibold text-white">
                Active Sessions &amp; Running Queries ({filteredSessions.length})
              </span>
            </div>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1.5 text-[11px] text-[#cccccc] cursor-pointer">
                <input
                  type="checkbox"
                  checked={hideIdle}
                  onChange={(e) => setHideIdle(e.target.checked)}
                  className="accent-[#007acc]"
                />
                Hide idle
              </label>
              <div className="relative">
                <Search className="w-3 h-3 text-[#858585] absolute left-2 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={sessionFilter}
                  onChange={(e) => setSessionFilter(e.target.value)}
                  placeholder="Filter sessions..."
                  className="h-6 pl-6 pr-2 w-44 bg-[#1e1e1e] border border-[#3c3c3c] rounded text-[11px] text-[#d4d4d4] focus:outline-none focus:border-[#007acc]"
                />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto max-h-72 overflow-y-auto">
            {filteredSessions.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#858585]">
                No active sessions to display.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-[11px]">
                <thead className="bg-[#1e1e1e] text-[#969696] sticky top-0">
                  <tr className="border-b border-[#3c3c3c]">
                    <th className="py-1.5 px-2.5 font-medium">PID</th>
                    <th className="py-1.5 px-2.5 font-medium">User</th>
                    <th className="py-1.5 px-2.5 font-medium">Database</th>
                    <th className="py-1.5 px-2.5 font-medium">State</th>
                    <th className="py-1.5 px-2.5 font-medium">Duration</th>
                    <th className="py-1.5 px-2.5 font-medium">Wait / Lock</th>
                    <th className="py-1.5 px-2.5 font-medium">Query</th>
                    {snapshot?.canCancelQuery && (
                      <th className="py-1.5 px-2.5 font-medium text-right">
                        Actions
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2f2f32]">
                  {filteredSessions.map((s) => (
                    <tr
                      key={`${s.pid}-${s.database ?? ""}`}
                      className="hover:bg-[#2a2d2e]"
                    >
                      <td className="py-1.5 px-2.5 font-mono text-sky-400 whitespace-nowrap">
                        {s.pid}
                      </td>
                      <td className="py-1.5 px-2.5 whitespace-nowrap">
                        {s.user ?? "—"}
                      </td>
                      <td className="py-1.5 px-2.5 whitespace-nowrap">
                        {s.database ?? "—"}
                      </td>
                      <td className="py-1.5 px-2.5 whitespace-nowrap">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] ${
                            (s.state ?? "").toLowerCase().includes("active")
                              ? "bg-emerald-500/20 text-emerald-300"
                              : (s.state ?? "").toLowerCase().includes("idle in transaction")
                              ? "bg-amber-500/20 text-amber-300"
                              : "bg-[#333337] text-[#cccccc]"
                          }`}
                        >
                          {s.state ?? "—"}
                        </span>
                      </td>
                      <td className="py-1.5 px-2.5 font-mono whitespace-nowrap">
                        {formatDurationMs(s.durationMs)}
                      </td>
                      <td className="py-1.5 px-2.5 whitespace-nowrap">
                        {s.blockedBy ? (
                          <span className="text-rose-400 font-medium">
                            Blocked by {s.blockedBy}
                          </span>
                        ) : (
                          <span className="text-[#969696]">
                            {s.waitEvent ?? "—"}
                          </span>
                        )}
                      </td>
                      <td
                        className="py-1.5 px-2.5 font-mono text-[#cccccc] max-w-md truncate"
                        title={s.query}
                      >
                        {s.query || "—"}
                      </td>
                      {snapshot?.canCancelQuery && (
                        <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={cancelingPid === s.pid}
                              onClick={() => void handleCancelQuery(s, false)}
                              title="Cancel running query"
                              className="p-1 rounded hover:bg-amber-500/20 text-amber-400 disabled:opacity-40"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={cancelingPid === s.pid}
                              onClick={() => void handleCancelQuery(s, true)}
                              title="Terminate session"
                              className="p-1 rounded hover:bg-rose-500/20 text-rose-400 disabled:opacity-40"
                            >
                              <Ban className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Engine-Specific Metrics */}
        {snapshot && snapshot.extraMetrics.length > 0 && (
          <div className="rounded border border-[#3c3c3c] bg-[#252526] p-3 space-y-2">
            <div className="text-xs font-semibold text-white">
              Engine Metrics
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {snapshot.extraMetrics.map((m) => (
                <div
                  key={`${m.category}-${m.label}`}
                  className="rounded border border-[#333333] bg-[#1e1e1e] px-2.5 py-2"
                >
                  <div className="text-[10px] text-[#858585] flex items-center justify-between">
                    <span className="truncate">{m.label}</span>
                    <span className="text-[9px] uppercase tracking-wider text-[#6e6e6e]">
                      {m.category}
                    </span>
                  </div>
                  <div className="text-xs font-mono text-[#e5e5e5] mt-0.5 truncate">
                    {m.value}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Server Version & Notes */}
        {snapshot && (snapshot.serverVersion || snapshot.notes.length > 0) && (
          <div className="rounded border border-[#3c3c3c] bg-[#252526] p-3 space-y-1.5 text-[11px] text-[#969696]">
            {snapshot.serverVersion && (
              <div className="font-mono text-[10px] text-[#cccccc] truncate">
                {snapshot.serverVersion}
              </div>
            )}
            {snapshot.notes.map((note, i) => (
              <div key={i} className="flex items-start gap-1.5">
                <Info className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
                <span>{note}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
