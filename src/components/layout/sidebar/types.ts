/**
 * @module components/layout/sidebar/types
 *
 * Shared TypeScript types for the Database Navigator sidebar and its context menu.
 */
import type { ConnectionConfig, ScriptBookmark } from "../../../types";

export type ActiveSubmenu = "create" | "move" | "sql" | null;

export type ContextMenuState =
  | { kind: "empty"; x: number; y: number }
  | { kind: "folder"; folderName: string; x: number; y: number }
  | { kind: "connection"; conn: ConnectionConfig; x: number; y: number }
  | {
      kind: "database";
      conn: ConnectionConfig;
      dbName: string;
      dbConnId: string;
      x: number;
      y: number;
    }
  | { kind: "extensions"; conn: ConnectionConfig; x: number; y: number }
  | { kind: "roles"; conn: ConnectionConfig; x: number; y: number }
  | { kind: "tablespaces"; conn: ConnectionConfig; x: number; y: number }
  | { kind: "eventTriggers"; conn: ConnectionConfig; x: number; y: number }
  | { kind: "eventTrigger"; conn: ConnectionConfig; triggerName: string; x: number; y: number }
  | { kind: "functions"; conn: ConnectionConfig; schemaName?: string; x: number; y: number }
  | { kind: "function"; conn: ConnectionConfig; schemaName?: string; fnName: string; x: number; y: number }
  | { kind: "triggers"; conn: ConnectionConfig; tableName?: string; schemaName?: string; x: number; y: number }
  | { kind: "trigger"; conn: ConnectionConfig; tableName: string; triggerName: string; schemaName?: string; x: number; y: number }
  | { kind: "views"; conn: ConnectionConfig; schemaName?: string; x: number; y: number }
  | { kind: "view"; conn: ConnectionConfig; schemaName?: string; viewName: string; x: number; y: number }
  | { kind: "publications"; conn: ConnectionConfig; x: number; y: number }
  | { kind: "publication"; conn: ConnectionConfig; pubName: string; x: number; y: number }
  | { kind: "subscriptions"; conn: ConnectionConfig; x: number; y: number }
  | { kind: "subscription"; conn: ConnectionConfig; subName: string; x: number; y: number }
  | { kind: "scripts"; conn: ConnectionConfig; x: number; y: number }
  | { kind: "scriptBookmark"; bookmark: ScriptBookmark; x: number; y: number };
