//! Connection lifecycle and driver listing IPC commands.

use crate::db::{create_adapter, AppState};
use crate::drivers;
use crate::models::{ConnectionConfig, DriverInfo, SchemaMetadata, TransactionMode};
use crate::storage;
use std::collections::HashSet;
use std::sync::Arc;
use std::time::Instant;
use tauri::State;
use uuid::Uuid;

/// Loads every saved connection configuration from `~/.db-client/connections.json`.
#[tauri::command]
pub async fn list_connections() -> Result<Vec<ConnectionConfig>, String> {
    storage::load_connections()
}

/// Creates or updates a saved connection.
///
/// Manages the password lifecycle: a new password is stored in the OS keychain,
/// a cleared password is deleted, and the existing keychain entry is preserved
/// when other fields are edited without re-entering the password. The returned
/// config never contains the raw password.
#[tauri::command]
pub async fn save_connection(mut config: ConnectionConfig) -> Result<ConnectionConfig, String> {
    let mut list = storage::load_connections()?;
    if config.id.trim().is_empty() {
        config.id = Uuid::new_v4().to_string();
    }

    let existing_has_password = list
        .iter()
        .find(|c| c.id == config.id)
        .map(|c| c.has_password)
        .unwrap_or(false);

    let incoming_password = config.password.take().filter(|p| !p.is_empty());

    if !config.save_password {
        storage::keychain::delete_password(&config.id)?;
        config.has_password = false;
    } else if let Some(pw) = incoming_password {
        storage::keychain::set_password(&config.id, &pw)?;
        config.has_password = true;
    } else {
        // Keep existing keychain password when editing other fields without re-entering password.
        config.has_password = existing_has_password;
    }

    let to_store = config.clone();
    if let Some(existing) = list.iter_mut().find(|c| c.id == to_store.id) {
        *existing = to_store;
    } else {
        list.push(to_store);
    }

    storage::save_connections(&list)?;
    // Return config with password = None so the frontend never retains raw passwords.
    Ok(config)
}

