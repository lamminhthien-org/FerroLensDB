//! SQLite DDL operations: triggers and views.

use super::SqliteAdapter;
use crate::db::quote_ident;
use crate::models::{CreateTriggerRequest, CreateViewRequest};

impl SqliteAdapter {
    pub(super) async fn create_trigger_impl(&self, req: &CreateTriggerRequest) -> Result<String, String> {
        let name = req.name.trim();
        let table = req.table_name.trim();
        let timing = req.timing.trim();
        let body = req.body.as_deref().map(str::trim).unwrap_or("");
        let event = req.events.first().map(|s| s.trim()).unwrap_or("");
        if name.is_empty() || table.is_empty() || timing.is_empty() || event.is_empty() || body.is_empty() {
            return Err("Trigger name, table, timing, event, and body are required".to_string());
        }
        let when_sql = match req
            .when_condition
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(cond) => format!("\nWHEN {}", cond),
            None => String::new(),
        };
        let body_block = if body.to_uppercase().starts_with("BEGIN") {
            body.to_string()
        } else {
            format!("BEGIN\n  {}\nEND", body)
        };
        let sql = format!(
            "CREATE TRIGGER {}\n{} {} ON {}\nFOR EACH ROW{}\n{};",
            quote_ident(name, '"'),
            timing.to_uppercase(),
            event.to_uppercase(),
            quote_ident(table, '"'),
            when_sql,
            body_block
        );
        let sql_clone = sql.clone();
        let conn = self.conn.clone();
        tokio::task::spawn_blocking(move || {
            let guard = conn.lock().map_err(|e| format!("Lock poisoned: {}", e))?;
            guard
                .execute_batch(&sql_clone)
                .map_err(|e| format!("Failed to create trigger: {}", e))
        })
        .await
        .map_err(|e| format!("Task join error: {}", e))??;
        Ok(sql)
    }

    /// Drops a SQLite trigger by name.

    pub(super) async fn drop_trigger_impl(
        &self,
        _schema: Option<&str>,
        _table_name: &str,
        name: &str,
        _cascade: bool,
    ) -> Result<String, String> {
        let n = name.trim();
        if n.is_empty() {
            return Err("Trigger name cannot be empty".to_string());
        }
        let sql = format!("DROP TRIGGER IF EXISTS {};", quote_ident(n, '"'));
        let sql_clone = sql.clone();
        let conn = self.conn.clone();
        tokio::task::spawn_blocking(move || {
            let guard = conn.lock().map_err(|e| format!("Lock poisoned: {}", e))?;
            guard
                .execute_batch(&sql_clone)
                .map_err(|e| format!("Failed to drop trigger: {}", e))
        })
        .await
        .map_err(|e| format!("Task join error: {}", e))??;
        Ok(sql)
    }

    /// Creates a view from a SELECT query; `replace` is emulated with
    /// DROP VIEW IF EXISTS + CREATE VIEW.

    pub(super) async fn create_view_impl(&self, req: &CreateViewRequest) -> Result<String, String> {
        let name = req.name.trim();
        let query = req.query.trim().trim_end_matches(';');
        if name.is_empty() || query.is_empty() {
            return Err("View name and SELECT query are required".to_string());
        }
        let sql = if req.replace {
            format!(
                "DROP VIEW IF EXISTS {};\nCREATE VIEW {} AS\n{};",
                quote_ident(name, '"'),
                quote_ident(name, '"'),
                query
            )
        } else {
            format!("CREATE VIEW {} AS\n{};", quote_ident(name, '"'), query)
        };
        let sql_clone = sql.clone();
        let conn = self.conn.clone();
        tokio::task::spawn_blocking(move || {
            let guard = conn.lock().map_err(|e| format!("Lock poisoned: {}", e))?;
            guard
                .execute_batch(&sql_clone)
                .map_err(|e| format!("Failed to save view: {}", e))
        })
        .await
        .map_err(|e| format!("Task join error: {}", e))??;
        Ok(sql)
    }

    /// Returns the SELECT portion of a stored view's DDL from `sqlite_master`.

    pub(super) async fn get_view_definition_impl(
        &self,
        _schema: Option<&str>,
        name: &str,
    ) -> Result<String, String> {
        let view_name = name.trim().to_string();
        let conn = self.conn.clone();
        tokio::task::spawn_blocking(move || {
            let guard = conn.lock().map_err(|e| format!("Lock poisoned: {}", e))?;
            let sql: String = guard
                .query_row(
                    "SELECT sql FROM sqlite_master WHERE type = 'view' AND name = ?1",
                    [&view_name],
                    |row| row.get(0),
                )
                .map_err(|e| format!("Failed to load view definition: {}", e))?;
            let upper = sql.to_uppercase();
            if let Some(idx) = upper.find(" AS ") {
                Ok(sql[idx + 4..].trim().trim_end_matches(';').to_string())
            } else {
                Ok(sql)
            }
        })
        .await
        .map_err(|e| format!("Task join error: {}", e))?
    }

    /// Drops a SQLite view by name.

    pub(super) async fn drop_view_impl(
        &self,
        _schema: Option<&str>,
        name: &str,
        _cascade: bool,
    ) -> Result<String, String> {
        let n = name.trim();
        if n.is_empty() {
            return Err("View name cannot be empty".to_string());
        }
        let sql = format!("DROP VIEW IF EXISTS {};", quote_ident(n, '"'));
        let sql_clone = sql.clone();
        let conn = self.conn.clone();
        tokio::task::spawn_blocking(move || {
            let guard = conn.lock().map_err(|e| format!("Lock poisoned: {}", e))?;
            guard
                .execute_batch(&sql_clone)
                .map_err(|e| format!("Failed to drop view: {}", e))
        })
        .await
        .map_err(|e| format!("Task join error: {}", e))??;
        Ok(sql)
    }
}
