//! MySQL / MariaDB query execution, pagination, distinct values, and inline edits.

use super::MysqlAdapter;
use crate::db::{build_edit_statements, quote_ident, DatabaseAdapter};
use crate::models::{CellEdit, DistinctValueCount, QueryColumn, QueryResult};
use sqlx::mysql::MySqlRow;
use sqlx::{Column, Row, TypeInfo, ValueRef};
use std::collections::HashMap;
use std::time::Instant;

const MAX_SQL_ROWS: usize = 10_000;

/// (BOOLEAN, TINYINT, INT, BIGINT, FLOAT, DOUBLE, DECIMAL, JSON, DATETIME,
/// TIMESTAMP, DATE, TIME, BLOB / BINARY) and returning Null on missing data.
fn mysql_cell_to_json(row: &MySqlRow, idx: usize) -> serde_json::Value {
    if let Ok(raw) = row.try_get_raw(idx) {
        if raw.is_null() {
            return serde_json::Value::Null;
        }
    }
    let type_name = row.column(idx).type_info().name();
    match type_name {
        "BOOLEAN" | "TINYINT(1)" => row
            .try_get::<bool, _>(idx)
            .map(serde_json::Value::Bool)
            .unwrap_or(serde_json::Value::Null),
        "TINYINT" | "SMALLINT" | "MEDIUMINT" | "INT" | "BIGINT" => row
            .try_get::<i64, _>(idx)
            .map(|v| serde_json::Value::Number(v.into()))
            .unwrap_or(serde_json::Value::Null),
        "TINYINT UNSIGNED" | "SMALLINT UNSIGNED" | "MEDIUMINT UNSIGNED" | "INT UNSIGNED"
        | "BIGINT UNSIGNED" => row
            .try_get::<u64, _>(idx)
            .map(|v| serde_json::Value::Number(v.into()))
            .unwrap_or(serde_json::Value::Null),
        "FLOAT" | "DOUBLE" => row
            .try_get::<f64, _>(idx)
            .ok()
            .and_then(serde_json::Number::from_f64)
            .map(serde_json::Value::Number)
            .unwrap_or(serde_json::Value::Null),
        "DECIMAL" => row
            .try_get::<sqlx::types::BigDecimal, _>(idx)
            .map(|v| serde_json::Value::String(v.to_string()))
            .unwrap_or(serde_json::Value::Null),
        "JSON" => row
            .try_get::<serde_json::Value, _>(idx)
            .map(|v| serde_json::Value::String(v.to_string()))
            .unwrap_or(serde_json::Value::Null),
        "DATETIME" | "TIMESTAMP" => row
            .try_get::<chrono::NaiveDateTime, _>(idx)
            .map(|v| serde_json::Value::String(v.to_string()))
            .or_else(|_| {
                row.try_get::<chrono::DateTime<chrono::Utc>, _>(idx)
                    .map(|v| serde_json::Value::String(v.to_rfc3339()))
            })
            .unwrap_or(serde_json::Value::Null),
        "DATE" => row
            .try_get::<chrono::NaiveDate, _>(idx)
            .map(|v| serde_json::Value::String(v.to_string()))
            .unwrap_or(serde_json::Value::Null),
        "TIME" => row
            .try_get::<chrono::NaiveTime, _>(idx)
            .map(|v| serde_json::Value::String(v.to_string()))
            .unwrap_or(serde_json::Value::Null),
        "BLOB" | "BINARY" | "VARBINARY" => row
            .try_get::<Vec<u8>, _>(idx)
            .map(|bytes| {
                let hex: String = bytes.iter().take(64).map(|b| format!("{:02x}", b)).collect();
                let suffix = if bytes.len() > 64 { "..." } else { "" };
                serde_json::Value::String(format!("0x{}{}", hex, suffix))
            })
            .unwrap_or(serde_json::Value::Null),
        _ => row
            .try_get::<String, _>(idx)
            .map(serde_json::Value::String)
            .unwrap_or(serde_json::Value::Null),
    }
}

/// Returns the list of common MySQL data types exposed to the frontend

impl MysqlAdapter {
    pub(super) async fn query_table_data_impl(
        &self,
        table_name: &str,
        where_clause: Option<&str>,
        order_by: Option<&str>,
        limit: i64,
        offset: i64,
    ) -> Result<QueryResult, String> {
        let mut sql = format!("SELECT * FROM {}", quote_ident(table_name, '`'));
        if let Some(w) = where_clause.map(str::trim).filter(|s| !s.is_empty()) {
            sql.push_str(&format!(" WHERE {}", w));
        }
        if let Some(o) = order_by.map(str::trim).filter(|s| !s.is_empty()) {
            sql.push_str(&format!(" ORDER BY {}", o));
        }
        let fetch_limit = limit.max(1) + 1;
        sql.push_str(&format!(" LIMIT {} OFFSET {}", fetch_limit, offset.max(0)));

        let mut res = self.execute_sql(&sql).await?;
        let has_more = res.rows.len() as i64 > limit.max(1);
        if has_more {
            res.rows.truncate(limit.max(1) as usize);
            res.row_count = res.rows.len();
        }
        res.has_more = Some(has_more);
        if offset <= 0 {
            let mut count_sql = format!("SELECT COUNT(*) FROM {}", quote_ident(table_name, '`'));
            if let Some(w) = where_clause.map(str::trim).filter(|s| !s.is_empty()) {
                count_sql.push_str(&format!(" WHERE {}", w));
            }
            if let Ok(row) = sqlx::query(&count_sql).fetch_one(&self.pool).await {
                if let Ok(c) = row.try_get::<i64, _>(0) {
                    res.total_count = Some(c.max(0) as u64);
                }
            }
        }
        Ok(res)
    }

