//! MySQL / MariaDB [`DatabaseAdapter`] implementation backed by `sqlx::MySqlPool`.

mod ddl;
mod extensions;
mod metadata;
mod monitoring;
mod query;

use crate::db::DatabaseAdapter;
use crate::models::{
    CellEdit, ConnectionConfig, CreateFunctionRequest, CreateTriggerRequest, CreateViewRequest,
    DatabaseMonitoringSnapshot, DbEngine, DistinctValueCount, ExtensionInfo, QueryResult,
    SchemaMetadata, SearchHit, TableMetadata,
};
use async_trait::async_trait;
use sqlx::mysql::{MySqlConnectOptions, MySqlPoolOptions};
use sqlx::MySqlPool;
use std::collections::HashMap;

pub struct MysqlAdapter {
    pub(super) pool: MySqlPool,
    pub(super) database: String,
    pub(super) show_all_databases: bool,
}

impl MysqlAdapter {
    /// Opens a MySQL / MariaDB connection pool from a connection config, reading
    /// host/port/username from config and defaulting to localhost:3306 / root.
    pub async fn connect(config: &ConnectionConfig) -> Result<Self, String> {
        let host = config.host.as_deref().unwrap_or("localhost");
        let port = config.port.unwrap_or(3306);
        let username = config.username.as_deref().unwrap_or("root");
        let password = config.password.as_deref().unwrap_or("");
        let database = config.database.as_str();

        let mut opts = MySqlConnectOptions::new()
            .host(host)
            .port(port)
            .username(username)
            .password(password);

        if !database.is_empty() {
            opts = opts.database(database);
        }

        let pool = MySqlPoolOptions::new()
            .max_connections(5)
            .idle_timeout(std::time::Duration::from_secs(120))
            .acquire_timeout(std::time::Duration::from_secs(15))
            .connect_with(opts)
            .await
            .map_err(|e| format!("MySQL connection failed: {}", e))?;

        let show_all_databases = config
            .advanced
            .as_ref()
            .and_then(|a| a.show_all_databases)
            .unwrap_or(false);

        Ok(Self {
            pool,
            database: database.to_string(),
            show_all_databases,
        })
    }
}

/// Converts a single MySQL row cell to a JSON value, handling common types
/// (BOOLEAN, TINYINT, INT, BIGINT, FLOAT, DOUBLE, DECIMAL, JSON, DATETIME,

#[async_trait]
impl DatabaseAdapter for MysqlAdapter {
    fn engine(&self) -> DbEngine {
        DbEngine::Mysql
    }

    async fn get_schema_metadata(&self, connection_id: &str) -> Result<SchemaMetadata, String> {
        self.get_schema_metadata_impl(connection_id).await
    }

    async fn get_table_metadata(&self, table_name: &str) -> Result<TableMetadata, String> {
        self.get_table_metadata_impl(table_name).await
    }

    async fn query_table_data(
        &self,
        table_name: &str,
        where_clause: Option<&str>,
        order_by: Option<&str>,
        limit: i64,
        offset: i64,
    ) -> Result<QueryResult, String> {
        self.query_table_data_impl(table_name, where_clause, order_by, limit, offset)
            .await
    }

    async fn get_distinct_values(
        &self,
        table_name: &str,
        column_name: &str,
    ) -> Result<Vec<DistinctValueCount>, String> {
        self.get_distinct_values_impl(table_name, column_name)
            .await
    }

    async fn execute_sql(&self, sql: &str) -> Result<QueryResult, String> {
        self.execute_sql_impl(sql).await
    }

    async fn apply_table_edits(
        &self,
        table_name: &str,
        edits: &[CellEdit],
        inserts: &[HashMap<String, serde_json::Value>],
        deletes: &[HashMap<String, serde_json::Value>],
    ) -> Result<Vec<String>, String> {
        self.apply_table_edits_impl(table_name, edits, inserts, deletes)
            .await
    }

    async fn list_extensions(&self) -> Result<Vec<ExtensionInfo>, String> {
        self.list_extensions_impl().await
    }

    async fn install_extension(&self, name: &str, schema: Option<&str>) -> Result<String, String> {
        self.install_extension_impl(name, schema).await
    }

    async fn update_extension(&self, _name: &str) -> Result<String, String> {
        Err("MySQL plugins do not support in-place version updates; uninstall and reinstall the plugin.".into())
    }

    async fn drop_extension(&self, name: &str) -> Result<String, String> {
        self.drop_extension_impl(name).await
    }

    async fn commit(&self) -> Result<(), String> {
        sqlx::query("COMMIT").execute(&self.pool).await.map_err(|e| e.to_string())?;
        Ok(())
    }

    async fn rollback(&self) -> Result<(), String> {
        sqlx::query("ROLLBACK").execute(&self.pool).await.map_err(|e| e.to_string())?;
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
        self.search_impl(connection_id, connection_name, query, mode, max_rows, case_sensitive)
            .await
    }

    async fn close(&self) {
        self.pool.close().await;
    }

    async fn create_function(&self, req: &CreateFunctionRequest) -> Result<String, String> {
        self.create_function_impl(req).await
    }

    async fn drop_function(
        &self,
        schema: Option<&str>,
        name: &str,
        cascade: bool,
    ) -> Result<String, String> {
        self.drop_function_impl(schema, name, cascade)
            .await
    }

    async fn create_trigger(&self, req: &CreateTriggerRequest) -> Result<String, String> {
        self.create_trigger_impl(req).await
    }

    async fn drop_trigger(
        &self,
        schema: Option<&str>,
        table: &str,
        name: &str,
        cascade: bool,
    ) -> Result<String, String> {
        self.drop_trigger_impl(schema, table, name, cascade).await
    }

    async fn create_view(&self, req: &CreateViewRequest) -> Result<String, String> {
        self.create_view_impl(req).await
    }

    async fn get_view_definition(
        &self,
        schema: Option<&str>,
        view_name: &str,
    ) -> Result<String, String> {
        self.get_view_definition_impl(schema, view_name).await
    }

    async fn drop_view(
        &self,
        schema: Option<&str>,
        view_name: &str,
        cascade: bool,
    ) -> Result<String, String> {
        self.drop_view_impl(schema, view_name, cascade)
            .await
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
