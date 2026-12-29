/**
 * @module api/tauri
 *
 * Typed IPC wrapper around Tauri's `invoke` bridge.
 * Every method maps 1-to-1 to a `#[tauri::command]` handler registered in
 * `src-tauri/src/commands/mod.rs` and `src-tauri/src/lib.rs`.
 *
 * @example
 * ```ts
 * import { api } from "../api/tauri";
 *
 * const connections = await api.listConnections();
 * const schema = await api.connectDb(connections[0].id);
 * const result = await api.executeSql(connections[0].id, "SELECT 1;");
 * ```
 */
import { invoke } from "@tauri-apps/api/core";
import type {
  CellEdit,
  ConnectionConfig,
  CreateEventTriggerRequest,
  CreateFunctionRequest,
  CreatePublicationRequest,
  CreateRoleRequest,
  CreateSubscriptionRequest,
  CreateTablespaceRequest,
  CreateTriggerRequest,
  CreateViewRequest,
  DatabaseMonitoringSnapshot,
  DistinctValueCount,
  DriverInfo,
  ExtensionInfo,
  QueryHistoryEntry,
  QueryResult,
  RoleDetailInfo,
  RolePermissionEntry,
  RolePermissionUpdateRequest,
  SchemaMetadata,
  ScriptBookmark,
  SearchHit,
  TableMetadata,
  TransactionMode,
  UpdateRoleRequest,
  UpdateSubscriptionRequest,
} from "../types";

