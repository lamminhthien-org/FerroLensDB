//! SQL-to-MongoDB filter, expression, alias, and aggregation helpers.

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

use super::convert::{bson_to_json, json_to_bson};

pub fn parse_where_clause(where_clause: &str) -> Result<Document, String> {
    let trimmed = where_clause.trim();
    if trimmed.is_empty() {
        return Ok(Document::new());
    }
    // Support raw JSON filter if user types `{ "status": "active" }` in the filter bar
    if trimmed.starts_with('{') {
        let json_val: JsonValue =
            serde_json::from_str(trimmed).map_err(|e| format!("Invalid JSON filter: {}", e))?;
        return match json_to_bson(&json_val, false) {
            Bson::Document(d) => Ok(d),
            _ => Err("JSON filter must be an object".to_string()),
        };
    }

    let synthetic_sql = format!("SELECT * FROM __dummy WHERE {}", trimmed);
    let stmts = Parser::parse_sql(&GenericDialect {}, &synthetic_sql)
        .map_err(|e| format!("Invalid WHERE clause: {}", e))?;
    if let Some(Statement::Query(q)) = stmts.first() {
        if let SetExpr::Select(sel) = q.body.as_ref() {
            if let Some(selection) = &sel.selection {
                return expr_to_mongo_filter(selection);
            }
        }
    }
    Ok(Document::new())
}

/// Parse a SQL ORDER BY fragment (e.g. `created_at DESC, name ASC`) into a MongoDB sort `Document`.
pub fn parse_order_by_clause(order_by: &str) -> Result<Document, String> {
    let trimmed = order_by.trim();
    if trimmed.is_empty() {
        return Ok(Document::new());
    }
    let mut sort_doc = Document::new();
    for part in trimmed.split(',') {
        let tokens: Vec<&str> = part.trim().split_whitespace().collect();
        if tokens.is_empty() {
            continue;
        }
        let field = tokens[0].trim_matches(|c| c == '"' || c == '`' || c == '\'');
        let dir = if tokens.len() > 1 && tokens[1].eq_ignore_ascii_case("DESC") {
            -1
        } else {
            1
        };
        sort_doc.insert(field.to_string(), dir);
    }
    Ok(sort_doc)
}

/// Execute a SQL script (single or multiple `;`-separated statements) or raw MongoDB JSON command.

pub(super) fn object_name_to_collection(name: &ObjectName) -> String {
    name.0
        .last()
        .map(|i| i.value.clone())
        .unwrap_or_else(|| name.to_string())
}

/// Splits a parsed SQL object name into (database, collection), treating
/// two-part names as `db.collection` and single names as collection-only.
pub(super) fn split_db_and_collection(name: &ObjectName) -> (Option<String>, String) {
    if name.0.len() >= 2 {
        (
            Some(name.0[name.0.len() - 2].value.clone()),
            name.0[name.0.len() - 1].value.clone(),
        )
    } else {
        (None, object_name_to_collection(name))
    }
}

/// Converts a SQL expression (identifier or compound identifier) to a dotted
/// field-name string, erroring on non-field expressions.
pub(super) fn expr_to_field_name(expr: &Expr) -> Result<String, String> {
    match expr {
        Expr::Identifier(ident) => Ok(ident.value.clone()),
        Expr::CompoundIdentifier(idents) => Ok(idents
            .iter()
            .map(|i| i.value.as_str())
            .collect::<Vec<_>>()
            .join(".")),
        Expr::Nested(inner) => expr_to_field_name(inner),
        other => Err(format!("Expected field name, got: {}", other)),
    }
}

/// Removes the FROM-clause base alias prefix from a field name (e.g.
/// `users.name` → `name`), leaving join-alias prefixes intact since `$lookup`
/// stores joined data under the alias.
pub(super) fn strip_base_alias(field: &str, base_alias: &str, join_aliases: &HashSet<String>) -> String {
    if let Some(rest) = field.strip_prefix(&format!("{}.", base_alias)) {
        return rest.to_string();
    }
    // Keep join alias prefix (e.g. `orders.total`) as-is because $lookup stores under `as: join_alias`
    let _ = join_aliases;
    field.to_string()
}

