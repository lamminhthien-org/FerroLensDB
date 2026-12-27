#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/// Thin executable entry point — launches the app via the library crate's `run()`.
fn main() {
    ferrolensdb_lib::run()
}
