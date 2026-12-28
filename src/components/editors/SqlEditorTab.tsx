import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type OnMount } from "@monaco-editor/react";
import { api } from "../../api/tauri";
import type {
  EditorTab,
  QueryResult,
  SchemaMetadata,
  TableMetadata,
} from "../../types";
import { useAppStore } from "../../store/useAppStore";
import { resolveTheme } from "../../themes/themeCatalog";
import { ChooseDatabaseSchemaModal } from "../modals/ChooseDatabaseSchemaModal";
import { ExcelExportModal } from "../modals/ExcelExportModal";
import { ChartPivotModal } from "../modals/ChartPivotModal";
import { exportToHtmlFile } from "../../utils/exportData";
import {
  buildSqlCompletions,
  resolveActiveSchemaName,
} from "../../utils/sqlAutocomplete";
import {
  parseWhereConditions,
  type WhereCondition,
} from "../../utils/whereHighlight";
import {
  RESULT_DRAG_MIME,
  type ResultDock,
  downloadBlob,
  formatSql,
  getBaseConnId,
  getScopedDb,
  splitStatements,
} from "./sql/utils";
import { SqlContextBar } from "./sql/SqlContextBar";
import { SqlEditorPane } from "./sql/SqlEditorPane";
import { SqlResultsPane } from "./sql/SqlResultsPane";

type MonacoEditor = Parameters<OnMount>[0];
type MonacoInstance = Parameters<OnMount>[1];

interface SqlEditorTabProps {
  tab: EditorTab;
}

