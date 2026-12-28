//! MongoDB / DocumentDB schema and collection metadata introspection.

use super::MongoAdapter;
use crate::db::mongo_sql::bson_type_name;
use crate::models::{ColumnInfo, DataTypeInfo, IndexInfo, KeyInfo, SchemaMetadata, TableMetadata};
use futures_util::TryStreamExt;
use mongodb::bson::{doc, Document};
use std::collections::{HashMap, HashSet};

impl MongoAdapter {
    /// Returns the list of common BSON data types exposed to the frontend
    /// (for schema creation UIs).
    fn bson_data_types() -> Vec<DataTypeInfo> {
        vec![
            DataTypeInfo { name: "objectId".to_string(), category: "string".to_string() },
            DataTypeInfo { name: "string".to_string(), category: "string".to_string() },
            DataTypeInfo { name: "int32".to_string(), category: "number".to_string() },
            DataTypeInfo { name: "int64".to_string(), category: "number".to_string() },
            DataTypeInfo { name: "double".to_string(), category: "number".to_string() },
            DataTypeInfo { name: "decimal128".to_string(), category: "number".to_string() },
            DataTypeInfo { name: "bool".to_string(), category: "boolean".to_string() },
            DataTypeInfo { name: "date".to_string(), category: "date".to_string() },
            DataTypeInfo { name: "array".to_string(), category: "other".to_string() },
            DataTypeInfo { name: "object".to_string(), category: "other".to_string() },
            DataTypeInfo { name: "binData".to_string(), category: "binary".to_string() },
        ]
    }

    /// Returns schema metadata (collections, views, indexes) for the given
    /// connection id, treating MongoDB collections as tables and views as views.
    pub(super) async fn get_schema_metadata_impl(&self, connection_id: &str) -> Result<SchemaMetadata, String> {
        let db = self.db();

        let databases = self
            .client
            .list_database_names()
            .await
            .unwrap_or_else(|_| vec![self.database_name.clone()]);

        let mut tables = Vec::new();
        let mut views = Vec::new();
        let mut indexes = Vec::new();

        let mut cursor = db
            .list_collections()
            .await
            .map_err(|e| format!("Failed to list collections: {}", e))?;

        while let Some(spec) = cursor
            .try_next()
            .await
            .map_err(|e| format!("Failed to read collection spec: {}", e))?
        {
            if spec.name.starts_with("system.") {
                continue;
            }
            match spec.collection_type {
                mongodb::results::CollectionType::View => views.push(spec.name.clone()),
                _ => tables.push(spec.name.clone()),
            }
        }
        tables.sort();
        views.sort();

        for coll_name in &tables {
            if let Ok(mut idx_cursor) = db.collection::<Document>(coll_name).list_indexes().await {
                while let Ok(Some(idx)) = idx_cursor.try_next().await {
                    let cols: Vec<String> = idx.keys.keys().cloned().collect();
                    let name = idx
                        .options
                        .as_ref()
                        .and_then(|o| o.name.clone())
                        .unwrap_or_else(|| cols.join("_"));
                    let unique = idx
                        .options
                        .as_ref()
                        .and_then(|o| o.unique)
                        .unwrap_or(name == "_id_");
                    indexes.push(IndexInfo {
                        name,
                        table_name: coll_name.clone(),
                        unique,
                        columns: cols,
                    });
                }
            }
        }

        Ok(SchemaMetadata {
            connection_id: connection_id.to_string(),
            engine: self.engine.clone(),
            database_name: self.database_name.clone(),
            tables,
            views,
            indexes,
            sequences: vec![],
            triggers: vec![],
            data_types: Self::bson_data_types(),
            extensions: vec![],
            schemas: vec![],
            event_triggers: vec![],
            event_trigger_details: vec![],
            publications: vec![],
            subscriptions: vec![],
            subscription_details: vec![],
            tablespaces: vec![],
            foreign_data_wrappers: vec![],
            foreign_servers: vec![],
            settings: vec![],
            roles: vec![],
            database_properties: None,
            databases,
        })
    }

