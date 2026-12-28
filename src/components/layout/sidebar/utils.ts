/**
 * @module components/layout/sidebar/utils
 *
 * Visual badge and color helpers for the Database Navigator sidebar.
 */
import type { ColumnInfo } from "../../../types";

/** Returns a compact type badge label and color class for a table column. */
export function getColumnBadge(col: ColumnInfo): { label: string; color: string } {
  const dt = col.dataType.toLowerCase();
  if (
    dt.includes("int") ||
    dt.includes("num") ||
    dt.includes("dec") ||
    dt.includes("real") ||
    dt.includes("float") ||
    dt.includes("double") ||
    dt.includes("serial")
  ) {
    return { label: "123", color: "text-sky-400 bg-sky-500/15" };
  }
  return { label: "A-Z", color: "text-emerald-400 bg-emerald-500/15" };
}

/** Returns the Tailwind text color class associated with a database engine. */
export function getEngineColor(engine: string) {
  switch (engine) {
    case "postgres":
      return "text-sky-400";
    case "mysql":
      return "text-amber-400";
    case "sqlite":
      return "text-emerald-400";
    case "redshift":
      return "text-rose-400";
    case "mongodb":
      return "text-green-400";
    case "documentdb":
      return "text-purple-400";
    default:
      return "text-[#969696]";
  }
}
