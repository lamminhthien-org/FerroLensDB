import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from "@tanstack/react-table";
import {
  AlignLeft,
  ArrowDown,
  ArrowUp,
  Filter,
  Grid,
  KeyRound,
  Link2,
  Loader2,
  TableProperties,
  X,
} from "lucide-react";
import { api } from "../../api/tauri";
import { useAppStore } from "../../store/useAppStore";
import type {
  CellEdit,
  DistinctValueCount,
  QueryColumn,
  QueryResult,
} from "../../types";
import { ExcelExportModal } from "../modals/ExcelExportModal";
import { ChartPivotModal } from "../modals/ChartPivotModal";

import {
  DataGridCellContextMenu,
  type ContextMenuState,
  type ContextSubmenu,
} from "./datagrid/DataGridCellContextMenu";
import { DataGridColumnMenu, type HeaderMenuState } from "./datagrid/DataGridColumnMenu";
import { DataGridFilterBar } from "./datagrid/DataGridFilterBar";
import { DataGridFooterToolbar } from "./datagrid/DataGridFooterToolbar";
import { DataGridValuePanel } from "./datagrid/DataGridValuePanel";
import { EditableCellInput } from "./datagrid/EditableCellInput";
import { FilterByValueModal } from "./datagrid/FilterByValueModal";
import { PreviewChangesModal } from "./datagrid/PreviewChangesModal";
import type { CellVal, DataGridTabProps, ViewMode } from "./datagrid/types";
import {
  CONTEXT_MENU_FALLBACK_HEIGHT,
  CONTEXT_MENU_FALLBACK_WIDTH,
  CONTEXT_SUBMENU_MAX_WIDTH,
  HEADER_MENU_FALLBACK_HEIGHT,
  HEADER_MENU_FALLBACK_WIDTH,
  VIEWPORT_MENU_PADDING,
} from "./datagrid/types";
import {
  computeFloatingMenuPosition,
  formatCellDisplay,
  getTypeBadge,
  sqlLiteral,
} from "./datagrid/utils";
/** Interactive table data viewer and editor supporting filtering, sorting, pagination, inline edits, and exports. */
export const DataGridTab: React.FC<DataGridTabProps> = ({
  connectionId,
  tableName,
  metadata,
}) => {
  const openSqlTab = useAppStore((s) => s.openSqlTab);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Filter & Sort & Batch size
  const [showFilterPanel, setShowFilterPanel] = useState(true);
  const [showSql, setShowSql] = useState(false);
  const [whereInput, setWhereInput] = useState("");
  const [appliedWhere, setAppliedWhere] = useState("");
  const [showAutocomplete, setShowAutocomplete] = useState(false);
  const [autocompleteHoverIdx, setAutocompleteHoverIdx] = useState(0);
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"ASC" | "DESC">("ASC");
  const [pageSize, setPageSize] = useState(50);

  // View & Selection
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [selectedCell, setSelectedCell] = useState<{ rowIndex: number; colIndex: number } | null>(
    null
  );
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [selectionAnchorRow, setSelectionAnchorRow] = useState<number | null>(null);
  const [editingCell, setEditingCell] = useState<{ rowIndex: number; colIndex: number } | null>(
    null
  );

  // Pending edits
  const [editedCells, setEditedCells] = useState<Record<string, CellVal>>({});
  const [insertedRows, setInsertedRows] = useState<Record<string, CellVal>[]>([]);
  const [deletedRowIndices, setDeletedRowIndices] = useState<Set<number>>(new Set());

  // Right Value Panel
  const [valuePanelOpen, setValuePanelOpen] = useState(false);
  const [valueFormat, setValueFormat] = useState<"text" | "json">("text");

  // Menus & Modals
  const [headerMenu, setHeaderMenu] = useState<HeaderMenuState | null>(null);
  const headerMenuRef = useRef<HTMLDivElement | null>(null);
  const [headerMenuPos, setHeaderMenuPos] = useState<{ left: number; top: number } | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const [contextMenuPos, setContextMenuPos] = useState<{
    left: number;
    top: number;
    submenuLeft: boolean;
    submenuUp: boolean;
  } | null>(null);
  const [activeSubmenu, setActiveSubmenu] = useState<ContextSubmenu>(null);
  const [clipboardFilterText, setClipboardFilterText] = useState<string | null>(null);
  const [filterModalCol, setFilterModalCol] = useState<string | null>(null);
  const [distinctValues, setDistinctValues] = useState<DistinctValueCount[]>([]);
  const [distinctLoading, setDistinctLoading] = useState(false);
  const [distinctSearch, setDistinctSearch] = useState("");
  const [selectedDistinct, setSelectedDistinct] = useState<Set<string>>(new Set());
  const [filterReadFromServer, setFilterReadFromServer] = useState(true);
  const [filterShowRowCount, setFilterShowRowCount] = useState(true);
  const [filterShowDistinctCount, setFilterShowDistinctCount] = useState(true);

  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [useFullyQualifiedNames, setUseFullyQualifiedNames] = useState(false);
  const [showConfirmBeforeSave, setShowConfirmBeforeSave] = useState(false);
  const [saving, setSaving] = useState(false);

  // Bottom dropdowns
  const [refreshMenuOpen, setRefreshMenuOpen] = useState(false);
  const [autoRefreshSec, setAutoRefreshSec] = useState<number | null>(null);
  const [saveMenuOpen, setSaveMenuOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [excelModalOpen, setExcelModalOpen] = useState(false);
  const [chartModalOpen, setChartModalOpen] = useState(false);

  const whereInputRef = useRef<HTMLInputElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const loadingMoreRef = useRef(false);
  const loadedCountRef = useRef(0);
  const hasMoreRef = useRef(false);

  /** Fetches the initial page of table rows using the active filter, sort, and batch size settings. */
  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    loadingMoreRef.current = false;
    setLoadingMore(false);
    try {
      const orderBy = sortCol ? `"${sortCol}" ${sortDir}` : undefined;
      const res = await api.queryTableData({
        connectionId,
        tableName,
        whereClause: appliedWhere.trim() || undefined,
        orderBy,
        limit: pageSize,
        offset: 0,
      });
      loadedCountRef.current = res.rows.length;
      hasMoreRef.current = Boolean(res.hasMore);
      setResult(res);
      setTotalCount(res.totalCount ?? null);
      setSelectedRows(new Set());
      setSelectionAnchorRow(null);
      setSelectedCell(null);
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = 0;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [connectionId, tableName, appliedWhere, sortCol, sortDir, pageSize]);

  /** Loads and appends the next page of table rows when more records are available. */
  const loadMore = useCallback(async () => {
    if (loading || loadingMoreRef.current || !hasMoreRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const orderBy = sortCol ? `"${sortCol}" ${sortDir}` : undefined;
      const offset = loadedCountRef.current;
      const res = await api.queryTableData({
        connectionId,
        tableName,
        whereClause: appliedWhere.trim() || undefined,
        orderBy,
        limit: pageSize,
        offset,
      });
      loadedCountRef.current = offset + res.rows.length;
      hasMoreRef.current = Boolean(res.hasMore);
      setResult((prev) => {
        if (!prev) return res;
        const mergedRows = [...prev.rows, ...res.rows];
        return {
          ...prev,
          rows: mergedRows,
          rowCount: mergedRows.length,
          hasMore: res.hasMore,
          durationMs: res.durationMs,
        };
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [connectionId, tableName, appliedWhere, sortCol, sortDir, pageSize, loading]);

  /** Triggers incremental loading when the grid container is scrolled near the bottom. */
  const handleScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const el = e.currentTarget;
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 150) {
        loadMore();
      }
    },
    [loadMore]
  );

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Auto-refresh timer
  useEffect(() => {
    if (!autoRefreshSec) return;
    const id = setInterval(() => {
      fetchData();
    }, autoRefreshSec * 1000);
    return () => clearInterval(id);
  }, [autoRefreshSec, fetchData]);

  // Keep floating header menu inside viewport
  useLayoutEffect(() => {
    if (!headerMenu) {
      setHeaderMenuPos(null);
      return;
    }
    const updatePosition = () => {
      const el = headerMenuRef.current;
      const width = el?.offsetWidth || HEADER_MENU_FALLBACK_WIDTH;
      const height = el?.offsetHeight || HEADER_MENU_FALLBACK_HEIGHT;
      setHeaderMenuPos(
        computeFloatingMenuPosition(
          headerMenu,
          width,
          height,
          window.innerWidth,
          window.innerHeight
        )
      );
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    return () => window.removeEventListener("resize", updatePosition);
  }, [headerMenu]);

  // Keep floating cell context menu and its submenus inside viewport
  useLayoutEffect(() => {
    if (!contextMenu) {
      setContextMenuPos(null);
      return;
    }
    const updatePosition = () => {
      const el = contextMenuRef.current;
      const width = el?.offsetWidth || CONTEXT_MENU_FALLBACK_WIDTH;
      const height = el?.offsetHeight || CONTEXT_MENU_FALLBACK_HEIGHT;
      const pos = computeFloatingMenuPosition(
        contextMenu,
        width,
        height,
        window.innerWidth,
        window.innerHeight
      );
      const submenuLeft =
        pos.left + width + CONTEXT_SUBMENU_MAX_WIDTH > window.innerWidth - VIEWPORT_MENU_PADDING;
      const submenuUp =
        pos.top + height + 120 > window.innerHeight - VIEWPORT_MENU_PADDING;
      setContextMenuPos({ ...pos, submenuLeft, submenuUp });
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    return () => window.removeEventListener("resize", updatePosition);
  }, [contextMenu]);

  // Close menus on global click
  useEffect(() => {
    const closeAll = () => {
      setHeaderMenu(null);
      setContextMenu(null);
      setActiveSubmenu(null);
      setRefreshMenuOpen(false);
      setSaveMenuOpen(false);
      setExportMenuOpen(false);
    };
    window.addEventListener("click", closeAll);
    return () => window.removeEventListener("click", closeAll);
  }, []);

  // Read clipboard text when column header menu or cell context menu opens
  useEffect(() => {
    if (!headerMenu && !contextMenu) {
      setClipboardFilterText(null);
      return;
    }
    let cancelled = false;
    const readClipboard = async () => {
      try {
        if (typeof navigator !== "undefined" && navigator.clipboard?.readText) {
          const text = await navigator.clipboard.readText();
          const normalized = text.replace(/\r?\n$/, "");
          if (!cancelled) {
            setClipboardFilterText(normalized.length > 0 ? normalized : null);
          }
        }
      } catch {
        if (!cancelled) setClipboardFilterText(null);
      }
    };
    readClipboard();
    return () => {
      cancelled = true;
    };
  }, [headerMenu, contextMenu]);

  // Merge columns with metadata PK/FK info
  const columns: QueryColumn[] = useMemo(() => {
    const raw = result?.columns ?? [];
    const metaMap = new Map(metadata?.columns.map((c) => [c.name, c]) ?? []);
    return raw.map((c) => {
      const m = metaMap.get(c.name);
      return {
        ...c,
        isPrimaryKey: c.isPrimaryKey ?? m?.isPrimaryKey ?? false,
        isForeignKey: c.isForeignKey ?? m?.isForeignKey ?? false,
      };
    });
  }, [result, metadata]);

  const pkColumns = useMemo(() => {
    const pks = columns.filter((c) => c.isPrimaryKey).map((c) => c.name);
    if (pks.length > 0) return pks;
    return columns.length > 0 ? [columns[0].name] : [];
  }, [columns]);

  // Combined rows: existing rows + inserted rows
  const baseRows = result?.rows ?? [];
  const totalDisplayedRows = baseRows.length + insertedRows.length;

  /** Returns the current display value for a cell, accounting for pending edits and inserted rows. */
  const getCellValue = useCallback(
    (rowIndex: number, colIndex: number): CellVal => {
      const colName = columns[colIndex]?.name;
      if (!colName) return null;
      if (rowIndex >= baseRows.length) {
        const insIdx = rowIndex - baseRows.length;
        return insertedRows[insIdx]?.[colName] ?? null;
      }
      const key = `${rowIndex}:${colName}`;
      if (key in editedCells) return editedCells[key];
      return baseRows[rowIndex]?.[colIndex] ?? null;
    },
    [baseRows, columns, editedCells, insertedRows]
  );

  const hasPendingChanges =
    Object.keys(editedCells).length > 0 ||
    insertedRows.length > 0 ||
    deletedRowIndices.size > 0;

  // Build row primary key map for a base row
  /** Builds a primary key column-to-value map identifying an existing base row. */
  const getRowPk = useCallback(
    (rowIndex: number): Record<string, CellVal> => {
      const pk: Record<string, CellVal> = {};
      pkColumns.forEach((pkCol) => {
        const colIdx = columns.findIndex((c) => c.name === pkCol);
        if (colIdx >= 0) {
          pk[pkCol] = baseRows[rowIndex]?.[colIdx] ?? null;
        }
      });
      return pk;
    },
    [baseRows, columns, pkColumns]
  );

  // Build preview SQL statements
  const previewSqlStatements = useMemo(() => {
    const qualifiedTable =
      useFullyQualifiedNames && metadata?.schema
        ? `"${metadata.schema}"."${tableName}"`
        : `"${tableName}"`;
    const stmts: string[] = [];
    // Edits
    Object.entries(editedCells).forEach(([key, newVal]) => {
      const sep = key.indexOf(":");
      const rowIdx = Number(key.slice(0, sep));
      const colName = key.slice(sep + 1);
      if (deletedRowIndices.has(rowIdx)) return;
      const pk = getRowPk(rowIdx);
      const whereParts = Object.entries(pk).map(([k, v]) =>
        v === null ? `"${k}" IS NULL` : `"${k}" = ${sqlLiteral(v)}`
      );
      stmts.push(
        `UPDATE ${qualifiedTable} SET "${colName}" = ${sqlLiteral(newVal)} WHERE ${whereParts.join(
          " AND "
        )};`
      );
    });
    // Inserts
    insertedRows.forEach((row) => {
      const entries = Object.entries(row).filter(([, v]) => v !== undefined);
      if (entries.length === 0) return;
      const colsSql = entries.map(([k]) => `"${k}"`).join(", ");
      const valsSql = entries.map(([, v]) => sqlLiteral(v)).join(", ");
      stmts.push(`INSERT INTO ${qualifiedTable} (${colsSql}) VALUES (${valsSql});`);
    });
    // Deletes
    Array.from(deletedRowIndices).forEach((rowIdx) => {
      const pk = getRowPk(rowIdx);
      const whereParts = Object.entries(pk).map(([k, v]) =>
        v === null ? `"${k}" IS NULL` : `"${k}" = ${sqlLiteral(v)}`
      );
      stmts.push(`DELETE FROM ${qualifiedTable} WHERE ${whereParts.join(" AND ")};`);
    });
    return stmts;
  }, [editedCells, insertedRows, deletedRowIndices, getRowPk, tableName, useFullyQualifiedNames, metadata?.schema]);

  /** Persists all pending cell edits, inserted rows, and deleted rows to the database. */
  const handleSaveChanges = async () => {
    if (!hasPendingChanges) return;
    setSaving(true);
    setError(null);
    try {
      const edits: CellEdit[] = [];
      Object.entries(editedCells).forEach(([key, newValue]) => {
        const sep = key.indexOf(":");
        const rowIdx = Number(key.slice(0, sep));
        const column = key.slice(sep + 1);
        if (deletedRowIndices.has(rowIdx)) return;
        edits.push({
          rowPrimaryKey: getRowPk(rowIdx),
          column,
          newValue,
        });
      });

      const deletes = Array.from(deletedRowIndices).map((rowIdx) => getRowPk(rowIdx));

      await api.applyTableEdits(connectionId, tableName, edits, insertedRows, deletes);
      setEditedCells({});
      setInsertedRows([]);
      setDeletedRowIndices(new Set());
      setPreviewModalOpen(false);
      await fetchData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  /** Discards all pending edits, row insertions, and row deletions. */
  const handleCancelChanges = () => {
    setEditedCells({});
    setInsertedRows([]);
    setDeletedRowIndices(new Set());
    setEditingCell(null);
  };

  /** Commits an inline cell edit draft into pending inserted rows or edited cells state. */
  const commitEdit = useCallback(
    (rowIndex: number, colIndex: number, draftValue: string) => {
      const col = columns[colIndex];
      if (!col) {
        setEditingCell(null);
        return;
      }
      const parsed: CellVal = draftValue === "" ? null : draftValue;
      if (rowIndex >= baseRows.length) {
        const insIdx = rowIndex - baseRows.length;
        setInsertedRows((prev) =>
          prev.map((r, i) => (i === insIdx ? { ...r, [col.name]: parsed } : r))
        );
      } else {
        const orig = baseRows[rowIndex]?.[colIndex] ?? null;
        const key = `${rowIndex}:${col.name}`;
        if (String(orig ?? "") === String(parsed ?? "")) {
          setEditedCells((prev) => {
            const next = { ...prev };
            delete next[key];
            return next;
          });
        } else {
          setEditedCells((prev) => ({ ...prev, [key]: parsed }));
        }
      }
      setEditingCell(null);
    },
    [columns, baseRows]
  );

  /** Enters inline edit mode for the specified cell coordinates. */
  const startEditing = useCallback((rowIndex: number, colIndex: number) => {
    setEditingCell({ rowIndex, colIndex });
  }, []);

  /** Updates cell and row selection state, supporting Shift range and Cmd/Ctrl multi-select. */
  const handleRowSelect = useCallback(
    (
      rowIndex: number,
      colIndex: number,
      e?: { shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean }
    ) => {
      const isShift = Boolean(e?.shiftKey);
      const isMod = Boolean(e?.metaKey || e?.ctrlKey);

      setSelectedCell({ rowIndex, colIndex });

      if (isShift) {
        const anchor = selectionAnchorRow ?? selectedCell?.rowIndex ?? rowIndex;
        const start = Math.min(anchor, rowIndex);
        const end = Math.max(anchor, rowIndex);
        setSelectedRows((prev) => {
          const next = isMod ? new Set(prev) : new Set<number>();
          for (let i = start; i <= end; i++) {
            next.add(i);
          }
          return next;
        });
        if (selectionAnchorRow === null) {
          setSelectionAnchorRow(anchor);
        }
      } else if (isMod) {
        setSelectedRows((prev) => {
          const next = new Set(prev);
          if (next.has(rowIndex)) {
            next.delete(rowIndex);
          } else {
            next.add(rowIndex);
          }
          return next;
        });
        setSelectionAnchorRow(rowIndex);
      } else {
        setSelectedRows(new Set([rowIndex]));
        setSelectionAnchorRow(rowIndex);
      }
    },
    [selectionAnchorRow, selectedCell]
  );

  const sortedSelectedRows = useMemo(
    () =>
      Array.from(selectedRows)
        .filter((r) => r >= 0 && r < totalDisplayedRows)
        .sort((a, b) => a - b),
    [selectedRows, totalDisplayedRows]
  );

  /** Appends a new blank row to pending insertions and selects it. */
  const handleAddRow = () => {
    const blank: Record<string, CellVal> = {};
    columns.forEach((c) => {
      blank[c.name] = null;
    });
    setInsertedRows((prev) => [...prev, blank]);
    const newRowIndex = baseRows.length + insertedRows.length;
    setSelectedCell({ rowIndex: newRowIndex, colIndex: 0 });
    setSelectedRows(new Set([newRowIndex]));
    setSelectionAnchorRow(newRowIndex);
  };

  /** Duplicates the specified rows into pending insertions with their current cell values. */
  const handleDuplicateRows = (rowIndicesToDup: number[]) => {
    if (rowIndicesToDup.length === 0) return;
    const dups = rowIndicesToDup.map((rowIndex) => {
      const dup: Record<string, CellVal> = {};
      columns.forEach((c, idx) => {
        dup[c.name] = getCellValue(rowIndex, idx);
      });
      return dup;
    });
    setInsertedRows((prev) => [...prev, ...dups]);
  };

  /** Removes inserted rows or toggles deletion markers for existing base rows. */
  const handleDeleteRows = (rowIndicesToDel: number[]) => {
    if (rowIndicesToDel.length === 0) return;
    const insertedToRemove = new Set<number>();
    const baseToToggle: number[] = [];
    for (const rowIndex of rowIndicesToDel) {
      if (rowIndex >= baseRows.length) {
        insertedToRemove.add(rowIndex - baseRows.length);
      } else {
        baseToToggle.push(rowIndex);
      }
    }
    if (insertedToRemove.size > 0) {
      setInsertedRows((prev) => prev.filter((_, i) => !insertedToRemove.has(i)));
    }
    if (baseToToggle.length > 0) {
      setDeletedRowIndices((prev) => {
        const next = new Set(prev);
        for (const rowIndex of baseToToggle) {
          if (next.has(rowIndex)) next.delete(rowIndex);
          else next.add(rowIndex);
        }
        return next;
      });
    }
  };

  /** Copies the cell value from the row immediately above or below into the target cell. */
  const handleCopyFromAdjacentRow = (rowIndex: number, colIndex: number, delta: -1 | 1) => {
    const sourceRow = rowIndex + delta;
    if (sourceRow < 0 || sourceRow >= totalDisplayedRows) return;
    const col = columns[colIndex];
    if (!col) return;
    const val = getCellValue(sourceRow, colIndex);
    if (rowIndex >= baseRows.length) {
      const insIdx = rowIndex - baseRows.length;
      setInsertedRows((prev) =>
        prev.map((r, i) => (i === insIdx ? { ...r, [col.name]: val } : r))
      );
    } else {
      const key = `${rowIndex}:${col.name}`;
      setEditedCells((prev) => ({ ...prev, [key]: val }));
    }
  };

  // Filter by value modal
  /** Opens the distinct-value filter modal for a column and loads its distinct values from the backend. */
  const openFilterModal = async (colName: string) => {
    setFilterModalCol(colName);
    setDistinctSearch("");
    setSelectedDistinct(new Set());
    setDistinctLoading(true);
    try {
      const vals = await api.getDistinctValues(connectionId, tableName, colName);
      setDistinctValues(vals);
    } catch (err) {
      setDistinctValues([]);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDistinctLoading(false);
    }
  };

  /** Applies the selected distinct values from the filter modal as a WHERE expression. */
  const applyDistinctFilter = () => {
    if (!filterModalCol || selectedDistinct.size === 0) {
      setFilterModalCol(null);
      return;
    }
    const vals = Array.from(selectedDistinct);
    const hasNull = vals.includes("__NULL__");
    const nonNull = vals.filter((v) => v !== "__NULL__");
    const parts: string[] = [];
    if (nonNull.length > 0) {
      parts.push(`"${filterModalCol}" IN (${nonNull.map((v) => sqlLiteral(v)).join(", ")})`);
    }
    if (hasNull) {
      parts.push(`"${filterModalCol}" IS NULL`);
    }
    const expr = parts.length > 1 ? `(${parts.join(" OR ")})` : parts[0];
    setWhereInput(expr);
    setAppliedWhere(expr);
    setFilterModalCol(null);
  };

  /** Builds and applies a single-column quick filter expression using the given operator and value. */
  const applyQuickFilter = (
    colName: string,
    op: "=" | "<>" | ">" | "<" | "LIKE",
    val?: CellVal
  ) => {
    const expr =
      val === undefined
        ? `"${colName}" ${op} ''`
        : val === null
        ? op === "="
          ? `"${colName}" IS NULL`
          : `"${colName}" IS NOT NULL`
        : `"${colName}" ${op} ${sqlLiteral(val)}`;
    setWhereInput(expr);
    setAppliedWhere(expr);
  };

  /** Reads text from the clipboard if needed and applies it as a quick filter on the column. */
  const applyClipboardFilter = async (
    colName: string,
    op: "=" | "<>" | ">" | "<" | "LIKE"
  ) => {
    let val = clipboardFilterText;
    if (val === null && typeof navigator !== "undefined" && navigator.clipboard?.readText) {
      try {
        const text = await navigator.clipboard.readText();
        const normalized = text.replace(/\r?\n$/, "");
        val = normalized.length > 0 ? normalized : null;
      } catch {
        val = null;
      }
    }
    if (val === null) return;
    applyQuickFilter(colName, op, val);
  };

  /** Toggles ascending/descending sort direction for the clicked column header. */
  const handleSortClick = (colName: string) => {
    if (sortCol === colName) {
      setSortDir((d) => (d === "ASC" ? "DESC" : "ASC"));
    } else {
      setSortCol(colName);
      setSortDir("ASC");
    }
  };

  // Autocomplete suggestions for WHERE bar (with column metadata)
  const autocompleteCols = useMemo(() => {
    const lastWord = whereInput.split(/[\s,()=<>!]+/).pop()?.toLowerCase() ?? "";
    const metaMap = new Map(metadata?.columns.map((c) => [c.name, c]) ?? []);
    return columns
      .filter((c) => !lastWord || c.name.toLowerCase().includes(lastWord))
      .slice(0, 10)
      .map((c) => ({
        ...c,
        meta: metaMap.get(c.name),
      }));
  }, [whereInput, columns, metadata]);

  // TanStack Table setup
  const rowIndices = useMemo(
    () => Array.from({ length: totalDisplayedRows }, (_, i) => i),
    [totalDisplayedRows]
  );

  const tableColumns = useMemo<ColumnDef<number>[]>(() => {
    return columns.map((col, colIndex) => {
      const badge = getTypeBadge(col.dataType);
      return {
        id: col.name,
        header: () => (
          <div className="flex items-center justify-between gap-1 w-full group">
            <button
              onClick={() => handleSortClick(col.name)}
              className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer"
              title={`${col.name} (${col.dataType})`}
            >
              <span className={`text-[9px] font-mono font-bold ${badge.color}`}>
                {badge.label}
              </span>
              {col.isPrimaryKey && <KeyRound className="w-3 h-3 text-amber-400 shrink-0" />}
              {col.isForeignKey && <Link2 className="w-3 h-3 text-sky-400 shrink-0" />}
              <span className="truncate font-medium text-[#dfe1e5]">{col.name}</span>
              {sortCol === col.name &&
                (sortDir === "ASC" ? (
                  <ArrowUp className="w-3 h-3 text-[#3574f0] shrink-0" />
                ) : (
                  <ArrowDown className="w-3 h-3 text-[#3574f0] shrink-0" />
                ))}
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                setHeaderMenu({
                  colName: col.name,
                  x: rect.left,
                  y: rect.bottom + 2,
                  anchorRight: rect.right,
                  anchorTop: rect.top,
                });
              }}
              className="p-0.5 rounded opacity-50 group-hover:opacity-100 hover:bg-[#393b40] cursor-pointer"
              title="Column options"
            >
              <Filter className="w-3 h-3" />
            </button>
          </div>
        ),
        cell: ({ row }) => {
          const rowIndex = row.original;
          const val = getCellValue(rowIndex, colIndex);
          const isSelected =
            selectedCell?.rowIndex === rowIndex && selectedCell?.colIndex === colIndex;
          const isEditing =
            editingCell?.rowIndex === rowIndex && editingCell?.colIndex === colIndex;
          const isEdited = `${rowIndex}:${col.name}` in editedCells;
          const isInserted = rowIndex >= baseRows.length;
          const isDeleted = deletedRowIndices.has(rowIndex);

          if (isEditing) {
            return (
              <EditableCellInput
                initialValue={val === null || val === undefined ? "" : String(val)}
                onCommit={(nextVal) => commitEdit(rowIndex, colIndex, nextVal)}
                onCancel={() => setEditingCell(null)}
              />
            );
          }

          return (
            <div
              onClick={(e) => {
                if (e.shiftKey) e.preventDefault();
                handleRowSelect(rowIndex, colIndex, e);
              }}
              onDoubleClick={() => startEditing(rowIndex, colIndex)}
              onContextMenu={(e) => {
                e.preventDefault();
                setSelectedCell({ rowIndex, colIndex });
                if (!selectedRows.has(rowIndex)) {
                  setSelectedRows(new Set([rowIndex]));
                  setSelectionAnchorRow(rowIndex);
                }
                setContextMenu({ rowIndex, colIndex, x: e.clientX, y: e.clientY });
              }}
              className={`px-2 py-1 truncate font-mono text-xs cursor-default select-none ${
                isSelected ? "ring-1 ring-inset ring-[#3574f0] bg-[#3574f0]/20" : ""
              } ${isEdited ? "bg-amber-500/15 text-amber-200" : ""} ${
                isInserted ? "bg-emerald-500/10" : ""
              } ${isDeleted ? "line-through text-red-400/70 bg-red-500/10" : ""}`}
            >
              {val === null || val === undefined ? (
                <span className="text-[#6c7079] italic">[NULL]</span>
              ) : (
                String(val)
              )}
            </div>
          );
        },
      };
    });
  }, [
    columns,
    sortCol,
    sortDir,
    selectedCell,
    selectedRows,
    editingCell,
    editedCells,
    baseRows.length,
    deletedRowIndices,
    getCellValue,
    handleRowSelect,
    commitEdit,
    startEditing,
  ]);

  const table = useReactTable({
    data: rowIndices,
    columns: tableColumns,
    getCoreRowModel: getCoreRowModel(),
  });

  // ASCII Text view
  const asciiTable = useMemo(() => {
    if (columns.length === 0) return "";
    const widths = columns.map((c, ci) => {
      let max = c.name.length;
      for (let ri = 0; ri < totalDisplayedRows; ri++) {
        const len = formatCellDisplay(getCellValue(ri, ci)).length;
        if (len > max) max = Math.min(len, 40);
      }
      return max;
    });
    const pad = (s: string, w: number) =>
      s.length > w ? s.slice(0, w - 1) + "…" : s.padEnd(w, " ");
    const sep = "+" + widths.map((w) => "-".repeat(w + 2)).join("+") + "+";
    const header =
      "|" + columns.map((c, i) => ` ${pad(c.name, widths[i])} `).join("|") + "|";
    const body = Array.from({ length: totalDisplayedRows }, (_, ri) => {
      return (
        "|" +
        columns
          .map((_, ci) => ` ${pad(formatCellDisplay(getCellValue(ri, ci)), widths[ci])} `)
          .join("|") +
        "|"
      );
    });
    return [sep, header, sep, ...body, sep].join("\n");
  }, [columns, totalDisplayedRows, getCellValue]);

  // Selected cell value for right Value panel
  const selectedValue = useMemo(() => {
    if (!selectedCell) return null;
    return getCellValue(selectedCell.rowIndex, selectedCell.colIndex);
  }, [selectedCell, getCellValue]);

  const formattedPanelValue = useMemo(() => {
    if (selectedValue === null || selectedValue === undefined) return "[NULL]";
    const str = String(selectedValue);
    if (valueFormat === "json") {
      try {
        return JSON.stringify(JSON.parse(str), null, 2);
      } catch {
        return str;
      }
    }
    return str;
  }, [selectedValue, valueFormat]);

  const activeRecordRow = selectedCell?.rowIndex ?? 0;
  const recordRowIndices = useMemo(() => {
    if (sortedSelectedRows.length > 0) return sortedSelectedRows;
    if (totalDisplayedRows > 0) {
      return [Math.min(activeRecordRow, totalDisplayedRows - 1)];
    }
    return [];
  }, [sortedSelectedRows, totalDisplayedRows, activeRecordRow]);

  return (
    <div
      className="flex flex-col h-full w-full bg-[#1e1f22] text-[#dfe1e5] relative outline-none"
      onKeyDown={(e) => {
        const target = e.target as HTMLElement | null;
        const isFormField =
          target?.tagName === "INPUT" ||
          target?.tagName === "TEXTAREA" ||
          target?.tagName === "SELECT" ||
          target?.isContentEditable;

        if (e.key === "Tab" && !editingCell && !isFormField) {
          e.preventDefault();
          setViewMode((m) => (m === "record" ? "grid" : "record"));
          return;
        }
        if (
          (e.metaKey || e.ctrlKey) &&
          e.key.toLowerCase() === "a" &&
          !editingCell &&
          !isFormField &&
          viewMode === "grid" &&
          totalDisplayedRows > 0
        ) {
          e.preventDefault();
          setSelectedRows(new Set(Array.from({ length: totalDisplayedRows }, (_, i) => i)));
          return;
        }
        if (e.key === "Enter" && selectedCell && !editingCell && !isFormField && viewMode === "grid") {
          startEditing(selectedCell.rowIndex, selectedCell.colIndex);
        }
      }}
      tabIndex={0}
    >
      <DataGridFilterBar
        connectionId={connectionId}
        tableName={tableName}
        showFilterPanel={showFilterPanel}
        showSql={showSql}
        onToggleShowSql={() => setShowSql((s) => !s)}
        whereInput={whereInput}
        onWhereInputChange={setWhereInput}
        appliedWhere={appliedWhere}
        onApplyFilter={(value) => setAppliedWhere(value)}
        onClearFilter={() => {
          setWhereInput("");
          setAppliedWhere("");
        }}
        whereInputRef={whereInputRef}
        showAutocomplete={showAutocomplete}
        onShowAutocompleteChange={setShowAutocomplete}
        autocompleteHoverIdx={autocompleteHoverIdx}
        onAutocompleteHoverIdxChange={setAutocompleteHoverIdx}
        autocompleteCols={autocompleteCols}
        currentSql={result?.sql}
        onOpenAsScript={openSqlTab}
      />

      {/* Error banner */}
      {error && (
        <div className="px-3 py-1.5 bg-red-500/15 border-b border-red-500/40 text-xs text-red-300 flex items-center justify-between shrink-0">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Middle Area */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Presentation Strip */}
        <div className="w-8 bg-[#2b2d30] border-r border-[#393b40] flex flex-col items-center py-2 gap-1.5 shrink-0">
          {(
            [
              { id: "grid", icon: <Grid className="w-3.5 h-3.5" />, title: "Grid view" },
              { id: "text", icon: <AlignLeft className="w-3.5 h-3.5" />, title: "Text view" },
              {
                id: "record",
                icon: <TableProperties className="w-3.5 h-3.5" />,
                title: "Record / Column view (Tab)",
              },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              onClick={() => setViewMode(m.id)}
              title={m.title}
              className={`p-1.5 rounded cursor-pointer ${
                viewMode === m.id
                  ? "bg-[#3574f0] text-white"
                  : "text-[#8c919b] hover:text-[#dfe1e5] hover:bg-[#393b40]"
              }`}
            >
              {m.icon}
            </button>
          ))}
        </div>

        {/* Center Data View */}
        <div className="relative flex-1 min-w-0 flex flex-col overflow-hidden">
          {loadingMore && (
            <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
              <div className="flex items-center gap-2 px-3.5 py-2 rounded-md bg-[#2b2d30]/95 border border-[#393b40] shadow-lg text-xs text-[#dfe1e5]">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#6cb6ff]" />
                <span>Loading more records...</span>
              </div>
            </div>
          )}
          <div
            ref={scrollContainerRef}
            onScroll={handleScroll}
            className="flex-1 min-w-0 overflow-auto bg-[#1e1f22]"
          >
          {loading && !result ? (
            <div className="flex items-center justify-center h-full text-xs text-[#8c919b]">
              Loading data...
            </div>
          ) : viewMode === "grid" ? (
            <>
            <table className="w-full border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-[#2b2d30]">
                {table.getHeaderGroups().map((hg) => (
                  <tr key={hg.id} className="border-b border-[#393b40]">
                    <th className="w-10 px-2 py-1.5 text-right text-[10px] text-[#8c919b] border-r border-[#393b40] font-normal">
                      #
                    </th>
                    {hg.headers.map((header) => (
                      <th
                        key={header.id}
                        className="px-2 py-1.5 text-left border-r border-[#393b40] min-w-[110px] max-w-[300px]"
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody>
                {table.getRowModel().rows.map((row) => {
                  const rowIndex = row.original;
                  const isDeleted = deletedRowIndices.has(rowIndex);
                  const isInserted = rowIndex >= baseRows.length;
                  const isRowSelected = selectedRows.has(rowIndex);
                  return (
                    <tr
                      key={row.id}
                      className={`border-b border-[#2b2d30] ${
                        isRowSelected
                          ? "bg-[#3574f0]/20 hover:bg-[#3574f0]/25"
                          : rowIndex % 2 === 0
                          ? "bg-[#1e1f22] hover:bg-[#2b2d30]"
                          : "bg-[#232528] hover:bg-[#2b2d30]"
                      }`}
                    >
                      <td
                        onClick={(e) => {
                          if (e.shiftKey) e.preventDefault();
                          handleRowSelect(rowIndex, selectedCell?.colIndex ?? 0, e);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setSelectedCell({ rowIndex, colIndex: selectedCell?.colIndex ?? 0 });
                          if (!selectedRows.has(rowIndex)) {
                            setSelectedRows(new Set([rowIndex]));
                            setSelectionAnchorRow(rowIndex);
                          }
                          setContextMenu({
                            rowIndex,
                            colIndex: selectedCell?.colIndex ?? 0,
                            x: e.clientX,
                            y: e.clientY,
                          });
                        }}
                        className={`px-2 py-1 text-right font-mono text-[10px] border-r border-[#2b2d30] select-none cursor-pointer ${
                          isRowSelected
                            ? "bg-[#3574f0]/35 text-[#dfe1e5] font-semibold"
                            : isDeleted
                            ? "text-red-400"
                            : isInserted
                            ? "text-emerald-400"
                            : "text-[#6c7079]"
                        }`}
                      >
                        {isInserted ? "+" : rowIndex + 1}
                      </td>
                      {row.getVisibleCells().map((cell) => (
                        <td
                          key={cell.id}
                          className="p-0 border-r border-[#2b2d30] max-w-[300px]"
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      ))}
                    </tr>
                  );
                })}
                {totalDisplayedRows === 0 && (
                  <tr>
                    <td
                      colSpan={columns.length + 1}
                      className="px-4 py-10 text-center text-[#8c919b]"
                    >
                      No rows returned
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {loadingMore && (
              <div className="sticky left-0 px-4 py-2 flex items-center justify-center gap-2 text-[11px] text-[#8c919b]">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#6cb6ff]" />
                <span>Loading more records...</span>
              </div>
            )}
            {!loadingMore && result?.hasMore && (
              <div className="sticky left-0 px-4 py-2 flex items-center justify-center">
                <button
                  onClick={loadMore}
                  className="px-3 py-1 rounded text-[11px] bg-[#2b2d30] border border-[#393b40] hover:bg-[#393b40] text-[#b5bac1] cursor-pointer"
                >
                  Load more
                </button>
              </div>
            )}
            </>
          ) : viewMode === "text" ? (
            <pre className="p-3 font-mono text-xs text-[#dfe1e5] select-text whitespace-pre">
              {asciiTable || "No rows returned"}
            </pre>
          ) : (
            <div className="p-3">
              <div className="flex items-center justify-between mb-2 text-xs text-[#8c919b] gap-2">
                <div className="flex items-center gap-2">
                  {recordRowIndices.length > 1 ? (
                    <span className="text-[#dfe1e5] font-medium">
                      Viewing {recordRowIndices.length} selected rows by column
                    </span>
                  ) : (
                    <span>
                      Record {totalDisplayedRows > 0 ? (recordRowIndices[0] ?? 0) + 1 : 0} of{" "}
                      {totalDisplayedRows}
                    </span>
                  )}
                  <span className="text-[11px] text-[#6c7079]">
                    (Press{" "}
                    <kbd className="px-1 py-0.5 rounded bg-[#2b2d30] border border-[#393b40] text-[#b5bac1] font-mono text-[10px]">
                      Tab
                    </kbd>{" "}
                    to return to Grid)
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  {recordRowIndices.length <= 1 && (
                    <>
                      <button
                        disabled={activeRecordRow <= 0}
                        onClick={() => {
                          const prevRow = Math.max(0, activeRecordRow - 1);
                          setSelectedCell({ rowIndex: prevRow, colIndex: 0 });
                          setSelectedRows(new Set([prevRow]));
                          setSelectionAnchorRow(prevRow);
                        }}
                        className="px-2 py-0.5 rounded bg-[#2b2d30] border border-[#393b40] disabled:opacity-40 cursor-pointer"
                      >
                        Prev
                      </button>
                      <button
                        disabled={activeRecordRow >= totalDisplayedRows - 1}
                        onClick={() => {
                          const nextRow = Math.min(totalDisplayedRows - 1, activeRecordRow + 1);
                          setSelectedCell({ rowIndex: nextRow, colIndex: 0 });
                          setSelectedRows(new Set([nextRow]));
                          setSelectionAnchorRow(nextRow);
                        }}
                        className="px-2 py-0.5 rounded bg-[#2b2d30] border border-[#393b40] disabled:opacity-40 cursor-pointer"
                      >
                        Next
                      </button>
                    </>
                  )}
                </div>
              </div>
              <div className="overflow-auto border border-[#393b40] rounded">
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-[#2b2d30] text-[#b5bac1] sticky top-0 z-10">
                    <tr>
                      <th className="px-3 py-1.5 text-left border-r border-[#393b40] w-56 min-w-[180px] sticky left-0 bg-[#2b2d30] z-20">
                        Column
                      </th>
                      {recordRowIndices.length > 0 ? (
                        recordRowIndices.map((rIdx) => {
                          const isInserted = rIdx >= baseRows.length;
                          return (
                            <th
                              key={rIdx}
                              className="px-3 py-1.5 text-left border-r border-[#393b40] min-w-[180px] font-mono"
                            >
                              {isInserted ? `Row +` : `Row #${rIdx + 1}`}
                            </th>
                          );
                        })
                      ) : (
                        <th className="px-3 py-1.5 text-left">Value</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {columns.map((col, ci) => {
                      const badge = getTypeBadge(col.dataType);
                      return (
                        <tr key={col.name} className="border-t border-[#2b2d30] hover:bg-[#2b2d30]/40">
                          <td className="px-3 py-1.5 font-mono text-[#b5bac1] bg-[#25272a] border-r border-[#393b40] sticky left-0 z-10">
                            <div className="flex items-center gap-1.5">
                              <span className={`text-[9px] font-bold ${badge.color}`}>
                                {badge.label}
                              </span>
                              {col.isPrimaryKey && (
                                <KeyRound className="w-3 h-3 text-amber-400 shrink-0" />
                              )}
                              {col.isForeignKey && (
                                <Link2 className="w-3 h-3 text-sky-400 shrink-0" />
                              )}
                              <span className="truncate text-[#dfe1e5]">{col.name}</span>
                            </div>
                          </td>
                          {recordRowIndices.length > 0 ? (
                            recordRowIndices.map((rIdx) => {
                              const val = getCellValue(rIdx, ci);
                              const isEdited = `${rIdx}:${col.name}` in editedCells;
                              const isDeleted = deletedRowIndices.has(rIdx);
                              return (
                                <td
                                  key={rIdx}
                                  className={`px-3 py-1.5 font-mono text-[#dfe1e5] border-r border-[#2b2d30] select-text whitespace-pre-wrap break-all ${
                                    isEdited ? "bg-amber-500/15 text-amber-200" : ""
                                  } ${isDeleted ? "line-through text-red-400/70 bg-red-500/10" : ""}`}
                                >
                                  {val === null || val === undefined ? (
                                    <span className="text-[#6c7079] italic">[NULL]</span>
                                  ) : (
                                    String(val)
                                  )}
                                </td>
                              );
                            })
                          ) : (
                            <td className="px-3 py-1.5 font-mono text-[#6c7079] italic">—</td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          </div>
        </div>

        <DataGridValuePanel
          open={valuePanelOpen}
          onToggleOpen={() => setValuePanelOpen((o) => !o)}
          valueFormat={valueFormat}
          onValueFormatChange={setValueFormat}
          selectedCell={selectedCell}
          columns={columns}
          formattedPanelValue={formattedPanelValue}
        />
      </div>

      <DataGridFooterToolbar
        tableName={tableName}
        columns={columns}
        baseRows={baseRows}
        result={result}
        totalCount={totalCount}
        loading={loading}
        loadingMore={loadingMore}
        saving={saving}
        hasPendingChanges={hasPendingChanges}
        pageSize={pageSize}
        onPageSizeChange={setPageSize}
        autoRefreshSec={autoRefreshSec}
        onAutoRefreshSecChange={setAutoRefreshSec}
        refreshMenuOpen={refreshMenuOpen}
        onToggleRefreshMenu={() => setRefreshMenuOpen((o) => !o)}
        onRefresh={fetchData}
        saveMenuOpen={saveMenuOpen}
        onToggleSaveMenu={() => setSaveMenuOpen((o) => !o)}
        onCloseSaveMenu={() => setSaveMenuOpen(false)}
        showConfirmBeforeSave={showConfirmBeforeSave}
        onShowConfirmBeforeSaveChange={setShowConfirmBeforeSave}
        onSave={handleSaveChanges}
        onOpenPreviewModal={() => setPreviewModalOpen(true)}
        onCancelChanges={handleCancelChanges}
        sortedSelectedRows={sortedSelectedRows}
        selectedCell={selectedCell}
        onAddRow={handleAddRow}
        onDuplicateRows={handleDuplicateRows}
        onDeleteRows={handleDeleteRows}
        exportMenuOpen={exportMenuOpen}
        onToggleExportMenu={() => setExportMenuOpen((o) => !o)}
        onCloseExportMenu={() => setExportMenuOpen(false)}
        onOpenChartModal={() => setChartModalOpen(true)}
        onOpenExcelModal={() => setExcelModalOpen(true)}
      />

      {headerMenu && (
        <DataGridColumnMenu
          headerMenu={headerMenu}
          headerMenuRef={headerMenuRef}
          headerMenuPos={headerMenuPos}
          selectedCell={selectedCell}
          selectedValue={selectedValue}
          clipboardFilterText={clipboardFilterText}
          onSort={(colName, dir) => {
            setSortCol(colName);
            setSortDir(dir);
          }}
          onOpenFilterModal={openFilterModal}
          onApplyQuickFilter={applyQuickFilter}
          onApplyClipboardFilter={applyClipboardFilter}
          onCustomFilter={(colName) => {
            setShowFilterPanel(true);
            setWhereInput(`"${colName}" `);
            setTimeout(() => whereInputRef.current?.focus(), 0);
          }}
          onRemoveAllFilters={() => {
            setWhereInput("");
            setAppliedWhere("");
            setSortCol(null);
          }}
        />
      )}

      {contextMenu && (
        <DataGridCellContextMenu
          contextMenu={contextMenu}
          contextMenuRef={contextMenuRef}
          contextMenuPos={contextMenuPos}
          activeSubmenu={activeSubmenu}
          onActiveSubmenuChange={setActiveSubmenu}
          tableName={tableName}
          columns={columns}
          sortedSelectedRows={sortedSelectedRows}
          totalDisplayedRows={totalDisplayedRows}
          clipboardFilterText={clipboardFilterText}
          viewMode={viewMode}
          showFilterPanel={showFilterPanel}
          getCellValue={getCellValue}
          onApplyQuickFilter={applyQuickFilter}
          onApplyClipboardFilter={applyClipboardFilter}
          onOpenFilterModal={openFilterModal}
          onRemoveAllFilters={() => {
            setWhereInput("");
            setAppliedWhere("");
            setSortCol(null);
          }}
          onStartEditing={startEditing}
          onAddRow={handleAddRow}
          onDuplicateRows={handleDuplicateRows}
          onDeleteRows={handleDeleteRows}
          onCopyFromAdjacentRow={handleCopyFromAdjacentRow}
          onViewModeChange={setViewMode}
          onToggleFilterPanel={() => setShowFilterPanel((s) => !s)}
          onClose={() => setContextMenu(null)}
          onOpenExcelModal={() => setExcelModalOpen(true)}
          onRefresh={fetchData}
        />
      )}

      {/* Filter by Value Modal */}
      {filterModalCol && (
        <FilterByValueModal
          columnName={filterModalCol}
          distinctSearch={distinctSearch}
          onDistinctSearchChange={setDistinctSearch}
          distinctLoading={distinctLoading}
          distinctValues={distinctValues}
          selectedDistinct={selectedDistinct}
          onSelectedDistinctChange={setSelectedDistinct}
          filterReadFromServer={filterReadFromServer}
          onFilterReadFromServerChange={setFilterReadFromServer}
          filterShowRowCount={filterShowRowCount}
          onFilterShowRowCountChange={setFilterShowRowCount}
          filterShowDistinctCount={filterShowDistinctCount}
          onFilterShowDistinctCountChange={setFilterShowDistinctCount}
          onClose={() => setFilterModalCol(null)}
          onApply={applyDistinctFilter}
        />
      )}

      {/* Preview Changes Modal */}
      {previewModalOpen && (
        <PreviewChangesModal
          statements={previewSqlStatements}
          saving={saving}
          useFullyQualifiedNames={useFullyQualifiedNames}
          onUseFullyQualifiedNamesChange={setUseFullyQualifiedNames}
          onClose={() => setPreviewModalOpen(false)}
          onExecute={handleSaveChanges}
        />
      )}

      {/* Excel & Styled HTML Export Modal */}
      {excelModalOpen && (
        <ExcelExportModal
          isOpen={excelModalOpen}
          onClose={() => setExcelModalOpen(false)}
          defaultName={tableName}
          columns={columns}
          rows={baseRows}
        />
      )}

      {/* Pivot & Multi-Chart Studio Modal */}
      {chartModalOpen && (
        <ChartPivotModal
          isOpen={chartModalOpen}
          onClose={() => setChartModalOpen(false)}
          defaultName={tableName}
          columns={columns}
          rows={baseRows}
        />
      )}
    </div>
  );
};
