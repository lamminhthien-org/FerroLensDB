//! MongoDB / DocumentDB data querying, distinct values, SQL execution, edits, and search.

use super::MongoAdapter;
use crate::db::matches_query;
use crate::db::mongo_sql::{
    bson_to_json, documents_to_query_result, execute_sql_script, json_to_bson,
    parse_order_by_clause, parse_where_clause,
};
use crate::models::{CellEdit, DistinctValueCount, QueryResult, SearchHit};
use futures_util::TryStreamExt;
use mongodb::bson::{doc, Bson, Document};
use std::collections::HashMap;
use std::time::Instant;

impl MongoAdapter {
    /// Fetches one page of documents from a collection with optional WHERE /
    /// ORDER BY / LIMIT / OFFSET, translating the filter via mongo_sql.
    pub(super) async fn query_table_data_impl(
        &self,
        table_name: &str,
        where_clause: Option<&str>,
        order_by: Option<&str>,
        limit: i64,
        offset: i64,
    ) -> Result<QueryResult, String> {
        let start = Instant::now();
        let db = self.db();
        let coll = db.collection::<Document>(table_name);

        let filter = match where_clause {
            Some(w) if !w.trim().is_empty() => parse_where_clause(w)?,
            _ => Document::new(),
        };
        let sort = match order_by {
            Some(o) if !o.trim().is_empty() => Some(parse_order_by_clause(o)?),
            _ => None,
        };

        let total_count = coll.count_documents(filter.clone()).await.ok();

        let mut find_action = coll.find(filter).limit(limit + 1);
        if offset > 0 {
            find_action = find_action.skip(offset as u64);
        }
        if let Some(s) = sort {
            if !s.is_empty() {
                find_action = find_action.sort(s);
            }
        }

        let mut cursor = find_action
            .await
            .map_err(|e| format!("Failed to query collection '{}': {}", table_name, e))?;

        let mut docs = Vec::new();
        while let Some(d) = cursor
            .try_next()
            .await
            .map_err(|e| format!("Cursor error: {}", e))?
        {
            docs.push(d);
        }

        let has_more = docs.len() as i64 > limit;
        if has_more {
            docs.truncate(limit as usize);
        }

        let mut sql_desc = format!("SELECT * FROM {}", table_name);
        if let Some(w) = where_clause.filter(|s| !s.trim().is_empty()) {
            sql_desc.push_str(&format!(" WHERE {}", w));
        }
        if let Some(o) = order_by.filter(|s| !s.trim().is_empty()) {
            sql_desc.push_str(&format!(" ORDER BY {}", o));
        }
        sql_desc.push_str(&format!(" LIMIT {} OFFSET {}", limit, offset));

        let mut res = documents_to_query_result(&docs, None, &sql_desc, start);
        res.has_more = Some(has_more);
        res.total_count = total_count;
        Ok(res)
    }

    /// Returns the most frequent distinct values (with counts) for a column,
    /// using a MongoDB aggregation $group pipeline limited to 500 entries.
    pub(super) async fn get_distinct_values_impl(
        &self,
        table_name: &str,
        column_name: &str,
    ) -> Result<Vec<DistinctValueCount>, String> {
        let coll = self.db().collection::<Document>(table_name);
        let pipeline = vec![
            doc! { "$group": { "_id": format!("${}", column_name), "count": { "$sum": 1 } } },
            doc! { "$sort": { "count": -1 } },
            doc! { "$limit": 500 },
        ];

        let mut cursor = coll
            .aggregate(pipeline)
            .await
            .map_err(|e| format!("Failed to get distinct values: {}", e))?;

        let mut out = Vec::new();
        while let Some(d) = cursor
            .try_next()
            .await
            .map_err(|e| format!("Cursor error: {}", e))?
        {
            let val = match d.get("_id") {
                None | Some(Bson::Null) => None,
                Some(v) => {
                    let jv = bson_to_json(v);
                    match jv {
                        serde_json::Value::String(s) => Some(s),
                        other => Some(other.to_string()),
                    }
                }
            };
            let count = d
                .get_i64("count")
                .or_else(|_| d.get_i32("count").map(|i| i as i64))
                .unwrap_or(0);
            out.push(DistinctValueCount { value: val, count });
        }
        Ok(out)
    }

    /// Executes arbitrary SQL against the live connection by translating it to
    /// MongoDB queries via mongo_sql, returning rows or affected row count.
    pub(super) async fn execute_sql_impl(&self, sql: &str) -> Result<QueryResult, String> {
        execute_sql_script(&self.client, &self.database_name, sql).await
    }

