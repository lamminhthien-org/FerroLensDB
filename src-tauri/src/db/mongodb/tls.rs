//! AWS DocumentDB TLS CA bundle embedding and on-disk caching.

use std::path::PathBuf;
use std::sync::OnceLock;

/// Official AWS RDS / Amazon DocumentDB global CA bundle embedded at compile time.
pub const AWS_DOCDB_GLOBAL_CA_PEM: &str =
    include_str!("../../../certs/aws-docdb-global-bundle.pem");

static CACHED_CA_PATH: OnceLock<Result<PathBuf, String>> = OnceLock::new();

/// Materializes the built-in AWS DocumentDB CA bundle to a cached file on disk
/// so the `mongodb` driver's `TlsOptions::ca_file_path` can load it directly.
pub fn ensure_aws_docdb_ca_file() -> Result<PathBuf, String> {
    CACHED_CA_PATH
        .get_or_init(|| {
            let base_dir = dirs::data_local_dir()
                .or_else(dirs::cache_dir)
                .unwrap_or_else(std::env::temp_dir)
                .join("ferrolensdb")
                .join("certs");
            std::fs::create_dir_all(&base_dir)
                .map_err(|e| format!("Failed to create cert cache dir: {}", e))?;
            let path = base_dir.join("aws-docdb-global-bundle.pem");
            let needs_write = match std::fs::metadata(&path) {
                Ok(meta) => meta.len() as usize != AWS_DOCDB_GLOBAL_CA_PEM.len(),
                Err(_) => true,
            };
            if needs_write {
                std::fs::write(&path, AWS_DOCDB_GLOBAL_CA_PEM)
                    .map_err(|e| format!("Failed to write AWS DocumentDB CA bundle: {}", e))?;
            }
            Ok(path)
        })
        .clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_aws_docdb_ca_file_is_valid_pem_and_materializes() {
        assert!(AWS_DOCDB_GLOBAL_CA_PEM.contains("BEGIN CERTIFICATE"));
        let path = ensure_aws_docdb_ca_file().expect("should materialize AWS DocDB CA bundle");
        assert!(path.exists());
        let content = std::fs::read_to_string(&path).expect("should read CA bundle");
        assert!(content.contains("BEGIN CERTIFICATE"));
    }
}
