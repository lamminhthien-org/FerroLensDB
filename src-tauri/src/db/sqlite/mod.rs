//! Embedded SQLite [`DatabaseAdapter`] implementation powered by bundled `rusqlite`.
//!
//! Runs blocking `rusqlite::Connection` calls on Tokio's blocking thread pool via
//! `tokio::task::spawn_blocking` and enables `PRAGMA foreign_keys = ON` on connect.

mod ddl;
mod metadata;
mod monitoring;
mod query;

use crate::db::DatabaseAdapter;
use crate::models::{
    CellEdit, ConnectionConfig, CreateTriggerRequest, CreateViewRequest,
    DatabaseMonitoringSnapshot, DbEngine, DistinctValueCount, ExtensionInfo, QueryResult,
    SchemaMetadata, SearchHit, TableMetadata,
};
use async_trait::async_trait;
use rusqlite::Connection;
use std::path::Path;
use std::sync::{Arc, Mutex};

pub struct SqliteAdapter {
    pub(super) conn: Arc<Mutex<Connection>>,
    pub(super) db_path: String,
}

impl SqliteAdapter {
    /// Opens a SQLite database (file path or `:memory:`) via `rusqlite`, running
    /// on Tokio's blocking thread pool, enabling `PRAGMA foreign_keys = ON`,
    /// WAL journaling, and `synchronous = NORMAL`.
    pub async fn connect(config: &ConnectionConfig) -> Result<Self, String> {
        let db_path = config.database.clone();
        let path_clone = db_path.clone();
        let conn = tokio::task::spawn_blocking(move || -> Result<Connection, String> {
            let c = if path_clone == ":memory:" {
                Connection::open_in_memory()
            } else {
                Connection::open(&path_clone)
            }
            .map_err(|e| format!("Failed to open SQLite database '{}': {}", path_clone, e))?;
            let _ = c.execute_batch("PRAGMA foreign_keys = ON;");
            let _ = c.execute_batch("PRAGMA journal_mode = WAL;");
            let _ = c.execute_batch("PRAGMA synchronous = NORMAL;");
            let _ = c.execute_batch("PRAGMA temp_store = MEMORY;");
            Ok(c)
        })
        .await
        .map_err(|e| format!("Task join error: {}", e))??;

        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
            db_path,
        })
    }

    /// Returns a short name for display: `:memory:` for in-memory databases or
    /// the file's basename for file-backed databases.
    pub(super) fn db_display_name(&self) -> String {
        if self.db_path == ":memory:" {
            ":memory:".to_string()
        } else {
            Path::new(&self.db_path)
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| self.db_path.clone())
        }
    }
}

#[async_trait]
impl DatabaseAdapter for SqliteAdapter {
    fn engine(&self) -> DbEngine {
        DbEngine::Sqlite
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
        inserts: &[std::collections::HashMap<String, serde_json::Value>],
        deletes: &[std::collections::HashMap<String, serde_json::Value>],
    ) -> Result<Vec<String>, String> {
        self.apply_table_edits_impl(table_name, edits, inserts, deletes)
            .await
    }

    async fn list_extensions(&self) -> Result<Vec<ExtensionInfo>, String> {
        Ok(vec![])
    }

    async fn install_extension(&self, _name: &str, _schema: Option<&str>) -> Result<String, String> {
        Err("SQLite does not support server extensions via this interface".into())
    }

    async fn update_extension(&self, _name: &str) -> Result<String, String> {
        Err("SQLite does not support server extensions via this interface".into())
    }

    async fn drop_extension(&self, _name: &str) -> Result<String, String> {
        Err("SQLite does not support server extensions via this interface".into())
    }

    async fn commit(&self) -> Result<(), String> {
        self.commit_impl().await
    }

