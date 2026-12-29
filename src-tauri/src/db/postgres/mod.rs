//! PostgreSQL and Amazon Redshift [`DatabaseAdapter`] implementation powered by `sqlx`.
//!
//! Supports full catalog introspection (schemas, tables, views, materialized views,
//! triggers, functions, sequences, extensions, roles, tablespaces, publications,
//! subscriptions, event triggers), inline editing, and administrative DDL generation.

mod ddl;
mod extensions;
mod metadata;
mod monitoring;
mod query;
mod replication;
mod roles;
mod table_metadata;

use crate::db::DatabaseAdapter;
use crate::models::{
    CellEdit, ConnectionConfig, CreateEventTriggerRequest, CreateFunctionRequest,
    CreatePublicationRequest, CreateRoleRequest, CreateSubscriptionRequest,
    CreateTablespaceRequest, CreateTriggerRequest, CreateViewRequest,
    DataTypeInfo, DatabaseMonitoringSnapshot, DbEngine, DistinctValueCount, ExtensionInfo,
    QueryResult, RoleDetailInfo, RolePermissionEntry, RolePermissionUpdateRequest, SchemaMetadata,
    SearchHit, TableMetadata, UpdateRoleRequest, UpdateSubscriptionRequest,
};
use async_trait::async_trait;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions, PgRow, PgSslMode};
use sqlx::{Column, PgPool, Row, TypeInfo, ValueRef};
use std::collections::HashMap;

const MAX_SQL_ROWS: usize = 10_000;

pub struct PostgresAdapter {
    pool: PgPool,
    engine: DbEngine,
    database: String,
    show_all_databases: bool,
    show_template_databases: bool,
}

impl PostgresAdapter {
    /// Opens a PostgreSQL/Redshift connection pool from a connection config,
    /// honoring SSL mode and advanced flags (show all databases / template databases).
    pub async fn connect(config: &ConnectionConfig) -> Result<Self, String> {
        let host = config.host.as_deref().unwrap_or("localhost");
        let default_port = if config.engine == DbEngine::Redshift {
            5439
        } else {
            5432
        };
        let port = config.port.unwrap_or(default_port);
        let username = config.username.as_deref().unwrap_or("postgres");
        let password = config.password.as_deref().unwrap_or("");
        let database = if config.database.is_empty() {
            "postgres"
        } else {
            &config.database
        };

        let ssl_mode = match config
            .ssl_mode
            .as_deref()
            .unwrap_or("prefer")
            .to_lowercase()
            .as_str()
        {
            "disable" => PgSslMode::Disable,
            "allow" => PgSslMode::Allow,
            "require" => PgSslMode::Require,
            "verify-ca" => PgSslMode::VerifyCa,
            "verify-full" => PgSslMode::VerifyFull,
            _ => PgSslMode::Prefer,
        };

        let opts = PgConnectOptions::new()
            .host(host)
            .port(port)
            .username(username)
            .password(password)
            .database(database)
            .ssl_mode(ssl_mode);

        let pool = PgPoolOptions::new()
            .max_connections(5)
            .idle_timeout(std::time::Duration::from_secs(120))
            .acquire_timeout(std::time::Duration::from_secs(15))
            .connect_with(opts)
            .await
            .map_err(|e| format!("PostgreSQL/Redshift connection failed: {}", e))?;

        let show_all_databases = config
            .advanced
            .as_ref()
            .and_then(|a| a.show_all_databases)
            .unwrap_or(false);
        let show_template_databases = config
            .advanced
            .as_ref()
            .and_then(|a| a.show_template_databases)
            .unwrap_or(false);

        Ok(Self {
            pool,
            engine: config.engine.clone(),
            database: database.to_string(),
            show_all_databases,
            show_template_databases,
        })
    }
}

