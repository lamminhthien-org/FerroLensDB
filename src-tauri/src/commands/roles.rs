//! Role and permission management IPC commands (PostgreSQL / Redshift).

use crate::db::AppState;
use crate::models::{
    CreateRoleRequest, RoleDetailInfo, RolePermissionEntry, RolePermissionUpdateRequest,
    UpdateRoleRequest,
};
use tauri::State;

/// Returns RoleDetailInfo (oid, description, permissions, member lists, DDL)
/// for a single role. Role management is only supported on PostgreSQL/Redshift
/// connections.
#[tauri::command]
pub async fn get_role_details(
    state: State<'_, AppState>,
    connection_id: String,
    role_name: String,
) -> Result<RoleDetailInfo, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    adapter.get_role_details(&role_name).await
}

/// Creates a new PostgreSQL/Redshift role, applying all requested options
/// (login, superuser, createdb, createrole, inheritance, etc.) and a comment
/// if supplied. The generated DDL / comment is also logged to history.
#[tauri::command]
pub async fn create_role(
    state: State<'_, AppState>,
    connection_id: String,
    req: CreateRoleRequest,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter.create_role(&req).await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// Alters an existing PostgreSQL/Redshift role's attributes (superuser, login,
/// createdb, createrole, inheritance, replication, BYPASSRLS, connection limit,
/// password, and optional comment). The resulting DDL and comment are also
/// logged to history.
#[tauri::command]
pub async fn update_role(
    state: State<'_, AppState>,
    connection_id: String,
    req: UpdateRoleRequest,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter.update_role(&req).await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// Drops a PostgreSQL/Redshift role. Fails if the role has members or is owned
/// by another role. The DDL is also logged to history.
#[tauri::command]
pub async fn drop_role(
    state: State<'_, AppState>,
    connection_id: String,
    role_name: String,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter.drop_role(&role_name).await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// Grants or revokes role membership on PostgreSQL/Redshift. Fails if the role
/// or member doesn't exist. The resulting GRANT/REVOKE is also logged to history.
#[tauri::command]
pub async fn set_role_membership(
    state: State<'_, AppState>,
    connection_id: String,
    role_name: String,
    member_name: String,
    grant: bool,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter
        .set_role_membership(&role_name, &member_name, grant)
        .await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}

/// Returns every privilege granted (or revoked) to a role on a specific schema-
/// qualified object (table, view, sequence, or function). On PostgreSQL/Redshift,
/// this queries `pg_class / pg_proc aclexplode` and `has_table_privilege` /
/// `has_sequence_privilege` for accuracy. Role permissions are only supported on
/// PostgreSQL/Redshift connections.
#[tauri::command]
pub async fn get_role_permissions(
    state: State<'_, AppState>,
    connection_id: String,
    role_name: String,
    schema: String,
    object_name: String,
    object_type: String,
) -> Result<Vec<RolePermissionEntry>, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    adapter
        .get_role_permissions(&role_name, &schema, &object_name, &object_type)
        .await
}

/// Updates role-level object permissions (grant/revoke) on PostgreSQL/Redshift.
/// The resulting GRANT/REVOKE statements and their success/failure are also
/// logged to history.
#[tauri::command]
pub async fn update_role_permissions(
    state: State<'_, AppState>,
    connection_id: String,
    req: RolePermissionUpdateRequest,
) -> Result<String, String> {
    let adapter = state.get_adapter(&connection_id).await?;
    let sql = adapter.update_role_permissions(&req).await?;
    state
        .log_query(&connection_id, &sql, 0, 0, "Success".to_string())
        .await;
    Ok(sql)
}
