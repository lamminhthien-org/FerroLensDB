//! BSON/JSON conversion and query result formatting helpers for MongoDB.

//! SQL-to-MongoDB query translator and executor.
//!
//! Translates standard SQL scripts (`SELECT`, `INSERT`, `UPDATE`, `DELETE`, `JOIN`,
//! `GROUP BY`, `HAVING`, `ORDER BY`, `LIMIT`, `OFFSET`, `CREATE TABLE`, `DROP TABLE`,
//! `CREATE INDEX`, `SHOW TABLES`, `SHOW DATABASES`, `DESCRIBE`) into native MongoDB
//! CRUD and Aggregation Pipeline operations.

use crate::models::{QueryColumn, QueryResult};
use futures_util::TryStreamExt;
use mongodb::bson::{doc, oid::ObjectId, Bson, Document};
use mongodb::{Client, Database, IndexModel};
use serde_json::{json, Value as JsonValue};
use sqlparser::ast::{
    BinaryOperator, Expr, FunctionArg, FunctionArgExpr, FunctionArguments, GroupByExpr,
    JoinConstraint, JoinOperator, ObjectName, Query, SelectItem, SetExpr, Statement, TableFactor,
    UnaryOperator, Value as SqlValue,
};
use sqlparser::dialect::GenericDialect;
use sqlparser::parser::Parser;
use std::collections::{HashMap, HashSet};
use std::time::Instant;

/// Convert a BSON value to a JSON value suitable for the DataGrid UI.

pub fn bson_to_json(val: &Bson) -> JsonValue {
    match val {
        Bson::Null | Bson::Undefined => JsonValue::Null,
        Bson::Boolean(b) => JsonValue::Bool(*b),
        Bson::Int32(i) => json!(i),
        Bson::Int64(i) => json!(i),
        Bson::Double(f) => {
            if f.is_finite() {
                json!(f)
            } else {
                JsonValue::String(f.to_string())
            }
        }
        Bson::String(s) => JsonValue::String(s.clone()),
        Bson::ObjectId(oid) => JsonValue::String(oid.to_hex()),
        Bson::DateTime(dt) => JsonValue::String(dt.try_to_rfc3339_string().unwrap_or_else(|_| dt.to_string())),
        Bson::Decimal128(d) => JsonValue::String(d.to_string()),
        Bson::Binary(bin) => JsonValue::String(format!("Binary({} bytes)", bin.bytes.len())),
        Bson::RegularExpression(re) => JsonValue::String(format!("/{}/{}", re.pattern, re.options)),
        Bson::Timestamp(ts) => JsonValue::String(format!("Timestamp({}, {})", ts.time, ts.increment)),
        Bson::Array(arr) => JsonValue::Array(arr.iter().map(bson_to_json).collect()),
        Bson::Document(d) => {
            let mut map = serde_json::Map::new();
            for (k, v) in d.iter() {
                map.insert(k.clone(), bson_to_json(v));
            }
            JsonValue::Object(map)
        }
        other => JsonValue::String(other.to_string()),
    }
}

/// Convert a JSON value to BSON. If `is_id_field` is true and the value is a 24-char hex string,
/// converts it to an `ObjectId`.
pub fn json_to_bson(val: &JsonValue, is_id_field: bool) -> Bson {
    match val {
        JsonValue::Null => Bson::Null,
        JsonValue::Bool(b) => Bson::Boolean(*b),
        JsonValue::Number(n) => {
            if let Some(i) = n.as_i64() {
                if i >= i32::MIN as i64 && i <= i32::MAX as i64 {
                    Bson::Int32(i as i32)
                } else {
                    Bson::Int64(i)
                }
            } else if let Some(f) = n.as_f64() {
                Bson::Double(f)
            } else {
                Bson::String(n.to_string())
            }
        }
        JsonValue::String(s) => {
            if is_id_field && s.len() == 24 {
                if let Ok(oid) = ObjectId::parse_str(s) {
                    return Bson::ObjectId(oid);
                }
            }
            Bson::String(s.clone())
        }
        JsonValue::Array(arr) => Bson::Array(arr.iter().map(|v| json_to_bson(v, false)).collect()),
        JsonValue::Object(map) => {
            let mut doc = Document::new();
            for (k, v) in map {
                doc.insert(k.clone(), json_to_bson(v, k == "_id"));
            }
            Bson::Document(doc)
        }
    }
}

