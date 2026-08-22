import { planLabelFor, targetsFor, TIMING_ORDER } from "./calcs.ts";
import { round } from "./numbers.ts";
import type { Goal, Macro, Profile, Timing } from "./types.ts";

export type PlanVersion = {
  id: string;
  effectiveDate: string;
  goal: Goal;
  timing: Timing;
  planLabel: string;
  reason: string;
};

export type PlanChangePreview = {
  fromLabel: string;
  toLabel: string;
  trainingFrom: Macro;
  trainingTo: Macro;
  restFrom: Macro;
  restTo: Macro;
};

export type PlanChangeCopy = {
  title: string;
  confirm: string;
  fromLine: string;
  toLine: string;
  trainingKcal: string;
  restKcal: string;
  protein: string;
  body: string;
};

export type PlanVersionCopy = {
  title: string;
  empty: string;
  reason: string;
};

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const GOALS = new Set<Goal>(["cut", "gain"]);
const TIMINGS = new Set<Timing>(TIMING_ORDER);
const MANUAL_REASON = "手动调整方案";

export function planChanged(current: Pick<Profile, "goal" | "timing">, next: Pick<Profile, "goal" | "timing">): boolean {
  return current.goal !== next.goal || current.timing !== next.timing;
}

export function previewPlanChange(current: Profile, next: Profile): PlanChangePreview {
  return {
    fromLabel: planLabelFor(current),
    toLabel: planLabelFor(next),
    trainingFrom: targetsFor(current, "training"),
    trainingTo: targetsFor(next, "training"),
    restFrom: targetsFor(current, "rest"),
    restTo: targetsFor(next, "rest"),
  };
}

export function makePlanVersion(id: string, profile: Profile, today: string): PlanVersion {
  return {
    id,
    effectiveDate: today,
    goal: profile.goal,
    timing: profile.timing,
    planLabel: planLabelFor(profile),
    reason: MANUAL_REASON,
  };
}

export function appendPlanVersion(list: readonly PlanVersion[], version: PlanVersion): PlanVersion[] {
  return [...list, version];
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function parseVersion(raw: unknown): PlanVersion | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  if (!isNonEmptyString(rec.id)) return null;
  if (typeof rec.effectiveDate !== "string" || !DATE_KEY_RE.test(rec.effectiveDate)) return null;
  if (typeof rec.goal !== "string" || !GOALS.has(rec.goal as Goal)) return null;
  if (typeof rec.timing !== "string" || !TIMINGS.has(rec.timing as Timing)) return null;
  if (!isNonEmptyString(rec.planLabel) || !isNonEmptyString(rec.reason)) return null;
  return {
    id: rec.id,
    effectiveDate: rec.effectiveDate,
    goal: rec.goal as Goal,
    timing: rec.timing as Timing,
    planLabel: rec.planLabel,
    reason: rec.reason,
  };
}

export function resolvePlanVersions(raw: unknown): PlanVersion[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, PlanVersion>();
  for (const item of raw) {
    const parsed = parseVersion(item);
    if (parsed) byId.set(parsed.id, parsed);
  }
  return [...byId.values()];
}

export function formatPlanChangeCopy(preview: PlanChangePreview): PlanChangeCopy {
  const fromLine = `当前：${preview.fromLabel}`;
  const toLine = `改为：${preview.toLabel}`;
  const trainingKcal = `力训日热量 ${round(preview.trainingFrom.kcal)} → ${round(preview.trainingTo.kcal)} kcal`;
  const restKcal = `休息日热量 ${round(preview.restFrom.kcal)} → ${round(preview.restTo.kcal)} kcal`;
  const protein = `力训日蛋白质 ${round(preview.trainingFrom.protein)} → ${round(preview.trainingTo.protein)} g`;
  return {
    title: "确认调整方案？",
    confirm: "确认调整",
    fromLine,
    toLine,
    trainingKcal,
    restKcal,
    protein,
    body: `${fromLine}\n${toLine}\n\n${trainingKcal}\n${restKcal}\n${protein}`,
  };
}

export function formatPlanVersionCopy(): PlanVersionCopy {
  return {
    title: "方案调整",
    empty: "还没有方案调整记录",
    reason: MANUAL_REASON,
  };
}

export function formatPlanVersionDate(dateKey: string): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  return `${year}年${month}月${day}日`;
}
