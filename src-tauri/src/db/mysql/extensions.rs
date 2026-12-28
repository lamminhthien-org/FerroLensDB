//! MySQL / MariaDB plugin / extension management.

use super::MysqlAdapter;
use crate::db::quote_ident;
use crate::models::ExtensionInfo;
use sqlx::Row;

impl MysqlAdapter {
    pub(super) async fn list_extensions_impl(&self) -> Result<Vec<ExtensionInfo>, String> {
        let mut results = Vec::new();

        // MySQL Plugins
        if let Ok(rows) = sqlx::query(
            "SELECT PLUGIN_NAME, PLUGIN_VERSION, PLUGIN_STATUS, PLUGIN_TYPE, PLUGIN_LIBRARY, PLUGIN_LICENSE, PLUGIN_DESCRIPTION
             FROM INFORMATION_SCHEMA.PLUGINS
             ORDER BY PLUGIN_NAME",
        )
        .fetch_all(&self.pool)
        .await
        {
            for r in rows {
                let status: Option<String> = r.try_get("PLUGIN_STATUS").ok();
                let installed = status
                    .as_deref()
                    .map(|s| s.eq_ignore_ascii_case("ACTIVE"))
                    .unwrap_or(false);
                results.push(ExtensionInfo {
                    name: r.try_get("PLUGIN_NAME").unwrap_or_default(),
                    installed,
                    installed_version: r.try_get("PLUGIN_VERSION").ok(),
                    default_version: None,
                    schema: None,
                    status,
                    extension_type: Some(
                        r.try_get::<String, _>("PLUGIN_TYPE")
                            .unwrap_or_else(|_| "PLUGIN".to_string()),
                    ),
                    library: r.try_get("PLUGIN_LIBRARY").ok(),
                    license: r.try_get("PLUGIN_LICENSE").ok(),
                    description: r.try_get("PLUGIN_DESCRIPTION").ok(),
                    relocatable: None,
                });
            }
        }

        // MySQL Components (MySQL 8+)
        if let Ok(rows) = sqlx::query("SELECT component_urn FROM mysql.component ORDER BY component_urn")
            .fetch_all(&self.pool)
            .await
        {
            for r in rows {
                let urn: String = r.try_get("component_urn").unwrap_or_default();
                results.push(ExtensionInfo {
                    name: urn,
                    installed: true,
                    installed_version: None,
                    default_version: None,
                    schema: None,
                    status: Some("ACTIVE".to_string()),
                    extension_type: Some("COMPONENT".to_string()),
                    library: None,
                    license: None,
                    description: Some("MySQL Server Component".to_string()),
                    relocatable: None,
                });
            }
        }

        Ok(results)
    }

    /// Installs a MySQL plugin or server component by name or library SONAME.

    pub(super) async fn install_extension_impl(&self, name: &str, schema: Option<&str>) -> Result<String, String> {
        let sql = if name.starts_with("file://") {
            format!("INSTALL COMPONENT '{}'", name.replace('\'', "''"))
        } else if let Some(lib) = schema.map(str::trim).filter(|s| !s.is_empty()) {
            format!(
                "INSTALL PLUGIN {} SONAME '{}'",
                quote_ident(name, '`'),
                lib.replace('\'', "''")
            )
        } else {
            format!(
                "INSTALL COMPONENT 'file://component_{}'",
                name.replace('\'', "''")
            )
        };

        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed installing MySQL plugin/component '{}': {}", name, e))?;
        Ok(sql)
    }

    /// Unsupported on MySQL; returns an error explaining that updates require server package upgrades.

    pub(super) async fn drop_extension_impl(&self, name: &str) -> Result<String, String> {
        let sql = if name.starts_with("file://") {
            format!("UNINSTALL COMPONENT '{}'", name.replace('\'', "''"))
        } else {
            format!("UNINSTALL PLUGIN {}", quote_ident(name, '`'))
        };

        sqlx::query(&sql)
            .execute(&self.pool)
            .await
            .map_err(|e| format!("Failed uninstalling MySQL plugin/component '{}': {}", name, e))?;
        Ok(sql)
    }

}
