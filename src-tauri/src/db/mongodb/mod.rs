//! MongoDB and Amazon DocumentDB [`DatabaseAdapter`] implementation.
//!
//! Powered by the native async Rust `mongodb` driver with Rustls TLS,
//! built-in AWS DocumentDB global CA bundle (`aws-docdb-global-bundle.pem`),
//! and full SQL-script query translation via [`crate::db::mongo_sql`].


mod metadata;
mod monitoring;
mod query;
mod tls;

pub use tls::{ensure_aws_docdb_ca_file, AWS_DOCDB_GLOBAL_CA_PEM};

use crate::db::DatabaseAdapter;
use crate::models::{
    CellEdit, ConnectionConfig, DatabaseMonitoringSnapshot, DbEngine, DistinctValueCount,
    ExtensionInfo, QueryResult, SchemaMetadata, SearchHit, TableMetadata,
};
use async_trait::async_trait;
use mongodb::bson::doc;
use mongodb::options::{ClientOptions, Credential, ServerAddress, Tls, TlsOptions};
use mongodb::Client;
use std::collections::HashMap;
use std::path::PathBuf;
use std::time::Duration;

pub struct MongoAdapter {
    client: Client,
    engine: DbEngine,
    database_name: String,
    read_only: bool,
}

impl MongoAdapter {
    /// Connects to MongoDB / Amazon DocumentDB from a connection config: accepts
    /// a URI (driver property `uri`/`connectionString` or host starting with
    /// `mongodb://` / `mongodb+srv://`) or host + port + credentials, applies
    /// driver properties (retryWrites=false for DocumentDB, directConnection,
    /// replicaSet, authSource, TLS options with the built-in AWS CA bundle),
    /// and verifies connectivity with a `ping` command.
    pub async fn connect(config: &ConnectionConfig) -> Result<Self, String> {
        let is_docdb = config.engine == DbEngine::Documentdb;
        let props = config.driver_properties.as_ref();

        let mut options = if let Some(uri) = props
            .and_then(|p| p.get("uri").or_else(|| p.get("connectionString")))
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
        {
            ClientOptions::parse(uri)
                .await
                .map_err(|e| format!("Invalid MongoDB connection URI: {}", e))?
        } else if let Some(host_str) = config
            .host
            .as_deref()
            .map(|s| s.trim())
            .filter(|s| s.starts_with("mongodb://") || s.starts_with("mongodb+srv://"))
        {
            ClientOptions::parse(host_str)
                .await
                .map_err(|e| format!("Invalid MongoDB connection URI: {}", e))?
        } else {
            let host = config
                .host
                .as_deref()
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or("localhost");
            let port = config.port.unwrap_or(27017);
            let mut opts = ClientOptions::builder()
                .hosts(vec![ServerAddress::Tcp {
                    host: host.to_string(),
                    port: Some(port),
                }])
                .build();

            if let Some(user) = config
                .username
                .as_deref()
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
            {
                let auth_source = props
                    .and_then(|p| p.get("authSource"))
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .or_else(|| {
                        if is_docdb {
                            Some("admin".to_string())
                        } else {
                            Some("admin".to_string())
                        }
                    });
                opts.credential = Some(
                    Credential::builder()
                        .username(user.to_string())
                        .password(config.password.clone())
                        .source(auth_source)
                        .build(),
                );
            }
            opts
        };

        // AWS DocumentDB requires retryWrites=false
        if is_docdb {
            options.retry_writes = Some(false);
        }
        if let Some(rw) = props.and_then(|p| p.get("retryWrites")) {
            if let Ok(b) = rw.parse::<bool>() {
                options.retry_writes = Some(b);
            }
        }
        if let Some(dc) = props.and_then(|p| p.get("directConnection")) {
            if let Ok(b) = dc.parse::<bool>() {
                options.direct_connection = Some(b);
            }
        }
        if let Some(rs) = props
            .and_then(|p| p.get("replicaSet"))
            .filter(|s| !s.trim().is_empty())
        {
            options.repl_set_name = Some(rs.trim().to_string());
        }

        // Configure TLS / SSL (with built-in AWS DocumentDB CA bundle)
        let default_ssl = if is_docdb { "verify-ca" } else { "disable" };
        let ssl_mode = config
            .ssl_mode
            .as_deref()
            .unwrap_or(default_ssl)
            .to_lowercase();

        let custom_ca_file = props
            .and_then(|p| p.get("tlsCAFile").or_else(|| p.get("sslCA")))
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(PathBuf::from);

        let allow_invalid_certs_prop = props
            .and_then(|p| p.get("tlsAllowInvalidCertificates"))
            .and_then(|v| v.parse::<bool>().ok());

        match ssl_mode.as_str() {
            "disable" | "off" | "false" => {
                // Keep whatever URI specified, or disabled
                if options.tls.is_none() {
                    options.tls = Some(Tls::Disabled);
                }
            }
            "allow-invalid" | "insecure" => {
                let tls_opts = TlsOptions::builder()
                    .allow_invalid_certificates(Some(true))
                    .build();
                options.tls = Some(Tls::Enabled(tls_opts));
            }
            "prefer" | "require" | "verify-ca" | "verify-full" | "true" | "on" => {
                let ca_path_opt = if let Some(ca_path) = custom_ca_file {
                    Some(ca_path)
                } else if is_docdb || ssl_mode == "verify-ca" || ssl_mode == "verify-full" {
                    // Use built-in AWS DocumentDB global CA bundle automatically!
                    ensure_aws_docdb_ca_file().ok()
                } else {
                    None
                };

                let allow_invalid = if let Some(allow_certs) = allow_invalid_certs_prop {
                    Some(allow_certs)
                } else if ssl_mode == "require" && !is_docdb {
                    Some(true)
                } else {
                    None
                };

                let tls_opts = TlsOptions::builder()
                    .ca_file_path(ca_path_opt)
                    .allow_invalid_certificates(allow_invalid)
                    .build();
                options.tls = Some(Tls::Enabled(tls_opts));
            }
            _ => {}
        }

        options.connect_timeout = Some(Duration::from_secs(10));
        options.server_selection_timeout = Some(Duration::from_secs(10));
        options.app_name = Some("FerroLensDB".to_string());

        let db_name = if !config.database.trim().is_empty() {
            config.database.trim().to_string()
        } else if let Some(uri_db) = options.default_database.clone() {
            uri_db
        } else {
            "admin".to_string()
        };

        let client = Client::with_options(options)
            .map_err(|e| format!("Failed to initialize MongoDB client: {}", e))?;

        // Verify connectivity with a ping command
        client
            .database(&db_name)
            .run_command(doc! { "ping": 1 })
            .await
            .map_err(|e| {
                let label = if is_docdb {
                    "Amazon DocumentDB"
                } else {
                    "MongoDB"
                };
                format!("{} connection failed: {}", label, e)
            })?;

        Ok(Self {
            client,
            engine: config.engine.clone(),
            database_name: db_name,
            read_only: config.read_only.unwrap_or(false),
        })
    }

