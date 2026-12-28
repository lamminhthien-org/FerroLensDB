/**
 * @module components/editors/datagrid/EditableCellInput
 *
 * Inline text input used for editing a single cell value in place inside the data grid.
 */
import React, { useEffect, useRef, useState } from "react";

export interface EditableCellInputProps {
  initialValue: string;
  onCommit: (value: string) => void;
  onCancel: () => void;
}

/** Inline text input used for editing a single cell value in place inside the data grid. */
export const EditableCellInput: React.FC<EditableCellInputProps> = ({
  initialValue,
  onCommit,
  onCancel,
}) => {
  const [draft, setDraft] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);
  const finishedRef = useRef(false);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, []);

  return (
    <input
      ref={inputRef}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (!finishedRef.current) {
          finishedRef.current = true;
          onCommit(draft);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          if (!finishedRef.current) {
            finishedRef.current = true;
            onCommit(draft);
          }
        } else if (e.key === "Escape") {
          e.preventDefault();
          finishedRef.current = true;
          onCancel();
        }
      }}
      className="w-full h-full px-1.5 py-0.5 bg-[#1e1f22] text-[#dfe1e5] border border-[#3574f0] outline-none font-mono text-xs"
    />
  );
};
