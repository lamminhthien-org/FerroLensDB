//! SQLite query execution, pagination, distinct values, and inline edits.

use super::metadata::get_table_columns_and_pk;
use super::SqliteAdapter;
use crate::db::{build_edit_statements, quote_ident};
use crate::models::{CellEdit, DistinctValueCount, QueryColumn, QueryResult};
use rusqlite::types::ValueRef;
use std::collections::HashMap;
use std::time::Instant;

const MAX_SQL_ROWS: usize = 10_000;

/// Converts a `rusqlite::types::ValueRef` to a JSON value (null / integer /
/// real / text / blob-as-hex).
fn value_ref_to_json(val: ValueRef<'_>) -> serde_json::Value {
    match val {
        ValueRef::Null => serde_json::Value::Null,
        ValueRef::Integer(i) => serde_json::Value::Number(i.into()),
        ValueRef::Real(f) => serde_json::Number::from_f64(f)
            .map(serde_json::Value::Number)
            .unwrap_or(serde_json::Value::Null),
        ValueRef::Text(bytes) => {
            serde_json::Value::String(String::from_utf8_lossy(bytes).to_string())
        }
        ValueRef::Blob(bytes) => {
            let hex: String = bytes.iter().take(64).map(|b| format!("{:02x}", b)).collect();
            let suffix = if bytes.len() > 64 { "..." } else { "" };
            serde_json::Value::String(format!("0x{}{}", hex, suffix))
        }
    }
}

impl SqliteAdapter {
    pub(super) async fn query_table_data_impl(
        &self,
        table_name: &str,
        where_clause: Option<&str>,
        order_by: Option<&str>,
        limit: i64,
        offset: i64,
    ) -> Result<QueryResult, String> {
        let conn = self.conn.clone();
        let tbl = table_name.to_string();
        let where_c = where_clause.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        let order_c = order_by.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());

