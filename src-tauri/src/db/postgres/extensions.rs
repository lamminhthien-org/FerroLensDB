//! PostgreSQL extension management (`pg_available_extensions`).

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
    pub(super) async fn list_extensions(&self) -> Result<Vec<ExtensionInfo>, String> {
        if self.engine == DbEngine::Redshift {
            return Ok(Vec::new());
        }
        let sql = "SELECT
                ae.name,
                ae.default_version,
                ae.installed_version,
                ae.comment AS description,
                n.nspname AS schema,
                e.extrelocatable AS relocatable
            FROM pg_available_extensions ae
            LEFT JOIN pg_extension e ON e.extname = ae.name
            LEFT JOIN pg_namespace n ON n.oid = e.extnamespace
            ORDER BY (ae.installed_version IS NULL), ae.name";

        let rows = match sqlx::query(sql).fetch_all(&self.pool).await {
            Ok(r) => r,
            Err(_) => return Ok(Vec::new()),
        };

        Ok(rows
            .into_iter()
            .map(|r| {
                let installed_version: Option<String> = r.try_get("installed_version").ok();
                let installed = installed_version.is_some();
                ExtensionInfo {
                    name: r.try_get("name").unwrap_or_default(),
                    installed,
                    installed_version,
                    default_version: r.try_get("default_version").ok(),
                    schema: r.try_get("schema").ok(),
                    status: Some(if installed { "INSTALLED" } else { "AVAILABLE" }.to_string()),
                    extension_type: Some("EXTENSION".to_string()),
                    library: None,
                    license: None,
                    description: r.try_get("description").ok(),
                    relocatable: r.try_get("relocatable").ok(),
                }
            })
            .collect())
    }

    /// Installs an extension via `CREATE EXTENSION IF NOT EXISTS`, optionally into a
    /// target schema, and returns the generated SQL. Rejected on Redshift.
    pub(super) async fn install_extension(&self, name: &str, schema: Option<&str>) -> Result<String, String> {
        if self.engine == DbEngine::Redshift {
            return Err("Amazon Redshift does not support CREATE EXTENSION".to_string());
        }
        let mut sql = format!("CREATE EXTENSION IF NOT EXISTS {}", quote_ident(name, '"'));
        if let Some(s) = schema.map(str::trim).filter(|s| !s.is_empty()) {
            sql.push_str(&format!(" SCHEMA {}", quote_ident(s, '"')));
        }
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to install extension '{}': {}", name, e))?;
        Ok(sql)
    }

    /// Upgrades an installed extension via `ALTER EXTENSION ... UPDATE` and returns
    /// the generated SQL. Rejected on Redshift.
    pub(super) async fn update_extension(&self, name: &str) -> Result<String, String> {
        if self.engine == DbEngine::Redshift {
            return Err("Amazon Redshift does not support ALTER EXTENSION".to_string());
        }
        let sql = format!("ALTER EXTENSION {} UPDATE", quote_ident(name, '"'));
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to update extension '{}': {}", name, e))?;
        Ok(sql)
    }

    /// Drops an extension via `DROP EXTENSION IF EXISTS` and returns the generated
    /// SQL. Rejected on Redshift.
    pub(super) async fn drop_extension(&self, name: &str) -> Result<String, String> {
        if self.engine == DbEngine::Redshift {
            return Err("Amazon Redshift does not support DROP EXTENSION".to_string());
        }
        let sql = format!("DROP EXTENSION IF EXISTS {}", quote_ident(name, '"'));
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to drop extension '{}': {}", name, e))?;
        Ok(sql)
    }

}
