import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  X,
  Table2,
  FileCode2,
  FolderOpen,
  Puzzle,
  Database,
  User,
  Plus,
  Columns2,
  Rows2,
  GripVertical,
  Activity,
  Loader2,
  AlertCircle,
  RefreshCw,
} from "lucide-react";
import {
  useAppStore,
  getBaseConnectionId,
  getScopedDatabaseName,
} from "../../store/useAppStore";
import { TableEditor } from "../editors/TableEditor";
import { SqlEditorTab } from "../editors/SqlEditorTab";
import { ExtensionsTab } from "../editors/ExtensionsTab";
import { DatabasePropertiesTab } from "../editors/DatabasePropertiesTab";
import { RolePropertiesTab } from "../editors/RolePropertiesTab";
import { MonitoringTab } from "../editors/MonitoringTab";
import type {
  DropPosition,
  EditorTab,
  LayoutNode,
  LeafNode,
  SplitNode,
} from "../../types";

interface DragState {
  tabId: string;
  tabTitle: string;
  tabType: EditorTab["type"];
  clientX: number;
  clientY: number;
}

type DropTarget =
  | { kind: "tabbar"; paneId: string; insertIndex: number }
  | { kind: "pane"; paneId: string; position: DropPosition }
  | null;

/** Renders an icon corresponding to the given editor tab type. */
function TabIcon({ type }: { type: EditorTab["type"] }) {
  if (type === "table")
    return <Table2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
  if (type === "sql")
    return <FileCode2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
  if (type === "database")
    return <Database className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
  if (type === "role")
    return <User className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
  if (type === "monitoring")
    return <Activity className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
  return <Puzzle className="w-3.5 h-3.5 text-purple-400 shrink-0" />;
}

/**
 * Determines which drop zone (edge split or center) a pointer coordinate
 * falls into relative to a pane's bounding rectangle.
 */
function computeDropPosition(
  clientX: number,
  clientY: number,
  rect: DOMRect
): DropPosition {
  const x = (clientX - rect.left) / rect.width;
  const y = (clientY - rect.top) / rect.height;

  const edge = 0.28;
  const distLeft = x;
  const distRight = 1 - x;
  const distTop = y;
  const distBottom = 1 - y;
  const minDist = Math.min(distLeft, distRight, distTop, distBottom);

  if (minDist > edge) return "center";
  if (minDist === distLeft) return "left";
  if (minDist === distRight) return "right";
  if (minDist === distTop) return "top";
  return "bottom";
}

/**
 * Hit-tests the element under the pointer to resolve whether a dragged tab
 * would drop onto a tab bar (reorder) or a pane body (split/move).
 */
function hitTestDropTarget(clientX: number, clientY: number): DropTarget {
  const el = document.elementFromPoint(clientX, clientY);
  if (!el) return null;

  const tabbarEl = el.closest<HTMLElement>("[data-drop-tabbar]");
  if (tabbarEl) {
    const paneId = tabbarEl.dataset.dropTabbar;
    if (paneId) {
      const tabEls = Array.from(
        tabbarEl.querySelectorAll<HTMLElement>("[data-drop-tab-index]")
      );
      let insertIndex = tabEls.length;
      for (let i = 0; i < tabEls.length; i++) {
        const rect = tabEls[i].getBoundingClientRect();
        const midX = rect.left + rect.width / 2;
        if (clientX < midX) {
          insertIndex = i;
          break;
        }
      }
      return { kind: "tabbar", paneId, insertIndex };
    }
  }

  const paneEl = el.closest<HTMLElement>("[data-drop-pane]");
  if (paneEl) {
    const paneId = paneEl.dataset.dropPane;
    if (paneId) {
      const rect = paneEl.getBoundingClientRect();
      const position = computeDropPosition(clientX, clientY, rect);
      return { kind: "pane", paneId, position };
    }
  }

  return null;
}

/** Renders the translucent visual indicator for the active pane drop zone. */
function DropOverlay({ position }: { position: DropPosition }) {
  const styleMap: Record<DropPosition, string> = {
    left: "left-0 top-0 bottom-0 w-1/2",
    right: "right-0 top-0 bottom-0 w-1/2",
    top: "top-0 left-0 right-0 h-1/2",
    bottom: "bottom-0 left-0 right-0 h-1/2",
    center: "inset-0",
  };

  const labelMap: Record<DropPosition, string> = {
    left: "Split Left",
    right: "Split Right",
    top: "Split Up",
    bottom: "Split Down",
    center: "Move Here",
  };

  return (
    <div className="pointer-events-none absolute inset-0 z-30">
      <div
        className={`absolute ${styleMap[position]} bg-[#007acc]/25 border-2 border-[#007acc] transition-all duration-75 flex items-center justify-center`}
      >
        <span className="px-2.5 py-1 rounded bg-[#1e1e1e]/90 border border-[#007acc] text-[#dfe1e5] text-xs font-medium shadow-lg">
          {labelMap[position]}
        </span>
      </div>
    </div>
  );
}

