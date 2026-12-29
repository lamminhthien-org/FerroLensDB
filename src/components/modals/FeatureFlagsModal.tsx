import { Flag, X } from "lucide-react";
import { useAppStore } from "../../store/useAppStore";

export const FeatureFlagsModal: React.FC = () => {
  const featureFlags = useAppStore((s) => s.featureFlags);
  const setFeatureFlag = useAppStore((s) => s.setFeatureFlag);
  const setModal = useAppStore((s) => s.setModal);

  const handleClose = () => setModal("featureFlags", false);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Feature Flags"
        className="w-[460px] max-w-[92vw] bg-[#252526] border border-[#3c3c3c] rounded-lg shadow-2xl overflow-hidden text-[#d4d4d4]"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#3c3c3c] bg-[#2d2d30]">
          <div className="flex items-center gap-2">
            <Flag className="w-4 h-4 text-[#3794ff]" />
            <h2 className="text-sm font-semibold text-white">Feature Flags</h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close Feature Flags"
            className="p-1 rounded hover:bg-[#3e3e42] text-[#cccccc]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <p className="text-xs text-[#969696]">
            Enable or disable experimental and optional features. Changes are
            saved automatically.
          </p>

          <label className="flex items-start justify-between gap-4 p-3 rounded border border-[#3c3c3c] bg-[#1e1e1e] hover:border-[#4e4e52] cursor-pointer">
            <div className="space-y-0.5">
              <div className="text-xs font-medium text-white">Excel Pivot</div>
              <div className="text-[11px] text-[#969696]">
                Enables Chart &amp; Pivot Studio in SQL results and data grids.
              </div>
            </div>
            <input
              type="checkbox"
              checked={featureFlags.excelPivot}
              onChange={(e) => setFeatureFlag("excelPivot", e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#007acc] cursor-pointer shrink-0"
            />
          </label>

          <label className="flex items-start justify-between gap-4 p-3 rounded border border-[#3c3c3c] bg-[#1e1e1e] hover:border-[#4e4e52] cursor-pointer">
            <div className="space-y-0.5">
              <div className="text-xs font-medium text-white">
                Database Monitoring
              </div>
              <div className="text-[11px] text-[#969696]">
                Enables live database monitoring dashboards (open connections,
                transactions/sec, memory/cache usage, locks, and active
                queries).
              </div>
            </div>
            <input
              type="checkbox"
              checked={featureFlags.databaseMonitoring}
              onChange={(e) =>
                setFeatureFlag("databaseMonitoring", e.target.checked)
              }
              className="mt-0.5 h-4 w-4 accent-[#007acc] cursor-pointer shrink-0"
            />
          </label>
        </div>

        <div className="flex items-center justify-end px-4 py-2.5 border-t border-[#3c3c3c] bg-[#2d2d30]">
          <button
            type="button"
            onClick={handleClose}
            className="px-3 py-1 text-xs rounded bg-[#0e639c] hover:bg-[#1177bb] text-white font-medium"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