/// Converts a single PostgreSQL cell value to a JSON value suitable for the
/// DataGrid UI (numbers, booleans, dates, UUIDs, JSON/JSONB, bytea hex, strings).
fn pg_cell_to_json(row: &PgRow, idx: usize) -> serde_json::Value {
    if let Ok(raw) = row.try_get_raw(idx) {
        if raw.is_null() {
            return serde_json::Value::Null;
        }
    }
    let type_name = row.column(idx).type_info().name();
    match type_name {
        "BOOL" => row
            .try_get::<bool, _>(idx)
            .map(serde_json::Value::Bool)
            .unwrap_or(serde_json::Value::Null),
        "INT2" => row
            .try_get::<i16, _>(idx)
            .map(|v| serde_json::Value::Number(v.into()))
            .unwrap_or(serde_json::Value::Null),
        "INT4" => row
            .try_get::<i32, _>(idx)
            .map(|v| serde_json::Value::Number(v.into()))
            .unwrap_or(serde_json::Value::Null),
        "INT8" => row
            .try_get::<i64, _>(idx)
            .map(|v| serde_json::Value::Number(v.into()))
            .unwrap_or(serde_json::Value::Null),
        "FLOAT4" => row
            .try_get::<f32, _>(idx)
            .ok()
            .and_then(|v| serde_json::Number::from_f64(v as f64))
            .map(serde_json::Value::Number)
            .unwrap_or(serde_json::Value::Null),
        "FLOAT8" => row
            .try_get::<f64, _>(idx)
            .ok()
            .and_then(serde_json::Number::from_f64)
            .map(serde_json::Value::Number)
            .unwrap_or(serde_json::Value::Null),
        "NUMERIC" => row
            .try_get::<sqlx::types::BigDecimal, _>(idx)
            .map(|v| serde_json::Value::String(v.to_string()))
            .unwrap_or(serde_json::Value::Null),
        "JSON" | "JSONB" => row
            .try_get::<serde_json::Value, _>(idx)
            .map(|v| serde_json::Value::String(v.to_string()))
            .unwrap_or(serde_json::Value::Null),
        "UUID" => row
            .try_get::<uuid::Uuid, _>(idx)
            .map(|v| serde_json::Value::String(v.to_string()))
            .unwrap_or(serde_json::Value::Null),
        "TIMESTAMPTZ" => row
            .try_get::<chrono::DateTime<chrono::Utc>, _>(idx)
            .map(|v| serde_json::Value::String(v.to_rfc3339()))
            .unwrap_or(serde_json::Value::Null),
        "TIMESTAMP" => row
            .try_get::<chrono::NaiveDateTime, _>(idx)
            .map(|v| serde_json::Value::String(v.to_string()))
            .unwrap_or(serde_json::Value::Null),
        "DATE" => row
            .try_get::<chrono::NaiveDate, _>(idx)
            .map(|v| serde_json::Value::String(v.to_string()))
            .unwrap_or(serde_json::Value::Null),
        "TIME" => row
            .try_get::<chrono::NaiveTime, _>(idx)
            .map(|v| serde_json::Value::String(v.to_string()))
            .unwrap_or(serde_json::Value::Null),
        "BYTEA" => row
            .try_get::<Vec<u8>, _>(idx)
            .map(|bytes| {
                let hex: String = bytes.iter().take(64).map(|b| format!("{:02x}", b)).collect();
                let suffix = if bytes.len() > 64 { "..." } else { "" };
                serde_json::Value::String(format!("\\x{}{}", hex, suffix))
            })
            .unwrap_or(serde_json::Value::Null),
        _ => row
            .try_get::<String, _>(idx)
            .map(serde_json::Value::String)
            .unwrap_or(serde_json::Value::Null),
    }
}

