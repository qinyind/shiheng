import { useEffect } from "react";
import { AppState } from "react-native";
import { useMealStore } from "../store/mealStore";

// F0-06 跨午夜日期上下文：前台恢复（active）+ 挂载时校正「今天」基准。
// 与配对无关，独立于 useSync（后者只负责同步）。RNW 的 AppState 走 Page Visibility API，
// native 与 Web 行为一致。即使事件漏触发，UI 每次渲染自算 isToday 兜底，本 hook 是第二道保险。
export function useDateContext(): void {
  const refreshTodayIfNeeded = useMealStore((s) => s.refreshTodayIfNeeded);

  useEffect(() => {
    refreshTodayIfNeeded(); // 挂载兜底（初始 selectedDate === baselineToday，天然 no-op）
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") refreshTodayIfNeeded();
    });
    return () => sub.remove();
  }, [refreshTodayIfNeeded]);
}
