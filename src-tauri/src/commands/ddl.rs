//! DDL management IPC commands (tablespaces, event triggers, functions,
//! triggers, views, publications, and subscriptions).

use crate::db::AppState;
use crate::models::{
    CreateEventTriggerRequest, CreateFunctionRequest, CreatePublicationRequest,
    CreateSubscriptionRequest, CreateTablespaceRequest, CreateTriggerRequest, CreateViewRequest,
    UpdateSubscriptionRequest,
};
use tauri::State;

/// Creates a PostgreSQL tablespace (name + LOCATION required, optional owner).
/// The resulting DDL is also logged to history.
#[tauri::command]
pub async fn create_tablespace(
    state: State<'_, AppState>,
    connection_id: String,
    req: CreateTablespaceRequest,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter.create_tablespace(&req).await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// Drops a PostgreSQL tablespace by name.
#[tauri::command]
pub async fn drop_tablespace(
    state: State<'_, AppState>,
    connection_id: String,
    name: String,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter.drop_tablespace(&name).await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// Creates a PostgreSQL event trigger (on a table, event, function name,
/// and optional WHEN TAG list). The resulting DDL is also logged to history.
#[tauri::command]
pub async fn create_event_trigger(
    state: State<'_, AppState>,
    connection_id: String,
    req: CreateEventTriggerRequest,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter.create_event_trigger(&req).await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// Drops a PostgreSQL event trigger by name.
#[tauri::command]
pub async fn drop_event_trigger(
    state: State<'_, AppState>,
    connection_id: String,
    name: String,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter.drop_event_trigger(&name).await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// Creates (or replaces) a PostgreSQL function from the request. Validation
/// requires a non-empty name, return type, and body. The generated SQL is
/// also logged to history.
#[tauri::command]
pub async fn create_function(
    state: State<'_, AppState>,
    connection_id: String,
    req: CreateFunctionRequest,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter.create_function(&req).await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// Drops a stored function (by name, optionally schema-qualified). The
/// generated DROP statement is also logged to history.
#[tauri::command]
pub async fn drop_function(
    state: State<'_, AppState>,
    connection_id: String,
    schema: Option<String>,
    name: String,
    cascade: Option<bool>,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter
        .drop_function(schema.as_deref(), &name, cascade.unwrap_or(false))
        .await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// Creates a trigger on a table with timing, events, for-each mode, optional
/// WHEN condition, and trigger function. The generated SQL is also logged to
/// history.
#[tauri::command]
pub async fn create_trigger(
    state: State<'_, AppState>,
    connection_id: String,
    req: CreateTriggerRequest,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter.create_trigger(&req).await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// Drops a trigger (by name, optionally schema-qualified). The generated
/// DROP statement is also logged to history.
#[tauri::command]
pub async fn drop_trigger(
    state: State<'_, AppState>,
    connection_id: String,
    schema: Option<String>,
    table_name: String,
    name: String,
    cascade: Option<bool>,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter
        .drop_trigger(
            schema.as_deref(),
            &table_name,
            &name,
            cascade.unwrap_or(false),
        )
        .await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// Creates (or replaces) a view with a SELECT query. The generated SQL is also
/// logged to history.
#[tauri::command]
pub async fn create_view(
    state: State<'_, AppState>,
    connection_id: String,
    req: CreateViewRequest,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter.create_view(&req).await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// Returns the stored definition (SELECT view definition) for a view.
#[tauri::command]
pub async fn get_view_definition(
    state: State<'_, AppState>,
    connection_id: String,
    schema: Option<String>,
    name: String,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    adapter
        .get_view_definition(schema.as_deref(), &name)
        .await
}

/// Drops a view (optionally schema-qualified, cascade if requested). The
/// generated DROP statement is also logged to history.
#[tauri::command]
pub async fn drop_view(
    state: State<'_, AppState>,
    connection_id: String,
    schema: Option<String>,
    name: String,
    cascade: Option<bool>,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter
        .drop_view(schema.as_deref(), &name, cascade.unwrap_or(false))
        .await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// Creates a PostgreSQL logical replication publication (all tables or a
/// selected list, with the chosen publish operations). The generated SQL is
/// also logged to history.
#[tauri::command]
pub async fn create_publication(
    state: State<'_, AppState>,
    connection_id: String,
    req: CreatePublicationRequest,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter.create_publication(&req).await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// Drops a publication (optionally cascade). The generated DROP statement is
/// also logged to history.
#[tauri::command]
pub async fn drop_publication(
    state: State<'_, AppState>,
    connection_id: String,
    name: String,
    cascade: Option<bool>,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter
        .drop_publication(&name, cascade.unwrap_or(false))
        .await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// Returns the CREATE PUBLICATION DDL for a named publication (tables and
/// published operations).
#[tauri::command]
pub async fn get_publication_ddl(
    state: State<'_, AppState>,
    connection_id: String,
    name: String,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    adapter.get_publication_ddl(&name).await
}

/// Creates a PostgreSQL logical replication subscription (to a remote
/// database via a connection string, on the given publications, with optional
/// options). The generated SQL is also logged to history.
#[tauri::command]
pub async fn create_subscription(
    state: State<'_, AppState>,
    connection_id: String,
    req: CreateSubscriptionRequest,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter.create_subscription(&req).await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// Updates an existing subscription: connection info, publications, enabled
/// state, slot name (or clear), refresh flag, and rename. Only the changed
/// steps are executed. Resulting statements are joined and returned.
#[tauri::command]
pub async fn update_subscription(
    state: State<'_, AppState>,
    connection_id: String,
    req: UpdateSubscriptionRequest,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter.update_subscription(&req).await?;
    if !sql.is_empty() {
        state
            .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
            .await;
    }
    Ok(sql)
}

/// Drops a subscription (optionally cascade). The generated DROP statement is
/// also logged to history.
#[tauri::command]
pub async fn drop_subscription(
    state: State<'_, AppState>,
    connection_id: String,
    name: String,
    cascade: Option<bool>,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter
        .drop_subscription(&name, cascade.unwrap_or(false))
        .await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// Enables or disables a subscription via ALTER SUBSCRIPTION ... ENABLE /
/// DISABLE. The resulting SQL is also logged to history.
#[tauri::command]
pub async fn set_subscription_enabled(
    state: State<'_, AppState>,
    connection_id: String,
    name: String,
    enabled: bool,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter.set_subscription_enabled(&name, enabled).await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// Returns the CREATE SUBSCRIPTION DDL for a named subscription (connection
/// string, slot, publications, and options).
#[tauri::command]
pub async fn get_subscription_ddl(
    state: State<'_, AppState>,
    connection_id: String,
    name: String,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    adapter.get_subscription_ddl(&name).await
}