/// Returns the list of common PostgreSQL data types exposed to the frontend
/// (for schema creation UIs).
fn pg_data_types() -> Vec<DataTypeInfo> {
    vec![
        DataTypeInfo { name: "integer".into(), category: "number".into() },
        DataTypeInfo { name: "bigint".into(), category: "number".into() },
        DataTypeInfo { name: "smallint".into(), category: "number".into() },
        DataTypeInfo { name: "numeric".into(), category: "number".into() },
        DataTypeInfo { name: "double precision".into(), category: "number".into() },
        DataTypeInfo { name: "varchar".into(), category: "string".into() },
        DataTypeInfo { name: "text".into(), category: "string".into() },
        DataTypeInfo { name: "boolean".into(), category: "boolean".into() },
        DataTypeInfo { name: "timestamp".into(), category: "date".into() },
        DataTypeInfo { name: "timestamptz".into(), category: "date".into() },
        DataTypeInfo { name: "date".into(), category: "date".into() },
        DataTypeInfo { name: "uuid".into(), category: "other".into() },
        DataTypeInfo { name: "jsonb".into(), category: "other".into() },
        DataTypeInfo { name: "bytea".into(), category: "binary".into() },
    ]
}

#[async_trait]
impl DatabaseAdapter for PostgresAdapter {
    fn engine(&self) -> DbEngine {
        self.engine.clone()
    }

    async fn get_schema_metadata(&self, connection_id: &str) -> Result<SchemaMetadata, String> {
        self.get_schema_metadata(connection_id).await
    }

    async fn get_table_metadata(&self, table_name: &str) -> Result<TableMetadata, String> {
        self.get_table_metadata(table_name).await
    }

    async fn query_table_data(
        &self,
        table_name: &str,
        where_clause: Option<&str>,
        order_by: Option<&str>,
        limit: i64,
        offset: i64,
    ) -> Result<QueryResult, String> {
        self.query_table_data(table_name, where_clause, order_by, limit, offset)
            .await
    }

    async fn get_distinct_values(
        &self,
        table_name: &str,
        column_name: &str,
    ) -> Result<Vec<DistinctValueCount>, String> {
        self.get_distinct_values(table_name, column_name).await
    }

    async fn execute_sql(&self, sql: &str) -> Result<QueryResult, String> {
        self.execute_sql(sql).await
    }

    async fn execute_sql_in_schema(
        &self,
        sql: &str,
        schema: Option<&str>,
    ) -> Result<QueryResult, String> {
        self.execute_sql_in_schema(sql, schema).await
    }

    async fn apply_table_edits(
        &self,
        table_name: &str,
        edits: &[CellEdit],
        inserts: &[HashMap<String, serde_json::Value>],
        deletes: &[HashMap<String, serde_json::Value>],
    ) -> Result<Vec<String>, String> {
        self.apply_table_edits(table_name, edits, inserts, deletes)
            .await
    }

    async fn list_extensions(&self) -> Result<Vec<ExtensionInfo>, String> {
        self.list_extensions().await
    }

    async fn install_extension(&self, name: &str, schema: Option<&str>) -> Result<String, String> {
        self.install_extension(name, schema).await
    }

    async fn update_extension(&self, name: &str) -> Result<String, String> {
        self.update_extension(name).await
    }

    async fn drop_extension(&self, name: &str) -> Result<String, String> {
        self.drop_extension(name).await
    }

    async fn commit(&self) -> Result<(), String> {
        Ok(())
    }

    async fn rollback(&self) -> Result<(), String> {
        Ok(())
    }

    async fn search(
        &self,
        connection_id: &str,
        connection_name: &str,
        query: &str,
        mode: &str,
        max_rows: i64,
        case_sensitive: bool,
    ) -> Result<Vec<SearchHit>, String> {
        self.search(connection_id, connection_name, query, mode, max_rows, case_sensitive)
            .await
    }

    async fn close(&self) {
        self.pool.close().await;
    }

    async fn get_role_details(&self, role_name: &str) -> Result<RoleDetailInfo, String> {
        self.get_role_details(role_name).await
    }

    async fn create_role(&self, req: &CreateRoleRequest) -> Result<String, String> {
        self.create_role(req).await
    }

    async fn update_role(&self, req: &UpdateRoleRequest) -> Result<String, String> {
        self.update_role(req).await
    }

    async fn drop_role(&self, role_name: &str) -> Result<String, String> {
        self.drop_role(role_name).await
    }

