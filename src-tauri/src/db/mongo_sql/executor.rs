//! MongoDB SQL script dispatcher and CRUD/SHOW/DESCRIBE execution.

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

use super::convert::{bson_to_json, bson_type_name, command_ok_result, documents_to_query_result, get_nested_bson, json_to_bson};
use super::filter::{eval_constant_expr, eval_constant_expr_for_field, expr_to_field_name, expr_to_mongo_filter, expr_to_mongo_filter_with_alias, extract_join_fields, is_aggregate_expr, object_name_to_collection, split_db_and_collection, strip_base_alias, try_build_agg_accumulator};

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

/// Translates a parsed SQL SELECT into a MongoDB aggregation pipeline:
/// JOINs become `$lookup` + `$unwind`, WHERE becomes `$match`, GROUP BY and
/// aggregate functions (COUNT/SUM/AVG/MIN/MAX) become `$group` + `$project`,
/// DISTINCT becomes `$group`, and ORDER BY / OFFSET / LIMIT become
/// `$sort` / `$skip` / `$limit` (capped at 1000 rows by default).
pub(super) async fn exec_select_query(
    client: &Client,
    default_db: &Database,
    query: &Query,
    raw_sql: &str,
    start: Instant,
) -> Result<QueryResult, String> {
    let SetExpr::Select(select) = query.body.as_ref() else {
        return Err("Only SELECT queries are supported on MongoDB".to_string());
    };

    // Handle `SELECT 1` or `SELECT 'hello'` without FROM clause
    if select.from.is_empty() {
        let mut cols = Vec::new();
        let mut row = Vec::new();
        for (idx, item) in select.projection.iter().enumerate() {
            match item {
                SelectItem::UnnamedExpr(expr) => {
                    let val = eval_constant_expr(expr)?;
                    cols.push(QueryColumn {
                        name: format!("col_{}", idx + 1),
                        data_type: bson_type_name(&val).to_string(),
                        is_primary_key: None,
                        is_foreign_key: None,
                    });
                    row.push(bson_to_json(&val));
                }
                SelectItem::ExprWithAlias { expr, alias } => {
                    let val = eval_constant_expr(expr)?;
                    cols.push(QueryColumn {
                        name: alias.value.clone(),
                        data_type: bson_type_name(&val).to_string(),
                        is_primary_key: None,
                        is_foreign_key: None,
                    });
                    row.push(bson_to_json(&val));
                }
                _ => {}
            }
        }
        return Ok(QueryResult {
            columns: cols,
            rows: vec![row],
            row_count: 1,
            affected_rows: None,
            duration_ms: start.elapsed().as_millis() as u64,
            sql: raw_sql.to_string(),
            has_more: Some(false),
            total_count: Some(1),
        });
    }

    let first_from = &select.from[0];
    let (target_db_opt, coll_name, base_alias) = match &first_from.relation {
        TableFactor::Table { name, alias, .. } => {
            let (db_opt, coll) = split_db_and_collection(name);
            let alias_name = alias
                .as_ref()
                .map(|a| a.name.value.clone())
                .unwrap_or_else(|| coll.clone());
            (db_opt, coll, alias_name)
        }
        _ => return Err("Subqueries in FROM clause are not yet supported on MongoDB".to_string()),
    };

    let db = match target_db_opt {
        Some(db_name) => client.database(&db_name),
        None => default_db.clone(),
    };
    let coll = db.collection::<Document>(&coll_name);

    let mut pipeline: Vec<Document> = Vec::new();

    // 1. JOINs -> $lookup + $unwind
    let mut join_aliases: HashSet<String> = HashSet::new();
    for join in &first_from.joins {
        let (join_coll, join_alias) = match &join.relation {
            TableFactor::Table { name, alias, .. } => {
                let (_, c) = split_db_and_collection(name);
                let a = alias
                    .as_ref()
                    .map(|al| al.name.value.clone())
                    .unwrap_or_else(|| c.clone());
                (c, a)
            }
            _ => return Err("Only table JOINs are supported on MongoDB".to_string()),
        };
        let (is_left, on_expr) = match &join.join_operator {
            JoinOperator::Inner(JoinConstraint::On(e)) => (false, e),
            JoinOperator::LeftOuter(JoinConstraint::On(e)) => (true, e),
            _ => {
                return Err(
                    "Only INNER JOIN ... ON and LEFT JOIN ... ON are supported on MongoDB"
                        .to_string(),
                )
            }
        };
        let (local_field, foreign_field) =
            extract_join_fields(on_expr, &base_alias, &join_alias)?;
        pipeline.push(doc! {
            "$lookup": {
                "from": &join_coll,
                "localField": local_field,
                "foreignField": foreign_field,
                "as": &join_alias,
            }
        });
        pipeline.push(doc! {
            "$unwind": {
                "path": format!("${}", join_alias),
                "preserveNullAndEmptyArrays": is_left,
            }
        });
        join_aliases.insert(join_alias);
    }

    // 2. WHERE -> $match
    if let Some(selection) = &select.selection {
        let filter = expr_to_mongo_filter_with_alias(selection, &base_alias, &join_aliases)?;
        if !filter.is_empty() {
            pipeline.push(doc! { "$match": filter });
        }
    }

    // 3. Detect if this is an aggregation query (GROUP BY or aggregate functions in SELECT)
    let group_by_exprs: Vec<&Expr> = match &select.group_by {
        GroupByExpr::Expressions(exprs, _) => exprs.iter().collect(),
        GroupByExpr::All(_) => Vec::new(),
    };
    let has_agg = !group_by_exprs.is_empty()
        || select.projection.iter().any(|item| match item {
            SelectItem::UnnamedExpr(e) | SelectItem::ExprWithAlias { expr: e, .. } => {
                is_aggregate_expr(e)
            }
            _ => false,
        });

    let mut requested_columns: Option<Vec<String>> = None;

    if has_agg {
        let mut group_id = Document::new();
        let mut group_stage = Document::new();
        let mut project_stage = Document::new();
        project_stage.insert("_id", 0);

        for expr in &group_by_exprs {
            let field = strip_base_alias(&expr_to_field_name(expr)?, &base_alias, &join_aliases);
            let safe_key = field.replace('.', "__");
            group_id.insert(safe_key, format!("${}", field));
        }

        if group_id.is_empty() {
            group_stage.insert("_id", Bson::Null);
        } else {
            group_stage.insert("_id", Bson::Document(group_id));
        }

        let mut col_names = Vec::new();
        for (idx, item) in select.projection.iter().enumerate() {
            let (expr, alias_opt) = match item {
                SelectItem::UnnamedExpr(e) => (e, None),
                SelectItem::ExprWithAlias { expr: e, alias } => (e, Some(alias.value.clone())),
                _ => continue,
            };

            if let Some((agg_col_name, agg_op)) =
                try_build_agg_accumulator(expr, alias_opt.as_deref(), idx, &base_alias, &join_aliases)?
            {
                group_stage.insert(agg_col_name.clone(), agg_op);
                project_stage.insert(agg_col_name.clone(), 1);
                col_names.push(agg_col_name);
            } else {
                let field = strip_base_alias(&expr_to_field_name(expr)?, &base_alias, &join_aliases);
                let out_name = alias_opt.unwrap_or_else(|| field.clone());
                let safe_key = field.replace('.', "__");
                project_stage.insert(out_name.clone(), format!("$_id.{}", safe_key));
                col_names.push(out_name);
            }
        }

        pipeline.push(doc! { "$group": group_stage });
        pipeline.push(doc! { "$project": project_stage });

        if let Some(having) = &select.having {
            let having_filter = expr_to_mongo_filter(having)?;
            if !having_filter.is_empty() {
                pipeline.push(doc! { "$match": having_filter });
            }
        }

        requested_columns = Some(col_names);
    } else {
        // Non-aggregate projection
        let is_wildcard = select
            .projection
            .iter()
            .any(|p| matches!(p, SelectItem::Wildcard(_) | SelectItem::QualifiedWildcard(_, _)));

        if !is_wildcard {
            let mut proj = Document::new();
            let mut col_names = Vec::new();
            let mut includes_id = false;
            for item in &select.projection {
                match item {
                    SelectItem::UnnamedExpr(e) => {
                        let field =
                            strip_base_alias(&expr_to_field_name(e)?, &base_alias, &join_aliases);
                        if field == "_id" {
                            includes_id = true;
                        }
                        if field.contains('.') {
                            proj.insert(field.clone(), format!("${}", field));
                        } else {
                            proj.insert(field.clone(), 1);
                        }
                        col_names.push(field);
                    }
                    SelectItem::ExprWithAlias { expr: e, alias } => {
                        let field =
                            strip_base_alias(&expr_to_field_name(e)?, &base_alias, &join_aliases);
                        let out = alias.value.clone();
                        if out == "_id" {
                            includes_id = true;
                        }
                        proj.insert(out.clone(), format!("${}", field));
                        col_names.push(out);
                    }
                    _ => {}
                }
            }
            if !includes_id {
                proj.insert("_id", 0);
            }
            if !proj.is_empty() {
                pipeline.push(doc! { "$project": proj });
            }
            requested_columns = Some(col_names);
        }

        // DISTINCT
        if select.distinct.is_some() {
            if let Some(cols) = &requested_columns {
                let mut id_doc = Document::new();
                let mut proj = doc! { "_id": 0 };
                for c in cols {
                    let safe = c.replace('.', "__");
                    id_doc.insert(safe.clone(), format!("${}", c));
                    proj.insert(c.clone(), format!("$_id.{}", safe));
                }
                pipeline.push(doc! { "$group": { "_id": id_doc } });
                pipeline.push(doc! { "$project": proj });
            }
        }
    }

    // 4. ORDER BY -> $sort
    if let Some(order_by) = &query.order_by {
        let mut sort_doc = Document::new();
        for ob in &order_by.exprs {
            let field =
                strip_base_alias(&expr_to_field_name(&ob.expr)?, &base_alias, &join_aliases);
            let dir = if ob.asc == Some(false) { -1 } else { 1 };
            sort_doc.insert(field, dir);
        }
        if !sort_doc.is_empty() {
            pipeline.push(doc! { "$sort": sort_doc });
        }
    }

    // 5. OFFSET -> $skip
    if let Some(offset) = &query.offset {
        if let Ok(Bson::Int32(n)) = eval_constant_expr(&offset.value) {
            if n > 0 {
                pipeline.push(doc! { "$skip": n as i64 });
            }
        } else if let Ok(Bson::Int64(n)) = eval_constant_expr(&offset.value) {
            if n > 0 {
                pipeline.push(doc! { "$skip": n });
            }
        }
    }

    // 6. LIMIT -> $limit (default safety cap 1000 if unspecified)
    let limit_val = if let Some(limit_expr) = &query.limit {
        match eval_constant_expr(limit_expr)? {
            Bson::Int32(n) => n as i64,
            Bson::Int64(n) => n,
            _ => 1000,
        }
    } else {
        1000
    };
    pipeline.push(doc! { "$limit": limit_val });

    let mut cursor = coll
        .aggregate(pipeline)
        .await
        .map_err(|e| format!("MongoDB query failed: {}", e))?;

    let mut docs = Vec::new();
    while let Some(d) = cursor
        .try_next()
        .await
        .map_err(|e| format!("MongoDB cursor error: {}", e))?
    {
        docs.push(d);
    }

    Ok(documents_to_query_result(
        &docs,
        requested_columns.as_deref(),
        raw_sql,
        start,
    ))
}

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

