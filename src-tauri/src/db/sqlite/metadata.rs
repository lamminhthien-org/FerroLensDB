//! SQLite schema and table metadata introspection and global search.

use super::SqliteAdapter;
use crate::db::{matches_query, quote_ident, DatabaseAdapter};
use crate::models::{
    ColumnInfo, DataTypeInfo, DbEngine, ForeignKeyInfo, IndexInfo, KeyInfo, SchemaMetadata,
    SearchHit, SequenceInfo, TableMetadata, TriggerInfo,
};
use rusqlite::Connection;
use std::collections::{HashMap, HashSet};

/// Returns the list of common SQLite data types exposed to the frontend
/// (for schema creation UIs).
fn sqlite_data_types() -> Vec<DataTypeInfo> {
    vec![
        DataTypeInfo { name: "INTEGER".into(), category: "number".into() },
        DataTypeInfo { name: "INT".into(), category: "number".into() },
        DataTypeInfo { name: "REAL".into(), category: "number".into() },
        DataTypeInfo { name: "NUMERIC".into(), category: "number".into() },
        DataTypeInfo { name: "TEXT".into(), category: "string".into() },
        DataTypeInfo { name: "VARCHAR".into(), category: "string".into() },
        DataTypeInfo { name: "BLOB".into(), category: "binary".into() },
        DataTypeInfo { name: "BOOLEAN".into(), category: "boolean".into() },
        DataTypeInfo { name: "DATE".into(), category: "date".into() },
        DataTypeInfo { name: "DATETIME".into(), category: "date".into() },
    ]
}

