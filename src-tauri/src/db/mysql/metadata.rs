//! MySQL / MariaDB schema and table metadata introspection and global search.

use super::MysqlAdapter;
use crate::db::{matches_query, quote_ident, DatabaseAdapter};
use crate::models::{
    ColumnInfo, DataTypeInfo, DbEngine, ForeignKeyInfo, IndexInfo, KeyInfo, SchemaMetadata,
    SearchHit, TableMetadata, TriggerInfo,
};
use sqlx::Row;
use std::collections::{HashMap, HashSet};

fn mysql_data_types() -> Vec<DataTypeInfo> {
    vec![
        DataTypeInfo { name: "INT".into(), category: "number".into() },
        DataTypeInfo { name: "BIGINT".into(), category: "number".into() },
        DataTypeInfo { name: "DECIMAL".into(), category: "number".into() },
        DataTypeInfo { name: "DOUBLE".into(), category: "number".into() },
        DataTypeInfo { name: "VARCHAR".into(), category: "string".into() },
        DataTypeInfo { name: "TEXT".into(), category: "string".into() },
        DataTypeInfo { name: "BOOLEAN".into(), category: "boolean".into() },
        DataTypeInfo { name: "DATETIME".into(), category: "date".into() },
        DataTypeInfo { name: "TIMESTAMP".into(), category: "date".into() },
        DataTypeInfo { name: "DATE".into(), category: "date".into() },
        DataTypeInfo { name: "JSON".into(), category: "other".into() },
        DataTypeInfo { name: "BLOB".into(), category: "binary".into() },
    ]
}

/// Returns the value of a column as a String, falling back to UTF-8 bytes if needed.
fn get_mysql_str(row: &sqlx::mysql::MySqlRow, col: &str) -> String {
    row.try_get::<String, _>(col)
        .or_else(|_| {
            row.try_get::<Vec<u8>, _>(col)
                .map(|b| String::from_utf8_lossy(&b).to_string())
        })
        .unwrap_or_default()
}

/// Returns an optional column value as a String, converting UTF‑8 bytes when necessary.
fn get_mysql_opt_str(row: &sqlx::mysql::MySqlRow, col: &str) -> Option<String> {
    row.try_get::<Option<String>, _>(col)
        .ok()
        .flatten()
        .or_else(|| {
            row.try_get::<Option<Vec<u8>>, _>(col)
                .ok()
                .flatten()
                .map(|b| String::from_utf8_lossy(&b).to_string())
        })
}


