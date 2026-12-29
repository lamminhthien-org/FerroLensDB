//! Live monitoring implementation for PostgreSQL / Redshift.

use super::PostgresAdapter;
use crate::models::{ActiveSessionInfo, DatabaseMonitoringSnapshot, MonitoringMetricItem};
use chrono::Utc;
use sqlx::Row;

impl PostgresAdapter {
    pub(super) async fn get_monitoring_snapshot_impl(
        &self,
    ) -> Result<DatabaseMonitoringSnapshot, String> {
        let captured_at = Utc::now().to_rfc3339();
        let mut extra_metrics: Vec<MonitoringMetricItem> = Vec::new();
        let mut notes: Vec<String> = Vec::new();

        // 1. Server version & uptime
        let server_version: Option<String> = sqlx::query_scalar("SELECT version()")
            .fetch_optional(&self.pool)
            .await
            .ok()
            .flatten();

        let uptime_seconds: Option<u64> = sqlx::query_scalar::<_, Option<f64>>(
            "SELECT EXTRACT(EPOCH FROM (now() - pg_postmaster_start_time()))::float8",
        )
        .fetch_optional(&self.pool)
        .await
        .ok()
        .flatten()
        .flatten()
        .and_then(|v| if v >= 0.0 { Some(v as u64) } else { None });

        // 2. Max connections & shared_buffers
        let connections_max: Option<i64> = sqlx::query_scalar::<_, String>("SHOW max_connections")
            .fetch_optional(&self.pool)
            .await
            .ok()
            .flatten()
            .and_then(|s| s.trim().parse::<i64>().ok());

        let shared_buffers_str: Option<String> =
            sqlx::query_scalar::<_, String>("SHOW shared_buffers")
                .fetch_optional(&self.pool)
                .await
                .ok()
                .flatten();

        let memory_used_bytes: Option<i64> = sqlx::query_scalar::<_, Option<i64>>(
            "SELECT pg_size_bytes(setting || COALESCE(unit, ''))::bigint \
             FROM pg_settings WHERE name = 'shared_buffers'",
        )
        .fetch_optional(&self.pool)
        .await
        .ok()
        .flatten()
        .flatten();

        if let Some(ref sb) = shared_buffers_str {
            extra_metrics.push(MonitoringMetricItem {
                label: "shared_buffers".to_string(),
                value: sb.clone(),
                category: "Memory".to_string(),
            });
        }

        if let Ok(Some(work_mem)) = sqlx::query_scalar::<_, String>("SHOW work_mem")
            .fetch_optional(&self.pool)
            .await
        {
            extra_metrics.push(MonitoringMetricItem {
                label: "work_mem".to_string(),
                value: work_mem,
                category: "Memory".to_string(),
            });
        }

        // 3. Database size
        let database_size_bytes: Option<i64> = sqlx::query_scalar::<_, Option<i64>>(
            "SELECT pg_database_size(current_database())::bigint",
        )
        .fetch_optional(&self.pool)
        .await
        .ok()
        .flatten()
        .flatten();

        // 4. Database stats (transactions, cache hit ratio, tuples, deadlocks, temp bytes)
        let mut transactions_committed: Option<i64> = None;
        let mut transactions_rolled_back: Option<i64> = None;
        let mut cache_hit_ratio: Option<f64> = None;

        if let Ok(Some(row)) = sqlx::query(
            "SELECT \
                COALESCE(SUM(xact_commit), 0)::bigint AS xact_commit, \
                COALESCE(SUM(xact_rollback), 0)::bigint AS xact_rollback, \
                COALESCE(SUM(blks_hit), 0)::bigint AS blks_hit, \
                COALESCE(SUM(blks_read), 0)::bigint AS blks_read, \
                COALESCE(SUM(tup_returned), 0)::bigint AS tup_returned, \
                COALESCE(SUM(tup_fetched), 0)::bigint AS tup_fetched, \
                COALESCE(SUM(tup_inserted), 0)::bigint AS tup_inserted, \
                COALESCE(SUM(tup_updated), 0)::bigint AS tup_updated, \
                COALESCE(SUM(tup_deleted), 0)::bigint AS tup_deleted, \
                COALESCE(SUM(deadlocks), 0)::bigint AS deadlocks, \
                COALESCE(SUM(temp_bytes), 0)::bigint AS temp_bytes \
             FROM pg_stat_database",
        )
        .fetch_optional(&self.pool)
        .await
        {
            let commits: i64 = row.try_get("xact_commit").unwrap_or(0);
            let rollbacks: i64 = row.try_get("xact_rollback").unwrap_or(0);
            let blks_hit: i64 = row.try_get("blks_hit").unwrap_or(0);
            let blks_read: i64 = row.try_get("blks_read").unwrap_or(0);
            let tup_returned: i64 = row.try_get("tup_returned").unwrap_or(0);
            let tup_fetched: i64 = row.try_get("tup_fetched").unwrap_or(0);
            let tup_inserted: i64 = row.try_get("tup_inserted").unwrap_or(0);
            let tup_updated: i64 = row.try_get("tup_updated").unwrap_or(0);
            let tup_deleted: i64 = row.try_get("tup_deleted").unwrap_or(0);
            let deadlocks: i64 = row.try_get("deadlocks").unwrap_or(0);
            let temp_bytes: i64 = row.try_get("temp_bytes").unwrap_or(0);

            transactions_committed = Some(commits);
            transactions_rolled_back = Some(rollbacks);
            let total_blks = blks_hit + blks_read;
            if total_blks > 0 {
                cache_hit_ratio = Some((blks_hit as f64 / total_blks as f64) * 100.0);
            }

            extra_metrics.push(MonitoringMetricItem {
                label: "Tuples Returned / Fetched".to_string(),
                value: format!("{} / {}", tup_returned, tup_fetched),
                category: "Throughput".to_string(),
            });
            extra_metrics.push(MonitoringMetricItem {
                label: "Tuples Ins / Upd / Del".to_string(),
                value: format!("{} / {} / {}", tup_inserted, tup_updated, tup_deleted),
                category: "Throughput".to_string(),
            });
            extra_metrics.push(MonitoringMetricItem {
                label: "Deadlocks".to_string(),
                value: deadlocks.to_string(),
                category: "Locks".to_string(),
            });
            extra_metrics.push(MonitoringMetricItem {
                label: "Temp Spill Bytes".to_string(),
                value: format_bytes_simple(temp_bytes),
                category: "Disk".to_string(),
            });
        }

        // 5. Connection counts & active sessions from pg_stat_activity
        let mut connections_active: Option<i64> = None;
        let mut connections_idle: Option<i64> = None;
        let mut connections_total: Option<i64> = None;
        let mut blocked_queries: i64 = 0;
        let mut active_sessions: Vec<ActiveSessionInfo> = Vec::new();

        if let Ok(Some(row)) = sqlx::query(
            "SELECT \
                COUNT(*)::bigint AS total, \
                COUNT(*) FILTER (WHERE state = 'active')::bigint AS active, \
                COUNT(*) FILTER (WHERE state IN ('idle', 'idle in transaction', 'idle in transaction (aborted)'))::bigint AS idle \
             FROM pg_stat_activity",
        )
        .fetch_optional(&self.pool)
        .await
        {
            connections_total = row.try_get("total").ok();
            connections_active = row.try_get("active").ok();
            connections_idle = row.try_get("idle").ok();
        }

        let sessions_rows = sqlx::query(
            "SELECT \
                pid::text AS pid, \
                usename::text AS username, \
                datname::text AS datname, \
                state::text AS state, \
                CASE WHEN query_start IS NOT NULL \
                     THEN GREATEST(0, (EXTRACT(EPOCH FROM (now() - query_start)) * 1000))::bigint \
                     ELSE NULL END AS duration_ms, \
                COALESCE(wait_event_type || ':' || wait_event, wait_event, '') AS wait_event, \
                COALESCE(client_addr::text, 'local') AS client_addr, \
                COALESCE(query, '') AS query, \
                COALESCE(array_to_string(pg_blocking_pids(pid), ', '), '') AS blocked_by \
             FROM pg_stat_activity \
             WHERE pid <> pg_backend_pid() \
             ORDER BY \
                CASE WHEN state = 'active' THEN 0 \
                     WHEN state LIKE 'idle in transaction%' THEN 1 \
                     ELSE 2 END, \
                duration_ms DESC NULLS LAST \
             LIMIT 100",
        )
        .fetch_all(&self.pool)
        .await;

        if let Ok(rows) = sessions_rows {
            for r in rows {
                let blocked_by_raw: String = r.try_get("blocked_by").unwrap_or_default();
                let blocked_by = if blocked_by_raw.trim().is_empty() {
                    None
                } else {
                    blocked_queries += 1;
                    Some(blocked_by_raw)
                };
                let wait_raw: String = r.try_get("wait_event").unwrap_or_default();
                let wait_event = if wait_raw.trim().is_empty() {
                    None
                } else {
                    Some(wait_raw)
                };
                active_sessions.push(ActiveSessionInfo {
                    pid: r.try_get("pid").unwrap_or_default(),
                    user: r.try_get("username").ok(),
                    database: r.try_get("datname").ok(),
                    state: r.try_get("state").ok(),
                    duration_ms: r.try_get("duration_ms").ok(),
                    wait_event,
                    client_addr: r.try_get("client_addr").ok(),
                    query: r.try_get("query").unwrap_or_default(),
                    blocked_by,
                });
            }
        }

        // Optional: check if system_stats extension exposes CPU usage
        let cpu_percent: Option<f64> = sqlx::query_scalar::<_, Option<f64>>(
            "SELECT (100.0 - idle_time_percent)::float8 FROM pg_sys_cpu_usage_info() LIMIT 1",
        )
        .fetch_optional(&self.pool)
        .await
        .ok()
        .flatten()
        .flatten();

        if cpu_percent.is_none() {
            notes.push(
                "Host OS CPU% is not exposed by PostgreSQL over SQL by default (install the optional `system_stats` extension or use a host agent for OS CPU metrics)."
                    .to_string(),
            );
        }

        Ok(DatabaseMonitoringSnapshot {
            engine: self.engine.clone(),
            database_name: self.database.clone(),
            server_version,
            uptime_seconds,
            captured_at,
            connections_active,
            connections_idle,
            connections_total,
            connections_max,
            transactions_committed,
            transactions_rolled_back,
            queries_total: None,
            cache_hit_ratio,
            memory_used_bytes,
            memory_label: Some("Shared Buffers".to_string()),
            database_size_bytes,
            blocked_queries: Some(blocked_queries),
            cpu_percent,
            can_cancel_query: true,
            active_sessions,
            extra_metrics,
            notes,
        })
    }

