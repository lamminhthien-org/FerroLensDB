//! Tauri IPC commands for live database monitoring.

use crate::db::AppState;
use crate::models::DatabaseMonitoringSnapshot;
use tauri::State;

/// Fetches a live monitoring snapshot (connections, transactions, cache/memory,
/// active sessions, and engine-specific metrics) for the given active connection.
#[tauri::command]
pub async fn get_monitoring_snapshot(
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<DatabaseMonitoringSnapshot, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    adapter.get_monitoring_snapshot().await
}

/// Cancels or terminates an active query/session by PID/ID on the given connection.
#[tauri::command]
pub async fn cancel_session_query(
    state: State<'_, AppState>,
    connection_id: String,
    pid: String,
    terminate: Option<bool>,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    adapter
        .cancel_session_query(&pid, terminate.unwrap_or(false))
        .await
}
