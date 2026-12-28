//! PostgreSQL logical replication (publications and subscriptions).

use super::PostgresAdapter;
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
    pub(super) async fn create_publication(&self, req: &CreatePublicationRequest) -> Result<String, String> {
        let name = req.name.trim();
        if name.is_empty() {
            return Err("Publication name cannot be empty".to_string());
        }
        let mut sql = format!("CREATE PUBLICATION {}", quote_ident(name, '"'));
        if req.all_tables {
            sql.push_str(" FOR ALL TABLES");
        } else if let Some(tables) = &req.tables {
            let cleaned: Vec<String> = tables
                .iter()
                .map(|t| t.trim())
                .filter(|t| !t.is_empty())
                .map(|t| {
                    t.split('.')
                        .map(|part| quote_ident(part.trim(), '"'))
                        .collect::<Vec<_>>()
                        .join(".")
                })
                .collect();
            if !cleaned.is_empty() {
                sql.push_str(&format!(" FOR TABLE {}", cleaned.join(", ")));
            }
        }

        let mut ops = Vec::new();
        if req.publish_insert {
            ops.push("insert");
        }
        if req.publish_update {
            ops.push("update");
        }
        if req.publish_delete {
            ops.push("delete");
        }
        if req.publish_truncate {
            ops.push("truncate");
        }
        sql.push_str(&format!(" WITH (publish = '{}')", ops.join(", ")));

        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to create publication '{}': {}", name, e))?;
        Ok(sql)
    }

    /// Drops a publication via `DROP PUBLICATION IF EXISTS`, optionally cascading,
    /// and returns the generated SQL.
    pub(super) async fn drop_publication(&self, name: &str, cascade: bool) -> Result<String, String> {
        let n = name.trim();
        if n.is_empty() {
            return Err("Publication name cannot be empty".to_string());
        }
        let sql = if cascade {
            format!("DROP PUBLICATION IF EXISTS {} CASCADE", quote_ident(n, '"'))
        } else {
            format!("DROP PUBLICATION IF EXISTS {}", quote_ident(n, '"'))
        };
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to drop publication '{}': {}", n, e))?;
        Ok(sql)
    }

    /// Reconstructs the `CREATE PUBLICATION` DDL for a named publication from
    /// `pg_publication` and `pg_publication_tables`.
    pub(super) async fn get_publication_ddl(&self, name: &str) -> Result<String, String> {
        let n = name.trim();
        if n.is_empty() {
            return Err("Publication name cannot be empty".to_string());
        }
        let row: Option<(bool, bool, bool, bool, bool)> = sqlx::query_as(
            "SELECT puballtables, pubinsert, pubupdate, pubdelete, pubtruncate
             FROM pg_publication
             WHERE pubname = $1",
        )
        .bind(n)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| format!("Failed to load publication '{}': {}", n, e))?;

        let (all_tables, ins, upd, del, trunc) =
            row.ok_or_else(|| format!("Publication '{}' not found", n))?;

        let mut ddl = format!("CREATE PUBLICATION {}", quote_ident(n, '"'));
        if all_tables {
            ddl.push_str("\n  FOR ALL TABLES");
        } else {
            let tbl_rows: Vec<(String, String)> = sqlx::query_as(
                "SELECT schemaname, tablename
                 FROM pg_publication_tables
                 WHERE pubname = $1
                 ORDER BY schemaname, tablename",
            )
            .bind(n)
            .fetch_all(&self.pool)
            .await
            .unwrap_or_default();
            if !tbl_rows.is_empty() {
                let list = tbl_rows
                    .iter()
                    .map(|(s, t)| format!("{}.{}", quote_ident(s, '"'), quote_ident(t, '"')))
                    .collect::<Vec<_>>()
                    .join(", ");
                ddl.push_str(&format!("\n  FOR TABLE {}", list));
            }
        }

        let mut ops = Vec::new();
        if ins {
            ops.push("insert");
        }
        if upd {
            ops.push("update");
        }
        if del {
            ops.push("delete");
        }
        if trunc {
            ops.push("truncate");
        }
        ddl.push_str(&format!("\n  WITH (publish = '{}');", ops.join(", ")));
        Ok(ddl)
    }

    /// Creates a logical replication subscription with an escaped connection string,
    /// quoted publications, and optional WITH options (enabled, copy_data,
    /// create_slot, slot_name); returns the generated SQL.
    pub(super) async fn create_subscription(&self, req: &CreateSubscriptionRequest) -> Result<String, String> {
        let name = req.name.trim();
        let conn_info = req.connection_info.trim();
        if name.is_empty() {
            return Err("Subscription name cannot be empty".to_string());
        }
        if conn_info.is_empty() {
            return Err("Connection string cannot be empty".to_string());
        }
        let pubs: Vec<String> = req
            .publications
            .iter()
            .map(|p| p.trim())
            .filter(|p| !p.is_empty())
            .map(|p| quote_ident(p, '"'))
            .collect();
        if pubs.is_empty() {
            return Err("At least one publication name is required".to_string());
        }

        let escaped_conn = conn_info.replace('\'', "''");
        let mut sql = format!(
            "CREATE SUBSCRIPTION {} CONNECTION '{}' PUBLICATION {}",
            quote_ident(name, '"'),
            escaped_conn,
            pubs.join(", ")
        );

        let mut with_opts = Vec::new();
        if let Some(enabled) = req.enabled {
            with_opts.push(format!("enabled = {}", if enabled { "true" } else { "false" }));
        }
        if let Some(copy_data) = req.copy_data {
            with_opts.push(format!(
                "copy_data = {}",
                if copy_data { "true" } else { "false" }
            ));
        }
        if let Some(create_slot) = req.create_slot {
            with_opts.push(format!(
                "create_slot = {}",
                if create_slot { "true" } else { "false" }
            ));
        }
        if let Some(slot_name) = req.slot_name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            with_opts.push(format!("slot_name = '{}'", slot_name.replace('\'', "''")));
        }
        if !with_opts.is_empty() {
            sql.push_str(&format!(" WITH ({})", with_opts.join(", ")));
        }

        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to create subscription '{}': {}", name, e))?;
        Ok(sql)
    }

    /// Alters an existing subscription by diffing the request against its
    /// `pg_subscription` row, disabling first and re-enabling last when needed;
    /// returns the executed statements joined by semicolons.
    pub(super) async fn update_subscription(&self, req: &UpdateSubscriptionRequest) -> Result<String, String> {
        let name = req.name.trim();
        if name.is_empty() {
            return Err("Subscription name cannot be empty".to_string());
        }

        let current: Option<(bool, String, Option<String>, Vec<String>)> = sqlx::query_as(
            "SELECT subenabled, subconninfo, subslotname, subpublications
             FROM pg_subscription
             WHERE subname = $1
               AND subdbid = (SELECT oid FROM pg_database WHERE datname = current_database())",
        )
        .bind(name)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| format!("Failed to load subscription '{}': {}", name, e))?;

        let (cur_enabled, cur_conn_info, cur_slot_name, cur_publications) =
            current.ok_or_else(|| format!("Subscription '{}' not found", name))?;

        let q_name = quote_ident(name, '"');
        let mut statements: Vec<String> = Vec::new();
        let target_enabled = req.enabled.unwrap_or(cur_enabled);

        // 1. Disable first if requested (required before clearing slot_name or changing certain options)
        if !target_enabled && cur_enabled {
            statements.push(format!("ALTER SUBSCRIPTION {} DISABLE", q_name));
        }

        // 2. Connection info
        if let Some(conn_info) = req.connection_info.as_deref().map(str::trim) {
            if conn_info.is_empty() {
                return Err("Connection string cannot be empty".to_string());
            }
            if conn_info != cur_conn_info {
                statements.push(format!(
                    "ALTER SUBSCRIPTION {} CONNECTION '{}'",
                    q_name,
                    conn_info.replace('\'', "''")
                ));
            }
        }

        // 3. Publications
        if let Some(raw_pubs) = &req.publications {
            let cleaned: Vec<String> = raw_pubs
                .iter()
                .map(|p| p.trim().to_string())
                .filter(|p| !p.is_empty())
                .collect();
            if cleaned.is_empty() {
                return Err("At least one publication name is required".to_string());
            }
            if cleaned != cur_publications {
                let quoted_pubs = cleaned
                    .iter()
                    .map(|p| quote_ident(p, '"'))
                    .collect::<Vec<_>>()
                    .join(", ");
                // PostgreSQL requires refresh = false when the subscription is disabled
                let should_refresh = req.refresh_publication.unwrap_or(false) && target_enabled;
                statements.push(format!(
                    "ALTER SUBSCRIPTION {} SET PUBLICATION {} WITH (refresh = {})",
                    q_name,
                    quoted_pubs,
                    if should_refresh { "true" } else { "false" }
                ));
            }
        }

        // 4. Slot name
        if req.clear_slot_name.unwrap_or(false) {
            if cur_slot_name.is_some() {
                statements.push(format!("ALTER SUBSCRIPTION {} SET (slot_name = NONE)", q_name));
            }
        } else if let Some(slot) = req.slot_name.as_deref().map(str::trim) {
            if !slot.is_empty() && cur_slot_name.as_deref() != Some(slot) {
                statements.push(format!(
                    "ALTER SUBSCRIPTION {} SET (slot_name = '{}')",
                    q_name,
                    slot.replace('\'', "''")
                ));
            }
        }

        // 5. Enable after updates if requested
        if target_enabled && !cur_enabled {
            statements.push(format!("ALTER SUBSCRIPTION {} ENABLE", q_name));
        }

        // 6. Rename last
        if let Some(new_name) = req.new_name.as_deref().map(str::trim) {
            if !new_name.is_empty() && new_name != name {
                statements.push(format!(
                    "ALTER SUBSCRIPTION {} RENAME TO {}",
                    q_name,
                    quote_ident(new_name, '"')
                ));
            }
        }

        if statements.is_empty() {
            return Ok(String::new());
        }

        for stmt in &statements {
            sqlx::query(stmt)
                .execute(&self.pool)
                .await
                .map_err(|e| format!("Failed to update subscription '{}': {}", name, e))?;
        }

        Ok(statements.join(";\n"))
    }

    /// Drops a subscription via `DROP SUBSCRIPTION IF EXISTS`, optionally cascading,
    /// and returns the generated SQL.
    pub(super) async fn drop_subscription(&self, name: &str, cascade: bool) -> Result<String, String> {
        let n = name.trim();
        if n.is_empty() {
            return Err("Subscription name cannot be empty".to_string());
        }
        let sql = if cascade {
            format!("DROP SUBSCRIPTION IF EXISTS {} CASCADE", quote_ident(n, '"'))
        } else {
            format!("DROP SUBSCRIPTION IF EXISTS {}", quote_ident(n, '"'))
        };
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to drop subscription '{}': {}", n, e))?;
        Ok(sql)
    }

    /// Enables or disables a subscription via `ALTER SUBSCRIPTION ... ENABLE` or
    /// `DISABLE`, returning the generated SQL.
    pub(super) async fn set_subscription_enabled(
        &self,
        name: &str,
        enabled: bool,
    ) -> Result<String, String> {
        let n = name.trim();
        if n.is_empty() {
            return Err("Subscription name cannot be empty".to_string());
        }
        let action = if enabled { "ENABLE" } else { "DISABLE" };
        let sql = format!("ALTER SUBSCRIPTION {} {}", quote_ident(n, '"'), action);
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to {} subscription '{}': {}", action.to_lowercase(), n, e))?;
        Ok(sql)
    }

    /// Reconstructs the `CREATE SUBSCRIPTION` DDL for a named subscription from its
    /// `pg_subscription` row.
    pub(super) async fn get_subscription_ddl(&self, name: &str) -> Result<String, String> {
        let n = name.trim();
        if n.is_empty() {
            return Err("Subscription name cannot be empty".to_string());
        }
        let row: Option<(bool, String, Option<String>, Vec<String>)> = sqlx::query_as(
            "SELECT subenabled, subconninfo, subslotname, subpublications
             FROM pg_subscription
             WHERE subname = $1
               AND subdbid = (SELECT oid FROM pg_database WHERE datname = current_database())",
        )
        .bind(n)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| format!("Failed to load subscription '{}': {}", n, e))?;

        let (enabled, conn_info, slot_name, publications) =
            row.ok_or_else(|| format!("Subscription '{}' not found", n))?;

        let pubs = publications
            .iter()
            .map(|p| quote_ident(p, '"'))
            .collect::<Vec<_>>()
            .join(", ");
        let mut with_opts = vec![format!(
            "enabled = {}",
            if enabled { "true" } else { "false" }
        )];
        if let Some(slot) = slot_name.filter(|s| !s.is_empty()) {
            with_opts.push(format!("slot_name = '{}'", slot.replace('\'', "''")));
        }

        Ok(format!(
            "CREATE SUBSCRIPTION {}\n  CONNECTION '{}'\n  PUBLICATION {}\n  WITH ({});",
            quote_ident(n, '"'),
            conn_info.replace('\'', "''"),
            pubs,
            with_opts.join(", ")
        ))
    }
}
