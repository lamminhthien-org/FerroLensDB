//! PostgreSQL role and object privilege management.

use super::PostgresAdapter;
use crate::db::{build_edit_statements, matches_query, quote_ident};
use crate::models::{
    CellEdit, ColumnInfo, CreateEventTriggerRequest, CreateFunctionRequest,
    CreatePublicationRequest, CreateRoleRequest, CreateSubscriptionRequest,
    CreateTablespaceRequest, CreateTriggerRequest, CreateViewRequest,
    DataTypeInfo, DatabasePropertiesInfo, DbEngine, DbRoleInfo, DbSettingInfo, DistinctValueCount,
    EventTriggerInfo, ExtensionInfo, ForeignKeyInfo, IndexInfo, KeyInfo, QueryColumn, QueryResult,
    RoleDetailInfo, RolePermissionEntry, RolePermissionUpdateRequest, SchemaMetadata,
    SchemaObjectGroup, SearchHit, SequenceInfo, SubscriptionInfo, TableMetadata, TriggerInfo,
    UpdateRoleRequest, UpdateSubscriptionRequest,
};
use sqlx::{Column, Row, TypeInfo, ValueRef};
use std::collections::{HashMap, HashSet};
use std::time::Instant;

impl PostgresAdapter {
    pub(super) async fn get_role_details(&self, role_name: &str) -> Result<RoleDetailInfo, String> {
        let row = sqlx::query(
            "SELECT
                oid::bigint AS oid,
                rolname,
                rolsuper,
                rolinherit,
                rolcreaterole,
                rolcreatedb,
                rolcanlogin,
                rolreplication,
                rolbypassrls,
                rolconnlimit,
                rolvaliduntil::text AS valid_until,
                shobj_description(oid, 'pg_authid') AS description
            FROM pg_roles
            WHERE rolname = $1",
        )
        .bind(role_name)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| format!("Failed to fetch role details for '{}': {}", role_name, e))?
        .ok_or_else(|| format!("Role '{}' not found", role_name))?;

        let oid: i64 = row.try_get("oid").unwrap_or(0);
        let name: String = row.try_get("rolname").unwrap_or_else(|_| role_name.to_string());
        let is_superuser: bool = row.try_get("rolsuper").unwrap_or(false);
        let inherit: bool = row.try_get("rolinherit").unwrap_or(true);
        let create_role: bool = row.try_get("rolcreaterole").unwrap_or(false);
        let create_db: bool = row.try_get("rolcreatedb").unwrap_or(false);
        let can_login: bool = row.try_get("rolcanlogin").unwrap_or(false);
        let replication: bool = row.try_get("rolreplication").unwrap_or(false);
        let bypass_rls: bool = row.try_get("rolbypassrls").unwrap_or(false);
        let conn_limit: i32 = row.try_get("rolconnlimit").unwrap_or(-1);
        let valid_until: Option<String> = row.try_get("valid_until").ok().flatten();
        let description: Option<String> = row.try_get("description").ok().flatten();

        let member_rows = sqlx::query(
            "SELECT m.rolname
             FROM pg_auth_members am
             JOIN pg_roles r ON r.oid = am.roleid
             JOIN pg_roles m ON m.oid = am.member
             WHERE r.rolname = $1
             ORDER BY m.rolname",
        )
        .bind(&name)
        .fetch_all(&self.pool)
        .await
        .unwrap_or_default();

        let members: Vec<String> = member_rows
            .into_iter()
            .filter_map(|r| r.try_get::<String, _>("rolname").ok())
            .collect();

        let role_rows = sqlx::query(
            "SELECT r.rolname
             FROM pg_auth_members am
             JOIN pg_roles r ON r.oid = am.roleid
             JOIN pg_roles m ON m.oid = am.member
             WHERE m.rolname = $1
             ORDER BY r.rolname",
        )
        .bind(&name)
        .fetch_all(&self.pool)
        .await
        .unwrap_or_default();

