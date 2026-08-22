import { formatDaySummary, type DaySummary } from "./daySummary.ts";

export const DEFAULT_HAPTIC_ENABLED = true;
export const FEEDBACK_DISMISS_MS = 2500;

export type LogFeedbackKind = "logged" | "enteredRange";

export type LogFeedbackCopy = {
  logged: string;
  enteredRange: string;
  profileTitle: string;
  profileBody: string;
  webBanner: string;
};

export function resolveHapticEnabled(raw: unknown): boolean {
  if (raw === false) return false;
  if (raw === true) return true;
  return DEFAULT_HAPTIC_ENABLED;
}

export function logFeedbackKind(input: { before: DaySummary | null; after: DaySummary | null }): LogFeedbackKind {
  if (!input.after) return "logged";
  if (input.after.kcalBand === "inRange" && input.before?.kcalBand !== "inRange") return "enteredRange";
  return "logged";
}

export function formatLogFeedbackCopy(): LogFeedbackCopy {
  return {
    logged: "已记下",
    enteredRange: formatDaySummary({
      recordedCount: 1,
      mealTotal: 1,
      unrecordedNames: [],
      kcalBand: "inRange",
      protein: "met",
      largestGapMealName: null,
      action: { kind: "keep" },
    }).kcal,
    profileTitle: "触感反馈",
    profileBody: "记餐成功时轻震一下",
    webBanner: "触感只在 iPhone 和 Android 生效",
  };
}

export function logFeedbackLabel(kind: LogFeedbackKind): string {
  const copy = formatLogFeedbackCopy();
  return kind === "enteredRange" ? copy.enteredRange : copy.logged;
}

export function hapticEnableLabel(enabled: boolean): string {
  return enabled ? "关闭触感反馈" : "开启触感反馈";
}