    /// Returns up to 200 distinct values and their occurrence counts for a column, ordered by frequency.

    pub(super) async fn get_distinct_values_impl(
        &self,
        table_name: &str,
        column_name: &str,
    ) -> Result<Vec<DistinctValueCount>, String> {
        let tbl = quote_ident(table_name, '`');
        let col = quote_ident(column_name, '`');
        let sql = format!(
            "SELECT CAST({col} AS CHAR) AS val, COUNT(*) AS cnt FROM {tbl} GROUP BY {col} ORDER BY cnt DESC LIMIT 200"
        );
        let rows = sqlx::query(&sql)
            .fetch_all(&self.pool)
            .await
            .map_err(|e| format!("Distinct query failed: {}", e))?;

        Ok(rows
            .into_iter()
            .map(|r| DistinctValueCount {
                value: r.try_get::<Option<String>, _>("val").unwrap_or(None),
                count: r.try_get::<i64, _>("cnt").unwrap_or(0),
            })
            .collect())
    }

    /// Executes a SQL statement, returning up to `MAX_SQL_ROWS` rows for read queries or affected row count otherwise.

    pub(super) async fn execute_sql_impl(&self, sql: &str) -> Result<QueryResult, String> {
        let trimmed = sql.trim();
        let start = Instant::now();
        let first_word = trimmed
            .split_whitespace()
            .next()
            .unwrap_or("")
            .to_uppercase();

        let returns_rows = matches!(
            first_word.as_str(),
            "SELECT" | "WITH" | "SHOW" | "EXPLAIN" | "DESCRIBE" | "DESC"
        );

        if returns_rows {
            let mut raw_rows = sqlx::query(trimmed)
                .fetch_all(&self.pool)
                .await
                .map_err(|e| format!("SQL error: {}", e))?;

            let has_more = raw_rows.len() > MAX_SQL_ROWS;
            if has_more {
                raw_rows.truncate(MAX_SQL_ROWS);
            }

            let columns: Vec<QueryColumn> = if let Some(first) = raw_rows.first() {
                first
                    .columns()
                    .iter()
                    .map(|c| QueryColumn {
                        name: c.name().to_string(),
                        data_type: c.type_info().name().to_string(),
                        is_primary_key: None,
                        is_foreign_key: None,
                    })
                    .collect()
            } else {
                Vec::new()
            };

            let row_count = raw_rows.len();
            let convert_rows = |raw_rows: Vec<MySqlRow>| -> Vec<Vec<serde_json::Value>> {
                let mut rows = Vec::with_capacity(raw_rows.len());
                for r in raw_rows.into_iter() {
                    let len = r.len();
                    let mut row_vals = Vec::with_capacity(len);
                    for i in 0..len {
                        row_vals.push(mysql_cell_to_json(&r, i));
                    }
                    rows.push(row_vals);
                }
                rows
            };

            let rows = if row_count > 500 {
                tokio::task::spawn_blocking(move || convert_rows(raw_rows))
                    .await
                    .map_err(|e| format!("Row conversion task failed: {}", e))?
            } else {
                convert_rows(raw_rows)
            };

            Ok(QueryResult {
                columns,
                rows,
                row_count,
                affected_rows: None,
                duration_ms: start.elapsed().as_millis() as u64,
                sql: trimmed.to_string(),
                has_more: Some(has_more),
                total_count: None,
            })
        } else {
            let done = sqlx::raw_sql(trimmed)
                .execute(&self.pool)
                .await
                .map_err(|e| format!("SQL error: {}", e))?;

            Ok(QueryResult {
                columns: Vec::new(),
                rows: Vec::new(),
                row_count: 0,
                affected_rows: Some(done.rows_affected()),
                duration_ms: start.elapsed().as_millis() as u64,
                sql: trimmed.to_string(),
                has_more: Some(false),
                total_count: None,
            })
        }
    }

    /// Generates and executes UPDATE, INSERT, and DELETE statements for pending table grid edits.

    pub(super) async fn apply_table_edits_impl(
        &self,
        table_name: &str,
        edits: &[CellEdit],
        inserts: &[HashMap<String, serde_json::Value>],
        deletes: &[HashMap<String, serde_json::Value>],
    ) -> Result<Vec<String>, String> {
        let statements = build_edit_statements(table_name, '`', edits, inserts, deletes)?;
        for sql in &statements {
            sqlx::query(sql)
                .execute(&self.pool)
                .await
                .map_err(|e| format!("Failed executing '{}': {}", sql, e))?;
        }
        Ok(statements)
    }

}