impl MysqlAdapter {
    pub(super) async fn get_schema_metadata_impl(&self, connection_id: &str) -> Result<SchemaMetadata, String> {
        let table_rows = sqlx::query(
            "SELECT CAST(TABLE_NAME AS CHAR) AS table_name, CAST(TABLE_TYPE AS CHAR) AS table_type
             FROM INFORMATION_SCHEMA.TABLES
             WHERE TABLE_SCHEMA = DATABASE()
             ORDER BY TABLE_NAME",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(|e| format!("Failed listing MySQL tables: {}", e))?;

        let mut tables = Vec::new();
        let mut views = Vec::new();
        for r in table_rows {
            let name = get_mysql_str(&r, "table_name");
            let ttype = get_mysql_str(&r, "table_type");
            if name.is_empty() {
                continue;
            }
            if ttype.to_uppercase().contains("VIEW") {
                views.push(name);
            } else {
                tables.push(name);
            }
        }

        let mut indexes = Vec::new();
        if let Ok(idx_rows) = sqlx::query(
            "SELECT CAST(INDEX_NAME AS CHAR) AS index_name, CAST(TABLE_NAME AS CHAR) AS table_name,
                    NON_UNIQUE, CAST(COLUMN_NAME AS CHAR) AS column_name
             FROM INFORMATION_SCHEMA.STATISTICS
             WHERE TABLE_SCHEMA = DATABASE()
             ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX",
        )
        .fetch_all(&self.pool)
        .await
        {
            let mut idx_map: HashMap<(String, String), IndexInfo> = HashMap::new();
            for r in idx_rows {
                let iname = get_mysql_str(&r, "index_name");
                let tname = get_mysql_str(&r, "table_name");
                let col = get_mysql_str(&r, "column_name");
                let non_unique: i64 = r.try_get("NON_UNIQUE").unwrap_or(1);
                let entry = idx_map
                    .entry((tname.clone(), iname.clone()))
                    .or_insert_with(|| IndexInfo {
                        name: iname,
                        table_name: tname,
                        unique: non_unique == 0,
                        columns: Vec::new(),
                    });
                if !col.is_empty() {
                    entry.columns.push(col);
                }
            }
            indexes = idx_map.into_values().collect();
        }

        let mut triggers = Vec::new();
        if let Ok(trig_rows) = sqlx::query(
            "SELECT CAST(TRIGGER_NAME AS CHAR) AS trigger_name,
                    CAST(EVENT_OBJECT_TABLE AS CHAR) AS event_object_table,
                    CAST(ACTION_TIMING AS CHAR) AS action_timing,
                    CAST(EVENT_MANIPULATION AS CHAR) AS event_manipulation,
                    CAST(ACTION_STATEMENT AS CHAR) AS action_statement
             FROM INFORMATION_SCHEMA.TRIGGERS
             WHERE TRIGGER_SCHEMA = DATABASE()
             ORDER BY TRIGGER_NAME",
        )
        .fetch_all(&self.pool)
        .await
        {
            for r in trig_rows {
                triggers.push(TriggerInfo {
                    name: get_mysql_str(&r, "trigger_name"),
                    table_name: get_mysql_str(&r, "event_object_table"),
                    timing: get_mysql_opt_str(&r, "action_timing"),
                    event: get_mysql_opt_str(&r, "event_manipulation"),
                    definition: get_mysql_opt_str(&r, "action_statement"),
                });
            }
        }

        let extensions = self.list_extensions().await.unwrap_or_default();

        let mut databases: Vec<String> = Vec::new();
        if self.show_all_databases {
            if let Ok(rows) = sqlx::query(
                "SELECT CAST(SCHEMA_NAME AS CHAR) AS schema_name
                 FROM INFORMATION_SCHEMA.SCHEMATA
                 ORDER BY CASE WHEN SCHEMA_NAME = DATABASE() THEN 0 ELSE 1 END, SCHEMA_NAME",
            )
            .fetch_all(&self.pool)
            .await
            {
                for r in rows {
                    let name = get_mysql_str(&r, "schema_name");
                    if !name.is_empty() {
                        databases.push(name);
                    }
                }
            }
        }
        if databases.is_empty() && !self.database.is_empty() {
            databases.push(self.database.clone());
        }

        Ok(SchemaMetadata {
            connection_id: connection_id.to_string(),
            engine: DbEngine::Mysql,
            database_name: self.database.clone(),
            tables,
            views,
            indexes,
            sequences: Vec::new(),
            triggers,
            data_types: mysql_data_types(),
            extensions,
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
            databases,
        })
    }

    /// Introspects a table's columns, keys, foreign keys, incoming references, indexes, triggers, and DDL.

    pub(super) async fn get_table_metadata_impl(&self, table_name: &str) -> Result<TableMetadata, String> {
        let fk_rows = sqlx::query(
            "SELECT CAST(CONSTRAINT_NAME AS CHAR) AS constraint_name,
                    CAST(COLUMN_NAME AS CHAR) AS column_name,
                    CAST(REFERENCED_TABLE_NAME AS CHAR) AS referenced_table_name,
                    CAST(REFERENCED_COLUMN_NAME AS CHAR) AS referenced_column_name
             FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND REFERENCED_TABLE_NAME IS NOT NULL",
        )
        .bind(table_name)
        .fetch_all(&self.pool)
        .await
        .unwrap_or_default();

        let mut fk_set = HashSet::new();
        let mut fk_map: HashMap<String, ForeignKeyInfo> = HashMap::new();
        for r in fk_rows {
            let cname = get_mysql_str(&r, "constraint_name");
            let col = get_mysql_str(&r, "column_name");
            let ref_tbl = get_mysql_str(&r, "referenced_table_name");
            let ref_col = get_mysql_str(&r, "referenced_column_name");
            fk_set.insert(col.clone());
            let entry = fk_map.entry(cname.clone()).or_insert_with(|| ForeignKeyInfo {
                name: cname,
                columns: Vec::new(),
                referenced_table: ref_tbl,
                referenced_columns: Vec::new(),
                on_update: None,
                on_delete: None,
            });
            entry.columns.push(col);
            entry.referenced_columns.push(ref_col);
        }
        let foreign_keys: Vec<ForeignKeyInfo> = fk_map.into_values().collect();

        // Incoming references
        let ref_rows = sqlx::query(
            "SELECT CAST(CONSTRAINT_NAME AS CHAR) AS constraint_name,
                    CAST(TABLE_NAME AS CHAR) AS source_table,
                    CAST(COLUMN_NAME AS CHAR) AS source_column,
                    CAST(REFERENCED_COLUMN_NAME AS CHAR) AS target_column
             FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
             WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = ?",
        )
        .bind(table_name)
        .fetch_all(&self.pool)
        .await
        .unwrap_or_default();

        let mut ref_map: HashMap<String, ForeignKeyInfo> = HashMap::new();
        for r in ref_rows {
            let cname = get_mysql_str(&r, "constraint_name");
            let src_tbl = get_mysql_str(&r, "source_table");
            let src_col = get_mysql_str(&r, "source_column");
            let tgt_col = get_mysql_str(&r, "target_column");
            let entry = ref_map.entry(cname.clone()).or_insert_with(|| ForeignKeyInfo {
                name: cname,
                columns: Vec::new(),
                referenced_table: src_tbl,
                referenced_columns: Vec::new(),
                on_update: None,
                on_delete: None,
            });
            entry.columns.push(src_col);
            entry.referenced_columns.push(tgt_col);
        }
        let references: Vec<ForeignKeyInfo> = ref_map.into_values().collect();

        let col_rows = sqlx::query(
            "SELECT CAST(COLUMN_NAME AS CHAR) AS column_name,
                    ORDINAL_POSITION,
                    CAST(COLUMN_TYPE AS CHAR) AS column_type,
                    CHARACTER_MAXIMUM_LENGTH,
                    CAST(IS_NULLABLE AS CHAR) AS is_nullable,
                    CAST(COLUMN_DEFAULT AS CHAR) AS column_default,
                    CAST(COLUMN_KEY AS CHAR) AS column_key,
                    CAST(EXTRA AS CHAR) AS extra,
                    CAST(COLUMN_COMMENT AS CHAR) AS column_comment
             FROM INFORMATION_SCHEMA.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
             ORDER BY ORDINAL_POSITION",
        )
        .bind(table_name)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| format!("Failed fetching MySQL columns: {}", e))?;

        let mut columns = Vec::new();
        let mut pk_cols = Vec::new();
        for r in col_rows {
            let name = get_mysql_str(&r, "column_name");
            let ordinal: u64 = r.try_get("ORDINAL_POSITION").unwrap_or(0);
            let data_type = get_mysql_str(&r, "column_type");
            let length: Option<i64> = r
                .try_get::<Option<i64>, _>("CHARACTER_MAXIMUM_LENGTH")
                .ok()
                .flatten()
                .or_else(|| {
                    r.try_get::<Option<u64>, _>("CHARACTER_MAXIMUM_LENGTH")
                        .ok()
                        .flatten()
                        .map(|l| l as i64)
                });
            let is_nullable = get_mysql_str(&r, "is_nullable");
            let default_value = get_mysql_opt_str(&r, "column_default");
            let col_key = get_mysql_str(&r, "column_key");
            let extra = get_mysql_str(&r, "extra");
            let comment = get_mysql_opt_str(&r, "column_comment").filter(|s| !s.is_empty());

            let is_pk = col_key.eq_ignore_ascii_case("PRI");
            if is_pk {
                pk_cols.push(name.clone());
            }

            columns.push(ColumnInfo {
                is_primary_key: is_pk,
                is_foreign_key: fk_set.contains(&name),
                name,
                ordinal: ordinal as i64,
                data_type,
                length,
                not_null: is_nullable.eq_ignore_ascii_case("NO"),
                auto_increment: extra.to_lowercase().contains("auto_increment"),
                default_value,
                description: comment,
            });
        }

        let mut keys = Vec::new();
        if !pk_cols.is_empty() {
            keys.push(KeyInfo {
                name: "PRIMARY".to_string(),
                key_type: "PRIMARY".to_string(),
                columns: pk_cols,
            });
        }

        // Indexes for this table
        let mut indexes = Vec::new();
        if let Ok(idx_rows) = sqlx::query(
            "SELECT CAST(INDEX_NAME AS CHAR) AS index_name, NON_UNIQUE, CAST(COLUMN_NAME AS CHAR) AS column_name
             FROM INFORMATION_SCHEMA.STATISTICS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
             ORDER BY INDEX_NAME, SEQ_IN_INDEX",
        )
        .bind(table_name)
        .fetch_all(&self.pool)
        .await
        {
            let mut idx_map: HashMap<String, IndexInfo> = HashMap::new();
            for r in idx_rows {
                let iname = get_mysql_str(&r, "index_name");
                let col = get_mysql_str(&r, "column_name");
                let non_unique: i64 = r.try_get("NON_UNIQUE").unwrap_or(1);
                let entry = idx_map.entry(iname.clone()).or_insert_with(|| IndexInfo {
                    name: iname,
                    table_name: table_name.to_string(),
                    unique: non_unique == 0,
                    columns: Vec::new(),
                });
                if !col.is_empty() {
                    entry.columns.push(col);
                }
            }
            indexes = idx_map.into_values().collect();
        }

        // Triggers for this table
        let mut triggers = Vec::new();
        if let Ok(trig_rows) = sqlx::query(
            "SELECT CAST(TRIGGER_NAME AS CHAR) AS trigger_name,
                    CAST(EVENT_OBJECT_TABLE AS CHAR) AS event_object_table,
                    CAST(ACTION_TIMING AS CHAR) AS action_timing,
                    CAST(EVENT_MANIPULATION AS CHAR) AS event_manipulation,
                    CAST(ACTION_STATEMENT AS CHAR) AS action_statement
             FROM INFORMATION_SCHEMA.TRIGGERS
             WHERE TRIGGER_SCHEMA = DATABASE() AND EVENT_OBJECT_TABLE = ?
             ORDER BY TRIGGER_NAME",
        )
        .bind(table_name)
        .fetch_all(&self.pool)
        .await
        {
            for r in trig_rows {
                triggers.push(TriggerInfo {
                    name: get_mysql_str(&r, "trigger_name"),
                    table_name: get_mysql_str(&r, "event_object_table"),
                    timing: get_mysql_opt_str(&r, "action_timing"),
                    event: get_mysql_opt_str(&r, "event_manipulation"),
                    definition: get_mysql_opt_str(&r, "action_statement"),
                });
            }
        }

        let ddl = sqlx::query(&format!("SHOW CREATE TABLE {}", quote_ident(table_name, '`')))
            .fetch_one(&self.pool)
            .await
            .ok()
            .and_then(|r| {
                r.try_get::<String, _>(1).ok().or_else(|| {
                    r.try_get::<Vec<u8>, _>(1)
                        .ok()
                        .map(|b| String::from_utf8_lossy(&b).to_string())
                })
            })
            .unwrap_or_default();

        Ok(TableMetadata {
            name: table_name.to_string(),
            schema: Some(self.database.clone()),
            table_type: "TABLE".to_string(),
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

    /// Queries a paginated slice of rows from a table, with optional filter, ordering, and first-page row count.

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