export const api = {
  // Connections
  /** Lists all saved database connection configurations. */
  listConnections: () => invoke<ConnectionConfig[]>("list_connections"),
  /** Creates or updates a saved connection configuration. */
  saveConnection: (config: ConnectionConfig) =>
    invoke<ConnectionConfig>("save_connection", { config }),
  /** Deletes a saved connection configuration by ID. */
  deleteConnection: (connectionId: string) =>
    invoke<void>("delete_connection", { connectionId }),
  /** Tests connectivity for a connection configuration without persisting it. */
  testConnection: (config: ConnectionConfig) =>
    invoke<string>("test_connection", { config }),
  /** Opens a connection to the database and returns its schema metadata. */
  connectDb: (connectionId: string) =>
    invoke<SchemaMetadata>("connect_db", { connectionId }),
  /** Closes an active database connection. */
  disconnectDb: (connectionId: string) =>
    invoke<void>("disconnect_db", { connectionId }),
  /** Switches an active connection to another database and returns its schema metadata. */
  switchDatabase: (connectionId: string, database: string) =>
    invoke<SchemaMetadata>("switch_database", { connectionId, database }),

  // Metadata
  /** Fetches schema metadata for an active connection. */
  getSchemaMetadata: (connectionId: string) =>
    invoke<SchemaMetadata>("get_schema_metadata", { connectionId }),
  /** Fetches detailed metadata (columns, keys, indexes, triggers, DDL) for a table. */
  getTableMetadata: (connectionId: string, tableName: string) =>
    invoke<TableMetadata>("get_table_metadata", { connectionId, tableName }),

  // Data & Queries
  /** Queries paginated rows from a table with optional filter and sort clauses. */
  queryTableData: (params: {
    connectionId: string;
    tableName: string;
    whereClause?: string;
    orderBy?: string;
    limit: number;
    offset: number;
  }) => invoke<QueryResult>("query_table_data", params),
  /** Returns distinct values and their occurrence counts for a table column. */
  getDistinctValues: (
    connectionId: string,
    tableName: string,
    columnName: string
  ) =>
    invoke<DistinctValueCount[]>("get_distinct_values", {
      connectionId,
      tableName,
      columnName,
    }),
  /** Executes a SQL statement or script against a connection and optional schema. */
  executeSql: (connectionId: string, sql: string, schema?: string) =>
    invoke<QueryResult>(
      "execute_sql",
      schema ? { connectionId, sql, schema } : { connectionId, sql }
    ),
  /** Applies staged cell edits, row inserts, and row deletes to a table. */
  applyTableEdits: (
    connectionId: string,
    tableName: string,
    edits: CellEdit[],
    inserts: Record<string, string | number | boolean | null>[],
    deletes: Record<string, string | number | boolean | null>[]
  ) =>
    invoke<string[]>("apply_table_edits", {
      connectionId,
      tableName,
      edits,
      inserts,
      deletes,
    }),

  // Transactions & History
  /** Sets the transaction mode (`auto`, `manual`, or `smart`) for a connection. */
  setTransactionMode: (connectionId: string, mode: TransactionMode) =>
    invoke<void>("set_transaction_mode", { connectionId, mode }),
  /** Commits the active transaction on a connection. */
  commitTransaction: (connectionId: string) =>
    invoke<void>("commit_transaction", { connectionId }),
  /** Rolls back the active transaction on a connection. */
  rollbackTransaction: (connectionId: string) =>
    invoke<void>("rollback_transaction", { connectionId }),
  /** Retrieves query execution history, optionally filtered by connection or search term. */
  getQueryHistory: (connectionId?: string, search?: string) =>
    invoke<QueryHistoryEntry[]>("get_query_history", { connectionId, search }),

  // Extensions (PostgreSQL & MySQL)
  /** Lists available and installed database extensions for a connection. */
  listExtensions: (connectionId: string) =>
    invoke<ExtensionInfo[]>("list_extensions", { connectionId }),
  /** Installs a database extension, optionally into a specific schema. */
  installExtension: (connectionId: string, name: string, schema?: string) =>
    invoke<string>("install_extension", { connectionId, name, schema }),
  /** Updates an installed database extension to the latest available version. */
  updateExtension: (connectionId: string, name: string) =>
    invoke<string>("update_extension", { connectionId, name }),
  /** Drops an installed database extension. */
  dropExtension: (connectionId: string, name: string) =>
    invoke<string>("drop_extension", { connectionId, name }),

  // Built-in Native Rust Drivers
  /** Lists all built-in native Rust database drivers. */
  listDrivers: () => invoke<DriverInfo[]>("list_drivers"),

  // Search
  /** Searches database metadata or row contents across one or more connections. */
  searchDatabase: (params: {
    connectionIds: string[];
    query: string;
    mode: "metadata" | "fulltext";
    maxRows: number;
    caseSensitive: boolean;
  }) => invoke<SearchHit[]>("search_database", params),

  // PostgreSQL Roles
  /** Fetches detailed attributes, memberships, and DDL for a PostgreSQL role. */
  getRoleDetails: (connectionId: string, roleName: string) =>
    invoke<RoleDetailInfo>("get_role_details", { connectionId, roleName }),
  /** Creates a new PostgreSQL role or login user. */
  createRole: (connectionId: string, req: CreateRoleRequest) =>
    invoke<string>("create_role", { connectionId, req }),
  /** Updates attributes or password for an existing PostgreSQL role. */
  updateRole: (connectionId: string, req: UpdateRoleRequest) =>
    invoke<string>("update_role", { connectionId, req }),
  /** Drops a PostgreSQL role by name. */
  dropRole: (connectionId: string, roleName: string) =>
    invoke<string>("drop_role", { connectionId, roleName }),
  /** Grants or revokes membership of `memberName` in `roleName`. */
  setRoleMembership: (
    connectionId: string,
    roleName: string,
    memberName: string,
    grant: boolean
  ) =>
    invoke<string>("set_role_membership", {
      connectionId,
      roleName,
      memberName,
      grant,
    }),
  /** Fetches effective object permissions for a PostgreSQL role. */
  getRolePermissions: (
    connectionId: string,
    roleName: string,
    schema: string,
    objectName: string,
    objectType: string
  ) =>
    invoke<RolePermissionEntry[]>("get_role_permissions", {
      connectionId,
      roleName,
      schema,
      objectName,
      objectType,
    }),
  /** Applies privilege grants and revokes for a PostgreSQL role on a database object. */
  updateRolePermissions: (
    connectionId: string,
    req: RolePermissionUpdateRequest
  ) => invoke<string>("update_role_permissions", { connectionId, req }),

  // PostgreSQL Tablespaces
  /** Creates a new PostgreSQL tablespace. */
  createTablespace: (connectionId: string, req: CreateTablespaceRequest) =>
    invoke<string>("create_tablespace", { connectionId, req }),
  /** Drops a PostgreSQL tablespace by name. */
  dropTablespace: (connectionId: string, name: string) =>
    invoke<string>("drop_tablespace", { connectionId, name }),

  // PostgreSQL Event Triggers
  /** Creates a new PostgreSQL event trigger. */
  createEventTrigger: (connectionId: string, req: CreateEventTriggerRequest) =>
    invoke<string>("create_event_trigger", { connectionId, req }),
  /** Drops a PostgreSQL event trigger by name. */
  dropEventTrigger: (connectionId: string, name: string) =>
    invoke<string>("drop_event_trigger", { connectionId, name }),

  // Stored Functions & Table Triggers
  /** Creates or replaces a stored function. */
  createFunction: (connectionId: string, req: CreateFunctionRequest) =>
    invoke<string>("create_function", { connectionId, req }),
  /** Drops a stored function, optionally cascading dependent objects. */
  dropFunction: (
    connectionId: string,
    name: string,
    schema?: string | null,
    cascade?: boolean
  ) =>
    invoke<string>("drop_function", {
      connectionId,
      schema: schema ?? null,
      name,
      cascade: cascade ?? false,
    }),
  /** Creates a table trigger. */
  createTrigger: (connectionId: string, req: CreateTriggerRequest) =>
    invoke<string>("create_trigger", { connectionId, req }),
  /** Drops a table trigger, optionally cascading dependent objects. */
  dropTrigger: (
    connectionId: string,
    tableName: string,
    name: string,
    schema?: string | null,
    cascade?: boolean
  ) =>
    invoke<string>("drop_trigger", {
      connectionId,
      schema: schema ?? null,
      tableName,
      name,
      cascade: cascade ?? false,
    }),

  // Views
  /** Creates or replaces a database view. */
  createView: (connectionId: string, req: CreateViewRequest) =>
    invoke<string>("create_view", { connectionId, req }),
  /** Retrieves the SQL definition of a database view. */
  getViewDefinition: (
    connectionId: string,
    name: string,
    schema?: string | null
  ) =>
    invoke<string>("get_view_definition", {
      connectionId,
      schema: schema ?? null,
      name,
    }),
  /** Drops a database view, optionally cascading dependent objects. */
  dropView: (
    connectionId: string,
    name: string,
    schema?: string | null,
    cascade?: boolean
  ) =>
    invoke<string>("drop_view", {
      connectionId,
      schema: schema ?? null,
      name,
      cascade: cascade ?? false,
    }),

  // PostgreSQL Publications & Subscriptions
  /** Creates a new PostgreSQL logical replication publication. */
  createPublication: (connectionId: string, req: CreatePublicationRequest) =>
    invoke<string>("create_publication", { connectionId, req }),
  /** Drops a PostgreSQL publication, optionally cascading dependent objects. */
  dropPublication: (connectionId: string, name: string, cascade?: boolean) =>
    invoke<string>("drop_publication", {
      connectionId,
      name,
      cascade: cascade ?? false,
    }),
  /** Retrieves the reconstructed DDL for a PostgreSQL publication. */
  getPublicationDdl: (connectionId: string, name: string) =>
    invoke<string>("get_publication_ddl", { connectionId, name }),
  /** Creates a new PostgreSQL logical replication subscription. */
  createSubscription: (connectionId: string, req: CreateSubscriptionRequest) =>
    invoke<string>("create_subscription", { connectionId, req }),
  /** Updates configuration for an existing PostgreSQL subscription. */
  updateSubscription: (connectionId: string, req: UpdateSubscriptionRequest) =>
    invoke<string>("update_subscription", { connectionId, req }),
  /** Drops a PostgreSQL subscription, optionally cascading dependent objects. */
  dropSubscription: (connectionId: string, name: string, cascade?: boolean) =>
    invoke<string>("drop_subscription", {
      connectionId,
      name,
      cascade: cascade ?? false,
    }),
  /** Enables or disables a PostgreSQL subscription. */
  setSubscriptionEnabled: (
    connectionId: string,
    name: string,
    enabled: boolean
  ) =>
    invoke<string>("set_subscription_enabled", {
      connectionId,
      name,
      enabled,
    }),
  /** Retrieves the reconstructed DDL for a PostgreSQL subscription. */
  getSubscriptionDdl: (connectionId: string, name: string) =>
    invoke<string>("get_subscription_ddl", { connectionId, name }),

  // SQL Script Files & Bookmarks
  /** Writes a SQL script to a temporary file managed by the app and returns its path. */
  saveTmpScriptFile: (fileName: string, content: string) =>
    invoke<string>("save_tmp_script_file", { fileName, content }),
  /** Writes SQL script content to the specified filesystem path. */
  writeScriptFile: (path: string, content: string) =>
    invoke<string>("write_script_file", { path, content }),
  /** Reads SQL script content from the specified filesystem path. */
  readScriptFile: (path: string) =>
    invoke<string>("read_script_file", { path }),
  /** Lists all saved SQL script bookmarks. */
  listScriptBookmarks: () =>
    invoke<ScriptBookmark[]>("list_script_bookmarks"),
  /** Creates or updates a SQL script bookmark. */
  saveScriptBookmark: (bookmark: ScriptBookmark) =>
    invoke<ScriptBookmark>("save_script_bookmark", { bookmark }),
  /** Deletes a SQL script bookmark by ID. */
  deleteScriptBookmark: (bookmarkId: string) =>
    invoke<void>("delete_script_bookmark", { bookmarkId }),
  /** Reveals a file or directory in the OS file manager. */
  revealInFileManager: (path: string) =>
    invoke<void>("reveal_in_file_manager", { path }),

  // Live Database Monitoring
  /** Fetches a point-in-time monitoring snapshot for an active connection. */
  getMonitoringSnapshot: (connectionId: string) =>
    invoke<DatabaseMonitoringSnapshot>("get_monitoring_snapshot", {
      connectionId,
    }),
  /** Cancels or terminates an active session/query by PID/ID. */
  cancelSessionQuery: (
    connectionId: string,
    pid: string,
    terminate?: boolean
  ) =>
    invoke<string>("cancel_session_query", {
      connectionId,
      pid,
      terminate: terminate ?? false,
    }),
};
