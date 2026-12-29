//! Live monitoring implementation for MongoDB / Amazon DocumentDB.

use super::MongoAdapter;
use crate::models::{ActiveSessionInfo, DatabaseMonitoringSnapshot, MonitoringMetricItem};
use chrono::Utc;
use mongodb::bson::{doc, Bson, Document};

fn bson_as_i64(val: Option<&Bson>) -> Option<i64> {
    match val {
        Some(Bson::Int32(n)) => Some(*n as i64),
        Some(Bson::Int64(n)) => Some(*n),
        Some(Bson::Double(n)) => Some(*n as i64),
        _ => None,
    }
}

fn bson_as_f64(val: Option<&Bson>) -> Option<f64> {
    match val {
        Some(Bson::Int32(n)) => Some(*n as f64),
        Some(Bson::Int64(n)) => Some(*n as f64),
        Some(Bson::Double(n)) => Some(*n),
        _ => None,
    }
}

impl MongoAdapter {
    pub(super) async fn get_monitoring_snapshot_impl(
        &self,
    ) -> Result<DatabaseMonitoringSnapshot, String> {
        let captured_at = Utc::now().to_rfc3339();
        let mut extra_metrics: Vec<MonitoringMetricItem> = Vec::new();
        let mut notes: Vec<String> = Vec::new();

        let admin_db = self.client.database("admin");
        let target_db = self.client.database(&self.database_name);

        let mut server_version: Option<String> = None;
        let mut uptime_seconds: Option<u64> = None;
        let mut connections_active: Option<i64> = None;
        let mut connections_idle: Option<i64> = None;
        let mut connections_total: Option<i64> = None;
        let mut connections_max: Option<i64> = None;
        let mut queries_total: Option<i64> = None;
        let mut memory_used_bytes: Option<i64> = None;
        let mut cache_hit_ratio: Option<f64> = None;

        // 1. serverStatus
        if let Ok(status) = admin_db.run_command(doc! { "serverStatus": 1 }).await {
            server_version = status.get_str("version").ok().map(|s| s.to_string());
            uptime_seconds = bson_as_i64(status.get("uptime"))
                .and_then(|v| if v >= 0 { Some(v as u64) } else { None });

            if let Ok(conns) = status.get_document("connections") {
                let current = bson_as_i64(conns.get("current"));
                let available = bson_as_i64(conns.get("available"));
                let active = bson_as_i64(conns.get("active"));
                connections_total = current;
                connections_active = active.or(current);
                if let (Some(c), Some(a)) = (current, available) {
                    connections_max = Some(c + a);
                }
                if let (Some(c), Some(act)) = (current, active) {
                    connections_idle = Some((c - act).max(0));
                }
            }

            if let Ok(mem) = status.get_document("mem") {
                if let Some(resident_mb) = bson_as_i64(mem.get("resident")) {
                    memory_used_bytes = Some(resident_mb * 1024 * 1024);
                    extra_metrics.push(MonitoringMetricItem {
                        label: "Resident Memory".to_string(),
                        value: format!("{} MB", resident_mb),
                        category: "Memory".to_string(),
                    });
                }
                if let Some(virtual_mb) = bson_as_i64(mem.get("virtual")) {
                    extra_metrics.push(MonitoringMetricItem {
                        label: "Virtual Memory".to_string(),
                        value: format!("{} MB", virtual_mb),
                        category: "Memory".to_string(),
                    });
                }
            }

            if let Ok(ops) = status.get_document("opcounters") {
                let ins = bson_as_i64(ops.get("insert")).unwrap_or(0);
                let qry = bson_as_i64(ops.get("query")).unwrap_or(0);
                let upd = bson_as_i64(ops.get("update")).unwrap_or(0);
                let del = bson_as_i64(ops.get("delete")).unwrap_or(0);
                let cmd = bson_as_i64(ops.get("command")).unwrap_or(0);
                queries_total = Some(ins + qry + upd + del + cmd);

                extra_metrics.push(MonitoringMetricItem {
                    label: "Opcounters (Ins/Qry/Upd/Del)".to_string(),
                    value: format!("{} / {} / {} / {}", ins, qry, upd, del),
                    category: "Throughput".to_string(),
                });
                extra_metrics.push(MonitoringMetricItem {
                    label: "Commands Executed".to_string(),
                    value: cmd.to_string(),
                    category: "Throughput".to_string(),
                });
            }

            if let Ok(wt) = status.get_document("wiredTiger") {
                if let Ok(cache) = wt.get_document("cache") {
                    let max_bytes =
                        bson_as_i64(cache.get("maximum bytes configured")).unwrap_or(0);
                    let cur_bytes =
                        bson_as_i64(cache.get("bytes currently in the cache")).unwrap_or(0);
                    if max_bytes > 0 {
                        extra_metrics.push(MonitoringMetricItem {
                            label: "WiredTiger Cache Used".to_string(),
                            value: format!(
                                "{:.1} MB / {:.1} MB",
                                cur_bytes as f64 / (1024.0 * 1024.0),
                                max_bytes as f64 / (1024.0 * 1024.0)
                            ),
                            category: "Memory".to_string(),
                        });
                    }
                    let pages_read =
                        bson_as_f64(cache.get("pages read into cache")).unwrap_or(0.0);
                    let pages_req =
                        bson_as_f64(cache.get("pages requested from the cache")).unwrap_or(0.0);
                    if pages_req > 0.0 {
                        cache_hit_ratio =
                            Some((((pages_req - pages_read).max(0.0)) / pages_req) * 100.0);
                    }
                }
            }
        } else {
            notes.push(
                "Could not run `serverStatus` on `admin` database (requires clusterMonitor or similar role)."
                    .to_string(),
            );
        }

        // 2. dbStats for database size
        let mut database_size_bytes: Option<i64> = None;
        if let Ok(stats) = target_db.run_command(doc! { "dbStats": 1 }).await {
            let data_size = bson_as_i64(stats.get("dataSize")).unwrap_or(0);
            let index_size = bson_as_i64(stats.get("indexSize")).unwrap_or(0);
            let storage_size = bson_as_i64(stats.get("storageSize")).unwrap_or(0);
            database_size_bytes = Some((data_size + index_size).max(storage_size));
            if let Some(cols) = bson_as_i64(stats.get("collections")) {
                extra_metrics.push(MonitoringMetricItem {
                    label: "Collections".to_string(),
                    value: cols.to_string(),
                    category: "Storage".to_string(),
                });
            }
            if let Some(objs) = bson_as_i64(stats.get("objects")) {
                extra_metrics.push(MonitoringMetricItem {
                    label: "Documents".to_string(),
                    value: objs.to_string(),
                    category: "Storage".to_string(),
                });
            }
        }

        // 3. Active operations via currentOp
        let mut active_sessions: Vec<ActiveSessionInfo> = Vec::new();
        if let Ok(op_doc) = admin_db
            .run_command(doc! { "currentOp": 1, "active": true })
            .await
        {
            if let Ok(inprog) = op_doc.get_array("inprog") {
                for item in inprog.iter().take(100) {
                    if let Bson::Document(d) = item {
                        active_sessions.push(parse_mongo_op(d));
                    }
                }
            }
        }

        Ok(DatabaseMonitoringSnapshot {
            engine: self.engine.clone(),
            database_name: self.database_name.clone(),
            server_version,
            uptime_seconds,
            captured_at,
            connections_active,
            connections_idle,
            connections_total,
            connections_max,
            transactions_committed: None,
            transactions_rolled_back: None,
            queries_total,
            cache_hit_ratio,
            memory_used_bytes,
            memory_label: Some("Resident RAM".to_string()),
            database_size_bytes,
            blocked_queries: None,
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
        _terminate: bool,
    ) -> Result<String, String> {
        let opid: i64 = pid
            .trim()
            .parse()
            .map_err(|_| format!("Invalid MongoDB opid: '{}'", pid))?;
        let admin_db = self.client.database("admin");
        admin_db
            .run_command(doc! { "killOp": 1, "op": opid })
            .await
            .map_err(|e| format!("Failed to kill MongoDB op {}: {}", opid, e))?;
        Ok(format!("Requested killOp for operation {}", opid))
    }
}

fn parse_mongo_op(d: &Document) -> ActiveSessionInfo {
    let pid = bson_as_i64(d.get("opid"))
        .map(|n| n.to_string())
        .or_else(|| d.get_str("opid").ok().map(|s| s.to_string()))
        .unwrap_or_else(|| "-".to_string());
    let op = d.get_str("op").ok().map(|s| s.to_string());
    let ns = d.get_str("ns").ok().map(|s| s.to_string());
    let client = d.get_str("client").ok().map(|s| s.to_string());
    let duration_ms = bson_as_i64(d.get("microsecs_running")).map(|us| us / 1000);
    let wait_event = if d.get_bool("waitingForLock").unwrap_or(false) {
        Some("waitingForLock".to_string())
    } else {
        None
    };
    let query = d
        .get_document("command")
        .map(|cmd| cmd.to_string())
        .unwrap_or_else(|_| d.get_str("desc").unwrap_or("").to_string());
    ActiveSessionInfo {
        pid,
        user: None,
        database: ns,
        state: op,
        duration_ms,
        wait_event,
        client_addr: client,
        query,
        blocked_by: None,
    }
}
