import type { DayTargetSnapshot, DayType, Timing } from "./types.ts";

// 与 store 私有 dayTypeForDate 同一规则：冻结快照优先；
// 未冻结时 timing none 一律 rest（覆盖 dayTypes 里残留的 training）；
// 否则 dayTypes[date] ?? training。
// 不与 buildHistoryRows 对齐——历史页回退是 dayTypes 优先于 timing none，本切片不改。
export function dayTypeOnDate(
  dateKey: string,
  input: {
    dayTargets: Record<string, Pick<DayTargetSnapshot, "dayType">>;
    dayTypes: Record<string, DayType>;
    timing: Timing;
  },
): DayType {
  const snap = input.dayTargets[dateKey];
  if (snap) return snap.dayType;
  if (input.timing === "none") return "rest";
  return input.dayTypes[dateKey] ?? "training";
}
