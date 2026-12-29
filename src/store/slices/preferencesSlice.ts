/**
 * @module store/slices/preferencesSlice
 *
 * Manages transaction modes, read-only toggles, status bar messages,
 * UI zoom level, and active/custom themes.
 */
import { api } from "../../api/tauri";
import { applyThemeToDocument } from "../../themes/themeCatalog";
import {
  clampZoom,
  CUSTOM_THEMES_STORAGE_KEY,
  FEATURE_FLAGS_STORAGE_KEY,
  loadCustomThemes,
  loadInitialFeatureFlags,
  loadInitialTheme,
  loadInitialZoom,
  THEME_STORAGE_KEY,
  ZOOM_STEP,
  ZOOM_STORAGE_KEY,
} from "../storage";
import type { AppSliceCreator, PreferencesSlice } from "../types";

export const createPreferencesSlice: AppSliceCreator<PreferencesSlice> = (
  set,
  get
) => ({
  transactionModes: {},
  readOnlyMap: {},
  statusMessage: null,
  zoomLevel: loadInitialZoom(),
  themeId: loadInitialTheme(),
  customThemes: loadCustomThemes(),
  featureFlags: loadInitialFeatureFlags(),

  /** Sets the transaction mode for a connection on the backend and updates store state. */
  setTransactionMode: async (connectionId, mode) => {
    try {
      await api.setTransactionMode(connectionId, mode);
      set((s) => ({
        transactionModes: { ...s.transactionModes, [connectionId]: mode },
        statusMessage: `Transaction mode set to ${mode}`,
      }));
    } catch (err) {
      set({ statusMessage: `Failed to set transaction mode: ${String(err)}` });
    }
  },

  /** Toggles the read-only flag for a connection in local state. */
  toggleReadOnly: (connectionId) => {
    set((s) => ({
      readOnlyMap: {
        ...s.readOnlyMap,
        [connectionId]: !s.readOnlyMap[connectionId],
      },
    }));
  },

  /** Sets the transient message shown in the status bar. */
  setStatusMessage: (msg) => set({ statusMessage: msg }),

  /** Clamps, persists, and applies a new UI zoom level. */
  setZoomLevel: (level) => {
    const next = clampZoom(level);
    try {
      localStorage.setItem(ZOOM_STORAGE_KEY, String(next));
    } catch {
      // ignore storage errors
    }
    set({
      zoomLevel: next,
      statusMessage: `Zoom: ${Math.round(next * 100)}%`,
    });
  },

  /** Increases the UI zoom level by one step. */
  zoomIn: () => {
    get().setZoomLevel(get().zoomLevel + ZOOM_STEP);
  },

  /** Decreases the UI zoom level by one step. */
  zoomOut: () => {
    get().setZoomLevel(get().zoomLevel - ZOOM_STEP);
  },

  /** Resets the UI zoom level back to 100%. */
  resetZoom: () => {
    get().setZoomLevel(1);
  },

  /** Applies and persists the selected theme ID. */
  setTheme: (themeId) => {
    const { customThemes } = get();
    const resolved = applyThemeToDocument(themeId, customThemes);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, themeId);
    } catch {
      // ignore storage errors
    }
    set({
      themeId,
      statusMessage: `Theme switched to ${themeId === "system" ? `System (${resolved.name})` : resolved.name}`,
    });
  },

  /** Adds or replaces a custom theme, persists it, and activates it immediately. */
  addCustomTheme: (theme) => {
    const nextCustom = [
      ...get().customThemes.filter((t) => t.id !== theme.id),
      theme,
    ];
    try {
      localStorage.setItem(
        CUSTOM_THEMES_STORAGE_KEY,
        JSON.stringify(nextCustom)
      );
      localStorage.setItem(THEME_STORAGE_KEY, theme.id);
    } catch {
      // ignore storage errors
    }
    applyThemeToDocument(theme.id, nextCustom);
    set({
      customThemes: nextCustom,
      themeId: theme.id,
      statusMessage: `Imported & applied theme: ${theme.name}`,
    });
  },

  /** Removes a custom theme from storage and falls back to default dark if it was active. */
  removeCustomTheme: (themeId) => {
    const nextCustom = get().customThemes.filter((t) => t.id !== themeId);
    const nextThemeId =
      get().themeId === themeId ? "ferrolensdb-dark" : get().themeId;
    try {
      localStorage.setItem(
        CUSTOM_THEMES_STORAGE_KEY,
        JSON.stringify(nextCustom)
      );
      localStorage.setItem(THEME_STORAGE_KEY, nextThemeId);
    } catch {
      // ignore storage errors
    }
    applyThemeToDocument(nextThemeId, nextCustom);
    set({
      customThemes: nextCustom,
      themeId: nextThemeId,
      statusMessage: `Removed custom theme`,
    });
  },

  /** Updates and persists a feature flag toggle. */
  setFeatureFlag: (flag, enabled) => {
    const nextFlags = {
      ...get().featureFlags,
      [flag]: enabled,
    };
    try {
      localStorage.setItem(
        FEATURE_FLAGS_STORAGE_KEY,
        JSON.stringify(nextFlags)
      );
    } catch {
      // ignore storage errors
    }
    set({
      featureFlags: nextFlags,
      statusMessage: `Feature flag "${flag}" ${enabled ? "enabled" : "disabled"}`,
    });
  },
});