    /// Returns detailed metadata for one collection: sampled fields and types,
    /// indexes, and inferred DDL based on up to 100 sampled documents.
    pub(super) async fn get_table_metadata_impl(&self, table_name: &str) -> Result<TableMetadata, String> {
        let db = self.db();
        let coll = db.collection::<Document>(table_name);

        let mut cursor = coll
            .find(doc! {})
            .limit(100)
            .await
            .map_err(|e| format!("Failed to sample collection '{}': {}", table_name, e))?;

        let mut field_types: HashMap<String, HashSet<String>> = HashMap::new();
        let mut field_counts: HashMap<String, usize> = HashMap::new();
        let mut total_docs = 0usize;

        while let Some(d) = cursor
            .try_next()
            .await
            .map_err(|e| format!("Cursor error: {}", e))?
        {
            total_docs += 1;
            for (k, v) in d.iter() {
                field_types
                    .entry(k.clone())
                    .or_default()
                    .insert(bson_type_name(v).to_string());
                *field_counts.entry(k.clone()).or_insert(0) += 1;
            }
        }

        let mut fields: Vec<String> = field_types.keys().cloned().collect();
        fields.sort_by(|a, b| {
            if a == "_id" {
                std::cmp::Ordering::Less
            } else if b == "_id" {
                std::cmp::Ordering::Greater
            } else {
                a.cmp(b)
            }
        });

        let columns: Vec<ColumnInfo> = fields
            .iter()
            .enumerate()
            .map(|(idx, f)| {
                let mut types: Vec<String> = field_types
                    .get(f)
                    .map(|s| s.iter().cloned().collect())
                    .unwrap_or_default();
                types.sort();
                let count = *field_counts.get(f).unwrap_or(&0);
                ColumnInfo {
                    name: f.clone(),
                    ordinal: (idx + 1) as i64,
                    data_type: types.join(" | "),
                    length: None,
                    not_null: f == "_id" || (total_docs > 0 && count == total_docs),
                    auto_increment: f == "_id",
                    default_value: None,
                    is_primary_key: f == "_id",
                    is_foreign_key: false,
                    description: None,
                }
            })
            .collect();

        let mut indexes = Vec::new();
        if let Ok(mut idx_cursor) = coll.list_indexes().await {
            while let Ok(Some(idx)) = idx_cursor.try_next().await {
                let cols: Vec<String> = idx.keys.keys().cloned().collect();
                let name = idx
                    .options
                    .as_ref()
                    .and_then(|o| o.name.clone())
                    .unwrap_or_else(|| cols.join("_"));
                let unique = idx
                    .options
                    .as_ref()
                    .and_then(|o| o.unique)
                    .unwrap_or(name == "_id_");
                indexes.push(IndexInfo {
                    name,
                    table_name: table_name.to_string(),
                    unique,
                    columns: cols,
                });
            }
        }

        let ddl_lines: Vec<String> = columns
            .iter()
            .map(|c| format!("  {}: {}", c.name, c.data_type))
            .collect();
        let ddl = format!(
            "// Inferred MongoDB Collection Schema ({} sampled docs)\ndb.createCollection(\"{}\");\n/* Fields:\n{}\n*/",
            total_docs,
            table_name,
            ddl_lines.join(",\n")
        );

        Ok(TableMetadata {
            name: table_name.to_string(),
            schema: Some(self.database_name.clone()),
            table_type: "COLLECTION".to_string(),
            description: None,
            columns,
            keys: vec![KeyInfo {
                name: "_id_".to_string(),
                key_type: "PRIMARY".to_string(),
                columns: vec!["_id".to_string()],
            }],
            foreign_keys: vec![],
            indexes,
            references: vec![],
            triggers: vec![],
            ddl,
        })
    }
}
