//! PostgreSQL single-table metadata introspection (columns, keys, FKs, indexes, references, triggers, DDL).

use super::PostgresAdapter;
use crate::db::quote_ident;
use crate::models::{ColumnInfo, ForeignKeyInfo, IndexInfo, KeyInfo, TableMetadata, TriggerInfo};
use sqlx::Row;
use std::collections::{HashMap, HashSet};

impl PostgresAdapter {
    /// Returns detailed metadata for one table: columns, keys, foreign keys, indexes,
    /// incoming references, triggers, and a generated `CREATE TABLE` DDL. Accepts an
    /// optional `schema.table` qualified name, defaulting to the public schema.
    pub(super) async fn get_table_metadata(&self, table_name: &str) -> Result<TableMetadata, String> {
        let (schema_name, bare_table) = match table_name.split_once('.') {
            Some((s, t)) if !s.trim().is_empty() && !t.trim().is_empty() => (
                s.trim().trim_matches('"'),
                t.trim().trim_matches('"'),
            ),
            _ => ("public", table_name.trim().trim_matches('"')),
        };

        let pk_rows = sqlx::query(
            "SELECT a.attname AS column_name, con.conname AS constraint_name
             FROM pg_catalog.pg_constraint con
             JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
             JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
             JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
             JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
             WHERE con.contype = 'p' AND n.nspname = $1 AND c.relname = $2
             ORDER BY k.ord",
        )
        .bind(schema_name)
        .bind(bare_table)
        .fetch_all(&self.pool)
        .await
        .unwrap_or_default();

        let mut pk_set = HashSet::new();
        let mut pk_cols = Vec::new();
        let mut pk_name = format!("pk_{}", bare_table);
        for r in pk_rows {
            if let Ok(c) = r.try_get::<String, _>("column_name") {
                pk_set.insert(c.clone());
                pk_cols.push(c);
            }
            if let Ok(n) = r.try_get::<String, _>("constraint_name") {
                pk_name = n;
            }
        }

        let fk_rows = sqlx::query(
            "SELECT con.conname AS constraint_name,
                    a_src.attname AS column_name,
                    n_tgt.nspname AS foreign_table_schema,
                    c_tgt.relname AS foreign_table_name,
                    a_tgt.attname AS foreign_column_name
             FROM pg_catalog.pg_constraint con
             JOIN pg_catalog.pg_class c_src ON c_src.oid = con.conrelid
             JOIN pg_catalog.pg_namespace n_src ON n_src.oid = c_src.relnamespace
             JOIN pg_catalog.pg_class c_tgt ON c_tgt.oid = con.confrelid
             JOIN pg_catalog.pg_namespace n_tgt ON n_tgt.oid = c_tgt.relnamespace
             JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS k(src_attnum, tgt_attnum, ord) ON true
             JOIN pg_catalog.pg_attribute a_src ON a_src.attrelid = c_src.oid AND a_src.attnum = k.src_attnum
             JOIN pg_catalog.pg_attribute a_tgt ON a_tgt.attrelid = c_tgt.oid AND a_tgt.attnum = k.tgt_attnum
             WHERE con.contype = 'f' AND n_src.nspname = $1 AND c_src.relname = $2
             ORDER BY con.conname, k.ord",
        )
        .bind(schema_name)
        .bind(bare_table)
        .fetch_all(&self.pool)
        .await
        .unwrap_or_default();

        let mut fk_set = HashSet::new();
        let mut fk_map: HashMap<String, ForeignKeyInfo> = HashMap::new();
        for r in fk_rows {
            let cname: String = r.try_get("constraint_name").unwrap_or_default();
            let col: String = r.try_get("column_name").unwrap_or_default();
            let ref_schema: String = r.try_get("foreign_table_schema").unwrap_or_default();
            let ref_tbl_bare: String = r.try_get("foreign_table_name").unwrap_or_default();
            let ref_tbl = if ref_schema.is_empty() || ref_schema == "public" {
                ref_tbl_bare
            } else {
                format!("{}.{}", ref_schema, ref_tbl_bare)
            };
            let ref_col: String = r.try_get("foreign_column_name").unwrap_or_default();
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

        let col_rows = sqlx::query(
            "SELECT column_name, ordinal_position, data_type, character_maximum_length, is_nullable, column_default
             FROM information_schema.columns
             WHERE table_schema = $1 AND table_name = $2
             ORDER BY ordinal_position",
        )
        .bind(schema_name)
        .bind(bare_table)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| format!("Failed fetching columns: {}", e))?;

        let mut columns = Vec::new();
        let mut ddl_cols = Vec::new();
        for r in col_rows {
            let name: String = r.try_get("column_name").unwrap_or_default();
            let ordinal: i32 = r.try_get("ordinal_position").unwrap_or(0);
            let data_type: String = r.try_get("data_type").unwrap_or_default();
            let length: Option<i32> = r.try_get("character_maximum_length").ok();
            let is_nullable: String = r.try_get("is_nullable").unwrap_or_else(|_| "YES".into());
            let default_value: Option<String> = r.try_get("column_default").ok();
            let auto_increment = default_value
                .as_deref()
                .map(|d| d.contains("nextval("))
                .unwrap_or(false);
            let not_null = is_nullable.eq_ignore_ascii_case("NO");

            ddl_cols.push(format!(
                "  {} {}{}",
                quote_ident(&name, '"'),
                data_type,
                if not_null { " NOT NULL" } else { "" }
            ));

            columns.push(ColumnInfo {
                is_primary_key: pk_set.contains(&name),
                is_foreign_key: fk_set.contains(&name),
                name,
                ordinal: ordinal as i64,
                data_type,
                length: length.map(|l| l as i64),
                not_null,
                auto_increment,
                default_value,
                description: None,
            });
        }

        let mut keys = Vec::new();
        if !pk_cols.is_empty() {
            keys.push(KeyInfo {
                name: pk_name,
                key_type: "PRIMARY".to_string(),
                columns: pk_cols,
            });
        }

        // Indexes for this table
        let mut indexes = Vec::new();
        if let Ok(idx_rows) = sqlx::query(
            "SELECT indexname, tablename, indexdef FROM pg_indexes WHERE schemaname = $1 AND tablename = $2 ORDER BY indexname",
        )
        .bind(schema_name)
        .bind(bare_table)
        .fetch_all(&self.pool)
        .await
        {
            for r in idx_rows {
                let name: String = r.try_get("indexname").unwrap_or_default();
                let tname: String = r.try_get("tablename").unwrap_or_default();
                let def: String = r.try_get("indexdef").unwrap_or_default();
                indexes.push(IndexInfo {
                    name,
                    table_name: tname,
                    unique: def.to_uppercase().contains("UNIQUE"),
                    columns: Vec::new(),
                });
            }
        }

        // Incoming references (foreign keys referencing this table)
        let ref_rows = sqlx::query(
            "SELECT con.conname AS constraint_name,
                    n_src.nspname AS source_schema,
                    c_src.relname AS source_table,
                    a_src.attname AS source_column,
                    a_tgt.attname AS target_column
             FROM pg_catalog.pg_constraint con
             JOIN pg_catalog.pg_class c_src ON c_src.oid = con.conrelid
             JOIN pg_catalog.pg_namespace n_src ON n_src.oid = c_src.relnamespace
             JOIN pg_catalog.pg_class c_tgt ON c_tgt.oid = con.confrelid
             JOIN pg_catalog.pg_namespace n_tgt ON n_tgt.oid = c_tgt.relnamespace
             JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS k(src_attnum, tgt_attnum, ord) ON true
             JOIN pg_catalog.pg_attribute a_src ON a_src.attrelid = c_src.oid AND a_src.attnum = k.src_attnum
             JOIN pg_catalog.pg_attribute a_tgt ON a_tgt.attrelid = c_tgt.oid AND a_tgt.attnum = k.tgt_attnum
             WHERE con.contype = 'f' AND n_tgt.nspname = $1 AND c_tgt.relname = $2
             ORDER BY con.conname, k.ord",
        )
        .bind(schema_name)
        .bind(bare_table)
        .fetch_all(&self.pool)
        .await
        .unwrap_or_default();

        let mut ref_map: HashMap<String, ForeignKeyInfo> = HashMap::new();
        for r in ref_rows {
            let cname: String = r.try_get("constraint_name").unwrap_or_default();
            let src_schema: String = r.try_get("source_schema").unwrap_or_default();
            let src_tbl_bare: String = r.try_get("source_table").unwrap_or_default();
            let src_tbl = if src_schema.is_empty() || src_schema == "public" {
                src_tbl_bare
            } else {
                format!("{}.{}", src_schema, src_tbl_bare)
            };
            let src_col: String = r.try_get("source_column").unwrap_or_default();
            let tgt_col: String = r.try_get("target_column").unwrap_or_default();
            let map_key = format!("{}:{}", src_tbl, cname);
            let entry = ref_map.entry(map_key).or_insert_with(|| ForeignKeyInfo {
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

        // Triggers for this table
        let mut triggers = Vec::new();
        if let Ok(trig_rows) = sqlx::query(
            "SELECT it.trigger_name,
                    it.event_object_table,
                    it.action_timing,
                    it.event_manipulation,
                    COALESCE(
                        (SELECT pg_get_triggerdef(t.oid)
                         FROM pg_trigger t
                         JOIN pg_class c ON c.oid = t.tgrelid
                         JOIN pg_namespace n ON n.oid = c.relnamespace
                         WHERE n.nspname = it.trigger_schema
                           AND c.relname = it.event_object_table
                           AND t.tgname = it.trigger_name
                           AND NOT t.tgisinternal
                         LIMIT 1),
                        it.action_statement
                    ) AS trigger_definition
             FROM information_schema.triggers it
             WHERE it.trigger_schema = $1 AND it.event_object_table = $2
             ORDER BY it.trigger_name",
        )
        .bind(schema_name)
        .bind(bare_table)
        .fetch_all(&self.pool)
        .await
        {
            for r in trig_rows {
                triggers.push(TriggerInfo {
                    name: r.try_get("trigger_name").unwrap_or_default(),
                    table_name: r.try_get("event_object_table").unwrap_or_default(),
                    timing: r.try_get("action_timing").ok(),
                    event: r.try_get("event_manipulation").ok(),
                    definition: r.try_get("trigger_definition").ok(),
                });
            }
        }

        let ddl = format!(
            "CREATE TABLE {}.{} (\n{}\n);",
            quote_ident(schema_name, '"'),
            quote_ident(bare_table, '"'),
            ddl_cols.join(",\n")
        );

        Ok(TableMetadata {
            name: bare_table.to_string(),
            schema: Some(schema_name.to_string()),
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
}
