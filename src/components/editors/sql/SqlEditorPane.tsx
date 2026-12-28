import React from "react";
import Editor, { type OnMount } from "@monaco-editor/react";
import { AlignLeft, FileCode2, Loader2, Play, Trash2 } from "lucide-react";

interface SqlEditorPaneProps {
  isHorizontalDock: boolean;
  editorSizePct: number;
  isExecuting: boolean;
  monacoTheme: string;
  sql: string;
  onExecuteStatement: () => void;
  onExecuteScript: () => void;
  onFormat: () => void;
  onClear: () => void;
  onChangeSql: (nextVal: string) => void;
  onMount: OnMount;
}

/** Left vertical DBeaver-style toolbar paired with the Monaco SQL editor. */
export const SqlEditorPane: React.FC<SqlEditorPaneProps> = ({
  isHorizontalDock,
  editorSizePct,
  isExecuting,
  monacoTheme,
  sql,
  onExecuteStatement,
  onExecuteScript,
  onFormat,
  onClear,
  onChangeSql,
  onMount,
}) => {
  return (
    <div
      className={`flex min-h-0 min-w-0 ${
        isHorizontalDock ? "h-full" : "w-full"
      }`}
      style={
        isHorizontalDock
          ? { width: `${editorSizePct}%`, flexShrink: 0 }
          : { height: `${editorSizePct}%`, flexShrink: 0 }
      }
    >
      {/* Left Vertical Editor Toolbar (DBeaver style) */}
      <div className="flex flex-col items-center gap-1 w-9 py-2 bg-[#2b2d30] border-r border-[#393b40] shrink-0">
        <button
          type="button"
          onClick={onExecuteStatement}
          disabled={isExecuting}
          title="Execute SQL Statement (Cmd/Ctrl+Enter)"
          className="flex items-center justify-center w-7 h-7 rounded hover:bg-[#393b40] text-[#59a869] disabled:opacity-40 transition-colors"
        >
          {isExecuting ? (
            <Loader2 className="w-4 h-4 animate-spin text-[#3574f0]" />
          ) : (
            <Play className="w-4 h-4 fill-current" />
          )}
        </button>

        <button
          type="button"
          onClick={onExecuteScript}
          disabled={isExecuting}
          title="Execute SQL Script (all statements)"
          className="flex items-center justify-center w-7 h-7 rounded hover:bg-[#393b40] text-[#3574f0] disabled:opacity-40 transition-colors"
        >
          <FileCode2 className="w-4 h-4" />
        </button>

        <div className="w-5 h-px bg-[#393b40] my-1" />

        <button
          type="button"
          onClick={onFormat}
          title="Format SQL"
          className="flex items-center justify-center w-7 h-7 rounded hover:bg-[#393b40] text-[#bcbec4] hover:text-[#dfe1e5] transition-colors"
        >
          <AlignLeft className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onClear}
          title="Clear Editor"
          className="flex items-center justify-center w-7 h-7 rounded hover:bg-[#393b40] text-[#bcbec4] hover:text-[#f75464] transition-colors"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      {/* Monaco SQL Editor */}
      <div className="flex-1 min-w-0 h-full bg-[#1e1f22]">
        <Editor
          height="100%"
          defaultLanguage="sql"
          theme={monacoTheme}
          value={sql}
          onChange={(val) => onChangeSql(val ?? "")}
          onMount={onMount}
          options={{
            minimap: { enabled: false },
            fontSize: 13,
            fontFamily:
              "JetBrains Mono, Menlo, Monaco, Consolas, 'Courier New', monospace",
            lineNumbers: "on",
            scrollBeyondLastLine: false,
            automaticLayout: true,
            tabSize: 2,
            wordWrap: "off",
            renderLineHighlight: "line",
            padding: { top: 8, bottom: 8 },
          }}
        />
      </div>
    </div>
  );
};