/// Extracts the (local_field, foreign_field) pair from a JOIN ... ON equality
/// expression, handling either side referencing the joined alias.
pub(super) fn extract_join_fields(
    on_expr: &Expr,
    base_alias: &str,
    join_alias: &str,
) -> Result<(String, String), String> {
    if let Expr::BinaryOp {
        left,
        op: BinaryOperator::Eq,
        right,
    } = on_expr
    {
        let l = expr_to_field_name(left)?;
        let r = expr_to_field_name(right)?;
        let l_is_join = l.starts_with(&format!("{}.", join_alias));
        let r_is_join = r.starts_with(&format!("{}.", join_alias));
        if r_is_join && !l_is_join {
            let local = l
                .strip_prefix(&format!("{}.", base_alias))
                .unwrap_or(&l)
                .to_string();
            let foreign = r
                .strip_prefix(&format!("{}.", join_alias))
                .unwrap_or(&r)
                .to_string();
            return Ok((local, foreign));
        } else if l_is_join && !r_is_join {
            let local = r
                .strip_prefix(&format!("{}.", base_alias))
                .unwrap_or(&r)
                .to_string();
            let foreign = l
                .strip_prefix(&format!("{}.", join_alias))
                .unwrap_or(&l)
                .to_string();
            return Ok((local, foreign));
        }
        return Ok((l, r));
    }
    Err("JOIN ON clause must be an equality expression (e.g. a.id = b.user_id)".to_string())
}

/// Returns true if the expression is an aggregate function call
/// (COUNT / SUM / AVG / MIN / MAX).
pub(super) fn is_aggregate_expr(expr: &Expr) -> bool {
    match expr {
        Expr::Function(f) => {
            let name = f.name.to_string().to_uppercase();
            matches!(name.as_str(), "COUNT" | "SUM" | "AVG" | "MIN" | "MAX")
        }
        Expr::Nested(inner) => is_aggregate_expr(inner),
        _ => false,
    }
}

/// Builds the `$group` accumulator (e.g. `{ "$sum": 1 }`, `{ "$avg": "$price" }`)
/// for an aggregate function call, returning the output column name and the
/// accumulator document; returns `None` for non-aggregate expressions.
pub(super) fn try_build_agg_accumulator(
    expr: &Expr,
    alias: Option<&str>,
    idx: usize,
    base_alias: &str,
    join_aliases: &HashSet<String>,
) -> Result<Option<(String, Bson)>, String> {
    let Expr::Function(func) = expr else {
        return Ok(None);
    };
    let name = func.name.to_string().to_uppercase();
    if !matches!(name.as_str(), "COUNT" | "SUM" | "AVG" | "MIN" | "MAX") {
        return Ok(None);
    }

    let out_name = alias
        .map(String::from)
        .unwrap_or_else(|| format!("{}_{}", name.to_lowercase(), idx + 1));

    let arg_field = match &func.args {
        FunctionArguments::List(arg_list) => match arg_list.args.first() {
            Some(FunctionArg::Unnamed(FunctionArgExpr::Wildcard)) => None,
            Some(FunctionArg::Unnamed(FunctionArgExpr::Expr(e))) => {
                Some(strip_base_alias(&expr_to_field_name(e)?, base_alias, join_aliases))
            }
            _ => None,
        },
        _ => None,
    };

    let acc = match name.as_str() {
        "COUNT" => doc! { "$sum": 1 },
        "SUM" => {
            let f = arg_field.ok_or("SUM() requires a field argument")?;
            doc! { "$sum": format!("${}", f) }
        }
        "AVG" => {
            let f = arg_field.ok_or("AVG() requires a field argument")?;
            doc! { "$avg": format!("${}", f) }
        }
        "MIN" => {
            let f = arg_field.ok_or("MIN() requires a field argument")?;
            doc! { "$min": format!("${}", f) }
        }
        "MAX" => {
            let f = arg_field.ok_or("MAX() requires a field argument")?;
            doc! { "$max": format!("${}", f) }
        }
        _ => return Ok(None),
    };

    Ok(Some((out_name, Bson::Document(acc))))
}

/// Converts a SQL expression tree into a MongoDB filter document (no aliases).
pub fn expr_to_mongo_filter(expr: &Expr) -> Result<Document, String> {
    expr_to_mongo_filter_with_alias(expr, "", &HashSet::new())
}