    pub(super) async fn cancel_session_query_impl(
        &self,
        pid: &str,
        terminate: bool,
    ) -> Result<String, String> {
        let pid_num: i32 = pid
            .trim()
            .parse()
            .map_err(|_| format!("Invalid PostgreSQL PID: '{}'", pid))?;
        let sql = if terminate {
            "SELECT pg_terminate_backend($1)"
        } else {
            "SELECT pg_cancel_backend($1)"
        };
        let ok: bool = sqlx::query_scalar(sql)
            .bind(pid_num)
            .fetch_one(&self.pool)
            .await
            .map_err(|e| format!("Failed to signal backend {}: {}", pid_num, e))?;
        if ok {
            Ok(format!(
                "{} PostgreSQL backend PID {}",
                if terminate { "Terminated" } else { "Canceled" },
                pid_num
            ))
        } else {
            Err(format!(
                "PostgreSQL backend PID {} could not be {} (insufficient privileges or already ended)",
                pid_num,
                if terminate { "terminated" } else { "canceled" }
            ))
        }
    }
}

fn format_bytes_simple(bytes: i64) -> String {
    if bytes < 1024 {
        format!("{} B", bytes)
    } else if bytes < 1024 * 1024 {
        format!("{:.1} KB", bytes as f64 / 1024.0)
    } else if bytes < 1024 * 1024 * 1024 {
        format!("{:.1} MB", bytes as f64 / (1024.0 * 1024.0))
    } else {
        format!("{:.2} GB", bytes as f64 / (1024.0 * 1024.0 * 1024.0))
    }
}
