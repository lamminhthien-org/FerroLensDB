//! PostgreSQL query execution, pagination, editing, and search.

use super::{pg_cell_to_json, PostgresAdapter, MAX_SQL_ROWS};
use sqlx::postgres::PgRow;
use crate::db::{build_edit_statements, matches_query, quote_ident};
use crate::models::{
    CellEdit, ColumnInfo, CreateEventTriggerRequest, CreateFunctionRequest,
    CreatePublicationRequest, CreateRoleRequest, CreateSubscriptionRequest,
    CreateTablespaceRequest, CreateTriggerRequest, CreateViewRequest,
    DataTypeInfo, DatabasePropertiesInfo, DbEngine, DbRoleInfo, DbSettingInfo, DistinctValueCount,
    EventTriggerInfo, ExtensionInfo, ForeignKeyInfo, IndexInfo, KeyInfo, QueryColumn, QueryResult,
    RoleDetailInfo, RolePermissionEntry, RolePermissionUpdateRequest, SchemaMetadata,
    SchemaObjectGroup, SearchHit, SequenceInfo, SubscriptionInfo, TableMetadata, TriggerInfo,
    UpdateRoleRequest, UpdateSubscriptionRequest,
};
use sqlx::{Column, Row, TypeInfo, ValueRef};
use std::collections::{HashMap, HashSet};
use std::time::Instant;