/// Converts a SQL expression tree into a MongoDB filter document, handling
/// AND/OR, comparison operators, NOT, IS [NOT] NULL, IN / NOT IN, BETWEEN,
/// LIKE / ILIKE (as `$regex`), with base/join alias stripping.
pub(super) fn expr_to_mongo_filter_with_alias(
    expr: &Expr,
    base_alias: &str,
    join_aliases: &HashSet<String>,
) -> Result<Document, String> {
    match expr {
        Expr::Nested(inner) => expr_to_mongo_filter_with_alias(inner, base_alias, join_aliases),
        Expr::BinaryOp { left, op, right } => match op {
            BinaryOperator::And => {
                let l = expr_to_mongo_filter_with_alias(left, base_alias, join_aliases)?;
                let r = expr_to_mongo_filter_with_alias(right, base_alias, join_aliases)?;
                Ok(doc! { "$and": [l, r] })
            }
            BinaryOperator::Or => {
                let l = expr_to_mongo_filter_with_alias(left, base_alias, join_aliases)?;
                let r = expr_to_mongo_filter_with_alias(right, base_alias, join_aliases)?;
                Ok(doc! { "$or": [l, r] })
            }
            BinaryOperator::Eq
            | BinaryOperator::NotEq
            | BinaryOperator::Lt
            | BinaryOperator::LtEq
            | BinaryOperator::Gt
            | BinaryOperator::GtEq => {
                let raw_field = expr_to_field_name(left)?;
                let field = strip_base_alias(&raw_field, base_alias, join_aliases);
                let val = eval_constant_expr_for_field(right, field == "_id")?;
                let cond = match op {
                    BinaryOperator::Eq => val,
                    BinaryOperator::NotEq => Bson::Document(doc! { "$ne": val }),
                    BinaryOperator::Lt => Bson::Document(doc! { "$lt": val }),
                    BinaryOperator::LtEq => Bson::Document(doc! { "$lte": val }),
                    BinaryOperator::Gt => Bson::Document(doc! { "$gt": val }),
                    BinaryOperator::GtEq => Bson::Document(doc! { "$gte": val }),
                    _ => unreachable!(),
                };
                let mut d = Document::new();
                d.insert(field, cond);
                Ok(d)
            }
            other => Err(format!("Unsupported WHERE operator: {:?}", other)),
        },
        Expr::UnaryOp {
            op: UnaryOperator::Not,
            expr: inner,
        } => {
            let sub = expr_to_mongo_filter_with_alias(inner, base_alias, join_aliases)?;
            Ok(doc! { "$nor": [sub] })
        }
        Expr::IsNull(inner) => {
            let field = strip_base_alias(&expr_to_field_name(inner)?, base_alias, join_aliases);
            let mut d = Document::new();
            d.insert(field, Bson::Null);
            Ok(d)
        }
        Expr::IsNotNull(inner) => {
            let field = strip_base_alias(&expr_to_field_name(inner)?, base_alias, join_aliases);
            let mut d = Document::new();
            d.insert(field, doc! { "$ne": Bson::Null });
            Ok(d)
        }
        Expr::InList {
            expr: inner,
            list,
            negated,
        } => {
            let field = strip_base_alias(&expr_to_field_name(inner)?, base_alias, join_aliases);
            let is_id = field == "_id";
            let mut vals = Vec::new();
            for item in list {
                vals.push(eval_constant_expr_for_field(item, is_id)?);
            }
            let op_key = if *negated { "$nin" } else { "$in" };
            let mut d = Document::new();
            d.insert(field, doc! { op_key: vals });
            Ok(d)
        }
        Expr::Between {
            expr: inner,
            negated,
            low,
            high,
        } => {
            let field = strip_base_alias(&expr_to_field_name(inner)?, base_alias, join_aliases);
            let low_v = eval_constant_expr(low)?;
            let high_v = eval_constant_expr(high)?;
            if *negated {
                Ok(doc! {
                    "$or": [
                        { &field: { "$lt": low_v } },
                        { &field: { "$gt": high_v } },
                    ]
                })
            } else {
                let mut d = Document::new();
                d.insert(field, doc! { "$gte": low_v, "$lte": high_v });
                Ok(d)
            }
        }
        Expr::Like {
            negated,
            expr: inner,
            pattern,
            ..
        } => {
            let field = strip_base_alias(&expr_to_field_name(inner)?, base_alias, join_aliases);
            let pat_str = match eval_constant_expr(pattern)? {
                Bson::String(s) => s,
                other => other.to_string(),
            };
            let regex_str = sql_like_to_regex(&pat_str);
            let mut d = Document::new();
            if *negated {
                d.insert(field, doc! { "$not": { "$regex": regex_str } });
            } else {
                d.insert(field, doc! { "$regex": regex_str });
            }
            Ok(d)
        }
        Expr::ILike {
            negated,
            expr: inner,
            pattern,
            ..
        } => {
            let field = strip_base_alias(&expr_to_field_name(inner)?, base_alias, join_aliases);
            let pat_str = match eval_constant_expr(pattern)? {
                Bson::String(s) => s,
                other => other.to_string(),
            };
            let regex_str = sql_like_to_regex(&pat_str);
            let mut d = Document::new();
            if *negated {
                d.insert(field, doc! { "$not": { "$regex": regex_str, "$options": "i" } });
            } else {
                d.insert(field, doc! { "$regex": regex_str, "$options": "i" });
            }
            Ok(d)
        }
        other => Err(format!("Unsupported WHERE expression: {}", other)),
    }
}