    /// Returns a handle to the adapter's target database.
    fn db(&self) -> mongodb::Database {
        self.client.database(&self.database_name)
    }
}

#[async_trait]
impl DatabaseAdapter for MongoAdapter {
    /// Returns the database engine this adapter handles (MongoDB / DocumentDB).
    fn engine(&self) -> DbEngine {
        self.engine.clone()
    }

    /// Returns schema metadata (collections, views, indexes) for the given
    /// connection id, treating MongoDB collections as tables and views as views.
    async fn get_schema_metadata(&self, connection_id: &str) -> Result<SchemaMetadata, String> {
        self.get_schema_metadata_impl(connection_id).await
    }

    /// Returns detailed metadata for one collection: sampled fields and types,
    /// indexes, and inferred DDL based on up to 100 sampled documents.
    async fn get_table_metadata(&self, table_name: &str) -> Result<TableMetadata, String> {
        self.get_table_metadata_impl(table_name).await
    }

    /// Fetches one page of documents from a collection with optional WHERE /
    /// ORDER BY / LIMIT / OFFSET, translating the filter via mongo_sql.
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

    /// Returns the most frequent distinct values (with counts) for a column,
    /// using a MongoDB aggregation $group pipeline limited to 500 entries.
    async fn get_distinct_values(
        &self,
        table_name: &str,
        column_name: &str,
    ) -> Result<Vec<DistinctValueCount>, String> {
        self.get_distinct_values_impl(table_name, column_name).await
    }

    /// Executes arbitrary SQL against the live connection by translating it to
    /// MongoDB queries via mongo_sql, returning rows or affected row count.
    async fn execute_sql(&self, sql: &str) -> Result<QueryResult, String> {
        self.execute_sql_impl(sql).await
    }

    /// Like `execute_sql`, but runs the SQL against the named schema's
    /// database (defaults to the adapter's database) via mongo_sql translation.
    async fn execute_sql_in_schema(
        &self,
        sql: &str,
        schema: Option<&str>,
    ) -> Result<QueryResult, String> {
        self.execute_sql_in_schema_impl(sql, schema).await
    }

    /// Applies grid edits (cell updates, inserts, deletes) to a collection using
    /// `_id`-based filters, returning the executed MongoDB shell-style statements.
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

    /// Returns an empty list: extensions are not applicable to MongoDB / DocumentDB.
    async fn list_extensions(&self) -> Result<Vec<ExtensionInfo>, String> {
        Ok(vec![])
    }

    /// Returns an error: extensions are not applicable to MongoDB / DocumentDB.
    async fn install_extension(&self, _name: &str, _schema: Option<&str>) -> Result<String, String> {
        Err("Extensions are not applicable to MongoDB / DocumentDB".to_string())
    }

    /// Returns an error: extensions are not applicable to MongoDB / DocumentDB.
    async fn update_extension(&self, _name: &str) -> Result<String, String> {
        Err("Extensions are not applicable to MongoDB / DocumentDB".to_string())
    }

    /// Returns an error: extensions are not applicable to MongoDB / DocumentDB.
    async fn drop_extension(&self, _name: &str) -> Result<String, String> {
        Err("Extensions are not applicable to MongoDB / DocumentDB".to_string())
    }

    /// Commits the current transaction: a no-op for MongoDB / DocumentDB.
    async fn commit(&self) -> Result<(), String> {
        Ok(())
    }

    /// Rolls back the current transaction: a no-op for MongoDB / DocumentDB.
    async fn rollback(&self) -> Result<(), String> {
        Ok(())
    }

    /// Searches collections (and sampled document data, depending on `mode`)
    /// for matches to `query`, returning `SearchHit` entries.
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

    /// Closes the underlying MongoDB client connection pool (client cleans up on drop).
    async fn close(&self) {
        // mongodb::Client cleans up its connection pool on drop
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
