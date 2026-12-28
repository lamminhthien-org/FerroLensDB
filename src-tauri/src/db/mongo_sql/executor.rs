//! MongoDB SQL script dispatcher and raw JSON command execution.
//!
//! Translates standard SQL scripts (`SELECT`, `INSERT`, `UPDATE`, `DELETE`, `JOIN`,
//! `GROUP BY`, `HAVING`, `ORDER BY`, `LIMIT`, `OFFSET`, `CREATE TABLE`, `DROP TABLE`,
//! `CREATE INDEX`, `SHOW TABLES`, `SHOW DATABASES`, `DESCRIBE`) into native MongoDB
//! CRUD and Aggregation Pipeline operations.

use super::convert::{command_ok_result, documents_to_query_result, json_to_bson};
use super::exec_dml::{exec_delete, exec_insert, exec_update};
use super::exec_meta::{exec_describe_collection, exec_show_collections, exec_show_databases};
use super::exec_query::exec_select_query;
use super::filter::{expr_to_field_name, object_name_to_collection};
use crate::models::{QueryColumn, QueryResult};
use mongodb::bson::{Bson, Document};
use mongodb::{Client, IndexModel};
use serde_json::Value as JsonValue;
use sqlparser::ast::Statement;
use sqlparser::dialect::GenericDialect;
use sqlparser::parser::Parser;
use std::time::Instant;

