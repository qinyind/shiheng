import { Clock, Plus, Sparkles, TrendingUp } from "lucide-react";
import { useApp } from "../state/AppContext";

interface FloatingNavProps {
  activeTab: "today" | "assistant" | "trend";
}

export function FloatingNav({ activeTab }: FloatingNavProps) {
  const { navigate, openAssistant, setQuickLogOpen } = useApp();

  const itemClass = (isActive: boolean) =>
    `touch-target flex flex-col items-center justify-center gap-0.5 min-w-[64px] h-[48px] px-4 rounded-full transition-colors ${
      isActive ? "bg-[#111214]/[0.06] text-[#111214]" : "text-[#525B69] active:text-[#111214]"
    }`;

  return (
    <div className="fixed bottom-5 left-1/2 -translate-x-1/2 w-full max-w-[430px] px-5 flex items-center gap-3 z-40 pointer-events-none">
      <nav
        aria-label="主导航"
        className="glass-nav pointer-events-auto flex-1 h-[62px] rounded-full px-2 flex items-center justify-around"
      >
        <button
          type="button"
          onClick={() => navigate("today")}
          aria-current={activeTab === "today" ? "page" : undefined}
          className={itemClass(activeTab === "today")}
        >
          <Clock className="w-[18px] h-[18px]" strokeWidth={activeTab === "today" ? 2.2 : 1.8} />
          <span
            className={`text-[11px] leading-none ${activeTab === "today" ? "font-bold" : "font-medium"}`}
          >
            今日
          </span>
        </button>

        <button
          type="button"
          onClick={() => openAssistant({ tab: "log" })}
          aria-current={activeTab === "assistant" ? "page" : undefined}
          className={itemClass(activeTab === "assistant")}
        >
          <Sparkles
            className="w-[18px] h-[18px]"
            strokeWidth={activeTab === "assistant" ? 2.2 : 1.8}
          />
          <span
            className={`text-[11px] leading-none ${activeTab === "assistant" ? "font-bold" : "font-medium"}`}
          >
            助手
          </span>
        </button>

        <button
          type="button"
          onClick={() => navigate("trend")}
          aria-current={activeTab === "trend" ? "page" : undefined}
          className={itemClass(activeTab === "trend")}
        >
          <TrendingUp
            className="w-[18px] h-[18px]"
            strokeWidth={activeTab === "trend" ? 2.2 : 1.8}
          />
          <span
            className={`text-[11px] leading-none ${activeTab === "trend" ? "font-bold" : "font-medium"}`}
          >
            趋势
          </span>
        </button>
      </nav>

      <button
        type="button"
        onClick={() => setQuickLogOpen(true)}
        aria-label="记一笔"
        className="pointer-events-auto w-[56px] h-[56px] rounded-full bg-[#111214] hover:bg-[#27292E] text-white flex items-center justify-center shrink-0 fab-shadow active:scale-95 transition-transform"
      >
        <Plus className="w-6 h-6" strokeWidth={2.3} />
      </button>
    </div>
  );
}
