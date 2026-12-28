//! PostgreSQL catalog and table metadata introspection.

use super::{pg_data_types, PostgresAdapter};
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
    /// indexes, functions, sequences, and triggers, plus database-level objects
    /// (event triggers, publications, subscriptions, tablespaces, roles, settings).
    pub(super) async fn get_schema_metadata(&self, connection_id: &str) -> Result<SchemaMetadata, String> {
        // 1. Discover user schemas (public first, then alphabetical)
        let mut schema_names: Vec<String> = Vec::new();
        if let Ok(ns_rows) = sqlx::query(
            "SELECT nspname FROM pg_namespace
             WHERE nspname NOT LIKE 'pg_toast%'
               AND nspname NOT LIKE 'pg_temp%'
               AND nspname NOT IN ('pg_catalog', 'information_schema')
             ORDER BY CASE WHEN nspname = 'public' THEN 0 ELSE 1 END, nspname",
        )
        .fetch_all(&self.pool)
        .await
        {
            for r in ns_rows {
                let name: String = r.try_get("nspname").unwrap_or_default();
                if !name.is_empty() {
                    schema_names.push(name);
                }
            }
        }
        if schema_names.is_empty() {
            schema_names.push("public".to_string());
        }

        let mut schema_map: HashMap<String, SchemaObjectGroup> = HashMap::new();
        for name in &schema_names {
            schema_map.insert(
                name.clone(),
                SchemaObjectGroup {
                    name: name.clone(),
                    data_types: if name == "public" {
                        pg_data_types()
                    } else {
                        Vec::new()
                    },
                    ..Default::default()
                },
            );
        }

        // 2. Tables, Foreign Tables, Views across user schemas
        let table_rows = sqlx::query(
            "SELECT table_schema, table_name, table_type FROM information_schema.tables
             WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
             ORDER BY table_schema, table_name",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(|e| format!("Failed listing tables: {}", e))?;

        for row in table_rows {
            let sname: String = row.try_get("table_schema").unwrap_or_default();
            let name: String = row.try_get("table_name").unwrap_or_default();
            let ttype: String = row.try_get("table_type").unwrap_or_default();
            let ttype_upper = ttype.to_uppercase();
            if let Some(group) = schema_map.get_mut(&sname) {
                if ttype_upper.contains("FOREIGN") {
                    group.foreign_tables.push(name);
                } else if ttype_upper.contains("VIEW") {
                    group.views.push(name);
                } else {
                    group.tables.push(name);
                }
            }
        }

        // 3. Materialized Views
        if let Ok(mv_rows) = sqlx::query(
            "SELECT schemaname, matviewname FROM pg_matviews
             WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
             ORDER BY schemaname, matviewname",
        )
        .fetch_all(&self.pool)
        .await
        {
            for r in mv_rows {
                let sname: String = r.try_get("schemaname").unwrap_or_default();
                let name: String = r.try_get("matviewname").unwrap_or_default();
                if let Some(group) = schema_map.get_mut(&sname) {
                    group.materialized_views.push(name);
                }
            }
        }

        // 4. Indexes (gracefully handle Redshift differences)
        if let Ok(idx_rows) = sqlx::query(
            "SELECT schemaname, indexname, tablename, indexdef FROM pg_indexes
             WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
             ORDER BY schemaname, indexname",
        )
        .fetch_all(&self.pool)
        .await
        {
            for r in idx_rows {
                let sname: String = r.try_get("schemaname").unwrap_or_default();
                let name: String = r.try_get("indexname").unwrap_or_default();
                let table_name: String = r.try_get("tablename").unwrap_or_default();
                let def: String = r.try_get("indexdef").unwrap_or_default();
                if let Some(group) = schema_map.get_mut(&sname) {
                    group.indexes.push(IndexInfo {
                        name,
                        table_name,
                        unique: def.to_uppercase().contains("UNIQUE"),
                        columns: Vec::new(),
                    });
                }
            }
        }

        // 5. Functions & Aggregate Functions
        if let Ok(fn_rows) = sqlx::query(
            "SELECT n.nspname, p.proname, p.prokind::text AS prokind
             FROM pg_proc p
             JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
               AND n.nspname NOT LIKE 'pg_toast%'
               AND n.nspname NOT LIKE 'pg_temp%'
             ORDER BY n.nspname, p.proname",
        )
        .fetch_all(&self.pool)
        .await
        {
            let mut seen_agg: HashSet<(String, String)> = HashSet::new();
            let mut seen_fn: HashSet<(String, String)> = HashSet::new();
            for r in fn_rows {
                let sname: String = r.try_get("nspname").unwrap_or_default();
                let name: String = r.try_get("proname").unwrap_or_default();
                let kind: String = r.try_get("prokind").unwrap_or_default();
                if let Some(group) = schema_map.get_mut(&sname) {
                    if kind == "a" {
                        if seen_agg.insert((sname, name.clone())) {
                            group.aggregate_functions.push(name);
                        }
                    } else if seen_fn.insert((sname, name.clone())) {
                        group.functions.push(name);
                    }
                }
            }
        }

        // 6. Sequences
        if let Ok(seq_rows) = sqlx::query(
            "SELECT sequence_schema, sequence_name FROM information_schema.sequences
             WHERE sequence_schema NOT IN ('pg_catalog', 'information_schema')
             ORDER BY sequence_schema, sequence_name",
        )
        .fetch_all(&self.pool)
        .await
        {
            for r in seq_rows {
                let sname: String = r.try_get("sequence_schema").unwrap_or_default();
                let name: String = r.try_get("sequence_name").unwrap_or_default();
                if let Some(group) = schema_map.get_mut(&sname) {
                    group.sequences.push(SequenceInfo {
                        name,
                        current_value: None,
                    });
                }
            }
        }

        // 7. Triggers
        if let Ok(trig_rows) = sqlx::query(
            "SELECT it.trigger_schema,
                    it.trigger_name,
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
             WHERE it.trigger_schema NOT IN ('pg_catalog', 'information_schema')
             ORDER BY it.trigger_schema, it.trigger_name",
        )
        .fetch_all(&self.pool)
        .await
        {
            for r in trig_rows {
                let sname: String = r.try_get("trigger_schema").unwrap_or_default();
                if let Some(group) = schema_map.get_mut(&sname) {
                    group.triggers.push(TriggerInfo {
                        name: r.try_get("trigger_name").unwrap_or_default(),
                        table_name: r.try_get("event_object_table").unwrap_or_default(),
                        timing: r.try_get("action_timing").ok(),
                        event: r.try_get("event_manipulation").ok(),
                        definition: r.try_get("trigger_definition").ok(),
                    });
                }
            }
        }

        // 8. Database-level objects: Event Triggers, Publications, Subscriptions
        let mut event_triggers = Vec::new();
        let mut event_trigger_details = Vec::new();
        if let Ok(rows) = sqlx::query(
            "SELECT et.evtname,
                    et.evtevent,
                    et.evtenabled::text AS evtenabled,
                    et.evttags,
                    pg_get_userbyid(et.evtowner) AS owner,
                    CASE WHEN n.nspname IS NOT NULL AND p.proname IS NOT NULL
                         THEN n.nspname || '.' || p.proname
                         ELSE p.proname
                    END AS function_name
             FROM pg_event_trigger et
             LEFT JOIN pg_proc p ON p.oid = et.evtfoid
             LEFT JOIN pg_namespace n ON n.oid = p.pronamespace
             ORDER BY et.evtname",
        )
        .fetch_all(&self.pool)
        .await
        {
            for r in rows {
                if let Ok(n) = r.try_get::<String, _>("evtname") {
                    let enabled = r
                        .try_get::<Option<String>, _>("evtenabled")
                        .ok()
                        .flatten()
                        .map(|code| match code.as_str() {
                            "O" => "Enabled".to_string(),
                            "D" => "Disabled".to_string(),
                            "R" => "Replica".to_string(),
                            "A" => "Always".to_string(),
                            other => other.to_string(),
                        });
                    let tags = r
                        .try_get::<Option<Vec<String>>, _>("evttags")
                        .ok()
                        .flatten()
                        .unwrap_or_default();
                    event_triggers.push(n.clone());
                    event_trigger_details.push(EventTriggerInfo {
                        name: n,
                        event: r.try_get("evtevent").ok(),
                        function_name: r.try_get("function_name").ok(),
                        owner: r.try_get("owner").ok(),
                        enabled,
                        tags,
                    });
                }
            }
        } else if let Ok(rows) =
            sqlx::query("SELECT evtname FROM pg_event_trigger ORDER BY evtname")
                .fetch_all(&self.pool)
                .await
        {
            for r in rows {
                if let Ok(n) = r.try_get::<String, _>("evtname") {
                    event_triggers.push(n);
                }
            }
        }

        let mut publications = Vec::new();
        if let Ok(rows) = sqlx::query("SELECT pubname FROM pg_publication ORDER BY pubname")
            .fetch_all(&self.pool)
            .await
        {
            for r in rows {
                if let Ok(n) = r.try_get::<String, _>("pubname") {
                    publications.push(n);
                }
            }
        }

        let mut subscriptions = Vec::new();
        let mut subscription_details = Vec::new();
        if let Ok(rows) = sqlx::query(
            "SELECT s.subname,
                    s.subenabled,
                    s.subconninfo,
                    s.subslotname,
                    s.subpublications,
                    s.subsynccommit,
                    pg_get_userbyid(s.subowner) AS owner
             FROM pg_subscription s
             WHERE s.subdbid = (SELECT oid FROM pg_database WHERE datname = current_database())
             ORDER BY s.subname",
        )
        .fetch_all(&self.pool)
        .await
        {
            for r in rows {
                if let Ok(n) = r.try_get::<String, _>("subname") {
                    let enabled = r.try_get::<bool, _>("subenabled").unwrap_or(false);
                    let connection_info = r
                        .try_get::<Option<String>, _>("subconninfo")
                        .ok()
                        .flatten();
                    let slot_name = r
                        .try_get::<Option<String>, _>("subslotname")
                        .ok()
                        .flatten();
                    let publications = r
                        .try_get::<Option<Vec<String>>, _>("subpublications")
                        .ok()
                        .flatten()
                        .unwrap_or_default();
                    let sync_commit = r
                        .try_get::<Option<String>, _>("subsynccommit")
                        .ok()
                        .flatten();
                    let owner = r.try_get::<Option<String>, _>("owner").ok().flatten();
                    subscriptions.push(n.clone());
                    subscription_details.push(SubscriptionInfo {
                        name: n,
                        enabled,
                        connection_info,
                        slot_name,
                        publications,
                        owner,
                        sync_commit,
                    });
                }
            }
        } else if let Ok(rows) = sqlx::query("SELECT subname FROM pg_subscription ORDER BY subname")
            .fetch_all(&self.pool)
            .await
        {
            for r in rows {
                if let Ok(n) = r.try_get::<String, _>("subname") {
                    subscriptions.push(n);
                }
            }
        }

        // 9. Storage -> Tablespaces
        let mut tablespaces = Vec::new();
        if let Ok(rows) = sqlx::query("SELECT spcname FROM pg_tablespace ORDER BY spcname")
            .fetch_all(&self.pool)
            .await
        {
            for r in rows {
                if let Ok(n) = r.try_get::<String, _>("spcname") {
                    tablespaces.push(n);
                }
            }
        }

        // 10. System Info -> Foreign data wrappers, Foreign servers, Settings
        let mut foreign_data_wrappers = Vec::new();
        if let Ok(rows) =
            sqlx::query("SELECT fdwname FROM pg_foreign_data_wrapper ORDER BY fdwname")
                .fetch_all(&self.pool)
                .await
        {
            for r in rows {
                if let Ok(n) = r.try_get::<String, _>("fdwname") {
                    foreign_data_wrappers.push(n);
                }
            }
        }

        let mut foreign_servers = Vec::new();
        if let Ok(rows) = sqlx::query("SELECT srvname FROM pg_foreign_server ORDER BY srvname")
            .fetch_all(&self.pool)
            .await
        {
            for r in rows {
                if let Ok(n) = r.try_get::<String, _>("srvname") {
                    foreign_servers.push(n);
                }
            }
        }

        let mut settings = Vec::new();
        if let Ok(rows) = sqlx::query(
            "SELECT name, setting, category FROM pg_settings ORDER BY name LIMIT 100",
        )
        .fetch_all(&self.pool)
        .await
        {
            for r in rows {
                settings.push(DbSettingInfo {
                    name: r.try_get("name").unwrap_or_default(),
                    value: r.try_get("setting").unwrap_or_default(),
                    category: r.try_get("category").ok(),
                });
            }
        }

        // 11. Roles
        let mut roles = Vec::new();
        if let Ok(rows) = sqlx::query(
            "SELECT rolname, rolsuper, rolcanlogin FROM pg_roles ORDER BY rolname",
        )
        .fetch_all(&self.pool)
        .await
        {
            for r in rows {
                roles.push(DbRoleInfo {
                    name: r.try_get("rolname").unwrap_or_default(),
                    is_superuser: r.try_get("rolsuper").unwrap_or(false),
                    can_login: r.try_get("rolcanlogin").unwrap_or(false),
                });
            }
        }

        // 12. Database Properties (pg_database)
        let mut database_properties = None;
        if let Ok(Some(r)) = sqlx::query(
            "SELECT d.datname,
                    shobj_description(d.oid, 'pg_database') AS description,
                    pg_get_userbyid(d.datdba) AS dba,
                    ts.spcname AS default_tablespace,
                    pg_encoding_to_char(d.encoding) AS encoding,
                    d.datcollate AS collate,
                    d.datctype AS ctype,
                    d.datistemplate AS is_template,
                    d.datallowconn AS allow_connect,
                    d.datconnlimit AS connection_limit
             FROM pg_database d
             LEFT JOIN pg_tablespace ts ON ts.oid = d.dattablespace
             WHERE d.datname = current_database()",
        )
        .fetch_optional(&self.pool)
        .await
        {
            database_properties = Some(DatabasePropertiesInfo {
                name: r.try_get("datname").unwrap_or_else(|_| self.database.clone()),
                description: r.try_get("description").ok(),
                dba: r.try_get("dba").ok(),
                default_tablespace: r.try_get("default_tablespace").ok(),
                encoding: r.try_get("encoding").ok(),
                collate: r.try_get("collate").ok(),
                ctype: r.try_get("ctype").ok(),
                is_template: r.try_get("is_template").unwrap_or(false),
                allow_connect: r.try_get("allow_connect").unwrap_or(true),
                connection_limit: r.try_get("connection_limit").unwrap_or(-1),
            });
        }

        let extensions = self.list_extensions().await.unwrap_or_default();

        // 13. All databases (when show_all_databases is enabled)
        let mut databases: Vec<String> = Vec::new();
        if self.show_all_databases {
            let db_sql = if self.show_template_databases {
                "SELECT datname FROM pg_database
                 WHERE datallowconn
                 ORDER BY CASE WHEN datname = current_database() THEN 0 ELSE 1 END, datname"
            } else {
                "SELECT datname FROM pg_database
                 WHERE datallowconn AND NOT datistemplate
                 ORDER BY CASE WHEN datname = current_database() THEN 0 ELSE 1 END, datname"
            };
            if let Ok(rows) = sqlx::query(db_sql).fetch_all(&self.pool).await {
                for r in rows {
                    if let Ok(name) = r.try_get::<String, _>("datname") {
                        if !name.is_empty() {
                            databases.push(name);
                        }
                    }
                }
            }
        }
        if databases.is_empty() {
            databases.push(self.database.clone());
        }

        // Build ordered schemas vec & backwards-compatible top-level lists (from public or first schema)
        let schemas: Vec<SchemaObjectGroup> = schema_names
            .into_iter()
            .filter_map(|n| schema_map.remove(&n))
            .collect();
        let primary = schemas
            .iter()
            .find(|s| s.name == "public")
            .or_else(|| schemas.first());

        Ok(SchemaMetadata {
            connection_id: connection_id.to_string(),
            engine: self.engine.clone(),
            database_name: self.database.clone(),
            tables: primary.map(|s| s.tables.clone()).unwrap_or_default(),
            views: primary.map(|s| s.views.clone()).unwrap_or_default(),
            indexes: primary.map(|s| s.indexes.clone()).unwrap_or_default(),
            sequences: primary.map(|s| s.sequences.clone()).unwrap_or_default(),
            triggers: primary.map(|s| s.triggers.clone()).unwrap_or_default(),
            data_types: pg_data_types(),
            extensions,
            schemas,
            event_triggers,
            event_trigger_details,
            publications,
            subscriptions,
            subscription_details,
            tablespaces,
            foreign_data_wrappers,
            foreign_servers,
            settings,
            roles,
            database_properties,
            databases,
        })
    }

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