/// Converts a SQL LIKE pattern (`%`/`_`) into an anchored MongoDB regex string,
/// escaping regex metacharacters.
pub(super) fn sql_like_to_regex(pattern: &str) -> String {
    let mut out = String::from("^");
    for ch in pattern.chars() {
        match ch {
            '%' => out.push_str(".*"),
            '_' => out.push('.'),
            '.' | '+' | '*' | '?' | '^' | '$' | '(' | ')' | '[' | ']' | '{' | '}' | '|' | '\\' => {
                out.push('\\');
                out.push(ch);
            }
            c => out.push(c),
        }
    }
    out.push('$');
    out
}

/// Evaluates a constant SQL literal into a BSON value (non-id fields).
pub(super) fn eval_constant_expr(expr: &Expr) -> Result<Bson, String> {
    eval_constant_expr_for_field(expr, false)
}

/// Evaluates a constant SQL literal into a BSON value; when `is_id_field` is
/// true, 24-character hex strings are parsed as ObjectId.
pub(super) fn eval_constant_expr_for_field(expr: &Expr, is_id_field: bool) -> Result<Bson, String> {
    match expr {
        Expr::Value(val) => match val {
            SqlValue::Null => Ok(Bson::Null),
            SqlValue::Boolean(b) => Ok(Bson::Boolean(*b)),
            SqlValue::Number(s, _) => {
                if let Ok(i) = s.parse::<i32>() {
                    Ok(Bson::Int32(i))
                } else if let Ok(i) = s.parse::<i64>() {
                    Ok(Bson::Int64(i))
                } else if let Ok(f) = s.parse::<f64>() {
                    Ok(Bson::Double(f))
                } else {
                    Ok(Bson::String(s.clone()))
                }
            }
            SqlValue::SingleQuotedString(s) | SqlValue::DoubleQuotedString(s) => {
                if is_id_field && s.len() == 24 {
                    if let Ok(oid) = ObjectId::parse_str(s) {
                        return Ok(Bson::ObjectId(oid));
                    }
                }
                Ok(Bson::String(s.clone()))
            }
            other => Ok(Bson::String(other.to_string())),
        },
        Expr::UnaryOp {
            op: UnaryOperator::Minus,
            expr: inner,
        } => match eval_constant_expr(inner)? {
            Bson::Int32(i) => Ok(Bson::Int32(-i)),
            Bson::Int64(i) => Ok(Bson::Int64(-i)),
            Bson::Double(f) => Ok(Bson::Double(-f)),
            other => Err(format!("Cannot negate {:?}", other)),
        },
        Expr::Nested(inner) => eval_constant_expr_for_field(inner, is_id_field),
        other => Err(format!("Expected literal value, got: {}", other)),
    }
}