/**
 * Renders a single leaf editor pane with its tab bar, quick split buttons,
 * drop zone overlay, and active editor content (or empty state).
 */
function LeafPane({
  node,
  tabMap,
  isActivePane,
  draggingTabId,
  dropTarget,
  onTabPointerDown,
}: {
  node: LeafNode;
  tabMap: Map<string, EditorTab>;
  isActivePane: boolean;
  draggingTabId: string | null;
  dropTarget: DropTarget;
  onTabPointerDown: (e: React.PointerEvent, tab: EditorTab) => void;
}) {
  const {
    connections,
    connectedIds,
    connectingIds,
    pendingReconnectIds,
    connectionErrors,
    schemas,
    connect,
    switchDatabase,
    setActiveTab,
    setActivePane,
    closeTab,
    openSqlTab,
    openSqlFileFromDisk,
    setModal,
    splitPane,
  } = useAppStore();

  const paneTabs = node.tabIds
    .map((id) => tabMap.get(id))
    .filter((t): t is EditorTab => Boolean(t));

  const activeTab =
    paneTabs.find((t) => t.id === node.activeTabId) ?? paneTabs[0] ?? null;

  const activeTabBaseId = activeTab
    ? getBaseConnectionId(activeTab.connectionId)
    : null;
  const activeTabScopedDb = activeTab
    ? getScopedDatabaseName(activeTab.connectionId)
    : null;
  const activeTabConn = activeTabBaseId
    ? connections.find((c) => c.id === activeTabBaseId)
    : undefined;
  const isTabConnected = activeTab
    ? connectedIds.includes(activeTab.connectionId)
    : false;
  const isTabReconnecting = Boolean(
    activeTab &&
      activeTab.type !== "sql" &&
      !isTabConnected &&
      (connectingIds.includes(activeTab.connectionId) ||
        (activeTabBaseId && connectingIds.includes(activeTabBaseId)) ||
        pendingReconnectIds.includes(activeTab.connectionId) ||
        (activeTabBaseId && pendingReconnectIds.includes(activeTabBaseId)))
  );
  const tabReconnectError =
    activeTab && activeTab.type !== "sql" && !isTabConnected
      ? connectionErrors[activeTab.connectionId] ??
        (activeTabBaseId ? connectionErrors[activeTabBaseId] : undefined)
      : undefined;

  const dropPosition =
    dropTarget?.kind === "pane" && dropTarget.paneId === node.id
      ? dropTarget.position
      : null;

  const tabBarDragOverIdx =
    dropTarget?.kind === "tabbar" && dropTarget.paneId === node.id
      ? dropTarget.insertIndex
      : null;

  return (
    <div
      onMouseDown={() => {
        if (!isActivePane) setActivePane(node.id);
      }}
      className={`flex-1 flex flex-col min-w-0 min-h-0 bg-[#1e1e1e] ${
        isActivePane ? "" : "opacity-95"
      }`}
    >
      {/* Tab Bar */}
      <div
        data-drop-tabbar={node.id}
        className={`h-8 bg-[#252526] border-b flex items-center justify-between shrink-0 ${
          isActivePane ? "border-[#3c3c3c]" : "border-[#333333]"
        }`}
      >
        <div className="flex items-center h-full overflow-x-auto min-w-0 flex-1">
          {paneTabs.map((tab, idx) => {
            const isActive = activeTab?.id === tab.id;
            const isDraggingThis = draggingTabId === tab.id;
            const isDragTargetBefore = tabBarDragOverIdx === idx;
            const isDragTargetAfter =
              tabBarDragOverIdx === paneTabs.length &&
              idx === paneTabs.length - 1;
            const baseId = getBaseConnectionId(tab.connectionId);
            const tabConn = connections.find((c) => c.id === baseId);
            const tabDb =
              getScopedDatabaseName(tab.connectionId) ??
              schemas[tab.connectionId]?.databaseName ??
              schemas[baseId]?.databaseName ??
              tabConn?.database;
            const tabTooltip =
              tab.type === "sql" && tabConn
                ? `${tabConn.name}${
                    tabConn.host
                      ? ` (${tabConn.host}${
                          tabConn.port ? `:${tabConn.port}` : ""
                        })`
                      : ""
                  } • ${
                    tab.activeSchema && tabDb
                      ? `${tab.activeSchema}@${tabDb}`
                      : tabDb ?? ""
                  }${tab.filePath ? `\n${tab.filePath}` : ""} — Drag tab to split or reorder`
                : "Drag tab to split vertically, horizontally, or reorder";
            return (
              <div
                key={tab.id}
                data-drop-tab-index={idx}
                onPointerDown={(e) => onTabPointerDown(e, tab)}
                onClick={() => setActiveTab(tab.id, node.id)}
                title={tabTooltip}
                className={`group h-full flex items-center gap-1.5 px-2.5 border-r border-[#333333] cursor-grab active:cursor-grabbing text-xs shrink-0 max-w-[280px] select-none ${
                  isDraggingThis ? "opacity-40" : ""
                } ${isDragTargetBefore ? "border-l-2 border-l-[#007acc]" : ""} ${
                  isDragTargetAfter ? "border-r-2 border-r-[#007acc]" : ""
                } ${
                  isActive
                    ? isActivePane
                      ? "bg-[#1e1e1e] text-white border-t-2 border-t-[#007acc]"
                      : "bg-[#1e1e1e] text-[#cccccc] border-t-2 border-t-[#555555]"
                    : "bg-[#2d2d30] text-[#969696] hover:bg-[#2a2d2e] hover:text-[#d4d4d4]"
                }`}
              >
                <GripVertical className="w-3 h-3 text-[#666666] opacity-0 group-hover:opacity-100 -ml-1 shrink-0" />
                <TabIcon type={tab.type} />
                {tab.type === "sql" && tabConn && (
                  <span className="text-[11px] text-[#858585] shrink-0 max-w-[110px] truncate">
                    &lt;{tabConn.name}&gt;
                  </span>
                )}
                <span className="truncate">{tab.title}</span>
                {tab.dirty && (
                  <span
                    title="Unsaved changes"
                    className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                  />
                )}
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }}
                  title="Close Tab"
                  className="p-0.5 rounded hover:bg-white/10 text-[#969696] hover:text-white"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>

        {/* Pane Quick Split Actions */}
        {paneTabs.length > 0 && (
          <div className="flex items-center gap-0.5 px-1.5 shrink-0 border-l border-[#333333] h-full">
            <button
              type="button"
              onClick={() => splitPane("horizontal", node.id)}
              title="Split Right (Horizontal)"
              className="p-1 rounded hover:bg-[#3e3e42] text-[#969696] hover:text-white transition-colors"
            >
              <Columns2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => splitPane("vertical", node.id)}
              title="Split Down (Vertical)"
              className="p-1 rounded hover:bg-[#3e3e42] text-[#969696] hover:text-white transition-colors"
            >
              <Rows2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Tab Content + Drop Zone */}
      <div
        data-drop-pane={node.id}
        className="flex-1 min-h-0 overflow-hidden relative"
      >
        {dropPosition && <DropOverlay position={dropPosition} />}

        {!activeTab ? (
          <div className="h-full flex flex-col items-center justify-center text-[#858585] gap-3 p-6">
            <Database className="w-10 h-10 opacity-30" />
            <div className="text-sm font-medium text-[#cccccc]">
              No Open Editors
            </div>
            <p className="text-xs text-center max-w-xs">
              Select a table from the Database Navigator, open a SQL script, or
              drag a tab here to split.
            </p>
            <div className="flex items-center gap-2 mt-1">
              <button
                onClick={() => openSqlTab(undefined, "", undefined, node.id)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#007acc] hover:bg-[#1f8ad2] text-white text-xs"
              >
                <FileCode2 className="w-3.5 h-3.5" />
                New SQL Script
              </button>
              <button
                onClick={() => void openSqlFileFromDisk(undefined, node.id)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#333337] hover:bg-[#3e3e42] text-[#d4d4d4] text-xs border border-[#454545]"
              >
                <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                Open SQL File
              </button>
              <button
                onClick={() => setModal("newConnection", true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#333337] hover:bg-[#3e3e42] text-[#d4d4d4] text-xs border border-[#454545]"
              >
                <Plus className="w-3.5 h-3.5" />
                New Connection
              </button>
            </div>
          </div>
        ) : isTabReconnecting ? (
          <div className="h-full flex flex-col items-center justify-center text-[#969696] gap-3 p-6">
            <Loader2 className="w-6 h-6 animate-spin text-[#007acc]" />
            <div className="text-xs text-[#cccccc]">
              Reconnecting to{" "}
              <span className="font-medium text-white">
                {activeTabConn?.name ?? activeTab.connectionId}
                {activeTabScopedDb ? ` / ${activeTabScopedDb}` : ""}
              </span>
              ...
            </div>
          </div>
        ) : tabReconnectError ? (
          <div className="h-full flex flex-col items-center justify-center text-[#969696] gap-3 p-6">
            <AlertCircle className="w-7 h-7 text-amber-400/90" />
            <div className="text-sm font-medium text-[#dfe1e5]">
              Couldn&apos;t reconnect to{" "}
              {activeTabConn?.name ?? activeTab.connectionId}
              {activeTabScopedDb ? ` / ${activeTabScopedDb}` : ""}
            </div>
            <p className="text-xs text-center text-[#969696] max-w-md break-words">
              {tabReconnectError}
            </p>
            <button
              type="button"
              onClick={() => {
                if (!activeTabBaseId) return;
                if (activeTabScopedDb && !connectedIds.includes(activeTabBaseId)) {
                  void connect(activeTabBaseId).then((ok) => {
                    if (ok) void switchDatabase(activeTabBaseId, activeTabScopedDb);
                  });
                } else if (activeTabScopedDb) {
                  void switchDatabase(activeTabBaseId, activeTabScopedDb);
                } else {
                  void connect(activeTabBaseId);
                }
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#007acc] hover:bg-[#1f8ad2] text-white text-xs cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Reconnect
            </button>
          </div>
        ) : activeTab.type === "table" ? (
          <TableEditor key={activeTab.id} tab={activeTab} />
        ) : activeTab.type === "sql" ? (
          <SqlEditorTab key={activeTab.id} tab={activeTab} />
        ) : activeTab.type === "database" ? (
          <DatabasePropertiesTab key={activeTab.id} tab={activeTab} />
        ) : activeTab.type === "role" ? (
          <RolePropertiesTab key={activeTab.id} tab={activeTab} />
        ) : activeTab.type === "monitoring" ? (
          <MonitoringTab key={activeTab.id} tab={activeTab} />
        ) : (
          <ExtensionsTab key={activeTab.id} tab={activeTab} />
        )}
      </div>
    </div>
  );
}

/**
 * Renders a resizable split layout node containing two child layout nodes
 * separated by a draggable divider.
 */
function SplitContainer({
  node,
  tabMap,
  activePaneId,
  draggingTabId,
  dropTarget,
  onTabPointerDown,
}: {
  node: SplitNode;
  tabMap: Map<string, EditorTab>;
  activePaneId: string;
  draggingTabId: string | null;
  dropTarget: DropTarget;
  onTabPointerDown: (e: React.PointerEvent, tab: EditorTab) => void;
}) {
  const resizeSplit = useAppStore((s) => s.resizeSplit);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const isHorizontal = node.direction === "horizontal";

  /** Starts a drag interaction on the split divider to resize both panes. */
  const handleDividerMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    document.body.style.cursor = isHorizontal ? "col-resize" : "row-resize";
    document.body.style.userSelect = "none";

    const onMouseMove = (moveEvent: MouseEvent) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const ratio = isHorizontal
        ? (moveEvent.clientX - rect.left) / rect.width
        : (moveEvent.clientY - rect.top) / rect.height;
      resizeSplit(node.id, ratio);
    };

    const onMouseUp = () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  return (
    <div
      ref={containerRef}
      className={`flex flex-1 min-w-0 min-h-0 overflow-hidden ${
        isHorizontal ? "flex-row" : "flex-col"
      }`}
    >
      <div
        className="flex min-w-0 min-h-0 overflow-hidden"
        style={{ flexBasis: `${node.ratio * 100}%`, flexGrow: 0, flexShrink: 0 }}
      >
        <LayoutRenderer
          node={node.first}
          tabMap={tabMap}
          activePaneId={activePaneId}
          draggingTabId={draggingTabId}
          dropTarget={dropTarget}
          onTabPointerDown={onTabPointerDown}
        />
      </div>

      <div
        onMouseDown={handleDividerMouseDown}
        title={isHorizontal ? "Drag to resize panes" : "Drag to resize panes"}
        className={`shrink-0 bg-[#3c3c3c] hover:bg-[#007acc] transition-colors ${
          isHorizontal ? "w-1 cursor-col-resize" : "h-1 cursor-row-resize"
        }`}
      />

      <div className="flex flex-1 min-w-0 min-h-0 overflow-hidden">
        <LayoutRenderer
          node={node.second}
          tabMap={tabMap}
          activePaneId={activePaneId}
          draggingTabId={draggingTabId}
          dropTarget={dropTarget}
          onTabPointerDown={onTabPointerDown}
        />
      </div>
    </div>
  );
}

/** Recursively renders a layout tree node as either a leaf pane or split container. */
function LayoutRenderer({
  node,
  tabMap,
  activePaneId,
  draggingTabId,
  dropTarget,
  onTabPointerDown,
}: {
  node: LayoutNode;
  tabMap: Map<string, EditorTab>;
  activePaneId: string;
  draggingTabId: string | null;
  dropTarget: DropTarget;
  onTabPointerDown: (e: React.PointerEvent, tab: EditorTab) => void;
}) {
  if (node.type === "leaf") {
    return (
      <LeafPane
        node={node}
        tabMap={tabMap}
        isActivePane={node.id === activePaneId}
        draggingTabId={draggingTabId}
        dropTarget={dropTarget}
        onTabPointerDown={onTabPointerDown}
      />
    );
  }
  return (
    <SplitContainer
      node={node}
      tabMap={tabMap}
      activePaneId={activePaneId}
      draggingTabId={draggingTabId}
      dropTarget={dropTarget}
      onTabPointerDown={onTabPointerDown}
    />
  );
}

/**
 * Renders the main editor workspace managing the split-pane layout tree
 * and pointer-based tab drag-and-drop interactions.
 */
export function EditorWorkspace() {
  const { tabs, layout, activePaneId, dropTabOnPane } = useAppStore();
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
    };
  }, []);

  const handleTabPointerDown = useCallback(
    (e: React.PointerEvent, tab: EditorTab) => {
      if (e.button !== 0) return;

      const startX = e.clientX;
      const startY = e.clientY;
      let isDragging = false;
      let currentTarget: DropTarget = null;

      const cleanup = () => {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("keydown", onKeyDown);
        document.body.style.userSelect = "";
        document.body.style.cursor = "";
        setDragState(null);
        setDropTarget(null);
        cleanupRef.current = null;
      };

      const onPointerMove = (moveEvent: PointerEvent) => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;

        if (!isDragging) {
          if (Math.hypot(dx, dy) < 5) return;
          isDragging = true;
          document.body.style.userSelect = "none";
          document.body.style.cursor = "grabbing";
        }

        setDragState({
          tabId: tab.id,
          tabTitle: tab.title,
          tabType: tab.type,
          clientX: moveEvent.clientX,
          clientY: moveEvent.clientY,
        });

        const nextTarget = hitTestDropTarget(
          moveEvent.clientX,
          moveEvent.clientY
        );
        currentTarget = nextTarget;
        setDropTarget(nextTarget);
      };

      const onPointerUp = () => {
        const wasDragging = isDragging;
        const finalTarget = currentTarget;
        cleanup();

        if (wasDragging && finalTarget) {
          if (finalTarget.kind === "tabbar") {
            dropTabOnPane(
              tab.id,
              finalTarget.paneId,
              "center",
              finalTarget.insertIndex
            );
          } else {
            dropTabOnPane(tab.id, finalTarget.paneId, finalTarget.position);
          }
        }
      };

      const onCancel = () => {
        cleanup();
      };

      const onKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key === "Escape") {
          cleanup();
        }
      };

      cleanupRef.current?.();
      cleanupRef.current = cleanup;
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("keydown", onKeyDown);
    },
    [dropTabOnPane]
  );

  const tabMap = new Map<string, EditorTab>();
  for (const tab of tabs) {
    tabMap.set(tab.id, tab);
  }

  return (
    <main className="flex-1 flex min-w-0 min-h-0 overflow-hidden">
      <LayoutRenderer
        node={layout}
        tabMap={tabMap}
        activePaneId={activePaneId}
        draggingTabId={dragState?.tabId ?? null}
        dropTarget={dropTarget}
        onTabPointerDown={handleTabPointerDown}
      />

      {dragState && (
        <div
          className="pointer-events-none fixed z-50 flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#252526]/95 border border-[#007acc] text-xs text-white shadow-xl"
          style={{
            left: dragState.clientX + 12,
            top: dragState.clientY + 12,
          }}
        >
          <TabIcon type={dragState.tabType} />
          <span className="max-w-[180px] truncate">{dragState.tabTitle}</span>
        </div>
      )}
    </main>
  );
}
