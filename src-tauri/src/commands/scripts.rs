//! SQL script file I/O, bookmarks, and OS file manager IPC commands.

use crate::models::ScriptBookmark;
use crate::storage;
use uuid::Uuid;

/// Persists a temporary SQL script to `~/.db-client/tmp-scripts/<safe-name>`
/// and returns the resulting file path.
#[tauri::command]
pub async fn save_tmp_script_file(file_name: String, content: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || storage::save_tmp_script_file(&file_name, &content))
        .await
        .map_err(|e| format!("Task join error: {}", e))?
}

/// Writes a script file at the given path, creating parent directories if
/// needed. Returns the path written.
#[tauri::command]
pub async fn write_script_file(path: String, content: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || storage::write_script_file(&path, &content))
        .await
        .map_err(|e| format!("Task join error: {}", e))?
}

/// Reads and returns the contents of a script file.
#[tauri::command]
pub async fn read_script_file(path: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || storage::read_script_file(&path))
        .await
        .map_err(|e| format!("Task join error: {}", e))?
}

/// Loads all saved SQL script bookmarks from disk.
#[tauri::command]
pub async fn list_script_bookmarks() -> Result<Vec<ScriptBookmark>, String> {
    storage::load_script_bookmarks()
}

/// Creates or updates a script bookmark (id, name, file path, connection,
/// database, and creation time are defaulted when missing).
#[tauri::command]
pub async fn save_script_bookmark(mut bookmark: ScriptBookmark) -> Result<ScriptBookmark, String> {
    let mut list = storage::load_script_bookmarks()?;
    if bookmark.id.trim().is_empty() {
        bookmark.id = Uuid::new_v4().to_string();
    }
    if bookmark.created_at.trim().is_empty() {
        bookmark.created_at = chrono::Utc::now().to_rfc3339();
    }
    if let Some(existing) = list.iter_mut().find(|b| {
        b.id == bookmark.id
            || (b.connection_id == bookmark.connection_id
                && b.database_name == bookmark.database_name
                && b.file_path == bookmark.file_path)
    }) {
        bookmark.id = existing.id.clone();
        *existing = bookmark.clone();
    } else {
        list.push(bookmark.clone());
    }
    storage::save_script_bookmarks(&list)?;
    Ok(bookmark)
}

/// Deletes a script bookmark by id and persists the updated list.
#[tauri::command]
pub async fn delete_script_bookmark(bookmark_id: String) -> Result<(), String> {
    let mut list = storage::load_script_bookmarks()?;
    list.retain(|b| b.id != bookmark_id);
    storage::save_script_bookmarks(&list)
}

/// Reveals a file in the OS file manager (Finder / Explorer / default
/// file manager). Fails if the file does not exist.
#[tauri::command]
pub async fn reveal_in_file_manager(path: String) -> Result<(), String> {
    let target = std::path::Path::new(&path);
    if !target.exists() {
        return Err(format!("File not found: {}", path));
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .args(["-R", &path])
            .spawn()
            .map_err(|e| format!("Failed to open Finder: {}", e))?;
    }

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(format!("/select,{}", path))
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {}", e))?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let dir = target.parent().unwrap_or(target);
        std::process::Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("Failed to open file manager: {}", e))?;
    }

    Ok(())
}
