//! MongoDB SQL `SELECT` query execution via aggregation pipelines.

use super::convert::{bson_to_json, bson_type_name, documents_to_query_result};
use super::filter::{
    eval_constant_expr, expr_to_field_name, expr_to_mongo_filter,
    expr_to_mongo_filter_with_alias, extract_join_fields, is_aggregate_expr,
    split_db_and_collection, strip_base_alias, try_build_agg_accumulator,
};
use crate::models::{QueryColumn, QueryResult};
use futures_util::TryStreamExt;
use mongodb::bson::{doc, Bson, Document};
use mongodb::{Client, Database};
use sqlparser::ast::{
    Expr, GroupByExpr, JoinConstraint, JoinOperator, Query, SelectItem, SetExpr, TableFactor,
};
use std::collections::HashSet;
use std::time::Instant;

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
