import { isoWeekDates, shiftDate } from "./dates.ts";
import { round } from "./numbers.ts";
import { PROFILE_BOUNDS } from "./profile.ts";

export const WEIGHT_MA_WINDOW_DAYS = 7;

export type WeightLogSource = "manual" | "import";

export type WeightLog = {
  dateKey: string;
  kg: number;
  source: WeightLogSource;
};

export type WeightCopy = {
  askTitle: string;
  askBody: string;
  save: string;
  later: string;
  kgLabel: string;
  kgA11y: string;
  trendSparse: string;
  emptyTitle: string;
  emptyBody: string;
  sectionTitle: string;
  logEntry: string;
  deleteTitle: string;
  deleteConfirm: string;
  cancel: string;
  saveA11y: string;
  laterA11y: string;
};

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const { min: WEIGHT_MIN, max: WEIGHT_MAX } = PROFILE_BOUNDS.weight;

export function isWeightDateKey(value: unknown): value is string {
  return typeof value === "string" && DATE_KEY_RE.test(value);
}

function isValidKg(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= WEIGHT_MIN && value <= WEIGHT_MAX;
}

function parseSource(value: unknown): WeightLogSource | null {
  if (value === "import") return "import";
  if (value === "manual" || value == null) return "manual";
  return null;
}

function parseLog(raw: unknown): WeightLog | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  if (!isWeightDateKey(rec.dateKey) || !isValidKg(rec.kg)) return null;
  const source = parseSource(rec.source);
  if (!source) return null;
  return { dateKey: rec.dateKey, kg: rec.kg, source };
}

function byDateKey(logs: WeightLog[]): WeightLog[] {
  return [...logs].sort((a, b) => a.dateKey.localeCompare(b.dateKey));
}

export function resolveWeightLogs(raw: unknown): WeightLog[] {
  if (!Array.isArray(raw)) return [];
  const byDate = new Map<string, WeightLog>();
  for (const item of raw) {
    const parsed = parseLog(item);
    if (parsed) byDate.set(parsed.dateKey, parsed);
  }
  return byDateKey([...byDate.values()]);
}

export function resolveDeletedWeightDates(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const dates: string[] = [];
  for (const item of raw) {
    if (!isWeightDateKey(item) || seen.has(item)) continue;
    seen.add(item);
    dates.push(item);
  }
  return dates;
}

export function upsertWeightLog(logs: WeightLog[], next: WeightLog): WeightLog[] {
  return byDateKey([...logs.filter((item) => item.dateKey !== next.dateKey), next]);
}

export function removeWeightLog(logs: WeightLog[], dateKey: string): WeightLog[] {
  return logs.filter((item) => item.dateKey !== dateKey);
}

export function latestWeightLog(logs: WeightLog[]): WeightLog | null {
  if (logs.length === 0) return null;
  return byDateKey(logs)[logs.length - 1] ?? null;
}

export function hasWeighInThisIsoWeek(logs: WeightLog[], dateKey: string): boolean {
  const week = new Set(isoWeekDates(dateKey));
  return logs.some((item) => week.has(item.dateKey));
}

export function shouldAskWeighIn(input: {
  setupCompleted: boolean;
  selectedDate: string;
  today: string;
  logs: WeightLog[];
  dismissedDate: string | null;
}): boolean {
  if (!input.setupCompleted) return false;
  if (input.selectedDate !== input.today) return false;
  if (input.dismissedDate === input.today) return false;
  return !hasWeighInThisIsoWeek(input.logs, input.today);
}

export function movingAverageKg(
  logs: WeightLog[],
  asOfDate: string,
  windowDays = WEIGHT_MA_WINDOW_DAYS,
): number | null {
  const start = shiftDate(asOfDate, 1 - windowDays);
  const inWindow = logs.filter((item) => item.dateKey >= start && item.dateKey <= asOfDate);
  if (inWindow.length < 2) return null;
  const sum = inWindow.reduce((total, item) => total + item.kg, 0);
  return sum / inWindow.length;
}

export function profileWeightAfterWeighIn(logs: WeightLog[], written: WeightLog, currentKg: number): number {
  const latest = latestWeightLog(logs);
  return latest && written.dateKey === latest.dateKey ? written.kg : currentKg;
}

export function profileWeightAfterDelete(logsAfter: WeightLog[], currentKg: number): number {
  return latestWeightLog(logsAfter)?.kg ?? currentKg;
}

export function formatWeightCopy(): WeightCopy {
  return {
    askTitle: "记一下体重",
    askBody: "本周还没称体重",
    save: "记下体重",
    later: "稍后再说",
    kgLabel: "体重",
    kgA11y: "本次体重",
    trendSparse: "称重不足，暂无均线",
    emptyTitle: "还没有称重记录",
    emptyBody: "每周称一次，用来看趋势，不影响记餐。",
    sectionTitle: "体重",
    logEntry: "记体重",
    deleteTitle: "删除这条称重？",
    deleteConfirm: "删除",
    cancel: "取消",
    saveA11y: "记下体重",
    laterA11y: "稍后再说记体重",
  };
}

export function weighAskLabel(): string {
  return formatWeightCopy().askTitle;
}

export function weightTrendLabel(avg: number | null): string {
  if (avg == null) return formatWeightCopy().trendSparse;
  return `近 7 日均 ${round(avg, 1)} kg`;
}