/// Inspects a single SQLite table's schema: columns, foreign keys (via
/// `PRAGMA foreign_key_list`), indexes, incoming references, triggers, and DDL,
/// returning full `TableMetadata`.
fn introspect_table(conn: &Connection, table_name: &str) -> Result<TableMetadata, String> {
    let q_table = quote_ident(table_name, '"');

    // Table type and DDL from sqlite_master
    let (table_type, ddl): (String, String) = conn
        .query_row(
            "SELECT UPPER(type), COALESCE(sql, '') FROM sqlite_master WHERE name = ?1 AND type IN ('table', 'view')",
            [table_name],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap_or_else(|_| ("TABLE".to_string(), String::new()));

    // Foreign keys
    let mut fk_stmt = conn
        .prepare(&format!("PRAGMA foreign_key_list({})", q_table))
        .map_err(|e| format!("PRAGMA foreign_key_list failed: {}", e))?;

    let mut fk_groups: HashMap<i64, ForeignKeyInfo> = HashMap::new();
    let mut fk_cols_set: HashSet<String> = HashSet::new();

    let fk_rows = fk_stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, Option<String>>(5)?,
                row.get::<_, Option<String>>(6)?,
            ))
        })
        .map_err(|e| format!("Failed reading foreign keys: {}", e))?;

    for row in fk_rows.flatten() {
        let (id, ref_table, from_col, to_col, on_update, on_delete) = row;
        fk_cols_set.insert(from_col.clone());
        let entry = fk_groups.entry(id).or_insert_with(|| ForeignKeyInfo {
            name: format!("fk_{}_{}", table_name, id),
            columns: Vec::new(),
            referenced_table: ref_table,
            referenced_columns: Vec::new(),
            on_update,
            on_delete,
        });
        entry.columns.push(from_col);
        if let Some(tc) = to_col {
            entry.referenced_columns.push(tc);
        }
    }
    let foreign_keys: Vec<ForeignKeyInfo> = fk_groups.into_values().collect();

    // Columns via PRAGMA table_info
    let mut col_stmt = conn
        .prepare(&format!("PRAGMA table_info({})", q_table))
        .map_err(|e| format!("PRAGMA table_info failed: {}", e))?;

    let mut columns = Vec::new();
    let mut pk_cols: Vec<(i64, String)> = Vec::new();

    let col_rows = col_stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, i64>(5)?,
            ))
        })
        .map_err(|e| format!("Failed reading columns: {}", e))?;

    let ddl_upper = ddl.to_uppercase();
    for row in col_rows.flatten() {
        let (cid, name, data_type, notnull, dflt_value, pk) = row;
        let is_pk = pk > 0;
        if is_pk {
            pk_cols.push((pk, name.clone()));
        }
        let auto_inc = is_pk && ddl_upper.contains("AUTOINCREMENT");
        columns.push(ColumnInfo {
            name: name.clone(),
            ordinal: cid + 1,
            data_type: if data_type.is_empty() {
                "ANY".to_string()
            } else {
                data_type
            },
            length: None,
            not_null: notnull != 0,
            auto_increment: auto_inc,
            default_value: dflt_value,
            is_primary_key: is_pk,
            is_foreign_key: fk_cols_set.contains(&name),
            description: None,
        });
    }

    pk_cols.sort_by_key(|(ord, _)| *ord);
    let mut keys = Vec::new();
    if !pk_cols.is_empty() {
        keys.push(KeyInfo {
            name: format!("pk_{}", table_name),
            key_type: "PRIMARY".to_string(),
            columns: pk_cols.into_iter().map(|(_, c)| c).collect(),
        });
    }

    // Indexes via PRAGMA index_list + PRAGMA index_info
    let mut indexes = Vec::new();
    if let Ok(mut idx_stmt) = conn.prepare(&format!("PRAGMA index_list({})", q_table)) {
        let idx_list: Vec<(String, bool, String)> = idx_stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)? != 0,
                    row.get::<_, String>(3).unwrap_or_default(),
                ))
            })
            .ok()
            .map(|rows| rows.flatten().collect())
            .unwrap_or_default();

        for (idx_name, unique, origin) in idx_list {
            let mut idx_cols = Vec::new();
            if let Ok(mut info_stmt) =
                conn.prepare(&format!("PRAGMA index_info({})", quote_ident(&idx_name, '"')))
            {
                if let Ok(rows) = info_stmt.query_map([], |r| r.get::<_, Option<String>>(2)) {
                    for col in rows.flatten().flatten() {
                        idx_cols.push(col);
                    }
                }
            }
            if unique && origin == "u" {
                keys.push(KeyInfo {
                    name: idx_name.clone(),
                    key_type: "UNIQUE".to_string(),
                    columns: idx_cols.clone(),
                });
            }
            indexes.push(IndexInfo {
                name: idx_name,
                table_name: table_name.to_string(),
                unique,
                columns: idx_cols,
            });
        }
    }

    // Triggers for this table
    let mut triggers = Vec::new();
    if let Ok(mut trig_stmt) = conn.prepare(
        "SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ?1",
    ) {
        if let Ok(rows) = trig_stmt.query_map([table_name], |r| {
            Ok(TriggerInfo {
                name: r.get(0)?,
                table_name: r.get(1)?,
                timing: None,
                event: None,
                definition: r.get(2)?,
            })
        }) {
            triggers = rows.flatten().collect();
        }
    }

    // Incoming references (foreign keys in any table referencing this table)
    let mut references = Vec::new();
    if let Ok(mut tbl_stmt) = conn.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    ) {
        let all_tables: Vec<String> = tbl_stmt
            .query_map([], |r| r.get::<_, String>(0))
            .ok()
            .map(|rows| rows.flatten().collect())
            .unwrap_or_default();

        for other_table in all_tables {
            if let Ok(mut fk_stmt) = conn.prepare(&format!(
                "PRAGMA foreign_key_list({})",
                quote_ident(&other_table, '"')
            )) {
                let mut ref_map: HashMap<i64, ForeignKeyInfo> = HashMap::new();
                if let Ok(rows) = fk_stmt.query_map([], |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, String>(4).unwrap_or_default(),
                        row.get::<_, String>(5).ok(),
                        row.get::<_, String>(6).ok(),
                    ))
                }) {
                    for r in rows.flatten() {
                        let (id, target_tbl, from_col, to_col, on_upd, on_del) = r;
                        if target_tbl.eq_ignore_ascii_case(table_name) {
                            let entry = ref_map.entry(id).or_insert_with(|| ForeignKeyInfo {
                                name: format!("fk_{}_{}", other_table, id),
                                columns: Vec::new(),
                                referenced_table: other_table.clone(),
                                referenced_columns: Vec::new(),
                                on_update: on_upd,
                                on_delete: on_del,
                            });
                            entry.columns.push(from_col);
                            entry.referenced_columns.push(to_col);
                        }
                    }
                }
                references.extend(ref_map.into_values());
            }
        }
    }

    Ok(TableMetadata {
        name: table_name.to_string(),
        schema: Some("main".to_string()),
        table_type,
        description: None,
        columns,
        keys,
        foreign_keys,
        indexes,
        references,
        triggers,
        ddl,
    })
}

