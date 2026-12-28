//! MySQL / MariaDB DDL operations: functions, triggers, and views.

use super::MysqlAdapter;
use crate::db::quote_ident;
use crate::models::{CreateFunctionRequest, CreateTriggerRequest, CreateViewRequest};
use sqlx::Row;

impl MysqlAdapter {
    pub(super) async fn create_function_impl(&self, req: &CreateFunctionRequest) -> Result<String, String> {
        let name = req.name.trim();
        let return_type = req.return_type.trim();
        let body = req.body.trim();
        if name.is_empty() || return_type.is_empty() || body.is_empty() {
            return Err("Function name, return type, and body are required".to_string());
        }
        if req.replace {
            let drop_sql = format!("DROP FUNCTION IF EXISTS {}", quote_ident(name, '`'));
            let _ = sqlx::query(&drop_sql).execute(&self.pool).await;
        }
        let sql = format!(
            "CREATE FUNCTION {}({})\nRETURNS {}\nDETERMINISTIC\n{}",
            quote_ident(name, '`'),
            req.parameters.trim(),
            return_type,
            body
        );
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to create function '{}': {}", name, e))?;
        Ok(sql)
    }

    /// Drops a MySQL stored function if it exists.

    pub(super) async fn drop_function_impl(
        &self,
        _schema: Option<&str>,
        name: &str,
        _cascade: bool,
    ) -> Result<String, String> {
        let n = name.trim();
        if n.is_empty() {
            return Err("Function name cannot be empty".to_string());
        }
        let sql = format!("DROP FUNCTION IF EXISTS {}", quote_ident(n, '`'));
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to drop function '{}': {}", n, e))?;
        Ok(sql)
    }

    /// Creates a MySQL `FOR EACH ROW` trigger on the specified table.

    pub(super) async fn create_trigger_impl(&self, req: &CreateTriggerRequest) -> Result<String, String> {
        let name = req.name.trim();
        let table = req.table_name.trim();
        let timing = req.timing.trim();
        let body = req.body.as_deref().map(str::trim).unwrap_or("");
        let event = req.events.first().map(|s| s.trim()).unwrap_or("");
        if name.is_empty() || table.is_empty() || timing.is_empty() || event.is_empty() || body.is_empty() {
            return Err("Trigger name, table, timing, event, and body are required".to_string());
        }
        let sql = format!(
            "CREATE TRIGGER {}\n{} {} ON {}\nFOR EACH ROW\n{}",
            quote_ident(name, '`'),
            timing.to_uppercase(),
            event.to_uppercase(),
            quote_ident(table, '`'),
            body
        );
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to create trigger '{}': {}", name, e))?;
        Ok(sql)
    }

    /// Drops a MySQL trigger if it exists.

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
        let sql = format!("DROP TRIGGER IF EXISTS {}", quote_ident(n, '`'));
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to drop trigger '{}': {}", n, e))?;
        Ok(sql)
    }

    /// Creates or replaces a MySQL view from a `SELECT` query.

    pub(super) async fn create_view_impl(&self, req: &CreateViewRequest) -> Result<String, String> {
        let name = req.name.trim();
        let query = req.query.trim().trim_end_matches(';');
        if name.is_empty() || query.is_empty() {
            return Err("View name and SELECT query are required".to_string());
        }
        let kw = if req.replace {
            "CREATE OR REPLACE VIEW"
        } else {
            "CREATE VIEW"
        };
        let sql = format!("{} {} AS\n{}", kw, quote_ident(name, '`'), query);
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to save view '{}': {}", name, e))?;
        Ok(sql)
    }

    /// Fetches a view's SQL definition from `information_schema.VIEWS`.

    pub(super) async fn get_view_definition_impl(
        &self,
        _schema: Option<&str>,
        name: &str,
    ) -> Result<String, String> {
        let row: Option<(String,)> = sqlx::query_as(
            "SELECT VIEW_DEFINITION FROM information_schema.VIEWS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?",
        )
        .bind(name.trim())
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| format!("Failed to load view definition: {}", e))?;
        row.map(|(def,)| def.trim().to_string())
            .ok_or_else(|| format!("View '{}' not found", name))
    }

    /// Drops a MySQL view if it exists.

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
        let sql = format!("DROP VIEW IF EXISTS {}", quote_ident(n, '`'));
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to drop view '{}': {}", n, e))?;
        Ok(sql)
    }
}
