//! MongoDB SQL metadata utility commands (`SHOW DATABASES`, `SHOW COLLECTIONS`, `DESCRIBE`).

use super::convert::bson_type_name;
use crate::models::{QueryColumn, QueryResult};
use futures_util::TryStreamExt;
use mongodb::bson::{doc, Document};
use mongodb::{Client, Database};
use serde_json::Value as JsonValue;
use std::collections::{HashMap, HashSet};
use std::time::Instant;

/// Implements `SHOW DATABASES` / `SHOW DBS` as a single-column result listing
/// every database on the cluster.
pub(super) async fn exec_show_databases(
    client: &Client,
    sql: &str,
    start: Instant,
) -> Result<QueryResult, String> {
    let dbs = client
        .list_database_names()
        .await
        .map_err(|e| format!("Failed to list databases: {}", e))?;
    let rows: Vec<Vec<JsonValue>> = dbs.into_iter().map(|d| vec![JsonValue::String(d)]).collect();
    let count = rows.len();
    Ok(QueryResult {
        columns: vec![QueryColumn {
            name: "database".to_string(),
            data_type: "string".to_string(),
            is_primary_key: None,
            is_foreign_key: None,
        }],
        rows,
        row_count: count,
        affected_rows: None,
        duration_ms: start.elapsed().as_millis() as u64,
        sql: sql.to_string(),
        has_more: Some(false),
        total_count: Some(count as u64),
    })
}

/// Implements `SHOW TABLES` / `SHOW COLLECTIONS` as a single-column result
/// listing every collection in the current database (sorted).
pub(super) async fn exec_show_collections(
    db: &Database,
    sql: &str,
    start: Instant,
) -> Result<QueryResult, String> {
    let mut names = db
        .list_collection_names()
        .await
        .map_err(|e| format!("Failed to list collections: {}", e))?;
    names.sort();
    let rows: Vec<Vec<JsonValue>> = names
        .into_iter()
        .map(|c| vec![JsonValue::String(c)])
        .collect();
    let count = rows.len();
    Ok(QueryResult {
        columns: vec![QueryColumn {
            name: "collection".to_string(),
            data_type: "string".to_string(),
            is_primary_key: None,
            is_foreign_key: None,
        }],
        rows,
        row_count: count,
        affected_rows: None,
        duration_ms: start.elapsed().as_millis() as u64,
        sql: sql.to_string(),
        has_more: Some(false),
        total_count: Some(count as u64),
    })
}

/// Implements `DESCRIBE <collection>` by sampling up to 50 documents and
/// inferring field names, BSON types, nullability, and primary key info.
pub(super) async fn exec_describe_collection(
    db: &Database,
    coll_name: &str,
    sql: &str,
    start: Instant,
) -> Result<QueryResult, String> {
    let coll = db.collection::<Document>(coll_name);
    let mut cursor = coll
        .find(doc! {})
        .limit(50)
        .await
        .map_err(|e| format!("Failed to sample collection '{}': {}", coll_name, e))?;

    let mut field_types: HashMap<String, HashSet<String>> = HashMap::new();
    let mut field_counts: HashMap<String, usize> = HashMap::new();
    let mut total_docs = 0usize;

    while let Some(d) = cursor
        .try_next()
        .await
        .map_err(|e| format!("Cursor error: {}", e))?
    {
        total_docs += 1;
        for (k, v) in d.iter() {
            field_types
                .entry(k.clone())
                .or_default()
                .insert(bson_type_name(v).to_string());
            *field_counts.entry(k.clone()).or_insert(0) += 1;
        }
    }

    let mut fields: Vec<String> = field_types.keys().cloned().collect();
    fields.sort_by(|a, b| {
        if a == "_id" {
            std::cmp::Ordering::Less
        } else if b == "_id" {
            std::cmp::Ordering::Greater
        } else {
            a.cmp(b)
        }
    });

    let rows: Vec<Vec<JsonValue>> = fields
        .into_iter()
        .map(|f| {
            let mut types: Vec<String> = field_types
                .get(&f)
                .map(|s| s.iter().cloned().collect())
                .unwrap_or_default();
            types.sort();
            let count = *field_counts.get(&f).unwrap_or(&0);
            let nullable = if f == "_id" || count == total_docs {
                "NO"
            } else {
                "YES"
            };
            vec![
                JsonValue::String(f.clone()),
                JsonValue::String(types.join(" | ")),
                JsonValue::String(nullable.to_string()),
                JsonValue::String(if f == "_id" { "PRI".to_string() } else { String::new() }),
            ]
        })
        .collect();

    let count = rows.len();
    Ok(QueryResult {
        columns: vec![
            QueryColumn {
                name: "Field".to_string(),
                data_type: "string".to_string(),
                is_primary_key: None,
                is_foreign_key: None,
            },
            QueryColumn {
                name: "Type".to_string(),
                data_type: "string".to_string(),
                is_primary_key: None,
                is_foreign_key: None,
            },
            QueryColumn {
                name: "Null".to_string(),
                data_type: "string".to_string(),
                is_primary_key: None,
                is_foreign_key: None,
            },
            QueryColumn {
                name: "Key".to_string(),
                data_type: "string".to_string(),
                is_primary_key: None,
                is_foreign_key: None,
            },
        ],
        rows,
        row_count: count,
        affected_rows: None,
        duration_ms: start.elapsed().as_millis() as u64,
        sql: sql.to_string(),
        has_more: Some(false),
        total_count: Some(count as u64),
    })
}
