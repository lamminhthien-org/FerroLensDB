export type ResultDock = "bottom" | "right" | "top" | "left";

export const RESULT_DRAG_MIME = "application/x-ferrolensdb-sql-result";

/** Extracts the base connection ID by stripping any `::database` scope suffix. */
export function getBaseConnId(connectionId: string): string {
  const idx = connectionId.indexOf("::");
  return idx === -1 ? connectionId : connectionId.slice(0, idx);
}

/** Extracts the scoped database name after the `::` delimiter, if present. */
export function getScopedDb(connectionId: string): string | null {
  const idx = connectionId.indexOf("::");
  return idx === -1 ? null : connectionId.slice(idx + 2) || null;
}

/** Performs lightweight SQL formatting by breaking major clauses onto separate lines. */
export function formatSql(input: string): string {
  if (!input.trim()) return input;
  let formatted = input.replace(/\s+/g, " ").trim();
  const majorClauses = [
    "SELECT",
    "FROM",
    "WHERE",
    "INNER JOIN",
    "LEFT JOIN",
    "RIGHT JOIN",
    "FULL OUTER JOIN",
    "CROSS JOIN",
    "JOIN",
    "GROUP BY",
    "HAVING",
    "ORDER BY",
    "LIMIT",
    "OFFSET",
    "UNION ALL",
    "UNION",
    "VALUES",
    "SET",
  ];
  for (const clause of majorClauses) {
    const regex = new RegExp(`\\b${clause}\\b`, "gi");
    formatted = formatted.replace(regex, `\n${clause}`);
  }
  return formatted.replace(/^\n+/, "").trim() + "\n";
}

/** Splits a SQL script into individual trimmed non-empty statements separated by semicolons. */
export function splitStatements(sql: string): string[] {
  return sql
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** Triggers a browser file download for the given text content and MIME type. */
export function downloadBlob(
  content: string,
  filename: string,
  mimeType: string
) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
