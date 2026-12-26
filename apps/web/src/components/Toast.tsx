import { CheckCircle2, Sparkles } from "lucide-react";
import { useApp } from "../state/AppContext";

export function Toast() {
  const { toast } = useApp();
  if (!toast) return null;

  const toneStyle =
    toast.tone === "amber"
      ? "bg-[#FEF7EC] text-[#92400E]"
      : toast.tone === "success"
        ? "bg-[#111214] text-white"
        : "bg-[#111214] text-white";

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-5 left-1/2 -translate-x-1/2 z-[80] w-full max-w-[360px] px-4 pointer-events-none flex justify-center"
    >
      <div
        className={`max-w-full min-w-0 overflow-hidden rounded-full px-4 py-2.5 text-[13px] font-semibold flex items-center gap-2 shadow-[0_12px_32px_rgba(15,23,42,0.16)] ${toneStyle}`}
      >
        {toast.tone === "success" ? (
          <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0" />
        ) : (
          <Sparkles className="w-3.5 h-3.5 shrink-0 opacity-80" />
        )}
        <span className="truncate min-w-0">{toast.text}</span>
      </div>
    </div>
  );
}