/// Returns the list of `IndexInfo` for a SQLite table (via `PRAGMA index_list`
/// and `PRAGMA index_info`).
fn get_table_indexes(conn: &Connection, table_name: &str) -> Vec<IndexInfo> {
    let q_table = quote_ident(table_name, '"');
    let mut indexes = Vec::new();
    if let Ok(mut idx_stmt) = conn.prepare(&format!("PRAGMA index_list({})", q_table)) {
        let idx_list: Vec<(String, bool)> = idx_stmt
            .query_map([], |row| {
                Ok((row.get::<_, String>(1)?, row.get::<_, i64>(2)? != 0))
            })
            .ok()
            .map(|rows| rows.flatten().collect())
            .unwrap_or_default();

        for (idx_name, unique) in idx_list {
            let mut idx_cols = Vec::new();
            if let Ok(mut info_stmt) =
                conn.prepare(&format!("PRAGMA index_info({})", quote_ident(&idx_name, '"')))
            {
                if let Ok(rows) = info_stmt.query_map([], |r| r.get::<_, Option<String>>(2)) {
                    for col in rows.flatten().flatten() {
                        idx_cols.push(col);
                    }
                }
            }
            indexes.push(IndexInfo {
                name: idx_name,
                table_name: table_name.to_string(),
                unique,
                columns: idx_cols,
            });
        }
    }
    indexes
}

/// Returns the primary key set, foreign key set, and column→type map for a
/// SQLite table (via `PRAGMA table_info` and `PRAGMA foreign_key_list`).
pub(super) fn get_table_columns_and_pk(
    conn: &Connection,
    table_name: &str,
) -> (HashSet<String>, HashSet<String>, HashMap<String, String>) {
    let q_table = quote_ident(table_name, '"');
    let mut pk_set = HashSet::new();
    let mut fk_set = HashSet::new();
    let mut col_type_map = HashMap::new();

    if let Ok(mut col_stmt) = conn.prepare(&format!("PRAGMA table_info({})", q_table)) {
        if let Ok(rows) = col_stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i64>(5)?,
            ))
        }) {
            for (name, data_type, pk) in rows.flatten() {
                if pk > 0 {
                    pk_set.insert(name.clone());
                }
                let dt = if data_type.is_empty() {
                    "ANY".to_string()
                } else {
                    data_type
                };
                col_type_map.insert(name, dt);
            }
        }
    }

    if let Ok(mut fk_stmt) = conn.prepare(&format!("PRAGMA foreign_key_list({})", q_table)) {
        if let Ok(rows) = fk_stmt.query_map([], |row| row.get::<_, String>(3)) {
            for from_col in rows.flatten() {
                fk_set.insert(from_col);
            }
        }
    }

    (pk_set, fk_set, col_type_map)
}


