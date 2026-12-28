/**
 * @module components/layout/sidebar/TreeBranch
 *
 * Collapsible tree branch header with an icon, label, and item count.
 */
import React from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

/** Renders a collapsible tree branch header with an icon, label, and item count. */
export function TreeBranch({
  label,
  count,
  icon,
  isOpen,
  onToggle,
  indent = 1,
  onContextMenu,
  children,
}: {
  label: string;
  count: number;
  icon: React.ReactNode;
  isOpen: boolean;
  onToggle: () => void;
  indent?: number;
  onContextMenu?: (e: React.MouseEvent) => void;
  children: React.ReactNode;
}) {
  const padClass =
    indent === 3 ? "pl-12" : indent === 2 ? "pl-9" : "pl-5";
  return (
    <div>
      <button
        onClick={onToggle}
        onContextMenu={onContextMenu}
        className={`w-full flex items-center gap-1.5 ${padClass} pr-2 py-0.5 hover:bg-[#2a2d2e] text-[#cccccc]`}
      >
        {isOpen ? (
          <ChevronDown className="w-3 h-3 text-[#858585] shrink-0" />
        ) : (
          <ChevronRight className="w-3 h-3 text-[#858585] shrink-0" />
        )}
        {icon}
        <span className="truncate">{label}</span>
        <span className="ml-auto text-[10px] text-[#7a7a7a]">{count}</span>
      </button>
      {isOpen && children}
    </div>
  );
}