    /// Like `execute_sql`, but runs the SQL against the named schema's
    /// database (defaults to the adapter's database) via mongo_sql translation.
    pub(super) async fn execute_sql_in_schema_impl(
        &self,
        sql: &str,
        schema: Option<&str>,
    ) -> Result<QueryResult, String> {
        let target_db = schema
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or(&self.database_name);
        execute_sql_script(&self.client, target_db, sql).await
    }

    /// Applies grid edits (cell updates, inserts, deletes) to a collection using
    /// `_id`-based filters, returning the executed MongoDB shell-style statements.
    pub(super) async fn apply_table_edits_impl(
        &self,
        table_name: &str,
        edits: &[CellEdit],
        inserts: &[HashMap<String, serde_json::Value>],
        deletes: &[HashMap<String, serde_json::Value>],
    ) -> Result<Vec<String>, String> {
        if self.read_only {
            return Err("Connection is read-only".to_string());
        }
        let coll = self.db().collection::<Document>(table_name);
        let mut executed = Vec::new();

        for edit in edits {
            if edit.row_primary_key.is_empty() {
                return Err("Cannot update document without _id".to_string());
            }
            let mut filter = Document::new();
            for (k, v) in &edit.row_primary_key {
                filter.insert(k.clone(), json_to_bson(v, k == "_id"));
            }
            let new_val = json_to_bson(&edit.new_value, edit.column == "_id");
            coll.update_one(filter.clone(), doc! { "$set": { &edit.column: new_val } })
                .await
                .map_err(|e| format!("MongoDB update_one failed: {}", e))?;
            executed.push(format!(
                "db.{}.updateOne({}, {{ $set: {{ \"{}\": {} }} }})",
                table_name, filter, edit.column, edit.new_value
            ));
        }

        for row in inserts {
            if row.is_empty() {
                continue;
            }
            let mut doc = Document::new();
            for (k, v) in row {
                doc.insert(k.clone(), json_to_bson(v, k == "_id"));
            }
            coll.insert_one(doc.clone())
                .await
                .map_err(|e| format!("MongoDB insert_one failed: {}", e))?;
            executed.push(format!("db.{}.insertOne({})", table_name, doc));
        }

        for pk in deletes {
            if pk.is_empty() {
                return Err("Cannot delete document without _id".to_string());
            }
            let mut filter = Document::new();
            for (k, v) in pk {
                filter.insert(k.clone(), json_to_bson(v, k == "_id"));
            }
            coll.delete_one(filter.clone())
                .await
                .map_err(|e| format!("MongoDB delete_one failed: {}", e))?;
            executed.push(format!("db.{}.deleteOne({})", table_name, filter));
        }

        Ok(executed)
    }

    /// Searches collections (and sampled document data, depending on `mode`)
    /// for matches to `query`, returning `SearchHit` entries.
    pub(super) async fn search_impl(
        &self,
        connection_id: &str,
        connection_name: &str,
        query: &str,
        mode: &str,
        max_rows: i64,
        case_sensitive: bool,
    ) -> Result<Vec<SearchHit>, String> {
        let mut hits = Vec::new();
        let db = self.db();
        let collections = db
            .list_collection_names()
            .await
            .map_err(|e| format!("Failed to list collections: {}", e))?;

        for coll_name in collections {
            if coll_name.starts_with("system.") {
                continue;
            }
            if mode == "metadata" || mode == "all" {
                if matches_query(&coll_name, query, case_sensitive) {
                    hits.push(SearchHit {
                        connection_id: connection_id.to_string(),
                        connection_name: connection_name.to_string(),
                        object_type: "COLLECTION".to_string(),
                        object_name: coll_name.clone(),
                        table_name: Some(coll_name.clone()),
                        snippet: None,
                    });
                }
            }
            if mode == "data" || mode == "all" {
                let coll = db.collection::<Document>(&coll_name);
                if let Ok(mut cursor) = coll.find(doc! {}).limit(max_rows.min(100)).await {
                    while let Ok(Some(d)) = cursor.try_next().await {
                        let text = d.to_string();
                        if matches_query(&text, query, case_sensitive) {
                            let id_str = d
                                .get("_id")
                                .map(|v| bson_to_json(v).to_string())
                                .unwrap_or_else(|| "doc".to_string());
                            hits.push(SearchHit {
                                connection_id: connection_id.to_string(),
                                connection_name: connection_name.to_string(),
                                object_type: "DATA".to_string(),
                                object_name: id_str,
                                table_name: Some(coll_name.clone()),
                                snippet: Some(text.chars().take(160).collect()),
                            });
                            if hits.len() >= max_rows as usize {
                                return Ok(hits);
                            }
                        }
                    }
                }
            }
        }
        Ok(hits)
    }
}