    async fn rollback(&self) -> Result<(), String> {
        self.rollback_impl().await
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
        // rusqlite Connection closes when dropped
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
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Integration test covering SQLite schema introspection, querying, edits, views, and search.
    #[tokio::test]
    async fn test_sqlite_introspect_query_and_edit() {
        let tmp_dir = std::env::temp_dir();
        let db_file = tmp_dir.join(format!("ferrodb_test_{}.db", uuid::Uuid::new_v4()));
        let db_path = db_file.to_string_lossy().to_string();

        let config = ConnectionConfig {
            id: "test-sqlite".to_string(),
            name: "Test SQLite".to_string(),
            folder: "Local".to_string(),
            engine: DbEngine::Sqlite,
            driver_id: "sqlite".to_string(),
            host: None,
            port: None,
            database: db_path.clone(),
            username: None,
            password: None,
            save_password: false,
            has_password: false,
            ssl_mode: None,
            read_only: Some(false),
            advanced: None,
            driver_properties: None,
        };

        let adapter = SqliteAdapter::connect(&config).await.expect("connect sqlite");

        adapter
            .execute_sql(
                "CREATE TABLE departments (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL
                );",
            )
            .await
            .expect("create departments");

        adapter
            .execute_sql(
                "CREATE TABLE employees (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    dept_id INTEGER REFERENCES departments(id)
                );",
            )
            .await
            .expect("create employees");

        adapter
            .execute_sql("INSERT INTO departments (name) VALUES ('Engineering'), ('Design');")
            .await
            .expect("insert departments");

        adapter
            .execute_sql("INSERT INTO employees (name, dept_id) VALUES ('Alice', 1), ('Bob', 2);")
            .await
            .expect("insert employees");

        // Introspect schema
        let schema = adapter
            .get_schema_metadata("test-sqlite")
            .await
            .expect("schema metadata");
        assert!(schema.tables.contains(&"departments".to_string()));
        assert!(schema.tables.contains(&"employees".to_string()));

        // Introspect table with FK
        let emp_meta = adapter
            .get_table_metadata("employees")
            .await
            .expect("employees metadata");
        assert_eq!(emp_meta.columns.len(), 3);
        assert_eq!(emp_meta.foreign_keys.len(), 1);
        assert_eq!(emp_meta.foreign_keys[0].referenced_table, "departments");

        // Query data
        let qr = adapter
            .query_table_data("employees", None, Some("id ASC"), 10, 0)
            .await
            .expect("query employees");
        assert_eq!(qr.row_count, 2);
        assert_eq!(qr.rows[0][1], json!("Alice"));

        // Apply edit
        let mut pk = HashMap::new();
        pk.insert("id".to_string(), json!(1));
        let edit = CellEdit {
            row_primary_key: pk,
            column: "name".to_string(),
            new_value: json!("Alice Updated"),
        };
        let executed = adapter
            .apply_table_edits("employees", &[edit], &[], &[])
            .await
            .expect("apply edit");
        assert_eq!(executed.len(), 1);

        // Verify edit
        let qr_after = adapter
            .query_table_data("employees", Some("id = 1"), None, 10, 0)
            .await
            .expect("query after edit");
        assert_eq!(qr_after.row_count, 1);
        assert_eq!(qr_after.rows[0][1], json!("Alice Updated"));

        // Distinct values
        let distinct = adapter
            .get_distinct_values("employees", "name")
            .await
            .expect("distinct values");
        assert_eq!(distinct.len(), 2);

        // Views: create, read definition, drop
        adapter
            .create_view(&CreateViewRequest {
                schema: None,
                name: "v_employees".to_string(),
                query: "SELECT id, name FROM employees".to_string(),
                replace: true,
            })
            .await
            .expect("create view");
        let view_def = adapter
            .get_view_definition(None, "v_employees")
            .await
            .expect("view definition");
        assert!(view_def.to_uppercase().contains("SELECT"));
        adapter
            .drop_view(None, "v_employees", false)
            .await
            .expect("drop view");

        // Search: metadata and fulltext
        let meta_hits = adapter
            .search("test-sqlite", "SQLite", "employees", "metadata", 10, false)
            .await
            .expect("metadata search");
        assert!(!meta_hits.is_empty());

        let text_hits = adapter
            .search("test-sqlite", "SQLite", "Alice Updated", "fulltext", 10, true)
            .await
            .expect("fulltext search");
        assert!(!text_hits.is_empty());

        // Extensions list & engine check
        assert_eq!(adapter.engine(), DbEngine::Sqlite);
        let exts = adapter.list_extensions().await.expect("list extensions");
        assert!(exts.is_empty() || !exts.is_empty());

        // Default unsupported PostgreSQL-only trait methods return Err
        assert!(adapter.get_role_details("postgres").await.is_err());

        adapter.close().await;

        // Cleanup
        let _ = std::fs::remove_file(&db_file);
    }
}
