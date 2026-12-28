//! Schema inspection, query execution, transaction, history, and search IPC commands.

use crate::db::AppState;
use crate::models::{
    CellEdit, DistinctValueCount, QueryHistoryEntry, QueryResult, SchemaMetadata, SearchHit,
    TableMetadata, TransactionMode,
};
use crate::storage;
use std::collections::HashMap;
use std::time::Instant;
use tauri::State;
use uuid::Uuid;

/// Returns the schema tree (tables, views, indexes, sequences, triggers, and
/// engine-specific objects) for an already-connected connection.
#[tauri::command]
pub async fn get_schema_metadata(
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<SchemaMetadata, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    adapter.get_schema_metadata(&connection_id).await
}

/// Returns detailed metadata for one table or view: columns, keys, foreign
/// keys, indexes, incoming references, triggers, and DDL.
#[tauri::command]
pub async fn get_table_metadata(
    state: State<'_, AppState>,
    connection_id: String,
    table_name: String,
) -> Result<TableMetadata, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    adapter.get_table_metadata(&table_name).await
}

/// Fetches one page of rows from a table with optional WHERE / ORDER BY,
/// logging the query to history on both success and failure.
#[tauri::command]
pub async fn query_table_data(
    state: State<'_, AppState>,
    connection_id: String,
    table_name: String,
    where_clause: Option<String>,
    order_by: Option<String>,
    limit: i64,
    offset: i64,
) -> Result<QueryResult, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let res = adapter
        .query_table_data(
            &table_name,
            where_clause.as_deref(),
            order_by.as_deref(),
            limit,
            offset,
        )
        .await;
    match &res {
        Ok(qr) => {
            state
                .log_query(
                    &connection_id,
                    &qr.sql,
                    qr.duration_ms,
                    qr.row_count,
                    "Success".to_string(),
                )
                .await;
        }
        Err(err) => {
            state
                .log_query(
                    &connection_id,
                    &format!("SELECT * FROM {}", table_name),
                    0,
                    0,
                    err.clone(),
                )
                .await;
        }
    }
    res
}

/// Returns the most frequent distinct values (with counts) of a column —
/// used to populate the grid's column filter menu.
#[tauri::command]
pub async fn get_distinct_values(
    state: State<'_, AppState>,
    connection_id: String,
    table_name: String,
    column_name: String,
) -> Result<Vec<DistinctValueCount>, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    adapter.get_distinct_values(&table_name, &column_name).await
}

/// Executes arbitrary SQL on the active connection (optionally scoped to a
/// schema) and records the outcome — rows, duration, or error — in history.
#[tauri::command]
pub async fn execute_sql(
    state: State<'_, AppState>,
    connection_id: String,
    sql: String,
    schema: Option<String>,
) -> Result<QueryResult, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let res = adapter
        .execute_sql_in_schema(&sql, schema.as_deref())
        .await;
    match &res {
        Ok(qr) => {
            let rows = qr.affected_rows.map(|a| a as usize).unwrap_or(qr.row_count);
            state
                .log_query(
                    &connection_id,
                    &sql,
                    qr.duration_ms,
                    rows,
                    "Success".to_string(),
                )
                .await;
        }
        Err(err) => {
            state
                .log_query(&connection_id, &sql, 0, 0, err.clone())
                .await;
        }
    }
    res
}

/// Applies grid edits (cell updates, inserts, deletes) to a table and logs
/// each generated SQL statement to query history.
#[tauri::command]
pub async fn apply_table_edits(
    state: State<'_, AppState>,
    connection_id: String,
    table_name: String,
    edits: Vec<CellEdit>,
    inserts: Vec<HashMap<String, serde_json::Value>>,
    deletes: Vec<HashMap<String, serde_json::Value>>,
) -> Result<Vec<String>, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let start = Instant::now();
    let res = adapter
        .apply_table_edits(&table_name, &edits, &inserts, &deletes)
        .await;
    if let Ok(stmts) = &res {
        let duration_ms = start.elapsed().as_millis() as u64;
        let now = chrono::Utc::now().to_rfc3339();
        let entries: Vec<QueryHistoryEntry> = stmts
            .iter()
            .map(|s| QueryHistoryEntry {
                id: Uuid::new_v4().to_string(),
                connection_id: connection_id.clone(),
                time: now.clone(),
                query_type: crate::db::detect_query_type(s),
                sql: s.clone(),
                duration_ms,
                rows: 1,
                result: "Success".to_string(),
            })
            .collect();
        state.log_queries_batch(entries).await;
    }
    res
}

/// Sets the transaction mode (Auto / Manual / Smart) for a connection — it's
/// stored in shared app state so it persists while the connection is alive.
#[tauri::command]
pub async fn set_transaction_mode(
    state: State<'_, AppState>,
    connection_id: String,
    mode: TransactionMode,
) -> Result<(), String> {
    state.tx_modes.write().await.insert(connection_id, mode);
    Ok(())
}

/// Commits the active transaction on the connected adapter. No-op if the
/// connection's mode is Auto or Manual.
#[tauri::command]
pub async fn commit_transaction(
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<(), String> {
    let adapter = state.get_adapter(&connection_id).await?;
    adapter.commit().await
}

/// Rollbacks the active transaction on the connected adapter. No-op if there
/// is no active transaction.
#[tauri::command]
pub async fn rollback_transaction(
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<(), String> {
    let adapter = state.get_adapter(&connection_id).await?;
    adapter.rollback().await
}

/// Returns the query execution history for a connection (optionally filtered by
/// connection id and/or text search on SQL / result / query type). Results are
/// ordered newest-first.
#[tauri::command]
pub async fn get_query_history(
    state: State<'_, AppState>,
    connection_id: Option<String>,
    search: Option<String>,
) -> Result<Vec<QueryHistoryEntry>, String> {
    let hist = state.history.read().await;
    let search_lc = search
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty());

    let mut filtered: Vec<QueryHistoryEntry> = hist
        .iter()
        .filter(|entry| {
            if let Some(cid) = &connection_id {
                if !cid.is_empty() && &entry.connection_id != cid {
                    return false;
                }
            }
            if let Some(q) = &search_lc {
                if !entry.sql.to_lowercase().contains(q)
                    && !entry.result.to_lowercase().contains(q)
                    && !entry.query_type.to_lowercase().contains(q)
                {
                    return false;
                }
            }
            true
        })
        .cloned()
        .collect();

    filtered.reverse();
    Ok(filtered)
}

/// Searches across one or more connections for tables, columns, or row data
/// matching the given query string. Returns a flat list of `SearchHit` entries
/// that the frontend can use to populate its search UI.
#[tauri::command]
pub async fn search_database(
    state: State<'_, AppState>,
    connection_ids: Vec<String>,
    query: String,
    mode: String,
    max_rows: i64,
    case_sensitive: bool,
) -> Result<Vec<SearchHit>, String> {
    let saved = storage::load_connections().unwrap_or_default();
    let name_map: HashMap<String, String> = saved.into_iter().map(|c| (c.id, c.name)).collect();

    let mut all_hits = Vec::new();
    for cid in connection_ids {
        if let Ok(adapter) = state.get_adapter(&cid).await {
            let cname = name_map
                .get(&cid)
                .cloned()
                .unwrap_or_else(|| cid.clone());
            if let Ok(hits) = adapter
                .search(&cid, &cname, &query, &mode, max_rows, case_sensitive)
                .await
            {
                all_hits.extend(hits);
            }
        }
    }
    Ok(all_hits)
}
