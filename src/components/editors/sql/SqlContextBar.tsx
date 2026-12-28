import React from "react";
import {
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  Database,
  FolderOpen,
  Layers,
  RefreshCw,
  Save,
  SaveAll,
  Server,
} from "lucide-react";
import type {
  ConnectionConfig,
  EditorTab,
  SchemaMetadata,
  ScriptBookmark,
} from "../../../types";

interface SqlContextBarProps {
  tab: EditorTab;
  connections: ConnectionConfig[];
  connectedIds: string[];
  baseConnId: string;
  activeConn: ConnectionConfig | null;
  isConnected: boolean;
  hostLabel: string;
  dbSchemaLabel: string;
  effectiveMeta: SchemaMetadata | null;
  effectiveSchema: string | undefined;
  connMenuOpen: boolean;
  setConnMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  connMenuRef: React.RefObject<HTMLDivElement | null>;
  isSwitchingContext: boolean;
  isSaving: boolean;
  existingBookmark: ScriptBookmark | null;
  onSelectConnection: (targetConnId: string) => void;
  onOpenChooseDbModal: () => void;
  onRefreshMetadata: () => void;
  onOpenFile: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onToggleBookmark: () => void;
}

/** DBeaver-style SQL context bar with connection/schema selectors, file actions, and engine hint. */
export const SqlContextBar: React.FC<SqlContextBarProps> = ({
  tab,
  connections,
  connectedIds,
  baseConnId,
  activeConn,
  isConnected,
  hostLabel,
  dbSchemaLabel,
  effectiveMeta,
  effectiveSchema,
  connMenuOpen,
  setConnMenuOpen,
  connMenuRef,
  isSwitchingContext,
  isSaving,
  existingBookmark,
  onSelectConnection,
  onOpenChooseDbModal,
  onRefreshMetadata,
  onOpenFile,
  onSave,
  onSaveAs,
  onToggleBookmark,
}) => {
  return (
    <div className="flex items-center justify-between gap-2 px-2.5 h-8 bg-[#2b2d30] border-b border-[#393b40] text-xs shrink-0 min-w-0">
      <div className="flex items-center gap-1.5 min-w-0 flex-1">
        {/* Connection / DB Host Selector */}
        <div className="relative min-w-0 shrink" ref={connMenuRef}>
          <button
            type="button"
            onClick={() => setConnMenuOpen((v) => !v)}
            title={
              activeConn
                ? `Connection: ${activeConn.name}${hostLabel ? ` (${hostLabel})` : ""} — click to switch`
                : "Select Connection"
            }
            className="flex items-center gap-1.5 px-2 py-1 rounded bg-[#1e1f22] hover:bg-[#35373b] border border-[#393b40] text-[#dfe1e5] transition-colors max-w-[240px] min-w-0 whitespace-nowrap"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                isConnected ? "bg-emerald-400" : "bg-[#6f737a]"
              }`}
            />
            <Server className="w-3.5 h-3.5 text-[#3794ff] shrink-0" />
            <span className="font-medium truncate">
              {activeConn?.name ?? tab.connectionId}
            </span>
            {hostLabel && (
              <span className="text-[11px] text-[#858585] truncate hidden sm:inline">
                ({hostLabel})
              </span>
            )}
            <ChevronDown className="w-3 h-3 text-[#9da0a8] shrink-0" />
          </button>

          {connMenuOpen && (
            <div className="absolute left-0 top-full mt-1 w-72 max-h-72 overflow-y-auto bg-[#252526] border border-[#454545] rounded shadow-xl py-1 z-50">
              <div className="px-3 py-1 text-[10px] uppercase tracking-wider text-[#858585] border-b border-[#3c3c3c]">
                Switch SQL Script Connection
              </div>
              {connections.length === 0 ? (
                <div className="px-3 py-2 text-[#858585]">
                  No connections configured
                </div>
              ) : (
                connections.map((c) => {
                  const isSelected = c.id === baseConnId;
                  const cConnected = connectedIds.includes(c.id);
                  const cHost = c.host
                    ? `${c.host}${c.port ? `:${c.port}` : ""}`
                    : c.database;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => onSelectConnection(c.id)}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left transition-colors ${
                        isSelected
                          ? "bg-[#094771] text-white"
                          : "hover:bg-[#2a2d2e] text-[#d4d4d4]"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            cConnected ? "bg-emerald-400" : "bg-[#6f737a]"
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="font-medium truncate">{c.name}</div>
                          {cHost && (
                            <div className="text-[10px] text-[#9da0a8] truncate">
                              {cHost}
                            </div>
                          )}
                        </div>
                      </div>
                      <span className="text-[10px] uppercase text-[#858585] shrink-0">
                        {c.engine}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Database / Schema Selector (DBeaver style: schema@database) */}
        <button
          type="button"
          onClick={onOpenChooseDbModal}
          title="Choose Database/Schema for this SQL script and autocomplete"
          className="flex items-center gap-1.5 px-2 py-1 rounded bg-[#1e1f22] hover:bg-[#35373b] border border-[#393b40] text-[#dfe1e5] transition-colors max-w-[220px] min-w-0 shrink whitespace-nowrap"
        >
          {effectiveSchema ? (
            <Layers className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          ) : (
            <Database className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          )}
          <span className="font-mono text-[11px] truncate">
            {dbSchemaLabel}
          </span>
          <ChevronDown className="w-3 h-3 text-[#9da0a8] shrink-0" />
        </button>

        {/* Refresh Metadata for Autocomplete */}
        <button
          type="button"
          onClick={onRefreshMetadata}
          disabled={isSwitchingContext}
          title="Refresh tables & columns for autocomplete"
          className="p-1 rounded hover:bg-[#393b40] text-[#9da0a8] hover:text-[#dfe1e5] disabled:opacity-40 transition-colors"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${isSwitchingContext ? "animate-spin" : ""}`}
          />
        </button>

        <div className="w-px h-4 bg-[#393b40] mx-0.5 shrink-0" />

        {/* Script File Actions: Open, Save, Save As, Bookmark */}
        <button
          type="button"
          onClick={onOpenFile}
          title="Open SQL File (Cmd/Ctrl+O)"
          className="flex items-center gap-1 px-1.5 py-1 rounded hover:bg-[#393b40] text-[#bcbec4] hover:text-[#dfe1e5] transition-colors shrink-0 whitespace-nowrap"
        >
          <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span className="hidden xl:inline">Open</span>
        </button>

        <button
          type="button"
          onClick={onSave}
          disabled={isSaving}
          title={
            tab.filePath
              ? `Save Script (Cmd/Ctrl+S)\n${tab.filePath}`
              : "Save Script (Cmd/Ctrl+S)"
          }
          className={`flex items-center gap-1 px-1.5 py-1 rounded transition-colors shrink-0 whitespace-nowrap disabled:opacity-40 ${
            tab.dirty
              ? "bg-[#3574f0]/20 text-[#6cb6ff] hover:bg-[#3574f0]/30"
              : "hover:bg-[#393b40] text-[#bcbec4] hover:text-[#dfe1e5]"
          }`}
        >
          <Save className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden xl:inline">Save</span>
        </button>

        <button
          type="button"
          onClick={onSaveAs}
          disabled={isSaving}
          title="Save Script As... (Cmd/Ctrl+Shift+S)"
          className="flex items-center gap-1 px-1.5 py-1 rounded hover:bg-[#393b40] text-[#bcbec4] hover:text-[#dfe1e5] disabled:opacity-40 transition-colors shrink-0 whitespace-nowrap"
        >
          <SaveAll className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden 2xl:inline">Save As</span>
        </button>

        <button
          type="button"
          onClick={onToggleBookmark}
          title={
            existingBookmark
              ? "Bookmarked in Scripts folder (click to remove)"
              : "Bookmark script to Scripts folder in database tree"
          }
          className={`flex items-center gap-1 px-1.5 py-1 rounded transition-colors shrink-0 whitespace-nowrap ${
            existingBookmark
              ? "bg-amber-500/20 text-amber-300 hover:bg-amber-500/30"
              : "hover:bg-[#393b40] text-[#bcbec4] hover:text-[#dfe1e5]"
          }`}
        >
          {existingBookmark ? (
            <BookmarkCheck className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          ) : (
            <Bookmark className="w-3.5 h-3.5 shrink-0" />
          )}
          <span className="hidden 2xl:inline">
            {existingBookmark ? "Bookmarked" : "Bookmark"}
          </span>
        </button>
      </div>

      {/* Right side: Tmp indicator, Engine & Schema summary hint */}
      <div className="hidden md:flex items-center gap-2 text-[11px] text-[#858585] shrink-0">
        {tab.isTempFile && (
          <span
            title={
              tab.filePath
                ? `Temporary file: ${tab.filePath}`
                : "Temporary script file"
            }
            className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px]"
          >
            tmp
          </span>
        )}
        {effectiveMeta && (
          <span>
            {(() => {
              const activeGroup = effectiveMeta.schemas?.find(
                (s) => s.name === effectiveSchema
              );
              const tCount = activeGroup
                ? activeGroup.tables.length
                : effectiveMeta.tables.length;
              return `${tCount} table${tCount === 1 ? "" : "s"} indexed`;
            })()}
          </span>
        )}
        {activeConn?.engine && (
          <span className="px-1.5 py-0.5 rounded bg-[#1e1f22] border border-[#393b40] uppercase text-[10px] text-[#9da0a8]">
            {activeConn.engine}
          </span>
        )}
      </div>
    </div>
  );
};