/** Monaco-based SQL editor tab with schema-aware autocomplete, query execution, dockable results, and exports. */
export const SqlEditorTab: React.FC<SqlEditorTabProps> = ({ tab }) => {
  const themeId = useAppStore((s) => s.themeId);
  const customThemes = useAppStore((s) => s.customThemes);
  const connections = useAppStore((s) => s.connections) ?? [];
  const connectedIds = useAppStore((s) => s.connectedIds) ?? [];
  const schemasMap = useAppStore((s) => s.schemas) ?? {};
  const tableMetadataCache = useAppStore((s) => s.tableMetadataCache) ?? {};
  const scriptBookmarks = useAppStore((s) => s.scriptBookmarks) ?? [];
  const connect = useAppStore((s) => s.connect);
  const setSqlTabContext = useAppStore((s) => s.setSqlTabContext);
  const refreshSchema = useAppStore((s) => s.refreshSchema);
  const updateTab = useAppStore((s) => s.updateTab);
  const saveSqlTab = useAppStore((s) => s.saveSqlTab);
  const saveSqlTabAs = useAppStore((s) => s.saveSqlTabAs);
  const openSqlFileFromDisk = useAppStore((s) => s.openSqlFileFromDisk);
  const bookmarkSqlScript = useAppStore((s) => s.bookmarkSqlScript);
  const removeScriptBookmark = useAppStore((s) => s.removeScriptBookmark);

  const monacoTheme = resolveTheme(themeId, customThemes).isLight
    ? "vs"
    : "vs-dark";
  const [sql, setSql] = useState<string>(
    tab.sqlContent ?? "-- Write your SQL query here\nSELECT 1;\n"
  );
  const [result, setResult] = useState<QueryResult | null>(
    tab.sqlResult ?? null
  );
  const [executedSql, setExecutedSql] = useState<string>(
    tab.sqlExecutedSql ?? ""
  );
  const [whereHighlightEnabled, setWhereHighlightEnabled] =
    useState<boolean>(true);
  const [disabledWhereIds, setDisabledWhereIds] = useState<Set<string>>(
    new Set()
  );
  const [scriptSummary, setScriptSummary] = useState<string | null>(
    tab.sqlScriptSummary ?? null
  );
  const [error, setError] = useState<string | null>(tab.sqlError ?? null);
  const [isExecuting, setIsExecuting] = useState(false);
  const [editorSizePct, setEditorSizePct] = useState<number>(52);
  const [resultDock, setResultDock] = useState<ResultDock>("bottom");
  const [isDraggingResult, setIsDraggingResult] = useState(false);
  const [resultDropPreview, setResultDropPreview] = useState<ResultDock | null>(
    null
  );
  const [resultViewMode, setResultViewMode] = useState<"grid" | "record">(
    "grid"
  );
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [selectionAnchorRow, setSelectionAnchorRow] = useState<number | null>(
    null
  );
  const [connMenuOpen, setConnMenuOpen] = useState(false);
  const [chooseDbModalOpen, setChooseDbModalOpen] = useState(false);
  const [excelModalOpen, setExcelModalOpen] = useState(false);
  const [chartModalOpen, setChartModalOpen] = useState(false);
  const [isSwitchingContext, setIsSwitchingContext] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [localSchemaMeta, setLocalSchemaMeta] = useState<SchemaMetadata | null>(
    null
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const connMenuRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<MonacoEditor | null>(null);
  const monacoRef = useRef<MonacoInstance | null>(null);
  const completionDisposableRef = useRef<{ dispose: () => void } | null>(null);
  const schemaRef = useRef<SchemaMetadata | null>(null);
  const activeSchemaRef = useRef<string | undefined>(tab.activeSchema);
  const connectionIdRef = useRef<string>(tab.connectionId);
  const tableMetaLocalCacheRef = useRef<Map<string, TableMetadata>>(new Map());
  const tableMetaInFlightRef = useRef<
    Map<string, Promise<TableMetadata | null>>
  >(new Map());
  const isDraggingRef = useRef(false);

  const baseConnId = getBaseConnId(tab.connectionId);
  const activeConn = connections.find((c) => c.id === baseConnId) ?? null;
  const isConnected =
    connectedIds.includes(tab.connectionId) ||
    connectedIds.includes(baseConnId);

  const storeSchemaMeta =
    schemasMap[tab.connectionId] ?? schemasMap[baseConnId] ?? null;
  const effectiveMeta = storeSchemaMeta ?? localSchemaMeta;
  const effectiveSchema = resolveActiveSchemaName(
    effectiveMeta,
    tab.activeSchema
  );
  const effectiveDbName =
    getScopedDb(tab.connectionId) ??
    effectiveMeta?.databaseName ??
    activeConn?.database ??
    "";

  const hostLabel = activeConn?.host
    ? `${activeConn.host}${activeConn.port ? `:${activeConn.port}` : ""}`
    : activeConn?.engine === "sqlite"
    ? activeConn.database
    : "";

  const dbSchemaLabel =
    effectiveSchema && effectiveDbName
      ? `${effectiveSchema}@${effectiveDbName}`
      : effectiveDbName || "Select database";

  // Keep refs in sync for Monaco completion provider
  useEffect(() => {
    schemaRef.current = effectiveMeta;
  }, [effectiveMeta]);

  useEffect(() => {
    activeSchemaRef.current = effectiveSchema;
  }, [effectiveSchema]);

  useEffect(() => {
    connectionIdRef.current = tab.connectionId;
  }, [tab.connectionId]);

  // Seed local column cache from global store cache
  useEffect(() => {
    for (const [k, v] of Object.entries(tableMetadataCache)) {
      tableMetaLocalCacheRef.current.set(k, v);
    }
  }, [tableMetadataCache]);

  // Close connection dropdown on outside click
  useEffect(() => {
    if (!connMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (
        connMenuRef.current &&
        !connMenuRef.current.contains(e.target as Node)
      ) {
        setConnMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [connMenuOpen]);

  // Fetch schema metadata for schema-aware autocomplete whenever connection changes
  useEffect(() => {
    let active = true;
    api
      .getSchemaMetadata(tab.connectionId)
      .then((meta) => {
        if (active) {
          schemaRef.current = meta;
          setLocalSchemaMeta(meta);
        }
      })
      .catch(() => {
        // Ignore metadata fetch errors; SQL keywords still autocomplete
      });
    return () => {
      active = false;
    };
  }, [tab.connectionId]);

  /** Switches the active database connection for this SQL tab, connecting first if necessary. */
  const handleSelectConnection = async (targetConnId: string) => {
    setConnMenuOpen(false);
    if (getBaseConnId(tab.connectionId) === targetConnId) return;
    setIsSwitchingContext(true);
    setError(null);
    try {
      const targetAlreadyConnected = connectedIds.includes(targetConnId);
      if (!targetAlreadyConnected && connect) {
        await connect(targetConnId);
      }
      const freshState = useAppStore.getState();
      const targetMeta =
        freshState.schemas?.[targetConnId] ??
        Object.entries(freshState.schemas ?? {}).find(([k]) =>
          k.startsWith(`${targetConnId}::`)
        )?.[1];
      const nextConnId = targetMeta?.databaseName
        ? `${targetConnId}::${targetMeta.databaseName}`
        : targetConnId;
      const nextSchema = resolveActiveSchemaName(targetMeta ?? null, undefined);
      setSqlTabContext?.(tab.id, nextConnId, nextSchema);
    } finally {
      setIsSwitchingContext(false);
    }
  };

  /** Clears cached table metadata and refreshes schema information for autocomplete. */
  const handleRefreshContextMetadata = async () => {
    setIsSwitchingContext(true);
    try {
      const prefix = `${tab.connectionId}::`;
      for (const k of Array.from(tableMetaLocalCacheRef.current.keys())) {
        if (k.startsWith(prefix)) {
          tableMetaLocalCacheRef.current.delete(k);
        }
      }
      if (refreshSchema) {
        await refreshSchema(tab.connectionId);
      }
      const meta = await api.getSchemaMetadata(tab.connectionId);
      schemaRef.current = meta;
      setLocalSchemaMeta(meta);
    } catch {
      // ignore
    } finally {
      setIsSwitchingContext(false);
    }
  };

  // Cleanup Monaco completion provider on unmount
  useEffect(() => {
    return () => {
      completionDisposableRef.current?.dispose();
      completionDisposableRef.current = null;
    };
  }, []);

  /** Returns the currently selected SQL text or the semicolon-delimited statement at the cursor. */
  const getStatementToExecute = useCallback((): string => {
    const editor = editorRef.current;
    if (!editor) return sql.trim();

    const selection = editor.getSelection();
    const model = editor.getModel();
    if (selection && model && !selection.isEmpty()) {
      return model.getValueInRange(selection).trim();
    }

    const fullText = model ? model.getValue() : sql;
    const position = editor.getPosition();
    if (!model || !position) return fullText.trim();

    const offset = model.getOffsetAt(position);
    const before = fullText.slice(0, offset);
    const after = fullText.slice(offset);
    const startIdx = before.lastIndexOf(";") + 1;
    const nextSemi = after.indexOf(";");
    const endIdx = nextSemi === -1 ? fullText.length : offset + nextSemi;
    const stmt = fullText.slice(startIdx, endIdx).trim();
    return stmt || fullText.trim();
  }, [sql]);

  /** Executes the active SQL statement and updates the results panel and tab state. */
  const executeStatement = useCallback(async () => {
    const statement = getStatementToExecute();
    if (!statement) {
      const msg = "No SQL statement to execute.";
      setError(msg);
      updateTab?.(tab.id, { sqlError: msg });
      return;
    }
    setIsExecuting(true);
    setError(null);
    setScriptSummary(null);
    updateTab?.(tab.id, { sqlError: null, sqlScriptSummary: null });
    try {
      const res = tab.activeSchema
        ? await api.executeSql(tab.connectionId, statement, tab.activeSchema)
        : await api.executeSql(tab.connectionId, statement);
      setResult(res);
      setExecutedSql(statement);
      setDisabledWhereIds(new Set());
      setSelectedRows(new Set());
      setSelectionAnchorRow(null);
      updateTab?.(tab.id, {
        sqlResult: res,
        sqlExecutedSql: statement,
        sqlError: null,
        sqlScriptSummary: null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      updateTab?.(tab.id, { sqlError: msg });
    } finally {
      setIsExecuting(false);
    }
  }, [
    getStatementToExecute,
    tab.id,
    tab.connectionId,
    tab.activeSchema,
    updateTab,
  ]);

  /** Executes all semicolon-separated SQL statements sequentially and records a summary. */
  const executeScript = useCallback(async () => {
    const fullText = editorRef.current?.getModel()?.getValue() ?? sql;
    const statements = splitStatements(fullText);
    if (statements.length === 0) {
      const msg = "No SQL statements to execute.";
      setError(msg);
      updateTab?.(tab.id, { sqlError: msg });
      return;
    }
    setIsExecuting(true);
    setError(null);
    setScriptSummary(null);
    updateTab?.(tab.id, { sqlError: null, sqlScriptSummary: null });

    let lastResult: QueryResult | null = null;
    let lastStatement = "";
    let totalDuration = 0;
    let executedCount = 0;

    try {
      for (const stmt of statements) {
        const res = tab.activeSchema
          ? await api.executeSql(tab.connectionId, stmt, tab.activeSchema)
          : await api.executeSql(tab.connectionId, stmt);
        lastResult = res;
        lastStatement = stmt;
        totalDuration += res.durationMs;
        executedCount += 1;
      }
      const summary = `Executed ${executedCount} statement${executedCount === 1 ? "" : "s"} in ${totalDuration} ms`;
      if (lastResult) {
        setResult(lastResult);
        setExecutedSql(lastStatement);
        setDisabledWhereIds(new Set());
        setSelectedRows(new Set());
        setSelectionAnchorRow(null);
      }
      setScriptSummary(summary);
      updateTab?.(tab.id, {
        ...(lastResult
          ? { sqlResult: lastResult, sqlExecutedSql: lastStatement }
          : {}),
        sqlScriptSummary: summary,
        sqlError: null,
      });
    } catch (err) {
      const msg = `Failed at statement #${executedCount + 1}: ${
        err instanceof Error ? err.message : String(err)
      }`;
      setError(msg);
      updateTab?.(tab.id, { sqlError: msg });
    } finally {
      setIsExecuting(false);
    }
  }, [sql, tab.id, tab.connectionId, tab.activeSchema, updateTab]);

  const executeStatementRef = useRef(executeStatement);
  useEffect(() => {
    executeStatementRef.current = executeStatement;
  }, [executeStatement]);

  const existingBookmark = useMemo(() => {
    if (!tab.filePath) return null;
    return (
      scriptBookmarks.find(
        (b) =>
          b.filePath === tab.filePath &&
          b.connectionId === baseConnId &&
          b.databaseName === effectiveDbName
      ) ?? null
    );
  }, [scriptBookmarks, tab.filePath, baseConnId, effectiveDbName]);

  /** Saves the current SQL editor content to the tab's associated file. */
  const handleSave = useCallback(async () => {
    if (!saveSqlTab) return;
    setIsSaving(true);
    try {
      const currentSql = editorRef.current?.getModel()?.getValue() ?? sql;
      await saveSqlTab(tab.id, currentSql);
    } finally {
      setIsSaving(false);
    }
  }, [saveSqlTab, sql, tab.id]);

  /** Saves the current SQL editor content using a Save As file dialog. */
  const handleSaveAs = useCallback(async () => {
    if (!saveSqlTabAs) return;
    setIsSaving(true);
    try {
      const currentSql = editorRef.current?.getModel()?.getValue() ?? sql;
      await saveSqlTabAs(tab.id, currentSql);
    } finally {
      setIsSaving(false);
    }
  }, [saveSqlTabAs, sql, tab.id]);

  /** Adds or removes a bookmark for the current SQL script in the Scripts folder. */
  const handleToggleBookmark = useCallback(async () => {
    if (existingBookmark) {
      await removeScriptBookmark?.(existingBookmark.id);
      return;
    }
    if (!bookmarkSqlScript) return;
    const currentSql = editorRef.current?.getModel()?.getValue() ?? sql;
    await bookmarkSqlScript({
      tabId: tab.id,
      name: tab.title,
      filePath: tab.filePath,
      content: currentSql,
      connectionId: baseConnId,
      databaseName: effectiveDbName,
    });
  }, [
    existingBookmark,
    removeScriptBookmark,
    bookmarkSqlScript,
    sql,
    tab.id,
    tab.title,
    tab.filePath,
    baseConnId,
    effectiveDbName,
  ]);

  const handleSaveRef = useRef(handleSave);
  useEffect(() => {
    handleSaveRef.current = handleSave;
  }, [handleSave]);

  const handleSaveAsRef = useRef(handleSaveAs);
  useEffect(() => {
    handleSaveAsRef.current = handleSaveAs;
  }, [handleSaveAs]);

  /** Initializes the Monaco editor instance with execution/save keybindings and SQL completion provider. */
  const handleEditorMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      void executeStatementRef.current();
    });

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      void handleSaveRef.current();
    });

    editor.addCommand(
      monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyS,
      () => {
        void handleSaveAsRef.current();
      }
    );

    completionDisposableRef.current?.dispose();
    completionDisposableRef.current =
      monaco.languages.registerCompletionItemProvider("sql", {
        triggerCharacters: ["."],
        provideCompletionItems: async (model: any, position: any) => {
          if (model !== editor.getModel()) {
            return { suggestions: [] };
          }

          const word = model.getWordUntilPosition(position);
          const range = {
            startLineNumber: position.lineNumber,
            endLineNumber: position.lineNumber,
            startColumn: word.startColumn,
            endColumn: word.endColumn,
          };

          const fullSql: string = model.getValue();
          const cursorOffset: number = model.getOffsetAt(position);
          const textBeforeCursor = fullSql.slice(0, cursorOffset);
          const currentConnId = connectionIdRef.current;

          const getTableMeta = async (
            tableKey: string
          ): Promise<TableMetadata | null> => {
            const cacheKey = `${currentConnId}::${tableKey}`;
            const cached = tableMetaLocalCacheRef.current.get(cacheKey);
            if (cached) return cached;

            const existingInFlight =
              tableMetaInFlightRef.current.get(cacheKey);
            if (existingInFlight) return existingInFlight;

            const promise = api
              .getTableMetadata(currentConnId, tableKey)
              .then((meta) => {
                tableMetaLocalCacheRef.current.set(cacheKey, meta);
                return meta;
              })
              .catch(() => null)
              .finally(() => {
                tableMetaInFlightRef.current.delete(cacheKey);
              });

            tableMetaInFlightRef.current.set(cacheKey, promise);
            return promise;
          };

          const items = await buildSqlCompletions({
            fullSql,
            textBeforeCursor,
            cursorOffset,
            schemaMetadata: schemaRef.current,
            activeSchema: activeSchemaRef.current,
            getTableMetadata: getTableMeta,
          });

          const kindMap = {
            keyword: monaco.languages.CompletionItemKind.Keyword,
            schema: monaco.languages.CompletionItemKind.Module,
            table: monaco.languages.CompletionItemKind.Class,
            view: monaco.languages.CompletionItemKind.Interface,
            column: monaco.languages.CompletionItemKind.Field,
            function: monaco.languages.CompletionItemKind.Function,
            sequence: monaco.languages.CompletionItemKind.Constant,
          };

          return {
            suggestions: items.map((item) => ({
              label: item.label,
              kind: kindMap[item.kind],
              insertText: item.insertText,
              filterText: item.filterText,
              detail: item.detail,
              documentation: item.documentation,
              sortText: item.sortText,
              range,
            })),
          };
        },
      });
  };

  /** Formats the SQL text in the editor and marks the tab as dirty. */
  const handleFormat = () => {
    const current = editorRef.current?.getModel()?.getValue() ?? sql;
    const formatted = formatSql(current);
    setSql(formatted);
    editorRef.current?.setValue(formatted);
    updateTab?.(tab.id, { sqlContent: formatted, dirty: true });
  };

  /** Clears the SQL editor content along with any displayed errors or script summaries. */
  const handleClear = () => {
    setSql("");
    editorRef.current?.setValue("");
    updateTab?.(tab.id, {
      sqlContent: "",
      dirty: true,
      sqlError: null,
      sqlScriptSummary: null,
    });
    setError(null);
    setScriptSummary(null);
  };

  /** Exports the current query result set to a downloadable CSV file. */
  const handleExportCsv = () => {
    if (!result) return;
    const escapeCsv = (val: string | number | boolean | null) => {
      if (val === null || val === undefined) return "";
      const str = String(val);
      if (/[",\n\r]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };
    const header = result.columns.map((c) => escapeCsv(c.name)).join(",");
    const lines = result.rows.map((row) => row.map(escapeCsv).join(","));
    downloadBlob(
      [header, ...lines].join("\n"),
      `${tab.title || "query"}.csv`,
      "text/csv;charset=utf-8;"
    );
  };

  /** Exports the current query result set to a downloadable JSON file. */
  const handleExportJson = () => {
    if (!result) return;
    const objects = result.rows.map((row) => {
      const obj: Record<string, string | number | boolean | null> = {};
      result.columns.forEach((col, idx) => {
        obj[col.name] = row[idx] ?? null;
      });
      return obj;
    });
    downloadBlob(
      JSON.stringify(objects, null, 2),
      `${tab.title || "query"}.json`,
      "application/json;charset=utf-8;"
    );
  };

  /** Exports the current query result set to a downloadable HTML table file. */
  const handleExportHtml = () => {
    if (!result) return;
    const baseTitle = (tab.title || "query").replace(
      /\.(sql|html|xlsx|csv|json)$/i,
      ""
    );
    exportToHtmlFile({
      fileName: baseTitle,
      title: baseTitle || "Query Results",
      columns: result.columns,
      rows: result.rows,
    });
  };

  const isHorizontalDock = resultDock === "left" || resultDock === "right";
  const resultsFirst = resultDock === "top" || resultDock === "left";

  /** Begins dragging the split divider to resize the editor and results panes. */
  const handleDividerMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    isDraggingRef.current = true;
    document.body.style.cursor = isHorizontalDock ? "col-resize" : "row-resize";
    document.body.style.userSelect = "none";

    const onMouseMove = (moveEvent: MouseEvent) => {
      if (!isDraggingRef.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const rawPct = isHorizontalDock
        ? ((moveEvent.clientX - rect.left) / rect.width) * 100
        : ((moveEvent.clientY - rect.top) / rect.height) * 100;
      const editorPct = resultsFirst ? 100 - rawPct : rawPct;
      setEditorSizePct(Math.max(20, Math.min(82, editorPct)));
    };

    const onMouseUp = () => {
      isDraggingRef.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  const isResultDrag = (e: React.DragEvent) =>
    isDraggingResult ||
    Array.from(e.dataTransfer.types).includes(RESULT_DRAG_MIME);

  const handleContainerDragOver = (e: React.DragEvent) => {
    if (!isResultDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    const dists: Array<[ResultDock, number]> = [
      ["left", x],
      ["right", 1 - x],
      ["top", y],
      ["bottom", 1 - y],
    ];
    dists.sort((a, b) => a[1] - b[1]);
    const nextDock = dists[0][0];
    if (nextDock !== resultDropPreview) {
      setResultDropPreview(nextDock);
    }
  };

  const handleContainerDragLeave = (e: React.DragEvent) => {
    if (!isResultDrag(e)) return;
    if (!containerRef.current?.contains(e.relatedTarget as Node)) {
      setResultDropPreview(null);
    }
  };

  const handleContainerDrop = (e: React.DragEvent) => {
    if (!isResultDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (resultDropPreview) {
      setResultDock(resultDropPreview);
    }
    setResultDropPreview(null);
    setIsDraggingResult(false);
  };

  /** Updates selected result rows, supporting Shift range and Cmd/Ctrl multi-select. */
  const handleResultRowClick = useCallback(
    (rowIdx: number, e: React.MouseEvent) => {
      const isShift = e.shiftKey;
      const isMod = e.metaKey || e.ctrlKey;
      if (isShift) {
        e.preventDefault();
        const anchor = selectionAnchorRow ?? rowIdx;
        const start = Math.min(anchor, rowIdx);
        const end = Math.max(anchor, rowIdx);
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
          if (next.has(rowIdx)) next.delete(rowIdx);
          else next.add(rowIdx);
          return next;
        });
        setSelectionAnchorRow(rowIdx);
      } else {
        setSelectedRows(new Set([rowIdx]));
        setSelectionAnchorRow(rowIdx);
      }
    },
    [selectionAnchorRow]
  );

  const sortedSelectedRows = useMemo(() => {
    const total = result?.rows.length ?? 0;
    return Array.from(selectedRows)
      .filter((r) => r >= 0 && r < total)
      .sort((a, b) => a - b);
  }, [selectedRows, result]);

  const recordRowIndices = useMemo(() => {
    if (sortedSelectedRows.length > 0) return sortedSelectedRows;
    if (result && result.rows.length > 0) return [0];
    return [];
  }, [sortedSelectedRows, result]);

  const whereConditions = useMemo(
    () => parseWhereConditions(executedSql),
    [executedSql]
  );

  const activeWhereConditions = useMemo(() => {
    if (!whereHighlightEnabled) return [];
    return whereConditions.filter((c) => !disabledWhereIds.has(c.id));
  }, [whereHighlightEnabled, whereConditions, disabledWhereIds]);

  const columnWhereMap = useMemo(() => {
    const map = new Map<string, WhereCondition[]>();
    for (const cond of activeWhereConditions) {
      const existing = map.get(cond.column) ?? [];
      existing.push(cond);
      map.set(cond.column, existing);
    }
    return map;
  }, [activeWhereConditions]);

  const toggleWhereConditionId = useCallback((id: string) => {
    setDisabledWhereIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const editorPane = (
    <SqlEditorPane
      isHorizontalDock={isHorizontalDock}
      editorSizePct={editorSizePct}
      isExecuting={isExecuting}
      monacoTheme={monacoTheme}
      sql={sql}
      onExecuteStatement={() => void executeStatement()}
      onExecuteScript={() => void executeScript()}
      onFormat={handleFormat}
      onClear={handleClear}
      onChangeSql={(nextVal) => {
        setSql(nextVal);
        updateTab?.(tab.id, { sqlContent: nextVal, dirty: true });
      }}
      onMount={handleEditorMount}
    />
  );

  const resultsPane = (
    <SqlResultsPane
      tabId={tab.id}
      result={result}
      scriptSummary={scriptSummary}
      error={error}
      isExecuting={isExecuting}
      isHorizontalDock={isHorizontalDock}
      resultViewMode={resultViewMode}
      setResultViewMode={setResultViewMode}
      setResultDock={setResultDock}
      setIsDraggingResult={setIsDraggingResult}
      setResultDropPreview={setResultDropPreview}
      selectedRows={selectedRows}
      setSelectedRows={setSelectedRows}
      setSelectionAnchorRow={setSelectionAnchorRow}
      sortedSelectedRows={sortedSelectedRows}
      recordRowIndices={recordRowIndices}
      whereConditions={whereConditions}
      activeWhereConditions={activeWhereConditions}
      columnWhereMap={columnWhereMap}
      whereHighlightEnabled={whereHighlightEnabled}
      setWhereHighlightEnabled={setWhereHighlightEnabled}
      disabledWhereIds={disabledWhereIds}
      onToggleWhereConditionId={toggleWhereConditionId}
      onResultRowClick={handleResultRowClick}
      onDismissError={() => {
        setError(null);
        updateTab?.(tab.id, { sqlError: null });
      }}
      onExportCsv={handleExportCsv}
      onExportJson={handleExportJson}
      onExportHtml={handleExportHtml}
      onOpenChartModal={() => setChartModalOpen(true)}
      onOpenExcelModal={() => setExcelModalOpen(true)}
    />
  );

  const dockOverlayStyle: Record<ResultDock, string> = {
    left: "left-0 top-0 bottom-0 w-1/2",
    right: "right-0 top-0 bottom-0 w-1/2",
    top: "top-0 left-0 right-0 h-1/2",
    bottom: "bottom-0 left-0 right-0 h-1/2",
  };

  const dockOverlayLabel: Record<ResultDock, string> = {
    left: "Dock Results Left",
    right: "Dock Results Right",
    top: "Dock Results Top",
    bottom: "Dock Results Bottom",
  };

  return (
    <div
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "s") {
          e.preventDefault();
          e.stopPropagation();
          if (e.shiftKey) {
            void handleSaveAs();
          } else {
            void handleSave();
          }
        }
      }}
      className="flex flex-col h-full w-full bg-[#1e1f22] text-[#dfe1e5] select-none overflow-hidden"
    >
      <SqlContextBar
        tab={tab}
        connections={connections}
        connectedIds={connectedIds}
        baseConnId={baseConnId}
        activeConn={activeConn}
        isConnected={isConnected}
        hostLabel={hostLabel}
        dbSchemaLabel={dbSchemaLabel}
        effectiveMeta={effectiveMeta}
        effectiveSchema={effectiveSchema}
        connMenuOpen={connMenuOpen}
        setConnMenuOpen={setConnMenuOpen}
        connMenuRef={connMenuRef}
        isSwitchingContext={isSwitchingContext}
        isSaving={isSaving}
        existingBookmark={existingBookmark}
        onSelectConnection={(id) => void handleSelectConnection(id)}
        onOpenChooseDbModal={() => setChooseDbModalOpen(true)}
        onRefreshMetadata={() => void handleRefreshContextMetadata()}
        onOpenFile={() => void openSqlFileFromDisk?.(tab.connectionId)}
        onSave={() => void handleSave()}
        onSaveAs={() => void handleSaveAs()}
        onToggleBookmark={() => void handleToggleBookmark()}
      />

      {/* Editor + Results Split Area */}
      <div
        ref={containerRef}
        onDragOver={handleContainerDragOver}
        onDragLeave={handleContainerDragLeave}
        onDrop={handleContainerDrop}
        className={`relative flex flex-1 min-h-0 min-w-0 overflow-hidden ${
          isHorizontalDock ? "flex-row" : "flex-col"
        }`}
      >
        {resultDropPreview && (
          <div className="pointer-events-none absolute inset-0 z-30">
            <div
              className={`absolute ${dockOverlayStyle[resultDropPreview]} bg-[#3574f0]/25 border-2 border-[#3574f0] transition-all duration-75 flex items-center justify-center`}
            >
              <span className="px-2.5 py-1 rounded bg-[#1e1f22]/90 border border-[#3574f0] text-[#dfe1e5] text-xs font-medium shadow-lg">
                {dockOverlayLabel[resultDropPreview]}
              </span>
            </div>
          </div>
        )}

        {resultsFirst ? resultsPane : editorPane}

        {/* Resizable Split Divider */}
        <div
          onMouseDown={handleDividerMouseDown}
          className={`bg-[#2b2d30] hover:bg-[#3574f0] transition-colors shrink-0 ${
            isHorizontalDock
              ? "w-1.5 h-full cursor-col-resize border-x border-[#393b40]"
              : "h-1.5 w-full cursor-row-resize border-y border-[#393b40]"
          }`}
          title="Drag to resize editor and results"
        />

        {resultsFirst ? editorPane : resultsPane}
      </div>

      {/* Choose Database/Schema Modal */}
      {chooseDbModalOpen && (
        <ChooseDatabaseSchemaModal
          connectionId={tab.connectionId}
          currentSchema={effectiveSchema}
          onSelect={(nextConnId, nextSchema) => {
            setSqlTabContext?.(tab.id, nextConnId, nextSchema);
          }}
          onClose={() => setChooseDbModalOpen(false)}
        />
      )}

      {/* Excel & Styled HTML Export Modal */}
      {excelModalOpen && result && (
        <ExcelExportModal
          isOpen={excelModalOpen}
          onClose={() => setExcelModalOpen(false)}
          defaultName={tab.title || "query"}
          columns={result.columns}
          rows={result.rows}
        />
      )}

      {/* Pivot & Multi-Chart Studio Modal */}
      {chartModalOpen && result && (
        <ChartPivotModal
          isOpen={chartModalOpen}
          onClose={() => setChartModalOpen(false)}
          defaultName={tab.title || "query"}
          columns={result.columns}
          rows={result.rows}
        />
      )}
    </div>
  );
};

export default SqlEditorTab;
