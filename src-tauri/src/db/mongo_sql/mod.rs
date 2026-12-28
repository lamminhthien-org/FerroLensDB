//! SQL-to-MongoDB translator and execution engine.
//!
//! Split into focused submodules:
//! - [`convert`]: BSON/JSON conversion and `QueryResult` formatting
//! - [`filter`]: SQL expression, `WHERE`/`ORDER BY`, alias, and aggregation translation
//! - [`executor`]: SQL script dispatch and raw JSON command execution
//! - [`exec_meta`]: `SHOW DATABASES`, `SHOW TABLES`/`COLLECTIONS`, and `DESCRIBE`
//! - [`exec_query`]: `SELECT` query execution via aggregation pipelines
//! - [`exec_dml`]: `INSERT`, `UPDATE`, and `DELETE` execution

mod convert;
mod exec_dml;
mod exec_meta;
mod exec_query;
mod executor;
mod filter;

pub use convert::{bson_to_json, bson_type_name, documents_to_query_result, json_to_bson};
pub use executor::execute_sql_script;
pub use filter::{expr_to_mongo_filter, parse_order_by_clause, parse_where_clause};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn translates_sql_where_clauses_to_mongo_filters() {
        let f1 = parse_where_clause("status = 'active' AND age >= 21").unwrap();
        assert_eq!(
            f1,
            doc! { "$and": [ { "status": "active" }, { "age": { "$gte": 21 } } ] }
        );

        let f2 = parse_where_clause("city IN ('Hanoi', 'Saigon')").unwrap();
        assert_eq!(f2, doc! { "city": { "$in": ["Hanoi", "Saigon"] } });

        let f3 = parse_where_clause("email ILIKE '%@gmail.com'").unwrap();
        assert_eq!(
            f3,
            doc! { "email": { "$regex": "^.*@gmail\\.com$", "$options": "i" } }
        );

        let f4 = parse_where_clause("price BETWEEN 10 AND 50").unwrap();
        assert_eq!(f4, doc! { "price": { "$gte": 10, "$lte": 50 } });

        let f5 = parse_where_clause("deleted_at IS NULL").unwrap();
        assert_eq!(f5, doc! { "deleted_at": Bson::Null });
    }

    #[test]
    fn parses_json_where_filter_and_order_by() {
        let f = parse_where_clause(r#"{"tier": "gold"}"#).unwrap();
        assert_eq!(f, doc! { "tier": "gold" });

        let s = parse_order_by_clause("created_at DESC, name ASC").unwrap();
        assert_eq!(s, doc! { "created_at": -1, "name": 1 });
    }
}