/// Infer a human-readable BSON type name for a BSON value.
pub fn bson_type_name(val: &Bson) -> &'static str {
    match val {
        Bson::Null | Bson::Undefined => "null",
        Bson::Boolean(_) => "bool",
        Bson::Int32(_) => "int32",
        Bson::Int64(_) => "int64",
        Bson::Double(_) => "double",
        Bson::String(_) => "string",
        Bson::ObjectId(_) => "objectId",
        Bson::DateTime(_) => "date",
        Bson::Decimal128(_) => "decimal128",
        Bson::Array(_) => "array",
        Bson::Document(_) => "object",
        Bson::Binary(_) => "binData",
        Bson::RegularExpression(_) => "regex",
        Bson::Timestamp(_) => "timestamp",
        _ => "bson",
    }
}

/// Parse a SQL WHERE clause fragment (without the leading `WHERE`) into a MongoDB filter `Document`.

pub fn documents_to_query_result(
    docs: &[Document],
    requested_columns: Option<&[String]>,
    sql: &str,
    start: Instant,
) -> QueryResult {
    let col_names: Vec<String> = if let Some(req) = requested_columns {
        req.to_vec()
    } else {
        let mut seen = HashSet::new();
        let mut ordered = Vec::new();
        // Put _id first if present
        if docs.iter().any(|d| d.contains_key("_id")) {
            seen.insert("_id".to_string());
            ordered.push("_id".to_string());
        }
        for d in docs {
            for k in d.keys() {
                if seen.insert(k.clone()) {
                    ordered.push(k.clone());
                }
            }
        }
        ordered
    };

    // Infer column types from first non-null value
    let columns: Vec<QueryColumn> = col_names
        .iter()
        .map(|name| {
            let dtype = docs
                .iter()
                .find_map(|d| get_nested_bson(d, name))
                .map(bson_type_name)
                .unwrap_or("bson")
                .to_string();
            QueryColumn {
                name: name.clone(),
                data_type: dtype,
                is_primary_key: Some(name == "_id"),
                is_foreign_key: Some(false),
            }
        })
        .collect();

    let rows: Vec<Vec<JsonValue>> = docs
        .iter()
        .map(|d| {
            col_names
                .iter()
                .map(|c| {
                    get_nested_bson(d, c)
                        .map(bson_to_json)
                        .unwrap_or(JsonValue::Null)
                })
                .collect()
        })
        .collect();

    let row_count = rows.len();
    QueryResult {
        columns,
        rows,
        row_count,
        affected_rows: None,
        duration_ms: start.elapsed().as_millis() as u64,
        sql: sql.to_string(),
        has_more: Some(false),
        total_count: Some(row_count as u64),
    }
}

/// Resolves a (possibly dotted) field path inside a BSON document, walking
/// nested sub-documents (e.g. `address.city`).
pub(super) fn get_nested_bson<'a>(doc: &'a Document, path: &str) -> Option<&'a Bson> {
    if let Some(v) = doc.get(path) {
        return Some(v);
    }
    if !path.contains('.') {
        return None;
    }
    let mut current: Option<&Bson> = None;
    for (i, part) in path.split('.').enumerate() {
        if i == 0 {
            current = doc.get(part);
        } else {
            current = match current {
                Some(Bson::Document(d)) => d.get(part),
                _ => return None,
            };
        }
    }
    current
}

/// Builds a single-row "status" `QueryResult` for write/utility statements
/// (message, affected-row count, duration, and originating SQL).
pub(super) fn command_ok_result(msg: String, affected: u64, sql: &str, start: Instant) -> QueryResult {
    QueryResult {
        columns: vec![QueryColumn {
            name: "status".to_string(),
            data_type: "string".to_string(),
            is_primary_key: None,
            is_foreign_key: None,
        }],
        rows: vec![vec![JsonValue::String(msg)]],
        row_count: 1,
        affected_rows: Some(affected),
        duration_ms: start.elapsed().as_millis() as u64,
        sql: sql.to_string(),
        has_more: Some(false),
        total_count: Some(1),
    }
}