impl PostgresAdapter {
    pub(super) async fn query_table_data(
        &self,
        table_name: &str,
        where_clause: Option<&str>,
        order_by: Option<&str>,
        limit: i64,
        offset: i64,
    ) -> Result<QueryResult, String> {
        let mut sql = format!("SELECT * FROM {}", quote_ident(table_name, '"'));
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
            let mut count_sql = format!("SELECT COUNT(*) FROM {}", quote_ident(table_name, '"'));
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

    /// Returns the most frequent distinct values (up to 200) for a column with their
    /// occurrence counts, ordered by count descending, to populate the grid's
    /// column filter menu.
    pub(super) async fn get_distinct_values(
        &self,
        table_name: &str,
        column_name: &str,
    ) -> Result<Vec<DistinctValueCount>, String> {
        let tbl = quote_ident(table_name, '"');
        let col = quote_ident(column_name, '"');
        let sql = format!(
            "SELECT CAST({col} AS TEXT) AS val, COUNT(*) AS cnt FROM {tbl} GROUP BY {col} ORDER BY cnt DESC LIMIT 200"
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

    /// Executes arbitrary SQL with no schema scoping by delegating to
    /// `execute_sql_in_schema`.
    pub(super) async fn execute_sql(&self, sql: &str) -> Result<QueryResult, String> {
        self.execute_sql_in_schema(sql, None).await
    }

    /// Executes arbitrary SQL, optionally setting `search_path` to the given schema
    /// first. Row-returning statements are truncated at 10,000 rows with `has_more`
    /// set; other statements report the affected row count.
    pub(super) async fn execute_sql_in_schema(
        &self,
        sql: &str,
        schema: Option<&str>,
    ) -> Result<QueryResult, String> {
        let trimmed = sql.trim();
        let start = Instant::now();
        let first_word = trimmed
            .split_whitespace()
            .next()
            .unwrap_or("")
            .to_uppercase();

        let returns_rows = matches!(
            first_word.as_str(),
            "SELECT" | "WITH" | "SHOW" | "EXPLAIN" | "VALUES" | "TABLE"
        ) || trimmed.to_uppercase().contains(" RETURNING ");

        let mut conn = self
            .pool
            .acquire()
            .await
            .map_err(|e| format!("Failed acquiring connection: {}", e))?;

        if let Some(s) = schema.map(str::trim).filter(|s| !s.is_empty()) {
            let set_path = if s == "public" {
                "SET search_path TO \"public\"".to_string()
            } else {
                format!("SET search_path TO {}, \"public\"", quote_ident(s, '"'))
            };
            sqlx::query(&set_path)
                .execute(&mut *conn)
                .await
                .map_err(|e| format!("Failed setting search_path to '{}': {}", s, e))?;
        }

        if returns_rows {
            let mut raw_rows = sqlx::query(trimmed)
                .fetch_all(&mut *conn)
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
            let convert_rows = |raw_rows: Vec<PgRow>| -> Vec<Vec<serde_json::Value>> {
                let mut rows = Vec::with_capacity(raw_rows.len());
                for r in raw_rows.into_iter() {
                    let len = r.len();
                    let mut row_vals = Vec::with_capacity(len);
                    for i in 0..len {
                        row_vals.push(pg_cell_to_json(&r, i));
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
            let done = sqlx::query(trimmed)
                .execute(&mut *conn)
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

    /// Applies grid edits (cell updates, inserts, deletes) to a table using
    /// PostgreSQL double-quoted identifiers, executing and returning each generated
    /// statement.
    pub(super) async fn apply_table_edits(
        &self,
        table_name: &str,
        edits: &[CellEdit],
        inserts: &[HashMap<String, serde_json::Value>],
        deletes: &[HashMap<String, serde_json::Value>],
    ) -> Result<Vec<String>, String> {
        let statements = build_edit_statements(table_name, '"', edits, inserts, deletes)?;
        for sql in &statements {
            sqlx::query(sql)
                .execute(&self.pool)
                .await
                .map_err(|e| format!("Failed executing '{}': {}", sql, e))?;
        }
        Ok(statements)
    }

    /// Returns available extensions with install status and version info, installed
    /// ones listed first. Yields an empty list on Redshift (which lacks extension
    /// support) or when the catalog query fails.
    pub(super) async fn search(
        &self,
        connection_id: &str,
        connection_name: &str,
        query: &str,
        mode: &str,
        max_rows: i64,
        case_sensitive: bool,
    ) -> Result<Vec<SearchHit>, String> {
        let schema = self.get_schema_metadata(connection_id).await?;
        let mut hits = Vec::new();
        let limit = max_rows.max(1) as usize;

        if mode == "metadata" {
            for tbl in &schema.tables {
                if matches_query(tbl, query, case_sensitive) {
                    hits.push(SearchHit {
                        connection_id: connection_id.to_string(),
                        connection_name: connection_name.to_string(),
                        object_type: "Table".to_string(),
                        object_name: tbl.clone(),
                        table_name: Some(tbl.clone()),
                        snippet: None,
                    });
                }
                if let Ok(meta) = self.get_table_metadata(tbl).await {
                    for col in meta.columns {
                        if matches_query(&col.name, query, case_sensitive) {
                            hits.push(SearchHit {
                                connection_id: connection_id.to_string(),
                                connection_name: connection_name.to_string(),
                                object_type: "Column".to_string(),
                                object_name: col.name,
                                table_name: Some(tbl.clone()),
                                snippet: Some(col.data_type),
                            });
                        }
                    }
                }
                if hits.len() >= limit {
                    hits.truncate(limit);
                    return Ok(hits);
                }
            }
        } else {
            for tbl in &schema.tables {
                if hits.len() >= limit {
                    break;
                }
                if let Ok(qr) = self.query_table_data(tbl, None, None, 200, 0).await {
                    for (row_idx, row) in qr.rows.iter().enumerate() {
                        for (col_idx, cell) in row.iter().enumerate() {
                            let s = match cell {
                                serde_json::Value::Null => continue,
                                serde_json::Value::String(st) => st.clone(),
                                other => other.to_string(),
                            };
                            if matches_query(&s, query, case_sensitive) {
                                let col_name = qr
                                    .columns
                                    .get(col_idx)
                                    .map(|c| c.name.clone())
                                    .unwrap_or_else(|| format!("col_{}", col_idx));
                                hits.push(SearchHit {
                                    connection_id: connection_id.to_string(),
                                    connection_name: connection_name.to_string(),
                                    object_type: "Row".to_string(),
                                    object_name: format!("{} [row {}]", col_name, row_idx + 1),
                                    table_name: Some(tbl.clone()),
                                    snippet: Some(s),
                                });
                                if hits.len() >= limit {
                                    return Ok(hits);
                                }
                            }
                        }
                    }
                }
            }
        }

        hits.truncate(limit);
        Ok(hits)
    }

}