        let roles: Vec<String> = role_rows
            .into_iter()
            .filter_map(|r| r.try_get::<String, _>("rolname").ok())
            .collect();

        let mut ddl = format!(
            "-- DROP ROLE {};\n\nCREATE ROLE {} WITH\n    {}\n    {}\n    {}\n    {}\n    {}\n    {}\n    {}\n    CONNECTION LIMIT {}",
            name,
            name,
            if is_superuser { "SUPERUSER" } else { "NOSUPERUSER" },
            if create_db { "CREATEDB" } else { "NOCREATEDB" },
            if create_role { "CREATEROLE" } else { "NOCREATEROLE" },
            if inherit { "INHERIT" } else { "NOINHERIT" },
            if can_login { "LOGIN" } else { "NOLOGIN" },
            if replication { "REPLICATION" } else { "NOREPLICATION" },
            if bypass_rls { "BYPASSRLS" } else { "NOBYPASSRLS" },
            conn_limit,
        );
        if let Some(ref vu) = valid_until {
            let trimmed = vu.trim();
            if !trimmed.is_empty() {
                ddl.push_str(&format!("\n    VALID UNTIL '{}'", trimmed.replace('\'', "''")));
            }
        }
        ddl.push(';');

        Ok(RoleDetailInfo {
            oid,
            name,
            description,
            is_superuser,
            inherit,
            create_role,
            create_db,
            can_login,
            replication,
            bypass_rls,
            conn_limit,
            valid_until,
            members,
            roles,
            ddl,
        })
    }

    /// Creates a role via `CREATE ROLE` with `LOGIN`/`NOLOGIN` and an optional
    /// escaped password, returning the generated SQL.
    pub(super) async fn create_role(&self, req: &CreateRoleRequest) -> Result<String, String> {
        let name = req.name.trim();
        if name.is_empty() {
            return Err("Role name cannot be empty".to_string());
        }
        let login_kw = if req.is_user { "LOGIN" } else { "NOLOGIN" };
        let mut sql = format!("CREATE ROLE {} WITH {}", quote_ident(name, '"'), login_kw);
        if let Some(ref pw) = req.password {
            if !pw.is_empty() {
                sql.push_str(&format!(" PASSWORD '{}'", pw.replace('\'', "''")));
            }
        }
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to create role '{}': {}", name, e))?;
        Ok(sql)
    }

    /// Updates a role's attributes via `ALTER ROLE` and syncs its `COMMENT`,
    /// returning both statements. An unset validity date is written as
    /// `VALID UNTIL 'infinity'`.
    pub(super) async fn update_role(&self, req: &UpdateRoleRequest) -> Result<String, String> {
        let name = req.name.trim();
        if name.is_empty() {
            return Err("Role name cannot be empty".to_string());
        }
        let q_name = quote_ident(name, '"');
        let mut clauses = vec![
            if req.is_superuser { "SUPERUSER" } else { "NOSUPERUSER" }.to_string(),
            if req.create_db { "CREATEDB" } else { "NOCREATEDB" }.to_string(),
            if req.create_role { "CREATEROLE" } else { "NOCREATEROLE" }.to_string(),
            if req.inherit { "INHERIT" } else { "NOINHERIT" }.to_string(),
            if req.can_login { "LOGIN" } else { "NOLOGIN" }.to_string(),
            if req.replication { "REPLICATION" } else { "NOREPLICATION" }.to_string(),
            if req.bypass_rls { "BYPASSRLS" } else { "NOBYPASSRLS" }.to_string(),
            format!("CONNECTION LIMIT {}", req.conn_limit),
        ];
        match req.valid_until.as_deref().map(str::trim) {
            Some(trimmed) if !trimmed.is_empty() => {
                clauses.push(format!("VALID UNTIL '{}'", trimmed.replace('\'', "''")));
            }
            _ => {
                clauses.push("VALID UNTIL 'infinity'".to_string());
            }
        }
        if let Some(ref pw) = req.password {
            if !pw.is_empty() {
                clauses.push(format!("PASSWORD '{}'", pw.replace('\'', "''")));
            }
        }

        let alter_sql = format!("ALTER ROLE {} WITH {}", q_name, clauses.join(" "));
        sqlx::query(&alter_sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to update role '{}': {}", name, e))?;

        let mut statements = vec![alter_sql];
        let comment_sql = match req.description.as_deref() {
            Some(desc) if !desc.trim().is_empty() => {
                format!(
                    "COMMENT ON ROLE {} IS '{}'",
                    q_name,
                    desc.replace('\'', "''")
                )
            }
            _ => format!("COMMENT ON ROLE {} IS NULL", q_name),
        };
        sqlx::query(&comment_sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to update comment on role '{}': {}", name, e))?;
        statements.push(comment_sql);

        Ok(statements.join(";\n"))
    }

    /// Drops a role via `DROP ROLE` and returns the generated SQL.
    pub(super) async fn drop_role(&self, role_name: &str) -> Result<String, String> {
        let name = role_name.trim();
        if name.is_empty() {
            return Err("Role name cannot be empty".to_string());
        }
        let sql = format!("DROP ROLE {}", quote_ident(name, '"'));
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed to drop role '{}': {}", name, e))?;
        Ok(sql)
    }

    /// Grants or revokes a member's membership in a role via `GRANT`/`REVOKE`,
    /// returning the generated SQL.
    pub(super) async fn set_role_membership(
        &self,
        role_name: &str,
        member_name: &str,
        grant: bool,
    ) -> Result<String, String> {
        let q_role = quote_ident(role_name, '"');
        let q_member = quote_ident(member_name, '"');
        let sql = if grant {
            format!("GRANT {} TO {}", q_role, q_member)
        } else {
            format!("REVOKE {} FROM {}", q_role, q_member)
        };
        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| {
                format!(
                    "Failed to {} membership of '{}' in '{}': {}",
                    if grant { "grant" } else { "revoke" },
                    member_name,
                    role_name,
                    e
                )
            })?;
        Ok(sql)
    }

    /// Returns the privilege entries for a role on a schema-qualified object,
    /// choosing the privilege set by object type (table, sequence, or function)
    /// and reading grant options from `aclexplode` for each privilege.
    pub(super) async fn get_role_permissions(
        &self,
        role_name: &str,
        schema: &str,
        object_name: &str,
        object_type: &str,
    ) -> Result<Vec<RolePermissionEntry>, String> {
        let qualified = format!(
            "{}.{}",
            quote_ident(schema, '"'),
            quote_ident(object_name, '"')
        );

        let (privileges, is_function, is_sequence): (&[&str], bool, bool) = match object_type {
            "sequence" => (&["USAGE", "SELECT", "UPDATE"], false, true),
            "function" => (&["EXECUTE"], true, false),
            _ => (
                &[
                    "SELECT",
                    "INSERT",
                    "UPDATE",
                    "DELETE",
                    "TRUNCATE",
                    "REFERENCES",
                    "TRIGGER",
                    "MAINTAIN",
                ],
                false,
                false,
            ),
        };

        // Query aclexplode for accurate with_grant (is_grantable) info
        let mut acl_map: HashMap<String, bool> = HashMap::new();
        let acl_query = if is_function {
            "SELECT a.privilege_type, a.is_grantable
             FROM pg_proc p
             JOIN pg_namespace n ON n.oid = p.pronamespace
             CROSS JOIN LATERAL aclexplode(p.proacl) a
             WHERE n.nspname = $1
               AND p.proname = $2
               AND (a.grantee = (SELECT oid FROM pg_roles WHERE rolname = $3) OR a.grantee = 0)"
        } else {
            "SELECT a.privilege_type, a.is_grantable
             FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace
             CROSS JOIN LATERAL aclexplode(c.relacl) a
             WHERE n.nspname = $1
               AND c.relname = $2
               AND (a.grantee = (SELECT oid FROM pg_roles WHERE rolname = $3) OR a.grantee = 0)"
        };

        if let Ok(rows) = sqlx::query(acl_query)
            .bind(schema)
            .bind(object_name)
            .bind(role_name)
            .fetch_all(&self.pool)
            .await
        {
            for r in rows {
                if let Ok(priv_type) = r.try_get::<String, _>("privilege_type") {
                    let is_grantable: bool = r.try_get("is_grantable").unwrap_or(false);
                    let entry = acl_map.entry(priv_type.to_uppercase()).or_insert(false);
                    if is_grantable {
                        *entry = true;
                    }
                }
            }
        }

        let mut entries = Vec::with_capacity(privileges.len());
        for &priv_name in privileges {
            let acl_grantable = acl_map.get(priv_name).copied();
            let granted = if is_function {
                acl_grantable.is_some()
            } else if is_sequence {
                sqlx::query_scalar::<_, bool>("SELECT has_sequence_privilege($1, $2, $3)")
                    .bind(role_name)
                    .bind(&qualified)
                    .bind(priv_name)
                    .fetch_one(&self.pool)
                    .await
                    .unwrap_or_else(|_| acl_grantable.is_some())
            } else {
                // Gracefully handle MAINTAIN on PG < 17 where has_table_privilege returns an error
                sqlx::query_scalar::<_, bool>("SELECT has_table_privilege($1, $2, $3)")
                    .bind(role_name)
                    .bind(&qualified)
                    .bind(priv_name)
                    .fetch_one(&self.pool)
                    .await
                    .unwrap_or_else(|_| acl_grantable.is_some())
            };

            entries.push(RolePermissionEntry {
                privilege: priv_name.to_string(),
                granted,
                with_grant: acl_grantable.unwrap_or(false),
                with_hierarchy: false,
            });
        }

        Ok(entries)
    }

    /// Applies the requested revokes then grants for a role on a schema-qualified
    /// object, adding `WITH GRANT OPTION` where requested, and returns the
    /// generated statements joined by semicolons.
    pub(super) async fn update_role_permissions(
        &self,
        req: &RolePermissionUpdateRequest,
    ) -> Result<String, String> {
        let object_kind = match req.object_type.as_str() {
            "sequence" => "SEQUENCE",
            "function" => "FUNCTION",
            _ => "TABLE",
        };
        let qualified = format!(
            "{}.{}",
            quote_ident(&req.schema, '"'),
            quote_ident(&req.object_name, '"')
        );
        let q_role = quote_ident(&req.role_name, '"');

        let mut statements = Vec::new();
        for priv_name in &req.revokes {
            let p = priv_name.trim().to_uppercase();
            if p.is_empty() {
                continue;
            }
            let sql = format!(
                "REVOKE {} ON {} {} FROM {}",
                p, object_kind, qualified, q_role
            );
            sqlx::query(&sql)
                .execute(&self.pool)
                .await
                .map_err(|e| format!("Failed to revoke {} on {}: {}", p, qualified, e))?;
            statements.push(sql);
        }

        for grant in &req.grants {
            let p = grant.privilege.trim().to_uppercase();
            if p.is_empty() {
                continue;
            }
            let suffix = if grant.with_grant {
                " WITH GRANT OPTION"
            } else {
                ""
            };
            let sql = format!(
                "GRANT {} ON {} {} TO {}{}",
                p, object_kind, qualified, q_role, suffix
            );
            sqlx::query(&sql)
                .execute(&self.pool)
                .await
                .map_err(|e| format!("Failed to grant {} on {}: {}", p, qualified, e))?;
            statements.push(sql);
        }

        Ok(statements.join(";\n"))
    }

}