pub async fn execute_sql_script(
    client: &Client,
    default_db: &str,
    sql: &str,
) -> Result<QueryResult, String> {
    let start = Instant::now();
    let trimmed = sql.trim();
    if trimmed.is_empty() {
        return Err("Query cannot be empty".to_string());
    }

    // Native MongoDB JSON command support: `{ "ping": 1 }` or `{ "find": "users", "filter": {...} }`
    if trimmed.starts_with('{') {
        return execute_raw_json_command(client, default_db, trimmed, start).await;
    }

    let mut current_db_name = default_db.to_string();

    // Check for MongoDB-friendly utility commands (single statement)
    let upper = trimmed.trim_end_matches(';').trim().to_uppercase();
    if upper == "SHOW DATABASES" || upper == "SHOW DBS" {
        return exec_show_databases(client, sql, start).await;
    }
    if upper == "SHOW TABLES" || upper == "SHOW COLLECTIONS" {
        return exec_show_collections(&client.database(&current_db_name), sql, start).await;
    }
    if upper.starts_with("DESCRIBE ") || upper.starts_with("DESC ") {
        let coll = trimmed
            .trim_end_matches(';')
            .split_whitespace()
            .nth(1)
            .unwrap_or("")
            .trim_matches(|c| c == '"' || c == '`');
        if !coll.is_empty() {
            return exec_describe_collection(&client.database(&current_db_name), coll, sql, start)
                .await;
        }
    }

    let statements = Parser::parse_sql(&GenericDialect {}, trimmed)
        .map_err(|e| format!("SQL parse error: {}", e))?;

    if statements.is_empty() {
        return Err("No SQL statements found".to_string());
    }

    let mut last_result: Option<QueryResult> = None;
    let mut total_affected: u64 = 0;

    for stmt in statements {
        let db = client.database(&current_db_name);
        match stmt {
            Statement::Use(use_stmt) => {
                let db_name = use_stmt.to_string();
                let cleaned = db_name
                    .trim_start_matches("USE ")
                    .trim_start_matches("use ")
                    .trim()
                    .trim_matches(|c| c == '"' || c == '`')
                    .to_string();
                if !cleaned.is_empty() {
                    current_db_name = cleaned.clone();
                }
                last_result = Some(QueryResult {
                    columns: vec![QueryColumn {
                        name: "database".to_string(),
                        data_type: "string".to_string(),
                        is_primary_key: None,
                        is_foreign_key: None,
                    }],
                    rows: vec![vec![JsonValue::String(current_db_name.clone())]],
                    row_count: 1,
                    affected_rows: Some(0),
                    duration_ms: start.elapsed().as_millis() as u64,
                    sql: sql.to_string(),
                    has_more: Some(false),
                    total_count: Some(1),
                });
            }
            Statement::ShowTables { .. } => {
                last_result = Some(exec_show_collections(&db, sql, start).await?);
            }
            Statement::Query(query) => {
                last_result = Some(exec_select_query(client, &db, &query, sql, start).await?);
            }
            Statement::Insert(insert) => {
                let res = exec_insert(&db, &insert, sql, start).await?;
                total_affected += res.affected_rows.unwrap_or(0);
                last_result = Some(res);
            }
            Statement::Update {
                table,
                assignments,
                selection,
                ..
            } => {
                let res = exec_update(&db, &table.relation, &assignments, selection.as_ref(), sql, start).await?;
                total_affected += res.affected_rows.unwrap_or(0);
                last_result = Some(res);
            }
            Statement::Delete(delete) => {
                let res = exec_delete(&db, &delete, sql, start).await?;
                total_affected += res.affected_rows.unwrap_or(0);
                last_result = Some(res);
            }
            Statement::CreateTable(ct) => {
                let coll_name = object_name_to_collection(&ct.name);
                if !ct.if_not_exists
                    || !db
                        .list_collection_names()
                        .await
                        .unwrap_or_default()
                        .contains(&coll_name)
                {
                    db.create_collection(&coll_name)
                        .await
                        .map_err(|e| format!("Failed to create collection '{}': {}", coll_name, e))?;
                }
                last_result = Some(command_ok_result(
                    format!("Collection '{}' created", coll_name),
                    0,
                    sql,
                    start,
                ));
            }
            Statement::Drop {
                names, if_exists, ..
            } => {
                let mut dropped = Vec::new();
                for name in names {
                    let coll_name = object_name_to_collection(&name);
                    let res = db.collection::<Document>(&coll_name).drop().await;
                    if let Err(e) = res {
                        if !if_exists {
                            return Err(format!("Failed to drop '{}': {}", coll_name, e));
                        }
                    }
                    dropped.push(coll_name);
                }
                last_result = Some(command_ok_result(
                    format!("Dropped: {}", dropped.join(", ")),
                    0,
                    sql,
                    start,
                ));
            }
            Statement::CreateIndex(ci) => {
                let coll_name = object_name_to_collection(&ci.table_name);
                let mut keys = Document::new();
                for col in &ci.columns {
                    let field = expr_to_field_name(&col.expr)?;
                    let dir = if col.asc == Some(false) { -1 } else { 1 };
                    keys.insert(field, dir);
                }
                let mut opts = mongodb::options::IndexOptions::default();
                opts.unique = Some(ci.unique);
                if let Some(name) = ci.name {
                    opts.name = Some(object_name_to_collection(&name));
                }
                let model = IndexModel::builder().keys(keys).options(opts).build();
                db.collection::<Document>(&coll_name)
                    .create_index(model)
                    .await
                    .map_err(|e| format!("Failed to create index on '{}': {}", coll_name, e))?;
                last_result = Some(command_ok_result(
                    format!("Index created on '{}'", coll_name),
                    0,
                    sql,
                    start,
                ));
            }
            other => {
                return Err(format!(
                    "Unsupported SQL statement for MongoDB: {}",
                    other
                ));
            }
        }
    }

    let mut final_res = last_result.unwrap_or_else(|| {
        command_ok_result("OK".to_string(), total_affected, sql, start)
    });
    final_res.duration_ms = start.elapsed().as_millis() as u64;
    Ok(final_res)
}

/// Executes a raw MongoDB JSON command (e.g. `{ "ping": 1 }`) against the
/// target database via `run_command`, rendering `cursor.firstBatch` documents
/// as rows when present.
pub(super) async fn execute_raw_json_command(
    client: &Client,
    default_db: &str,
    json_str: &str,
    start: Instant,
) -> Result<QueryResult, String> {
    let val: JsonValue =
        serde_json::from_str(json_str).map_err(|e| format!("Invalid MongoDB JSON command: {}", e))?;
    let cmd_doc = match json_to_bson(&val, false) {
        Bson::Document(d) => d,
        _ => return Err("MongoDB command must be a JSON object".to_string()),
    };
    let db = client.database(default_db);
    let resp = db
        .run_command(cmd_doc)
        .await
        .map_err(|e| format!("MongoDB command failed: {}", e))?;

    // If response has cursor.firstBatch, display those documents as rows
    if let Ok(cursor) = resp.get_document("cursor") {
        if let Ok(batch) = cursor.get_array("firstBatch") {
            let docs: Vec<Document> = batch
                .iter()
                .filter_map(|b| b.as_document().cloned())
                .collect();
            return Ok(documents_to_query_result(&docs, None, json_str, start));
        }
    }

    Ok(documents_to_query_result(&[resp], None, json_str, start))
}
