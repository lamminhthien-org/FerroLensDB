//! Database extension and plugin management IPC commands.

use crate::db::AppState;
use crate::models::ExtensionInfo;
use tauri::State;

/// Lists every installed database extension (PostgreSQL: `pg_available_extensions`;
/// MySQL: `INFORMATION_SCHEMA.PLUGINS` / `mysql.components`) and their
/// install status. SQLite always returns an empty list.
#[tauri::command]
pub async fn list_extensions(
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<Vec<ExtensionInfo>, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    adapter.list_extensions().await
}

/// Installs a MySQL plugin/component or a PostgreSQL extension into the live
/// connection. The returned SQL string is also logged to history.
#[tauri::command]
pub async fn install_extension(
    state: State<'_, AppState>,
    connection_id: String,
    name: String,
    schema: Option<String>,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter.install_extension(&name, schema.as_deref()).await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// MySQL plugins/components are updated only via server package upgrades; PostgreSQL
/// extensions are updated with `ALTER EXTENSION ... UPDATE`. Always returns a
/// friendly message.
#[tauri::command]
pub async fn update_extension(
    state: State<'_, AppState>,
    connection_id: String,
    name: String,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter.update_extension(&name).await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// Uninstalls a MySQL plugin/component or PostgreSQL extension from the live
/// connection. The returned SQL string is also logged to history.
#[tauri::command]
pub async fn drop_extension(
    state: State<'_, AppState>,
    connection_id: String,
    name: String,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter.drop_extension(&name).await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}