    async fn set_role_membership(
        &self,
        role_name: &str,
        member_name: &str,
        grant: bool,
    ) -> Result<String, String> {
        self.set_role_membership(role_name, member_name, grant).await
    }

    async fn get_role_permissions(
        &self,
        role_name: &str,
        schema: &str,
        object_name: &str,
        object_type: &str,
    ) -> Result<Vec<RolePermissionEntry>, String> {
        self.get_role_permissions(role_name, schema, object_name, object_type)
            .await
    }

    async fn update_role_permissions(
        &self,
        req: &RolePermissionUpdateRequest,
    ) -> Result<String, String> {
        self.update_role_permissions(req).await
    }

    async fn create_tablespace(&self, req: &CreateTablespaceRequest) -> Result<String, String> {
        self.create_tablespace(req).await
    }

    async fn drop_tablespace(&self, name: &str) -> Result<String, String> {
        self.drop_tablespace(name).await
    }

    async fn create_event_trigger(
        &self,
        req: &CreateEventTriggerRequest,
    ) -> Result<String, String> {
        self.create_event_trigger(req).await
    }

    async fn drop_event_trigger(&self, name: &str) -> Result<String, String> {
        self.drop_event_trigger(name).await
    }

    async fn create_function(&self, req: &CreateFunctionRequest) -> Result<String, String> {
        self.create_function(req).await
    }

    async fn drop_function(
        &self,
        schema: Option<&str>,
        name: &str,
        cascade: bool,
    ) -> Result<String, String> {
        self.drop_function(schema, name, cascade).await
    }

    async fn create_trigger(&self, req: &CreateTriggerRequest) -> Result<String, String> {
        self.create_trigger(req).await
    }

    async fn drop_trigger(
        &self,
        schema: Option<&str>,
        table_name: &str,
        name: &str,
        cascade: bool,
    ) -> Result<String, String> {
        self.drop_trigger(schema, table_name, name, cascade).await
    }

    async fn create_view(&self, req: &CreateViewRequest) -> Result<String, String> {
        self.create_view(req).await
    }

    async fn get_view_definition(
        &self,
        schema: Option<&str>,
        name: &str,
    ) -> Result<String, String> {
        self.get_view_definition(schema, name).await
    }

    async fn drop_view(
        &self,
        schema: Option<&str>,
        name: &str,
        cascade: bool,
    ) -> Result<String, String> {
        self.drop_view(schema, name, cascade).await
    }

    async fn create_publication(&self, req: &CreatePublicationRequest) -> Result<String, String> {
        self.create_publication(req).await
    }

    async fn drop_publication(&self, name: &str, cascade: bool) -> Result<String, String> {
        self.drop_publication(name, cascade).await
    }

    async fn get_publication_ddl(&self, name: &str) -> Result<String, String> {
        self.get_publication_ddl(name).await
    }

    async fn create_subscription(&self, req: &CreateSubscriptionRequest) -> Result<String, String> {
        self.create_subscription(req).await
    }

    async fn update_subscription(&self, req: &UpdateSubscriptionRequest) -> Result<String, String> {
        self.update_subscription(req).await
    }

    async fn drop_subscription(&self, name: &str, cascade: bool) -> Result<String, String> {
        self.drop_subscription(name, cascade).await
    }

    async fn set_subscription_enabled(
        &self,
        name: &str,
        enabled: bool,
    ) -> Result<String, String> {
        self.set_subscription_enabled(name, enabled).await
    }

    async fn get_subscription_ddl(&self, name: &str) -> Result<String, String> {
        self.get_subscription_ddl(name).await
    }

    async fn get_monitoring_snapshot(&self) -> Result<DatabaseMonitoringSnapshot, String> {
        self.get_monitoring_snapshot_impl().await
    }

    async fn cancel_session_query(
        &self,
        pid: &str,
        terminate: bool,
    ) -> Result<String, String> {
        self.cancel_session_query_impl(pid, terminate).await
    }
}