/// Deletes a saved connection by id: closes every active adapter registered
/// under it (including per-database `id::database` entries), removes its
/// keychain password, and drops it from `connections.json`.
#[tauri::command]
pub async fn delete_connection(
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<(), String> {
    let prefix = format!("{}::", connection_id);
    let removed: Vec<Arc<dyn crate::db::DatabaseAdapter>> = {
        let mut map = state.active_connections.write().await;
        let keys: Vec<String> = map
            .keys()
            .filter(|k| *k == &connection_id || k.starts_with(&prefix))
            .cloned()
            .collect();
        keys.into_iter().filter_map(|k| map.remove(&k)).collect()
    };
    let mut closed_ptrs = HashSet::new();
    for adapter in removed {
        let ptr = Arc::as_ptr(&adapter) as *const () as usize;
        if closed_ptrs.insert(ptr) {
            adapter.close().await;
        }
    }
    let _ = storage::keychain::delete_password(&connection_id);
    let mut list = storage::load_connections()?;
    list.retain(|c| c.id != connection_id);
    storage::save_connections(&list)
}

/// Validates connection settings by opening a temporary adapter, running
/// `SELECT 1`, and reporting the elapsed time. Falls back to the stored
/// keychain password when none is supplied.
#[tauri::command]
pub async fn test_connection(mut config: ConnectionConfig) -> Result<String, String> {
    if config.password.as_deref().unwrap_or("").is_empty()
        && !config.id.trim().is_empty()
        && (config.has_password || config.save_password)
    {
        if let Some(pw) = storage::keychain::get_password(&config.id)? {
            config.password = Some(pw);
        }
    }
    let start = Instant::now();
    let adapter = create_adapter(&config).await?;
    let _ = adapter.execute_sql("SELECT 1").await?;
    adapter.close().await;
    Ok(format!(
        "Connected successfully ({} ms)",
        start.elapsed().as_millis()
    ))
}

/// Opens a connection by id, registers its adapter in shared app state under
/// both the base id and a `id::database` key, and returns the database's
/// schema metadata so the frontend can render the object tree.
#[tauri::command]
pub async fn connect_db(
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<SchemaMetadata, String> {
    let list = storage::load_connections()?;
    let mut config = list
        .into_iter()
        .find(|c| c.id == connection_id)
        .ok_or_else(|| format!("Connection '{}' not found", connection_id))?;

    if config.password.is_none() && (config.has_password || config.save_password) {
        config.password = storage::keychain::get_password(&connection_id)?;
    }

    let adapter = create_adapter(&config).await?;
    let schema = adapter.get_schema_metadata(&connection_id).await?;
    let db_key = if !schema.database_name.is_empty() {
        Some(format!("{}::{}", connection_id, schema.database_name))
    } else {
        None
    };
    {
        let mut map = state.active_connections.write().await;
        map.insert(connection_id.clone(), adapter.clone());
        if let Some(ref key) = db_key {
            map.insert(key.clone(), adapter);
        }
    }
    {
        let mut tx = state.tx_modes.write().await;
        tx.entry(connection_id).or_insert(TransactionMode::Auto);
        if let Some(key) = db_key {
            tx.entry(key).or_insert(TransactionMode::Auto);
        }
    }

    Ok(schema)
}

/// Closes the active adapter(s) for a connection. Accepts either the base
/// connection id (closes every database of that connection) or an
/// `id::database` key (closes a single database). The underlying pool is
/// only closed once no registered entry still references it.
#[tauri::command]
pub async fn disconnect_db(
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<(), String> {
    let (removed, still_in_use): (Vec<Arc<dyn crate::db::DatabaseAdapter>>, Vec<usize>) = {
        let mut map = state.active_connections.write().await;
        let removed = if connection_id.contains("::") {
            map.remove(&connection_id).into_iter().collect()
        } else {
            let prefix = format!("{}::", connection_id);
            let keys: Vec<String> = map
                .keys()
                .filter(|k| *k == &connection_id || k.starts_with(&prefix))
                .cloned()
                .collect();
            keys.into_iter().filter_map(|k| map.remove(&k)).collect()
        };
        let remaining_ptrs = map
            .values()
            .map(|a| Arc::as_ptr(a) as *const () as usize)
            .collect();
        (removed, remaining_ptrs)
    };
    let mut closed_ptrs: HashSet<usize> = still_in_use.into_iter().collect();
    for adapter in removed {
        let ptr = Arc::as_ptr(&adapter) as *const () as usize;
        if closed_ptrs.insert(ptr) {
            adapter.close().await;
        }
    }
    Ok(())
}

/// Connects to a different database on the same server: creates an adapter
/// for the target database, registers it under `id::database`, and closes
/// the previously registered adapter if nothing else uses it.
#[tauri::command]
pub async fn switch_database(
    state: State<'_, AppState>,
    connection_id: String,
    database: String,
) -> Result<SchemaMetadata, String> {
    let base_id = connection_id
        .split("::")
        .next()
        .unwrap_or(&connection_id)
        .to_string();
    let list = storage::load_connections()?;
    let mut config = list
        .into_iter()
        .find(|c| c.id == base_id)
        .ok_or_else(|| format!("Connection '{}' not found", base_id))?;

    if config.password.is_none() && (config.has_password || config.save_password) {
        config.password = storage::keychain::get_password(&base_id)?;
    }

    config.database = database.clone();
    let db_key = format!("{}::{}", base_id, database);
    let adapter = create_adapter(&config).await?;
    let schema = adapter.get_schema_metadata(&db_key).await?;
    let (prev, still_in_use) = {
        let mut map = state.active_connections.write().await;
        let prev = map.insert(db_key.clone(), adapter);
        let in_use = prev.as_ref().map_or(false, |old| {
            let old_ptr = Arc::as_ptr(old) as *const () as usize;
            map.values()
                .any(|a| (Arc::as_ptr(a) as *const () as usize) == old_ptr)
        });
        (prev, in_use)
    };
    state
        .tx_modes
        .write()
        .await
        .entry(db_key)
        .or_insert(TransactionMode::Auto);
    if let Some(old_adapter) = prev {
        if !still_in_use {
            old_adapter.close().await;
        }
    }

    Ok(schema)
}

/// Lists all supported database drivers and their metadata.
#[tauri::command]
pub async fn list_drivers() -> Result<Vec<DriverInfo>, String> {
    drivers::list_drivers()
}
