/**
 * @module store/slices/connectionSlice
 *
 * Manages saved database connections, connection folders, active connection
 * lifecycle, schema metadata, and per-table metadata caching.
 */
import { api } from "../../api/tauri";
import type { SchemaMetadata } from "../../types";
import {
  findLeaf,
  getFirstLeaf,
  removeTabFromLayout,
} from "../../utils/layoutTree";
import {
  getBaseConnectionId,
  getScopedDatabaseName,
  loadInitialFolders,
  loadSessionFromStorage,
  makeDbConnectionId,
  sanitizeLayoutForTabs,
  saveFoldersToStorage,
} from "../storage";
import type { AppSliceCreator, ConnectionSlice } from "../types";

export const createConnectionSlice: AppSliceCreator<ConnectionSlice> = (
  set,
  get
) => ({
  connections: [],
  folders: loadInitialFolders(),
  activeConnectionId: null,
  connectedIds: [],
  connectingIds: [],
  pendingReconnectIds: [],
  sessionRestored: false,
  connectionErrors: {},
  schemas: {},
  tableMetadataCache: {},

  /** Loads saved database connections from the backend and merges any referenced folders. */
  loadConnections: async () => {
    try {
      const list = await api.listConnections();
      set((state) => {
        const nextActive =
          state.activeConnectionId &&
          list.some((c) => c.id === getBaseConnectionId(state.activeConnectionId!))
            ? state.activeConnectionId
            : list[0]?.id ?? null;
        const nextReadOnly = { ...state.readOnlyMap };
        const mergedFolders = [...state.folders];
        for (const conn of list) {
          if (nextReadOnly[conn.id] === undefined) {
            nextReadOnly[conn.id] = Boolean(conn.readOnly);
          }
          const f = conn.folder?.trim();
          if (f && !mergedFolders.includes(f)) {
            mergedFolders.push(f);
          }
        }
        if (mergedFolders.length !== state.folders.length) {
          saveFoldersToStorage(mergedFolders);
        }
        return {
          connections: list,
          folders: mergedFolders,
          activeConnectionId: nextActive,
          readOnlyMap: nextReadOnly,
        };
      });
    } catch (err) {
      set({ statusMessage: `Failed to load connections: ${String(err)}` });
    }
  },

  /** Creates a new connection folder if the name is non-empty and unique. */
  createFolder: (name) => {
    const trimmed = name.trim();
    if (!trimmed) return false;
    const state = get();
    if (
      state.folders.some((f) => f.toLowerCase() === trimmed.toLowerCase())
    ) {
      set({ statusMessage: `Folder "${trimmed}" already exists` });
      return false;
    }
    const next = [...state.folders, trimmed];
    saveFoldersToStorage(next);
    set({
      folders: next,
      statusMessage: `Created folder "${trimmed}"`,
    });
    return true;
  },

  /** Renames a connection folder and updates all connections assigned to it. */
  renameFolder: async (oldName, newName) => {
    const trimmed = newName.trim();
    if (!trimmed || trimmed === oldName) return false;
    const state = get();
    if (
      state.folders.some(
        (f) => f !== oldName && f.toLowerCase() === trimmed.toLowerCase()
      )
    ) {
      set({ statusMessage: `Folder "${trimmed}" already exists` });
      return false;
    }
    const nextFolders = state.folders.map((f) =>
      f === oldName ? trimmed : f
    );
    saveFoldersToStorage(nextFolders);

    const affected = state.connections.filter(
      (c) => (c.folder?.trim() || "") === oldName
    );
    const updatedConnections = state.connections.map((c) =>
      (c.folder?.trim() || "") === oldName ? { ...c, folder: trimmed } : c
    );
    set({
      folders: nextFolders,
      connections: updatedConnections,
      statusMessage: `Renamed folder "${oldName}" to "${trimmed}"`,
    });

    for (const conn of affected) {
      try {
        await api.saveConnection({ ...conn, folder: trimmed });
      } catch (err) {
        set({
          statusMessage: `Failed to update connection "${conn.name}": ${String(err)}`,
        });
      }
    }
    return true;
  },

  /** Deletes a connection folder and moves its connections back to the root level. */
  deleteFolder: async (name) => {
    const state = get();
    const nextFolders = state.folders.filter((f) => f !== name);
    saveFoldersToStorage(nextFolders);

    const affected = state.connections.filter(
      (c) => (c.folder?.trim() || "") === name
    );
    const updatedConnections = state.connections.map((c) =>
      (c.folder?.trim() || "") === name ? { ...c, folder: "" } : c
    );
    set({
      folders: nextFolders,
      connections: updatedConnections,
      statusMessage:
        affected.length > 0
          ? `Deleted folder "${name}" (${affected.length} connection${affected.length > 1 ? "s" : ""} moved to root)`
          : `Deleted folder "${name}"`,
    });

    for (const conn of affected) {
      try {
        await api.saveConnection({ ...conn, folder: "" });
      } catch (err) {
        set({
          statusMessage: `Failed to update connection "${conn.name}": ${String(err)}`,
        });
      }
    }
  },

  /** Moves a connection into the specified folder (or root when empty) and persists the change. */
  moveConnectionToFolder: async (connectionId, folder) => {
    const state = get();
    const conn = state.connections.find((c) => c.id === connectionId);
    if (!conn) return;
    const trimmed = folder.trim();
    const updated = { ...conn, folder: trimmed };
    const nextFolders =
      trimmed && !state.folders.includes(trimmed)
        ? [...state.folders, trimmed]
        : state.folders;
    if (nextFolders !== state.folders) {
      saveFoldersToStorage(nextFolders);
    }
    set({
      folders: nextFolders,
      connections: state.connections.map((c) =>
        c.id === connectionId ? updated : c
      ),
      statusMessage: trimmed
        ? `Moved "${conn.name}" to "${trimmed}"`
        : `Moved "${conn.name}" to root`,
    });
    try {
      await api.saveConnection(updated);
    } catch (err) {
      set({
        statusMessage: `Failed to move connection: ${String(err)}`,
      });
    }
  },

  /** Restores saved tabs, layout, and re-connects previously active databases. */
  restoreSession: async () => {
    if (get().sessionRestored) return;
    const saved = loadSessionFromStorage();
    if (!saved) {
      set({ sessionRestored: true });
      return;
    }

    const validBaseIds = new Set(get().connections.map((c) => c.id));
    const isValidConnId = (id: string) => validBaseIds.has(getBaseConnectionId(id));

    const restoredTabs = saved.tabs.filter((t) => isValidConnId(t.connectionId));
    const validTabIds = new Set(restoredTabs.map((t) => t.id));
    const restoredLayout = sanitizeLayoutForTabs(saved.layout, validTabIds);
    const restoredActivePaneId =
      findLeaf(restoredLayout, saved.activePaneId)?.id ??
      getFirstLeaf(restoredLayout).id;
    const targetConnectedIds = saved.connectedIds.filter(isValidConnId);
    const desiredActiveConnId =
      saved.activeConnectionId && isValidConnId(saved.activeConnectionId)
        ? saved.activeConnectionId
        : get().activeConnectionId;

    set({
      tabs: restoredTabs,
      layout: restoredLayout,
      activePaneId: restoredActivePaneId,
      activeConnectionId: desiredActiveConnId,
      pendingReconnectIds: targetConnectedIds,
      sessionRestored: true,
      ...(targetConnectedIds.length > 0
        ? { statusMessage: "Restoring previous session..." }
        : {}),
    });

    if (targetConnectedIds.length === 0) return;

    // Group desired connections by base connection ID
    const baseIds = Array.from(
      new Set(targetConnectedIds.map((id) => getBaseConnectionId(id)))
    );
    const scopedByBase = new Map<string, string[]>();
    for (const id of targetConnectedIds) {
      const dbName = getScopedDatabaseName(id);
      if (!dbName) continue;
      const baseId = getBaseConnectionId(id);
      const list = scopedByBase.get(baseId) ?? [];
      if (!list.includes(dbName)) list.push(dbName);
      scopedByBase.set(baseId, list);
    }

    let connectedCount = 0;
    let failedCount = 0;

    await Promise.all(
      baseIds.map(async (baseId) => {
        const ok = await get().connect(baseId, { silent: true });
        if (!ok) {
          failedCount += 1;
          set((s) => ({
            pendingReconnectIds: s.pendingReconnectIds.filter(
              (id) => getBaseConnectionId(id) !== baseId
            ),
          }));
          return;
        }
        connectedCount += 1;

        const scopedDbs = scopedByBase.get(baseId) ?? [];
        await Promise.all(
          scopedDbs.map(async (dbName) => {
            const dbConnId = makeDbConnectionId(baseId, dbName);
            if (!get().connectedIds.includes(dbConnId)) {
              const switched = await get().switchDatabase(baseId, dbName, {
                silent: true,
              });
              if (!switched) failedCount += 1;
            }
          })
        );

        set((s) => ({
          pendingReconnectIds: s.pendingReconnectIds.filter(
            (id) => getBaseConnectionId(id) !== baseId
          ),
        }));
      })
    );

    set((s) => {
      const restoreActive =
        desiredActiveConnId && isValidConnId(desiredActiveConnId)
          ? desiredActiveConnId
          : s.activeConnectionId;
      const parts: string[] = [];
      if (connectedCount > 0) parts.push(`${connectedCount} connected`);
      if (failedCount > 0) parts.push(`${failedCount} failed`);
      if (restoredTabs.length > 0) parts.push(`${restoredTabs.length} tabs`);
      return {
        activeConnectionId: restoreActive,
        pendingReconnectIds: [],
        statusMessage:
          parts.length > 0
            ? `Session restored (${parts.join(", ")})`
            : "Session restored",
      };
    });
  },

  /** Sets the active connection ID in the store. */
  setActiveConnectionId: (id) => set({ activeConnectionId: id }),

  /** Connects to the specified database connection and caches its schema metadata. */
  connect: async (connectionId, options) => {
    const state = get();
    if (state.connectingIds.includes(connectionId)) return false;
    const connName =
      state.connections.find((c) => c.id === connectionId)?.name ?? connectionId;
    set((s) => {
      const nextErrors = { ...s.connectionErrors };
      delete nextErrors[connectionId];
      return {
        connectingIds: [...s.connectingIds, connectionId],
        connectionErrors: nextErrors,
        statusMessage: options?.silent ? s.statusMessage : "Connecting...",
      };
    });
    try {
      const schema = await api.connectDb(connectionId);
      const dbConnId = schema.databaseName
        ? makeDbConnectionId(connectionId, schema.databaseName)
        : null;
      set((s) => {
        const nextConnected = [...s.connectedIds];
        if (!nextConnected.includes(connectionId)) nextConnected.push(connectionId);
        if (dbConnId && !nextConnected.includes(dbConnId)) nextConnected.push(dbConnId);
        const nextSchemas = { ...s.schemas, [connectionId]: schema };
        if (dbConnId) nextSchemas[dbConnId] = schema;
        const nextErrors = { ...s.connectionErrors };
        delete nextErrors[connectionId];
        if (dbConnId) delete nextErrors[dbConnId];
        const nextTxModes = {
          ...s.transactionModes,
          [connectionId]: s.transactionModes[connectionId] ?? "auto",
        };
        if (dbConnId) {
          nextTxModes[dbConnId] = s.transactionModes[dbConnId] ?? "auto";
        }
        return {
          connectedIds: nextConnected,
          connectingIds: s.connectingIds.filter((id) => id !== connectionId),
          connectionErrors: nextErrors,
          activeConnectionId: options?.silent
            ? s.activeConnectionId ?? dbConnId ?? connectionId
            : dbConnId ?? connectionId,
          schemas: nextSchemas,
          transactionModes: nextTxModes,
          statusMessage: options?.silent
            ? s.statusMessage
            : `Connected to ${schema.databaseName}`,
        };
      });
      return true;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      set((s) => ({
        connectingIds: s.connectingIds.filter((id) => id !== connectionId),
        connectionErrors: { ...s.connectionErrors, [connectionId]: errMsg },
        ...(options?.silent
          ? {}
          : {
              connectionErrorPopup: {
                connectionId,
                connectionName: connName,
                error: errMsg,
              },
            }),
        statusMessage: `Connection failed: ${errMsg}`,
      }));
      return false;
    }
  },

  /** Switches a connection to another database and caches the resulting schema metadata. */
  switchDatabase: async (connectionId, database, options) => {
    const state = get();
    const baseId = getBaseConnectionId(connectionId);
    const dbConnId = makeDbConnectionId(baseId, database);
    if (state.connectingIds.includes(dbConnId)) return false;
    const baseName =
      state.connections.find((c) => c.id === baseId)?.name ?? baseId;
    set((s) => {
      const nextErrors = { ...s.connectionErrors };
      delete nextErrors[dbConnId];
      return {
        connectingIds: [...s.connectingIds, dbConnId],
        connectionErrors: nextErrors,
        statusMessage: options?.silent
          ? s.statusMessage
          : `Connecting to database "${database}"...`,
      };
    });
    try {
      const schema = await api.switchDatabase(baseId, database);
      set((s) => {
        const nextErrors = { ...s.connectionErrors };
        delete nextErrors[dbConnId];
        return {
          connectedIds: s.connectedIds.includes(dbConnId)
            ? s.connectedIds
            : [...s.connectedIds, dbConnId],
          connectingIds: s.connectingIds.filter((id) => id !== dbConnId),
          connectionErrors: nextErrors,
          activeConnectionId: options?.silent
            ? s.activeConnectionId ?? dbConnId
            : dbConnId,
          schemas: { ...s.schemas, [dbConnId]: schema },
          transactionModes: {
            ...s.transactionModes,
            [dbConnId]: s.transactionModes[dbConnId] ?? "auto",
          },
          statusMessage: options?.silent
            ? s.statusMessage
            : `Connected to database "${schema.databaseName}"`,
        };
      });
      return true;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      set((s) => ({
        connectingIds: s.connectingIds.filter((id) => id !== dbConnId),
        connectionErrors: { ...s.connectionErrors, [dbConnId]: errMsg },
        ...(options?.silent
          ? {}
          : {
              connectionErrorPopup: {
                connectionId: dbConnId,
                connectionName: `${baseName} / ${database}`,
                error: errMsg,
              },
            }),
        statusMessage: `Failed to connect to database "${database}": ${errMsg}`,
      }));
      return false;
    }
  },

  /** Disconnects an active connection (or scoped database connection) and clears its cached schema. */
  disconnect: async (connectionId) => {
    try {
      await api.disconnectDb(connectionId);
      set((s) => {
        const isScoped = connectionId.includes("::");
        const prefix = `${connectionId}::`;
        const matches = (id: string) =>
          isScoped ? id === connectionId : id === connectionId || id.startsWith(prefix);
        const nextSchemas: Record<string, SchemaMetadata> = {};
        for (const [k, v] of Object.entries(s.schemas)) {
          if (!matches(k)) nextSchemas[k] = v;
        }
        return {
          connectedIds: s.connectedIds.filter((id) => !matches(id)),
          pendingReconnectIds: s.pendingReconnectIds.filter((id) => !matches(id)),
          schemas: nextSchemas,
          statusMessage: "Disconnected",
        };
      });
    } catch (err) {
      set({ statusMessage: `Disconnect failed: ${String(err)}` });
    }
  },

  /** Deletes a saved connection, disconnects it if active, and closes all of its open tabs. */
  deleteConnection: async (connectionId) => {
    try {
      if (get().connectedIds.includes(connectionId)) {
        await api.disconnectDb(connectionId).catch(() => {});
      }
      await api.deleteConnection(connectionId);
      set((s) => {
        const connections = s.connections.filter((c) => c.id !== connectionId);
        const prefix = `${connectionId}::`;
        const matches = (id: string) => id === connectionId || id.startsWith(prefix);
        const removedTabIds = s.tabs
          .filter((t) => matches(t.connectionId))
          .map((t) => t.id);
        const tabs = s.tabs.filter((t) => !matches(t.connectionId));
        let nextLayout = s.layout;
        for (const tabId of removedTabIds) {
          nextLayout = removeTabFromLayout(nextLayout, tabId, true);
        }
        const nextActivePaneId =
          findLeaf(nextLayout, s.activePaneId)?.id ?? getFirstLeaf(nextLayout).id;
        const nextSchemas: Record<string, SchemaMetadata> = {};
        for (const [k, v] of Object.entries(s.schemas)) {
          if (!matches(k)) nextSchemas[k] = v;
        }
        return {
          connections,
          connectedIds: s.connectedIds.filter((id) => !matches(id)),
          activeConnectionId:
            s.activeConnectionId && matches(s.activeConnectionId)
              ? connections[0]?.id ?? null
              : s.activeConnectionId,
          schemas: nextSchemas,
          tabs,
          layout: nextLayout,
          activePaneId: nextActivePaneId,
        };
      });
    } catch (err) {
      set({ statusMessage: `Delete failed: ${String(err)}` });
    }
  },

  /** Re-fetches and updates cached schema metadata for an active connection. */
  refreshSchema: async (connectionId) => {
    try {
      const schema = await api.getSchemaMetadata(connectionId);
      set((s) => ({
        schemas: { ...s.schemas, [connectionId]: schema },
        statusMessage: `Refreshed schema for ${schema.databaseName}`,
      }));
    } catch (err) {
      set({ statusMessage: `Schema refresh failed: ${String(err)}` });
    }
  },

  /** Loads and caches metadata for a table, returning the cached copy unless `force` is true. */
  loadTableMetadata: async (connectionId, tableName, force = false) => {
    const key = `${connectionId}::${tableName}`;
    const existing = get().tableMetadataCache[key];
    if (existing && !force) return existing;
    try {
      const meta = await api.getTableMetadata(connectionId, tableName);
      set((s) => ({
        tableMetadataCache: { ...s.tableMetadataCache, [key]: meta },
      }));
      return meta;
    } catch (err) {
      set({ statusMessage: `Failed to load table metadata: ${String(err)}` });
      return null;
    }
  },
});
