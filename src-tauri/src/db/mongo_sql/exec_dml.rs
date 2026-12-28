//! MongoDB SQL DML execution (`INSERT`, `UPDATE`, `DELETE`).

use super::convert::command_ok_result;
use super::filter::{
    eval_constant_expr_for_field, expr_to_mongo_filter, object_name_to_collection,
};
use crate::models::QueryResult;
use mongodb::bson::{doc, Document};
use mongodb::Database;
use sqlparser::ast::{Expr, SetExpr, TableFactor};
use std::time::Instant;

/// Translates a SQL `INSERT ... VALUES` into MongoDB `insert_many` documents,
/// converting `_id` string values to ObjectId where possible.
pub(super) async fn exec_insert(
    db: &Database,
    insert: &sqlparser::ast::Insert,
    raw_sql: &str,
    start: Instant,
) -> Result<QueryResult, String> {
    let coll_name = object_name_to_collection(&insert.table_name);
    let coll = db.collection::<Document>(&coll_name);

    let columns: Vec<String> = insert.columns.iter().map(|c| c.value.clone()).collect();
    let Some(source) = &insert.source else {
        return Err("INSERT requires VALUES".to_string());
    };
    let SetExpr::Values(values) = source.body.as_ref() else {
        return Err("Only INSERT ... VALUES is supported on MongoDB".to_string());
    };

    let mut docs = Vec::new();
    for row in &values.rows {
        let mut doc = Document::new();
        for (idx, expr) in row.iter().enumerate() {
            let col = columns
                .get(idx)
                .cloned()
                .unwrap_or_else(|| format!("col_{}", idx + 1));
            let val = eval_constant_expr_for_field(expr, col == "_id")?;
            doc.insert(col, val);
        }
        docs.push(doc);
    }

    if docs.is_empty() {
        return Ok(command_ok_result("0 documents inserted".to_string(), 0, raw_sql, start));
    }

    let res = coll
        .insert_many(docs)
        .await
        .map_err(|e| format!("MongoDB INSERT failed: {}", e))?;
    let inserted = res.inserted_ids.len() as u64;
    Ok(command_ok_result(
        format!("Inserted {} document(s) into '{}'", inserted, coll_name),
        inserted,
        raw_sql,
        start,
    ))
}

/// Translates a SQL `UPDATE ... SET ... [WHERE ...]` into a MongoDB
/// `update_many` with a `$set` document built from the assignments.
pub(super) async fn exec_update(
    db: &Database,
    table: &TableFactor,
    assignments: &[sqlparser::ast::Assignment],
    selection: Option<&Expr>,
    raw_sql: &str,
    start: Instant,
) -> Result<QueryResult, String> {
    let coll_name = match table {
        TableFactor::Table { name, .. } => object_name_to_collection(name),
        _ => return Err("Unsupported UPDATE target".to_string()),
    };
    let coll = db.collection::<Document>(&coll_name);

    let filter = match selection {
        Some(expr) => expr_to_mongo_filter(expr)?,
        None => Document::new(),
    };

    let mut set_doc = Document::new();
    for assign in assignments {
        let field = assign.target.to_string().trim_matches(|c| c == '"' || c == '`').to_string();
        let val = eval_constant_expr_for_field(&assign.value, field == "_id")?;
        set_doc.insert(field, val);
    }

    let res = coll
        .update_many(filter, doc! { "$set": set_doc })
        .await
        .map_err(|e| format!("MongoDB UPDATE failed: {}", e))?;
    Ok(command_ok_result(
        format!(
            "Matched {}, modified {} document(s) in '{}'",
            res.matched_count, res.modified_count, coll_name
        ),
        res.modified_count,
        raw_sql,
        start,
    ))
}

/// Translates a SQL `DELETE FROM ... [WHERE ...]` into a MongoDB `delete_many`.
pub(super) async fn exec_delete(
    db: &Database,
    delete: &sqlparser::ast::Delete,
    raw_sql: &str,
    start: Instant,
) -> Result<QueryResult, String> {
    let tables = match &delete.from {
        sqlparser::ast::FromTable::WithFromKeyword(t) => t,
        sqlparser::ast::FromTable::WithoutKeyword(t) => t,
    };
    let coll_name = match tables.first().map(|t| &t.relation) {
        Some(TableFactor::Table { name, .. }) => object_name_to_collection(name),
        _ => return Err("DELETE requires a target collection".to_string()),
    };
    let coll = db.collection::<Document>(&coll_name);

    let filter = match &delete.selection {
        Some(expr) => expr_to_mongo_filter(expr)?,
        None => Document::new(),
    };

    let res = coll
        .delete_many(filter)
        .await
        .map_err(|e| format!("MongoDB DELETE failed: {}", e))?;
    Ok(command_ok_result(
        format!("Deleted {} document(s) from '{}'", res.deleted_count, coll_name),
        res.deleted_count,
        raw_sql,
        start,
    ))
}
