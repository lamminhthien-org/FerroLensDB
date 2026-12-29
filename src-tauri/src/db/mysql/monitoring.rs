//! Live monitoring implementation for MySQL / MariaDB.

use super::MysqlAdapter;
use crate::models::{
    ActiveSessionInfo, DatabaseMonitoringSnapshot, DbEngine, MonitoringMetricItem,
};
use chrono::Utc;
use sqlx::Row;
use std::collections::HashMap;

impl MysqlAdapter {
    pub(super) async fn get_monitoring_snapshot_impl(
        &self,
    ) -> Result<DatabaseMonitoringSnapshot, String> {
        let captured_at = Utc::now().to_rfc3339();
        let mut extra_metrics: Vec<MonitoringMetricItem> = Vec::new();
        let mut notes: Vec<String> = Vec::new();

        // 1. Version
        let server_version: Option<String> = sqlx::query_scalar("SELECT VERSION()")
            .fetch_optional(&self.pool)
            .await
            .ok()
            .flatten();

        // 2. Global status variables
        let mut status: HashMap<String, String> = HashMap::new();
        if let Ok(rows) = sqlx::query("SHOW GLOBAL STATUS")
            .fetch_all(&self.pool)
            .await
        {
            for r in rows {
                let k: String = r.try_get(0).unwrap_or_default();
                let v: String = r.try_get(1).unwrap_or_default();
                if !k.is_empty() {
                    status.insert(k, v);
                }
            }
        }

        let get_i64 = |key: &str| -> Option<i64> {
            status.get(key).and_then(|v| v.trim().parse::<i64>().ok())
        };

        let uptime_seconds = get_i64("Uptime").and_then(|v| if v >= 0 { Some(v as u64) } else { None });
        let threads_connected = get_i64("Threads_connected");
        let threads_running = get_i64("Threads_running");
        let connections_idle = match (threads_connected, threads_running) {
            (Some(total), Some(active)) => Some((total - active).max(0)),
            _ => None,
        };

        let transactions_committed = get_i64("Com_commit");
        let transactions_rolled_back = get_i64("Com_rollback");
        let queries_total = get_i64("Queries").or_else(|| get_i64("Questions"));
        let slow_queries = get_i64("Slow_queries");
        let lock_waits = get_i64("Innodb_row_lock_current_waits");

        // InnoDB buffer pool cache hit ratio
        let read_requests = get_i64("Innodb_buffer_pool_read_requests").unwrap_or(0);
        let reads = get_i64("Innodb_buffer_pool_reads").unwrap_or(0);
        let cache_hit_ratio = if read_requests > 0 {
            Some((((read_requests - reads).max(0) as f64) / (read_requests as f64)) * 100.0)
        } else {
            None
        };

        // 3. Global variables (max_connections, innodb_buffer_pool_size)
        let mut vars: HashMap<String, String> = HashMap::new();
        if let Ok(rows) = sqlx::query(
            "SHOW GLOBAL VARIABLES WHERE Variable_name IN ('max_connections', 'innodb_buffer_pool_size')",
        )
        .fetch_all(&self.pool)
        .await
        {
            for r in rows {
                let k: String = r.try_get(0).unwrap_or_default();
                let v: String = r.try_get(1).unwrap_or_default();
                if !k.is_empty() {
                    vars.insert(k, v);
                }
            }
        }

        let connections_max = vars
            .get("max_connections")
            .and_then(|v| v.trim().parse::<i64>().ok());
        let memory_used_bytes = vars
            .get("innodb_buffer_pool_size")
            .and_then(|v| v.trim().parse::<i64>().ok());

        if let Some(sq) = slow_queries {
            extra_metrics.push(MonitoringMetricItem {
                label: "Slow Queries".to_string(),
                value: sq.to_string(),
                category: "Queries".to_string(),
            });
        }
        if let (Some(sel), Some(ins), Some(upd), Some(del)) = (
            get_i64("Com_select"),
            get_i64("Com_insert"),
            get_i64("Com_update"),
            get_i64("Com_delete"),
        ) {
            extra_metrics.push(MonitoringMetricItem {
                label: "SELECT / INSERT / UPDATE / DELETE".to_string(),
                value: format!("{} / {} / {} / {}", sel, ins, upd, del),
                category: "Throughput".to_string(),
            });
        }
        if let (Some(pages_data), Some(pages_total)) = (
            get_i64("Innodb_buffer_pool_pages_data"),
            get_i64("Innodb_buffer_pool_pages_total"),
        ) {
            extra_metrics.push(MonitoringMetricItem {
                label: "InnoDB Buffer Pages (Data / Total)".to_string(),
                value: format!("{} / {}", pages_data, pages_total),
                category: "Memory".to_string(),
            });
        }
        if let Some(aborted) = get_i64("Aborted_connects") {
            extra_metrics.push(MonitoringMetricItem {
                label: "Aborted Connects".to_string(),
                value: aborted.to_string(),
                category: "Connections".to_string(),
            });
        }

        // 4. Database size
        let database_size_bytes: Option<i64> = if !self.database.is_empty() {
            sqlx::query_scalar::<_, Option<i64>>(
                "SELECT CAST(COALESCE(SUM(data_length + index_length), 0) AS SIGNED) \
                 FROM information_schema.TABLES WHERE table_schema = ?",
            )
            .bind(&self.database)
            .fetch_optional(&self.pool)
            .await
            .ok()
            .flatten()
            .flatten()
        } else {
            sqlx::query_scalar::<_, Option<i64>>(
                "SELECT CAST(COALESCE(SUM(data_length + index_length), 0) AS SIGNED) \
                 FROM information_schema.TABLES",
            )
            .fetch_optional(&self.pool)
            .await
            .ok()
            .flatten()
            .flatten()
        };

        // 5. Active sessions from information_schema.PROCESSLIST
        let mut active_sessions: Vec<ActiveSessionInfo> = Vec::new();
        if let Ok(rows) = sqlx::query(
            "SELECT \
                CAST(ID AS CHAR) AS pid, \
                CAST(USER AS CHAR) AS username, \
                CAST(DB AS CHAR) AS db_name, \
                CAST(COMMAND AS CHAR) AS command, \
                CAST(TIME AS SIGNED) AS time_sec, \
                CAST(STATE AS CHAR) AS state, \
                CAST(HOST AS CHAR) AS host, \
                CAST(COALESCE(INFO, '') AS CHAR) AS query \
             FROM information_schema.PROCESSLIST \
             WHERE ID <> CONNECTION_ID() \
             ORDER BY CASE WHEN COMMAND = 'Sleep' THEN 1 ELSE 0 END, TIME DESC \
             LIMIT 100",
        )
        .fetch_all(&self.pool)
        .await
        {
            for r in rows {
                let cmd: String = r.try_get("command").unwrap_or_default();
                let st: Option<String> = r.try_get("state").ok();
                let time_sec: Option<i64> = r.try_get("time_sec").ok();
                let state_str = match st {
                    Some(s) if !s.trim().is_empty() => Some(format!("{} ({})", cmd, s)),
                    _ => Some(cmd),
                };
                active_sessions.push(ActiveSessionInfo {
                    pid: r.try_get("pid").unwrap_or_default(),
                    user: r.try_get("username").ok(),
                    database: r.try_get("db_name").ok(),
                    state: state_str,
                    duration_ms: time_sec.map(|s| s.max(0) * 1000),
                    wait_event: None,
                    client_addr: r.try_get("host").ok(),
                    query: r.try_get("query").unwrap_or_default(),
                    blocked_by: None,
                });
            }
        }

        notes.push(
            "Host OS CPU% is not exposed over the MySQL wire protocol; showing InnoDB buffer pool memory, cache hit ratio, threads, and query throughput."
                .to_string(),
        );

        Ok(DatabaseMonitoringSnapshot {
            engine: DbEngine::Mysql,
            database_name: self.database.clone(),
            server_version,
            uptime_seconds,
            captured_at,
            connections_active: threads_running,
            connections_idle,
            connections_total: threads_connected,
            connections_max,
            transactions_committed,
            transactions_rolled_back,
            queries_total,
            cache_hit_ratio,
            memory_used_bytes,
            memory_label: Some("InnoDB Buffer Pool".to_string()),
            database_size_bytes,
            blocked_queries: lock_waits,
            cpu_percent: None,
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
        let id: u64 = pid
            .trim()
            .parse()
            .map_err(|_| format!("Invalid MySQL process ID: '{}'", pid))?;
        let sql = if terminate {
            format!("KILL {}", id)
        } else {
            format!("KILL QUERY {}", id)
        };
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to execute '{}': {}", sql, e))?;
        Ok(format!(
            "{} MySQL process {}",
            if terminate { "Terminated" } else { "Canceled query on" },
            id
        ))
    }
}
