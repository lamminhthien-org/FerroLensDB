/**
 * @module store/slices/scriptSlice
 *
 * Manages SQL script bookmarks, opening SQL files from disk, Save / Save As
 * workflows, and importing script files into the sidebar Scripts folder.
 */
import { api } from "../../api/tauri";
import type { ScriptBookmark } from "../../types";
import {
  pickOpenSqlFile,
  pickSaveAsSqlFile,
  pickScriptFilesToImport,
} from "../../utils/scriptFiles";
import {
  getBaseConnectionId,
  getScopedDatabaseName,
  makeDbConnectionId,
} from "../storage";
import type { AppSliceCreator, AppState, ScriptSlice } from "../types";

/** Inserts or updates a bookmark inside the list by `id`. */
function upsertBookmark(
  bookmarks: ScriptBookmark[],
  bookmark: ScriptBookmark
): ScriptBookmark[] {
  const exists = bookmarks.some((b) => b.id === bookmark.id);
  return exists
    ? bookmarks.map((b) => (b.id === bookmark.id ? bookmark : b))
    : [...bookmarks, bookmark];
}

/** Resolves the base connection ID and effective database name for a connection. */
function resolveConnectionDatabase(state: AppState, connectionId: string) {
  const baseConnId = getBaseConnectionId(connectionId);
  const baseConn = state.connections.find((c) => c.id === baseConnId);
  const meta = state.schemas[connectionId] ?? state.schemas[baseConnId];
  const databaseName =
    getScopedDatabaseName(connectionId) ??
    meta?.databaseName ??
    baseConn?.database ??
    "";
  return { baseConnId, databaseName };
}

