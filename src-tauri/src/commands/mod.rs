//! Tauri IPC command handlers exposed to the frontend (`src/api/tauri.ts`).
//!
//! Commands delegate database operations to the active [`crate::db::DatabaseAdapter`]
//! stored inside [`crate::db::AppState`] and persist configuration/history via [`crate::storage`].

mod connections;
mod ddl;
mod extensions;
mod monitoring;
mod query;
mod roles;
mod scripts;

pub use connections::*;
pub use ddl::*;
pub use extensions::*;
pub use monitoring::*;
pub use query::*;
pub use roles::*;
pub use scripts::*;