        tokio::task::spawn_blocking(move || {
            let guard = conn.lock().map_err(|e| format!("Lock poisoned: {}", e))?;
            let (pk_set, fk_set, col_type_map) = get_table_columns_and_pk(&guard, &tbl);

            let mut sql = format!("SELECT * FROM {}", quote_ident(&tbl, '"'));
            if let Some(w) = &where_c {
                sql.push_str(&format!(" WHERE {}", w));
            }
            if let Some(o) = &order_c {
                sql.push_str(&format!(" ORDER BY {}", o));
            }
            let fetch_limit = limit.max(1) + 1;
            sql.push_str(&format!(" LIMIT {} OFFSET {}", fetch_limit, offset.max(0)));

            let start = Instant::now();
            let mut stmt = guard
                .prepare(&sql)
                .map_err(|e| format!("SQL prepare error: {}", e))?;

            let col_count = stmt.column_count();
            let columns: Vec<QueryColumn> = (0..col_count)
                .map(|i| {
                    let name = stmt.column_name(i).unwrap_or("?").to_string();
                    let data_type = col_type_map
                        .get(&name)
                        .cloned()
                        .unwrap_or_else(|| "TEXT".to_string());
                    QueryColumn {
                        is_primary_key: Some(pk_set.contains(&name)),
                        is_foreign_key: Some(fk_set.contains(&name)),
                        name,
                        data_type,
                    }
                })
                .collect();

            let mut rows = Vec::with_capacity(limit.max(1) as usize);
            let mut raw_rows = stmt
                .query([])
                .map_err(|e| format!("SQL query error: {}", e))?;
            while let Some(row) = raw_rows
                .next()
                .map_err(|e| format!("Row fetch error: {}", e))?
            {
                let mut vals = Vec::with_capacity(col_count);
                for i in 0..col_count {
                    let v = row
                        .get_ref(i)
                        .map(value_ref_to_json)
                        .unwrap_or(serde_json::Value::Null);
                    vals.push(v);
                }
                rows.push(vals);
            }

            let has_more = rows.len() as i64 > limit.max(1);
            if has_more {
                rows.truncate(limit.max(1) as usize);
            }
            let row_count = rows.len();

            let total_count = if offset <= 0 {
                let mut count_sql = format!("SELECT COUNT(*) FROM {}", quote_ident(&tbl, '"'));
                if let Some(w) = &where_c {
                    count_sql.push_str(&format!(" WHERE {}", w));
                }
                guard
                    .query_row(&count_sql, [], |r| r.get::<_, i64>(0))
                    .ok()
                    .map(|c| c.max(0) as u64)
            } else {
                None
            };

            Ok(QueryResult {
                columns,
                rows,
                row_count,
                affected_rows: None,
                duration_ms: start.elapsed().as_millis() as u64,
                sql,
                has_more: Some(has_more),
                total_count,
            })
        })
        .await
        .map_err(|e| format!("Task join error: {}", e))?
    }

    /// Returns the top 200 distinct values of a column with their counts
    /// (via GROUP BY / ORDER BY count DESC).

    pub(super) async fn get_distinct_values_impl(
        &self,
        table_name: &str,
        column_name: &str,
    ) -> Result<Vec<DistinctValueCount>, String> {
        let conn = self.conn.clone();
        let tbl = quote_ident(table_name, '"');
        let col = quote_ident(column_name, '"');

        tokio::task::spawn_blocking(move || {
            let guard = conn.lock().map_err(|e| format!("Lock poisoned: {}", e))?;
            let sql = format!(
                "SELECT CAST({col} AS TEXT) AS val, COUNT(*) AS cnt FROM {tbl} GROUP BY {col} ORDER BY cnt DESC LIMIT 200"
            );
            let mut stmt = guard
                .prepare(&sql)
                .map_err(|e| format!("Failed preparing distinct query: {}", e))?;
            let rows = stmt
                .query_map([], |r| {
                    Ok(DistinctValueCount {
                        value: r.get::<_, Option<String>>(0)?,
                        count: r.get::<_, i64>(1)?,
                    })
                })
                .map_err(|e| format!("Failed executing distinct query: {}", e))?;
            Ok(rows.flatten().collect())
        })
        .await
        .map_err(|e| format!("Task join error: {}", e))?
    }

    /// Executes arbitrary SQL: statements that produce columns return rows
    /// (capped at MAX_SQL_ROWS with `has_more`); others return the affected
    /// row count.

    pub(super) async fn execute_sql_impl(&self, sql: &str) -> Result<QueryResult, String> {
        let conn = self.conn.clone();
        let sql_owned = sql.trim().to_string();

        tokio::task::spawn_blocking(move || {
            let guard = conn.lock().map_err(|e| format!("Lock poisoned: {}", e))?;
            let start = Instant::now();

            let mut stmt = guard
                .prepare(&sql_owned)
                .map_err(|e| format!("SQL error: {}", e))?;

            let col_count = stmt.column_count();
            if col_count > 0 {
                let columns: Vec<QueryColumn> = (0..col_count)
                    .map(|i| {
                        let name = stmt.column_name(i).unwrap_or("?").to_string();
                        QueryColumn {
                            name,
                            data_type: "TEXT".to_string(),
                            is_primary_key: None,
                            is_foreign_key: None,
                        }
                    })
                    .collect();

                let mut rows = Vec::with_capacity(256);
                let mut raw_rows = stmt.query([]).map_err(|e| format!("SQL error: {}", e))?;
                while let Some(row) = raw_rows.next().map_err(|e| format!("Row error: {}", e))? {
                    let mut vals = Vec::with_capacity(col_count);
                    for i in 0..col_count {
                        let v = row
                            .get_ref(i)
                            .map(value_ref_to_json)
                            .unwrap_or(serde_json::Value::Null);
                        vals.push(v);
                    }
                    rows.push(vals);
                    if rows.len() > MAX_SQL_ROWS {
                        break;
                    }
                }
                let has_more = rows.len() > MAX_SQL_ROWS;
                if has_more {
                    rows.truncate(MAX_SQL_ROWS);
                }
                let row_count = rows.len();
                Ok(QueryResult {
                    columns,
                    rows,
                    row_count,
                    affected_rows: None,
                    duration_ms: start.elapsed().as_millis() as u64,
                    sql: sql_owned,
                    has_more: Some(has_more),
                    total_count: None,
                })
            } else {
                let affected = stmt.execute([]).map_err(|e| format!("SQL error: {}", e))? as u64;
                Ok(QueryResult {
                    columns: Vec::new(),
                    rows: Vec::new(),
                    row_count: 0,
                    affected_rows: Some(affected),
                    duration_ms: start.elapsed().as_millis() as u64,
                    sql: sql_owned,
                    has_more: Some(false),
                    total_count: None,
                })
            }
        })
        .await
        .map_err(|e| format!("Task join error: {}", e))?
    }

    /// Builds UPDATE/INSERT/DELETE statements for the grid edits and executes
    /// them sequentially inside the connection lock.

    pub(super) async fn apply_table_edits_impl(
        &self,
        table_name: &str,
        edits: &[CellEdit],
        inserts: &[HashMap<String, serde_json::Value>],
        deletes: &[HashMap<String, serde_json::Value>],
    ) -> Result<Vec<String>, String> {
        let statements = build_edit_statements(table_name, '"', edits, inserts, deletes)?;
        let conn = self.conn.clone();
        let stmts_clone = statements.clone();

        tokio::task::spawn_blocking(move || -> Result<Vec<String>, String> {
            let guard = conn.lock().map_err(|e| format!("Lock poisoned: {}", e))?;
            for sql in &stmts_clone {
                guard
                    .execute(sql, [])
                    .map_err(|e| format!("Failed executing '{}': {}", sql, e))?;
            }
            Ok(stmts_clone)
        })
        .await
        .map_err(|e| format!("Task join error: {}", e))?
    }

    /// SQLite has no server-side extensions — always returns an empty list.

    pub(super) async fn commit_impl(&self) -> Result<(), String> {
        let conn = self.conn.clone();
        tokio::task::spawn_blocking(move || {
            let guard = conn.lock().map_err(|e| format!("Lock poisoned: {}", e))?;
            let _ = guard.execute_batch("COMMIT;");
            Ok(())
        })
        .await
        .map_err(|e| format!("Task join error: {}", e))?
    }

    /// Rollbacks any open transaction on the connection.

    pub(super) async fn rollback_impl(&self) -> Result<(), String> {
        let conn = self.conn.clone();
        tokio::task::spawn_blocking(move || {
            let guard = conn.lock().map_err(|e| format!("Lock poisoned: {}", e))?;
            let _ = guard.execute_batch("ROLLBACK;");
            Ok(())
        })
        .await
        .map_err(|e| format!("Task join error: {}", e))?
    }
}
