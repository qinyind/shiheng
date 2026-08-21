// F1-01：首次设置完成态与每周训练频率。
// 不进 Profile（profile.tsx 按 8 字段重建会抹掉 flag；也不是热量输入）。
// 缺字段的已有 SavedState 视为已完成，避免把存量用户/既有 e2e 当成示例。
// F2-01：周期计划用这个计数，不接入 calculate/targetsFor。

export const TRAINING_DAYS_OPTIONS = [0, 3, 4, 5, 6] as const;

export function resolveSetupCompleted(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  if (!("setupCompleted" in raw)) {
    // 缺字段只对已有 SavedState grandfather。服务端空行 `{}` 没有 profile，不能当成存量用户。
    return "profile" in raw;
  }
  return (raw as { setupCompleted: unknown }).setupCompleted === true;
}

export function resolveTrainingDaysPerWeek(raw: unknown): number | null {
  if (!raw || typeof raw !== "object") return null;
  return normalizeTrainingDaysPerWeek((raw as { trainingDaysPerWeek?: unknown }).trainingDaysPerWeek);
}

export function normalizeTrainingDaysPerWeek(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 7) return null;
  return value;
}

export function examplePlanLabel(planLabel: string): string {
  return `示例方案 · ${planLabel}`;
}