export const createScriptSlice: AppSliceCreator<ScriptSlice> = (set, get) => ({
  scriptBookmarks: [],

  /** Loads saved SQL script bookmarks from the backend. */
  loadScriptBookmarks: async () => {
    try {
      const bookmarks = await api.listScriptBookmarks();
      if (Array.isArray(bookmarks)) {
        set({ scriptBookmarks: bookmarks });
      }
    } catch {
      // ignore if backend unavailable in test/browser mode
    }
  },

  /** Prompts the user to pick a `.sql` file from disk and opens it in a SQL editor tab. */
  openSqlFileFromDisk: async (connectionId, paneId) => {
    try {
      const picked = await pickOpenSqlFile();
      if (!picked) return;
      get().openSqlTab(
        connectionId,
        picked.content,
        picked.fileName,
        paneId,
        {
          filePath: picked.filePath,
          isTempFile: false,
        }
      );
      set({ statusMessage: `Opened ${picked.filePath}` });
    } catch (err) {
      set({ statusMessage: `Failed to open SQL file: ${String(err)}` });
    }
  },

  /** Opens a bookmarked SQL script in an editor tab, or focuses it if already open. */
  openBookmarkedScript: async (bookmark, paneId) => {
    const state = get();
    const existing = state.tabs.find(
      (t) => t.type === "sql" && t.filePath === bookmark.filePath
    );
    if (existing) {
      state.setActiveTab(existing.id);
      return;
    }
    try {
      const content = await api.readScriptFile(bookmark.filePath);
      const scopedId = bookmark.databaseName
        ? makeDbConnectionId(bookmark.connectionId, bookmark.databaseName)
        : bookmark.connectionId;
      const targetConnId =
        state.connectedIds.includes(scopedId) || state.schemas[scopedId]
          ? scopedId
          : bookmark.connectionId;
      get().openSqlTab(targetConnId, content, bookmark.name, paneId, {
        filePath: bookmark.filePath,
        isTempFile: false,
      });
      set({ statusMessage: `Opened script "${bookmark.name}"` });
    } catch (err) {
      set({
        statusMessage: `Failed to open bookmarked script "${bookmark.name}": ${String(err)}`,
      });
    }
  },

  /** Saves a SQL tab's content to its current path (or a temp file) and auto-bookmarks it. */
  saveSqlTab: async (tabId, content) => {
    const tab = get().tabs.find((t) => t.id === tabId && t.type === "sql");
    if (!tab) return null;
    const sqlText = content ?? tab.sqlContent ?? "";
    try {
      const savedPath = tab.filePath
        ? await api.writeScriptFile(tab.filePath, sqlText)
        : await api.saveTmpScriptFile(tab.title, sqlText);
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.id === tabId
            ? { ...t, filePath: savedPath, sqlContent: sqlText, dirty: false }
            : t
        ),
        statusMessage: `Saved ${savedPath}`,
      }));

      // Automatically register saved script in the connection/database Scripts folder
      if (typeof api.saveScriptBookmark === "function") {
        const state = get();
        const { baseConnId, databaseName } = resolveConnectionDatabase(
          state,
          tab.connectionId
        );
        const alreadyBookmarked = state.scriptBookmarks.some(
          (b) =>
            b.filePath === savedPath &&
            b.connectionId === baseConnId &&
            b.databaseName === databaseName
        );
        if (!alreadyBookmarked) {
          const savedBookmark = await api
            .saveScriptBookmark({
              id: "",
              name: tab.title,
              filePath: savedPath,
              connectionId: baseConnId,
              databaseName,
              createdAt: new Date().toISOString(),
            })
            .catch(() => null);
          if (savedBookmark) {
            set((s) => ({
              scriptBookmarks: upsertBookmark(s.scriptBookmarks, savedBookmark),
            }));
          }
        }
      }

      return savedPath;
    } catch (err) {
      set({ statusMessage: `Failed to save script: ${String(err)}` });
      return null;
    }
  },

  /** Prompts the user for a destination path, saves a SQL tab there, and updates its bookmark. */
  saveSqlTabAs: async (tabId, content) => {
    const tab = get().tabs.find((t) => t.id === tabId && t.type === "sql");
    if (!tab) return null;
    const sqlText = content ?? tab.sqlContent ?? "";
    const previousPath = tab.filePath;
    try {
      const saved = await pickSaveAsSqlFile(tab.title, sqlText);
      if (!saved) return null;
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.id === tabId
            ? {
                ...t,
                filePath: saved.filePath,
                title: saved.fileName,
                sqlContent: sqlText,
                isTempFile: false,
                dirty: false,
              }
            : t
        ),
        statusMessage: `Saved script as ${saved.filePath}`,
      }));

      // Update existing bookmark if this script was already bookmarked, or create one in Scripts folder
      if (typeof api.saveScriptBookmark === "function") {
        const state = get();
        const { baseConnId, databaseName } = resolveConnectionDatabase(
          state,
          tab.connectionId
        );
        const existingBookmark =
          (previousPath
            ? state.scriptBookmarks.find(
                (b) =>
                  b.filePath === previousPath &&
                  b.connectionId === baseConnId &&
                  b.databaseName === databaseName
              ) ??
              state.scriptBookmarks.find((b) => b.filePath === previousPath)
            : undefined) ??
          state.scriptBookmarks.find(
            (b) =>
              b.filePath === saved.filePath &&
              b.connectionId === baseConnId &&
              b.databaseName === databaseName
          );

        const upserted = await api
          .saveScriptBookmark(
            existingBookmark
              ? {
                  ...existingBookmark,
                  name: saved.fileName,
                  filePath: saved.filePath,
                }
              : {
                  id: "",
                  name: saved.fileName,
                  filePath: saved.filePath,
                  connectionId: baseConnId,
                  databaseName,
                  createdAt: new Date().toISOString(),
                }
          )
          .catch(() => null);
        if (upserted) {
          set((s) => ({
            scriptBookmarks: upsertBookmark(s.scriptBookmarks, upserted),
          }));
        }
      }

      return saved.filePath;
    } catch (err) {
      set({ statusMessage: `Failed to save script as: ${String(err)}` });
      return null;
    }
  },

  /** Prompts the user to save a bookmarked script to a new file path and updates its bookmark. */
  saveBookmarkedScriptAs: async (bookmark) => {
    try {
      const openTab = get().tabs.find(
        (t) => t.type === "sql" && t.filePath === bookmark.filePath
      );
      const content =
        openTab !== undefined
          ? openTab.sqlContent ?? ""
          : await api.readScriptFile(bookmark.filePath);

      const saved = await pickSaveAsSqlFile(bookmark.name, content);
      if (!saved) return null;

      if (openTab) {
        set((s) => ({
          tabs: s.tabs.map((t) =>
            t.id === openTab.id
              ? {
                  ...t,
                  filePath: saved.filePath,
                  title: saved.fileName,
                  sqlContent: content,
                  isTempFile: false,
                  dirty: false,
                }
              : t
          ),
        }));
      }

      if (typeof api.saveScriptBookmark === "function") {
        const upserted = await api
          .saveScriptBookmark({
            ...bookmark,
            name: saved.fileName,
            filePath: saved.filePath,
          })
          .catch(() => null);
        if (upserted) {
          set((s) => ({
            scriptBookmarks: upsertBookmark(s.scriptBookmarks, upserted),
          }));
        }
      }

      set({ statusMessage: `Saved script as ${saved.filePath}` });
      return saved.filePath;
    } catch (err) {
      set({
        statusMessage: `Failed to save script "${bookmark.name}" as file: ${String(err)}`,
      });
      return null;
    }
  },

  /** Reveals a bookmarked SQL script file in the OS file manager. */
  revealScriptInFinder: async (bookmark) => {
    try {
      await api.revealInFileManager(bookmark.filePath);
    } catch (err) {
      set({
        statusMessage: `Failed to open "${bookmark.name}" in Finder: ${String(err)}`,
      });
    }
  },

  /** Imports one or more SQL files from disk as bookmarks under the given connection/database. */
  importScriptFilesToBookmark: async (connectionId, databaseName) => {
    try {
      const picked = await pickScriptFilesToImport();
      if (picked.length === 0) return [];

      const { baseConnId, databaseName: fallbackDbName } =
        resolveConnectionDatabase(get(), connectionId);
      const resolvedDbName = databaseName ?? fallbackDbName;

      const imported: ScriptBookmark[] = [];
      for (const file of picked) {
        const saved = await api.saveScriptBookmark({
          id: "",
          name: file.fileName,
          filePath: file.filePath,
          connectionId: baseConnId,
          databaseName: resolvedDbName,
          createdAt: new Date().toISOString(),
        });
        imported.push(saved);
      }

      if (imported.length > 0) {
        set((s) => {
          let next = [...s.scriptBookmarks];
          for (const bm of imported) {
            next = upsertBookmark(next, bm);
          }
          return {
            scriptBookmarks: next,
            statusMessage:
              imported.length === 1
                ? `Imported "${imported[0].name}" to Scripts`
                : `Imported ${imported.length} scripts to Scripts`,
          };
        });
      }

      return imported;
    } catch (err) {
      set({
        statusMessage: `Failed to import script file: ${String(err)}`,
      });
      return [];
    }
  },

  /** Saves a SQL script if needed and registers it as a bookmark in the Scripts folder. */
  bookmarkSqlScript: async ({
    tabId,
    name,
    filePath,
    content,
    connectionId,
    databaseName,
  }) => {
    try {
      let resolvedPath = filePath;
      if (tabId) {
        const savedPath = await get().saveSqlTab(tabId, content);
        if (savedPath) resolvedPath = savedPath;
      } else if (!resolvedPath) {
        resolvedPath = await api.saveTmpScriptFile(name, content ?? "");
      }
      if (!resolvedPath) {
        set({ statusMessage: "Could not save script before bookmarking" });
        return null;
      }
      const baseConnId = getBaseConnectionId(connectionId);
      const existing = get().scriptBookmarks.find(
        (b) =>
          b.filePath === resolvedPath &&
          b.connectionId === baseConnId &&
          b.databaseName === databaseName &&
          b.name === name
      );
      if (existing) {
        set({ statusMessage: `Bookmarked "${existing.name}" to Scripts` });
        return existing;
      }
      const saved = await api.saveScriptBookmark({
        id: "",
        name,
        filePath: resolvedPath,
        connectionId: baseConnId,
        databaseName,
        createdAt: new Date().toISOString(),
      });
      set((s) => ({
        scriptBookmarks: upsertBookmark(s.scriptBookmarks, saved),
        statusMessage: `Bookmarked "${saved.name}" to Scripts`,
      }));
      return saved;
    } catch (err) {
      set({ statusMessage: `Failed to bookmark script: ${String(err)}` });
      return null;
    }
  },

  /** Deletes a script bookmark by ID from the backend and store state. */
  removeScriptBookmark: async (bookmarkId) => {
    try {
      await api.deleteScriptBookmark(bookmarkId);
      set((s) => ({
        scriptBookmarks: s.scriptBookmarks.filter((b) => b.id !== bookmarkId),
        statusMessage: "Removed script bookmark",
      }));
    } catch (err) {
      set({ statusMessage: `Failed to remove bookmark: ${String(err)}` });
    }
  },
});
