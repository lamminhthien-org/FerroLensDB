/**
 * @module components/editors/datagrid/utils
 *
 * Pure formatting, positioning, export, and SQL syntax-highlighting helpers
 * for the data grid.
 */
import React from "react";
import type { QueryColumn } from "../../../types";
import { buildHtmlExport } from "../../../utils/exportData";
import type { CellVal } from "./types";
import { VIEWPORT_MENU_PADDING } from "./types";

/** Calculates a viewport-clamped floating menu position relative to an anchor rectangle. */
export function computeFloatingMenuPosition(
  anchor: { x: number; y: number; anchorRight?: number; anchorTop?: number },
  menuWidth: number,
  menuHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  padding = VIEWPORT_MENU_PADDING
): { left: number; top: number } {
  const maxLeft = Math.max(padding, viewportWidth - menuWidth - padding);
  let left = anchor.x;
  if (left + menuWidth > viewportWidth - padding) {
    left =
      anchor.anchorRight !== undefined
        ? anchor.anchorRight - menuWidth
        : maxLeft;
  }
  left = Math.max(padding, Math.min(left, maxLeft));

  const maxTop = Math.max(padding, viewportHeight - menuHeight - padding);
  let top = anchor.y;
  if (top + menuHeight > viewportHeight - padding) {
    top =
      anchor.anchorTop !== undefined
        ? anchor.anchorTop - menuHeight - 2
        : maxTop;
  }
  top = Math.max(padding, Math.min(top, maxTop));

  return { left, top };
}

/** Maps a SQL column data type string to a compact type badge label and color class. */
export function getTypeBadge(dataType: string): { label: string; color: string } {
  const dt = dataType.toUpperCase();
  if (
    dt.includes("INT") ||
    dt.includes("NUM") ||
    dt.includes("DEC") ||
    dt.includes("FLOAT") ||
    dt.includes("DOUBLE") ||
    dt.includes("REAL") ||
    dt.includes("SERIAL")
  ) {
    return { label: "123", color: "text-sky-400" };
  }
  if (dt.includes("BOOL") || dt.includes("BIT") || dt.includes("BLOB") || dt.includes("BYTEA")) {
    return { label: "01", color: "text-purple-400" };
  }
  return { label: "A-Z", color: "text-emerald-400" };
}

/** Formats a cell value as a properly escaped SQL literal string. */
export function sqlLiteral(val: CellVal): string {
  if (val === null || val === undefined) return "NULL";
  if (typeof val === "number") return String(val);
  if (typeof val === "boolean") return val ? "TRUE" : "FALSE";
  return `'${String(val).replace(/'/g, "''")}'`;
}

/** Formats a cell value for display, rendering null/undefined as `[NULL]`. */
export function formatCellDisplay(val: CellVal): string {
  if (val === null || val === undefined) return "[NULL]";
  return String(val);
}

/** Formats a cell value as a truncated preview string for quick-filter menu labels. */
export function formatFilterPreview(val: CellVal): string {
  if (val === null || val === undefined) return "NULL";
  const s = String(val);
  const truncated = s.length > 20 ? `${s.slice(0, 20)}...` : s;
  return typeof val === "number" || typeof val === "boolean" ? truncated : `'${truncated}'`;
}

/** Triggers a browser file download for the given text content and MIME type. */
export function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Serializes table columns and rows into CSV, JSON, SQL, Markdown, HTML, XML, or TSV text. */
export function formatRowsAs(
  format: "csv" | "json" | "sql" | "markdown" | "html" | "xml" | "txt",
  tableName: string,
  columns: QueryColumn[],
  rows: CellVal[][]
): string {
  const colNames = columns.map((c) => c.name);
  if (format === "csv") {
    const esc = (v: CellVal) => {
      if (v === null || v === undefined) return "";
      const s = String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return [colNames.join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n");
  }
  if (format === "json") {
    const objs = rows.map((r) => {
      const o: Record<string, CellVal> = {};
      colNames.forEach((c, i) => (o[c] = r[i] ?? null));
      return o;
    });
    return JSON.stringify(objs, null, 2);
  }
  if (format === "sql") {
    const colsSql = colNames.map((c) => `"${c}"`).join(", ");
    return rows
      .map(
        (r) =>
          `INSERT INTO "${tableName}" (${colsSql}) VALUES (${r
            .map((v) => sqlLiteral(v ?? null))
            .join(", ")});`
      )
      .join("\n");
  }
  if (format === "markdown") {
    const header = `| ${colNames.join(" | ")} |`;
    const sep = `| ${colNames.map(() => "---").join(" | ")} |`;
    const body = rows.map(
      (r) => `| ${r.map((v) => (v === null ? "NULL" : String(v).replace(/\|/g, "\\|"))).join(" | ")} |`
    );
    return [header, sep, ...body].join("\n");
  }
  if (format === "txt") {
    return [
      colNames.join("\t"),
      ...rows.map((r) => r.map((v) => (v === null ? "NULL" : String(v))).join("\t")),
    ].join("\n");
  }
  const escXml = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  if (format === "xml") {
    const rowXml = rows
      .map(
        (r) =>
          `  <row>\n${colNames
            .map((c, i) => {
              const v = r[i];
              return `    <${c}>${v === null || v === undefined ? "" : escXml(String(v))}</${c}>`;
            })
            .join("\n")}\n  </row>`
      )
      .join("\n");
    return `<?xml version="1.0" encoding="UTF-8"?>\n<${tableName}>\n${rowXml}\n</${tableName}>`;
  }
  // html
  return buildHtmlExport({ title: tableName, columns, rows });
}

const PREVIEW_SQL_KEYWORDS = new Set([
  "UPDATE",
  "SET",
  "WHERE",
  "AND",
  "IS",
  "NULL",
  "INSERT",
  "INTO",
  "VALUES",
  "DELETE",
  "FROM",
  "TRUE",
  "FALSE",
]);

/** Tokenizes a preview SQL statement into syntax-highlighted React nodes. */
export function highlightPreviewSql(sql: string): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const regex =
    /(--[^\n]*|'(?:''|[^'])*'|"(?:""|[^"])*"|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b|[^\sA-Za-z0-9_'"]+|\s+)/g;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = regex.exec(sql)) !== null) {
    const token = match[0];
    if (token.startsWith("--")) {
      tokens.push(
        <span key={idx++} className="text-[#6a9955] italic">
          {token}
        </span>
      );
    } else if (token.startsWith("'")) {
      tokens.push(
        <span key={idx++} className="text-[#ce9178]">
          {token}
        </span>
      );
    } else if (token.startsWith('"')) {
      tokens.push(
        <span key={idx++} className="text-[#9cdcfe]">
          {token}
        </span>
      );
    } else if (/^\d/.test(token)) {
      tokens.push(
        <span key={idx++} className="text-[#b5cea8]">
          {token}
        </span>
      );
    } else if (/^[A-Za-z_]/.test(token) && PREVIEW_SQL_KEYWORDS.has(token.toUpperCase())) {
      tokens.push(
        <span key={idx++} className="text-[#569cd6] font-semibold">
          {token}
        </span>
      );
    } else {
      tokens.push(<span key={idx++}>{token}</span>);
    }
  }
  return tokens;
}