impl SqliteAdapter {
    pub(super) async fn get_schema_metadata_impl(&self, connection_id: &str) -> Result<SchemaMetadata, String> {
        let conn = self.conn.clone();
        let conn_id = connection_id.to_string();
        let db_name = self.db_display_name();

        tokio::task::spawn_blocking(move || {
            let guard = conn.lock().map_err(|e| format!("Lock poisoned: {}", e))?;

            let mut tables = Vec::new();
            let mut views = Vec::new();
            let mut triggers = Vec::new();

            {
                let mut stmt = guard
                    .prepare(
                        "SELECT type, name, tbl_name, sql FROM sqlite_master
                         WHERE name NOT LIKE 'sqlite_%'
                         ORDER BY name",
                    )
                    .map_err(|e| format!("Failed querying sqlite_master: {}", e))?;
                let rows = stmt
                    .query_map([], |r| {
                        Ok((
                            r.get::<_, String>(0)?,
                            r.get::<_, String>(1)?,
                            r.get::<_, Option<String>>(2)?,
                            r.get::<_, Option<String>>(3)?,
                        ))
                    })
                    .map_err(|e| format!("Failed reading sqlite_master: {}", e))?;

                for row in rows.flatten() {
                    match row.0.as_str() {
                        "table" => tables.push(row.1),
                        "view" => views.push(row.1),
                        "trigger" => triggers.push(TriggerInfo {
                            name: row.1,
                            table_name: row.2.unwrap_or_default(),
                            timing: None,
                            event: None,
                            definition: row.3,
                        }),
                        _ => {}
                    }
                }
            }

            let mut indexes = Vec::new();
            for tbl in &tables {
                indexes.extend(get_table_indexes(&guard, tbl));
            }

            let mut sequences = Vec::new();
            if let Ok(mut seq_stmt) = guard.prepare("SELECT name, seq FROM sqlite_sequence") {
                if let Ok(rows) = seq_stmt.query_map([], |r| {
                    Ok(SequenceInfo {
                        name: r.get(0)?,
                        current_value: r.get(1).ok(),
                    })
                }) {
                    sequences = rows.flatten().collect();
                }
            }

            Ok(SchemaMetadata {
                connection_id: conn_id,
                engine: DbEngine::Sqlite,
                database_name: db_name,
                tables,
                views,
                indexes,
                sequences,
                triggers,
                data_types: sqlite_data_types(),
                extensions: Vec::new(),
                schemas: Vec::new(),
                event_triggers: Vec::new(),
                event_trigger_details: Vec::new(),
                publications: Vec::new(),
                subscriptions: Vec::new(),
                subscription_details: Vec::new(),
                tablespaces: Vec::new(),
                foreign_data_wrappers: Vec::new(),
                foreign_servers: Vec::new(),
                settings: Vec::new(),
                roles: Vec::new(),
                database_properties: None,
                databases: Vec::new(),
            })
        })
        .await
        .map_err(|e| format!("Task join error: {}", e))?
    }

    /// Returns full metadata for one table via `introspect_table`, running on
    /// the blocking thread pool.

    pub(super) async fn get_table_metadata_impl(&self, table_name: &str) -> Result<TableMetadata, String> {
        let conn = self.conn.clone();
        let tbl = table_name.to_string();
        tokio::task::spawn_blocking(move || {
            let guard = conn.lock().map_err(|e| format!("Lock poisoned: {}", e))?;
            introspect_table(&guard, &tbl)
        })
        .await
        .map_err(|e| format!("Task join error: {}", e))?
    }

    /// Fetches one page of rows with a paginated `SELECT *` (fetching
    /// limit+1 rows to detect `has_more`), attaching PK/FK flags to columns
    /// and the total row count when reading the first page.

    pub(super) async fn search_impl(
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
            for view in &schema.views {
                if matches_query(view, query, case_sensitive) {
                    hits.push(SearchHit {
                        connection_id: connection_id.to_string(),
                        connection_name: connection_name.to_string(),
                        object_type: "View".to_string(),
                        object_name: view.clone(),
                        table_name: Some(view.clone()),
                        snippet: None,
                    });
                }
            }
            for idx in &schema.indexes {
                if matches_query(&idx.name, query, case_sensitive) {
                    hits.push(SearchHit {
                        connection_id: connection_id.to_string(),
                        connection_name: connection_name.to_string(),
                        object_type: "Index".to_string(),
                        object_name: idx.name.clone(),
                        table_name: Some(idx.table_name.clone()),
                        snippet: None,
                    });
                }
            }
        } else {
            // fulltext search across table rows
            for tbl in &schema.tables {
                if hits.len() >= limit {
                    break;
                }
                let res = self.query_table_data(tbl, None, None, 200, 0).await;
                if let Ok(qr) = res {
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
