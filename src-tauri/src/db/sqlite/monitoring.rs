//! Live monitoring implementation for embedded SQLite databases.

use super::SqliteAdapter;
use crate::models::{DatabaseMonitoringSnapshot, DbEngine, MonitoringMetricItem};
use chrono::Utc;
use std::path::Path;

impl SqliteAdapter {
    pub(super) async fn get_monitoring_snapshot_impl(
        &self,
    ) -> Result<DatabaseMonitoringSnapshot, String> {
        let conn = self.conn.clone();
        let db_path = self.db_path.clone();
        let display_name = self.db_display_name();

        tokio::task::spawn_blocking(move || -> Result<DatabaseMonitoringSnapshot, String> {
            let captured_at = Utc::now().to_rfc3339();
            let guard = conn
                .lock()
                .map_err(|_| "Failed to lock SQLite connection".to_string())?;

            let version: Option<String> = guard
                .query_row("SELECT sqlite_version()", [], |r| r.get::<_, String>(0))
                .ok()
                .map(|v| format!("SQLite {}", v));

            let page_count: i64 = guard
                .query_row("PRAGMA page_count;", [], |r| r.get(0))
                .unwrap_or(0);
            let page_size: i64 = guard
                .query_row("PRAGMA page_size;", [], |r| r.get(0))
                .unwrap_or(4096);
            let freelist_count: i64 = guard
                .query_row("PRAGMA freelist_count;", [], |r| r.get(0))
                .unwrap_or(0);
            let cache_size: i64 = guard
                .query_row("PRAGMA cache_size;", [], |r| r.get(0))
                .unwrap_or(0);
            let journal_mode: String = guard
                .query_row("PRAGMA journal_mode;", [], |r| r.get(0))
                .unwrap_or_else(|_| "unknown".to_string());
            let foreign_keys: i64 = guard
                .query_row("PRAGMA foreign_keys;", [], |r| r.get(0))
                .unwrap_or(0);

            let logical_db_bytes = page_count.saturating_mul(page_size);
            let disk_size_bytes = if db_path != ":memory:" {
                std::fs::metadata(&db_path)
                    .map(|m| m.len() as i64)
                    .unwrap_or(logical_db_bytes)
            } else {
                logical_db_bytes
            };

            let cache_bytes = if cache_size < 0 {
                // Negative cache_size means kibibytes
                cache_size.saturating_abs().saturating_mul(1024)
            } else {
                cache_size.saturating_mul(page_size)
            };

            let mut extra_metrics = vec![
                MonitoringMetricItem {
                    label: "Journal Mode".to_string(),
                    value: journal_mode.to_uppercase(),
                    category: "Engine".to_string(),
                },
                MonitoringMetricItem {
                    label: "Page Count / Size".to_string(),
                    value: format!("{} × {} B", page_count, page_size),
                    category: "Storage".to_string(),
                },
                MonitoringMetricItem {
                    label: "Freelist Pages".to_string(),
                    value: freelist_count.to_string(),
                    category: "Storage".to_string(),
                },
                MonitoringMetricItem {
                    label: "Foreign Keys".to_string(),
                    value: if foreign_keys != 0 { "ON" } else { "OFF" }.to_string(),
                    category: "Engine".to_string(),
                },
            ];

            if db_path != ":memory:" {
                let wal_path = format!("{}-wal", db_path);
                if Path::new(&wal_path).exists() {
                    if let Ok(meta) = std::fs::metadata(&wal_path) {
                        extra_metrics.push(MonitoringMetricItem {
                            label: "WAL File Size".to_string(),
                            value: format!("{} B", meta.len()),
                            category: "Storage".to_string(),
                        });
                    }
                }
            }

            Ok(DatabaseMonitoringSnapshot {
                engine: DbEngine::Sqlite,
                database_name: display_name,
                server_version: version,
                uptime_seconds: None,
                captured_at,
                connections_active: Some(1),
                connections_idle: Some(0),
                connections_total: Some(1),
                connections_max: Some(1),
                transactions_committed: None,
                transactions_rolled_back: None,
                queries_total: None,
                cache_hit_ratio: None,
                memory_used_bytes: Some(cache_bytes),
                memory_label: Some("Configured Page Cache".to_string()),
                database_size_bytes: Some(disk_size_bytes),
                blocked_queries: Some(0),
                cpu_percent: None,
                can_cancel_query: false,
                active_sessions: Vec::new(),
                extra_metrics,
                notes: vec![
                    "SQLite is an embedded in-process database; server-level sessions, TPS, and host CPU metrics do not apply."
                        .to_string(),
                ],
            })
        })
        .await
        .map_err(|e| format!("SQLite monitoring task failed: {}", e))?
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::ConnectionConfig;

    #[tokio::test]
    async fn sqlite_monitoring_snapshot_returns_metrics() {
        let cfg = ConnectionConfig {
            id: "mem-sqlite".to_string(),
            name: "Memory SQLite".to_string(),
            folder: "Local".to_string(),
            engine: DbEngine::Sqlite,
            driver_id: "sqlite".to_string(),
            host: None,
            port: None,
            database: ":memory:".to_string(),
            username: None,
            password: None,
            save_password: false,
            has_password: false,
            ssl_mode: None,
            read_only: Some(false),
            advanced: None,
            driver_properties: None,
        };
        let adapter = SqliteAdapter::connect(&cfg).await.expect("connect sqlite");
        let snap = adapter
            .get_monitoring_snapshot_impl()
            .await
            .expect("monitoring snapshot");
        assert_eq!(snap.engine, DbEngine::Sqlite);
        assert_eq!(snap.database_name, ":memory:");
        assert!(snap.server_version.unwrap_or_default().contains("SQLite"));
        assert_eq!(snap.connections_total, Some(1));
        assert!(!snap.extra_metrics.is_empty());
    }
}
