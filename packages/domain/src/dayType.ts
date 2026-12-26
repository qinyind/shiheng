import { isoWeekDates } from "./dates.ts";
import type { DayTargetSnapshot, DayType, Timing } from "./types.ts";

export type DaySituation = DayType | "pending";

export type DaySituationInput = {
  dayTargets: Record<string, Pick<DayTargetSnapshot, "dayType">>;
  dayTypes: Record<string, DayType>;
  timing: Timing;
  setupCompleted?: boolean;
  trainingDaysPerWeek?: number | null;
};

// 快照优先；无力训（timing none 或已完成且每周 0 天）→ rest；
// 有 dayTypes 覆盖用覆盖；示例未完成保持演示 training；其余 pending。
// pending 的 dayTypeOnDate 回落 rest，未确认不得当成正式训练日。
export function daySituationOnDate(dateKey: string, input: DaySituationInput): DaySituation {
  const snap = input.dayTargets[dateKey];
  if (snap) return snap.dayType;
  if (input.timing === "none") return "rest";
  if (input.dayTypes[dateKey]) return input.dayTypes[dateKey];
  if (input.setupCompleted === true && input.trainingDaysPerWeek === 0) return "rest";
  if (input.setupCompleted === false) return "training";
  return "pending";
}

export function dayTypeOnDate(dateKey: string, input: DaySituationInput): DayType {
  const situation = daySituationOnDate(dateKey, input);
  return situation === "pending" ? "rest" : situation;
}

export function suggestedDayType(dateKey: string, input: DaySituationInput): DayType | null {
  if (input.timing === "none" || input.trainingDaysPerWeek === 0) return "rest";
  if (input.trainingDaysPerWeek == null) return null;
  const confirmed = isoWeekDates(dateKey).filter((key) => daySituationOnDate(key, input) === "training").length;
  return confirmed < input.trainingDaysPerWeek ? "training" : "rest";
}
