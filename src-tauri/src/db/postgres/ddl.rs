//! PostgreSQL DDL management (tablespaces, event triggers, functions, triggers, views).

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
    pub(super) async fn create_tablespace(&self, req: &CreateTablespaceRequest) -> Result<String, String> {
        let name = req.name.trim();
        let location = req.location.trim();
        if name.is_empty() {
            return Err("Tablespace name cannot be empty".to_string());
        }
        if location.is_empty() {
            return Err("Tablespace location cannot be empty".to_string());
        }
        let mut sql = format!("CREATE TABLESPACE {}", quote_ident(name, '"'));
        if let Some(ref owner) = req.owner {
            let o = owner.trim();
            if !o.is_empty() {
                sql.push_str(&format!(" OWNER {}", quote_ident(o, '"')));
            }
        }
        sql.push_str(&format!(" LOCATION '{}'", location.replace('\'', "''")));
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to create tablespace '{}': {}", name, e))?;
        Ok(sql)
    }

    /// Drops a tablespace by name via `DROP TABLESPACE`, returning the generated SQL.
    pub(super) async fn drop_tablespace(&self, name: &str) -> Result<String, String> {
        let n = name.trim();
        if n.is_empty() {
            return Err("Tablespace name cannot be empty".to_string());
        }
        let sql = format!("DROP TABLESPACE {}", quote_ident(n, '"'));
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to drop tablespace '{}': {}", n, e))?;
        Ok(sql)
    }

    /// Creates an event trigger on a DDL event, optionally filtered by a tag list
    /// and invoking the named function; returns the generated SQL.
    pub(super) async fn create_event_trigger(
        &self,
        req: &CreateEventTriggerRequest,
    ) -> Result<String, String> {
        let name = req.name.trim();
        let event = req.event.trim();
        let func = req.function_name.trim();
        if name.is_empty() || event.is_empty() || func.is_empty() {
            return Err(
                "Event trigger name, event, and function name are required".to_string(),
            );
        }
        let mut sql = format!(
            "CREATE EVENT TRIGGER {} ON {}",
            quote_ident(name, '"'),
            event
        );
        if let Some(ref tags) = req.tags {
            let cleaned: Vec<String> = tags
                .iter()
                .map(|t| t.trim())
                .filter(|t| !t.is_empty())
                .map(|t| format!("'{}'", t.replace('\'', "''")))
                .collect();
            if !cleaned.is_empty() {
                sql.push_str(&format!(" WHEN TAG IN ({})", cleaned.join(", ")));
            }
        }
        let func_call = if func.ends_with("()") {
            func.to_string()
        } else {
            format!("{}()", func)
        };
        sql.push_str(&format!(" EXECUTE FUNCTION {}", func_call));

        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to create event trigger '{}': {}", name, e))?;
        Ok(sql)
    }

    /// Drops an event trigger by name via `DROP EVENT TRIGGER`, returning the
    /// generated SQL.
    pub(super) async fn drop_event_trigger(&self, name: &str) -> Result<String, String> {
        let n = name.trim();
        if n.is_empty() {
            return Err("Event trigger name cannot be empty".to_string());
        }
        let sql = format!("DROP EVENT TRIGGER {}", quote_ident(n, '"'));
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to drop event trigger '{}': {}", n, e))?;
        Ok(sql)
    }

    /// Creates (or replaces) a function, optionally schema-qualified, with a
    /// dollar-quoted body and a language defaulting to `plpgsql`; returns the
    /// generated SQL.
    pub(super) async fn create_function(&self, req: &CreateFunctionRequest) -> Result<String, String> {
        let name = req.name.trim();
        let return_type = req.return_type.trim();
        let language = req.language.trim();
        let body = req.body.trim();
        if name.is_empty() || return_type.is_empty() || body.is_empty() {
            return Err("Function name, return type, and body are required".to_string());
        }
        let lang = if language.is_empty() {
            "plpgsql"
        } else {
            language
        };
        let qualified_name = match req.schema.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(s) => format!("{}.{}", quote_ident(s, '"'), quote_ident(name, '"')),
            None => quote_ident(name, '"'),
        };
        let create_kw = if req.replace {
            "CREATE OR REPLACE FUNCTION"
        } else {
            "CREATE FUNCTION"
        };
        let sql = format!(
            "{} {}({})\nRETURNS {}\nLANGUAGE {}\nAS $function$\n{}\n$function$;",
            create_kw,
            qualified_name,
            req.parameters.trim(),
            return_type,
            lang,
            body
        );
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to create function '{}': {}", name, e))?;
        Ok(sql)
    }

    /// Drops a function via `DROP FUNCTION IF EXISTS`, optionally cascading. A name
    /// carrying an argument signature is kept verbatim, otherwise it is quoted.
    pub(super) async fn drop_function(
        &self,
        schema: Option<&str>,
        name: &str,
        cascade: bool,
    ) -> Result<String, String> {
        let n = name.trim();
        if n.is_empty() {
            return Err("Function name cannot be empty".to_string());
        }
        let qualified = match schema.map(str::trim).filter(|s| !s.is_empty()) {
            Some(s) => {
                if n.contains('(') {
                    format!("{}.{}", quote_ident(s, '"'), n)
                } else {
                    format!("{}.{}", quote_ident(s, '"'), quote_ident(n, '"'))
                }
            }
            None => {
                if n.contains('(') {
                    n.to_string()
                } else {
                    quote_ident(n, '"')
                }
            }
        };
        let sql = if cascade {
            format!("DROP FUNCTION IF EXISTS {} CASCADE", qualified)
        } else {
            format!("DROP FUNCTION IF EXISTS {}", qualified)
        };
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to drop function '{}': {}", n, e))?;
        Ok(sql)
    }

    /// Creates a table trigger with timing, events, ROW/STATEMENT granularity, an
    /// optional WHEN condition, and optional schema qualification, returning the
    /// generated SQL.
    pub(super) async fn create_trigger(&self, req: &CreateTriggerRequest) -> Result<String, String> {
        let name = req.name.trim();
        let table = req.table_name.trim();
        let timing = req.timing.trim();
        let func = req.function_name.as_deref().map(str::trim).unwrap_or("");
        if name.is_empty() || table.is_empty() || timing.is_empty() || req.events.is_empty() || func.is_empty() {
            return Err("Trigger name, table, timing, events, and function name are required".to_string());
        }
        let events_sql = req
            .events
            .iter()
            .map(|e| e.trim().to_uppercase())
            .filter(|e| !e.is_empty())
            .collect::<Vec<_>>()
            .join(" OR ");
        let qualified_table = if table.contains('.') {
            table
                .split('.')
                .map(|part| quote_ident(part.trim(), '"'))
                .collect::<Vec<_>>()
                .join(".")
        } else if let Some(s) = req.schema.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            format!("{}.{}", quote_ident(s, '"'), quote_ident(table, '"'))
        } else {
            quote_ident(table, '"')
        };
        let for_each = if req.for_each.trim().eq_ignore_ascii_case("STATEMENT") {
            "STATEMENT"
        } else {
            "ROW"
        };
        let when_sql = match req
            .when_condition
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(cond) => format!("\nWHEN ({})", cond),
            None => String::new(),
        };
        let func_call = if func.ends_with("()") {
            func.to_string()
        } else {
            format!("{}()", func)
        };
        let sql = format!(
            "CREATE TRIGGER {}\n{} {} ON {}\nFOR EACH {}{}\nEXECUTE FUNCTION {};",
            quote_ident(name, '"'),
            timing.to_uppercase(),
            events_sql,
            qualified_table,
            for_each,
            when_sql,
            func_call
        );
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to create trigger '{}': {}", name, e))?;
        Ok(sql)
    }

    /// Drops a trigger from its table via `DROP TRIGGER IF EXISTS`, optionally
    /// cascading, and returns the generated SQL.
    pub(super) async fn drop_trigger(
        &self,
        schema: Option<&str>,
        table_name: &str,
        name: &str,
        cascade: bool,
    ) -> Result<String, String> {
        let n = name.trim();
        let tbl = table_name.trim();
        if n.is_empty() || tbl.is_empty() {
            return Err("Trigger name and table name are required".to_string());
        }
        let qualified_table = if tbl.contains('.') {
            tbl.split('.')
                .map(|part| quote_ident(part.trim(), '"'))
                .collect::<Vec<_>>()
                .join(".")
        } else if let Some(s) = schema.map(str::trim).filter(|s| !s.is_empty()) {
            format!("{}.{}", quote_ident(s, '"'), quote_ident(tbl, '"'))
        } else {
            quote_ident(tbl, '"')
        };
        let sql = if cascade {
            format!(
                "DROP TRIGGER IF EXISTS {} ON {} CASCADE",
                quote_ident(n, '"'),
                qualified_table
            )
        } else {
            format!(
                "DROP TRIGGER IF EXISTS {} ON {}",
                quote_ident(n, '"'),
                qualified_table
            )
        };
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to drop trigger '{}': {}", n, e))?;
        Ok(sql)
    }

    /// Creates (or replaces) a view backed by a SELECT query, supporting
    /// schema-qualified names, and returns the generated SQL.
    pub(super) async fn create_view(&self, req: &CreateViewRequest) -> Result<String, String> {
        let name = req.name.trim();
        let query = req.query.trim().trim_end_matches(';');
        if name.is_empty() || query.is_empty() {
            return Err("View name and SELECT query are required".to_string());
        }
        let qualified = if name.contains('.') {
            name.split('.')
                .map(|part| quote_ident(part.trim(), '"'))
                .collect::<Vec<_>>()
                .join(".")
        } else if let Some(s) = req.schema.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            format!("{}.{}", quote_ident(s, '"'), quote_ident(name, '"'))
        } else {
            quote_ident(name, '"')
        };
        let kw = if req.replace {
            "CREATE OR REPLACE VIEW"
        } else {
            "CREATE VIEW"
        };
        let sql = format!("{} {} AS\n{};", kw, qualified, query);
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to save view '{}': {}", name, e))?;
        Ok(sql)
    }

    /// Returns the stored view definition via `pg_get_viewdef`, trimmed of its
    /// trailing semicolon. A `schema.view` name overrides the schema argument,
    /// which defaults to `public`.
    pub(super) async fn get_view_definition(
        &self,
        schema: Option<&str>,
        name: &str,
    ) -> Result<String, String> {
        let (sch, view_name) = if let Some((s, v)) = name.split_once('.') {
            (s.trim(), v.trim())
        } else {
            (schema.map(str::trim).filter(|s| !s.is_empty()).unwrap_or("public"), name.trim())
        };
        let row: Option<(String,)> = sqlx::query_as(
            "SELECT pg_get_viewdef(c.oid, true)
             FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind = 'v'",
        )
        .bind(sch)
        .bind(view_name)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| format!("Failed to load view definition: {}", e))?;
        row.map(|(def,)| def.trim().trim_end_matches(';').to_string())
            .ok_or_else(|| format!("View '{}.{}' not found", sch, view_name))
    }

    /// Drops a view via `DROP VIEW IF EXISTS`, optionally cascading, and returns the
    /// generated SQL.
    pub(super) async fn drop_view(
        &self,
        schema: Option<&str>,
        name: &str,
        cascade: bool,
    ) -> Result<String, String> {
        let n = name.trim();
        if n.is_empty() {
            return Err("View name cannot be empty".to_string());
        }
        let qualified = if n.contains('.') {
            n.split('.')
                .map(|part| quote_ident(part.trim(), '"'))
                .collect::<Vec<_>>()
                .join(".")
        } else if let Some(s) = schema.map(str::trim).filter(|s| !s.is_empty()) {
            format!("{}.{}", quote_ident(s, '"'), quote_ident(n, '"'))
        } else {
            quote_ident(n, '"')
        };
        let sql = if cascade {
            format!("DROP VIEW IF EXISTS {} CASCADE", qualified)
        } else {
            format!("DROP VIEW IF EXISTS {}", qualified)
        };
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to drop view '{}': {}", n, e))?;
        Ok(sql)
    }

}
