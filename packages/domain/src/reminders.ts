import { MEAL_IDS, isValidMealID, type MealID } from "./constants.ts";
import { mealRole } from "./plans.ts";
import type { MealPreset } from "./types.ts";

export const PRE_OFFSET_MINUTES = 45;
export const POST_OFFSET_MINUTES = 30;

export type ClockHM = { hour: number; minute: number };

export type ReminderPrefs = {
  mealEnabled: Record<MealID, boolean>;
  clocks: {
    breakfast: ClockHM;
    lunch: ClockHM;
    dinner: ClockHM;
    snack: ClockHM;
    trainingStart: ClockHM;
  };
  quietHours: {
    enabled: boolean;
    start: ClockHM;
    end: ClockHM;
  };
};

export type ReminderFire = {
  dateKey: string;
  mealID: MealID;
  mealName: string;
  fireAtMs: number;
};

export type NextReminderFiresInput = {
  prefs: ReminderPrefs;
  meals: readonly MealPreset[];
  entries: readonly { dateKey: string; mealID: string; grams: number }[];
  dateKey: string;
  nowMs: number;
};

export type ReminderCopy = {
  screenTitle: string;
  profileTitle: string;
  profileBody: string;
  profileEnter: string;
  webBanner: string;
  deniedBanner: string;
  mealsSection: string;
  trainingSection: string;
  quietSection: string;
  trainingStartLabel: string;
  preOffsetHint: string;
  postOffsetHint: string;
  quietHint: string;
  quietStartLabel: string;
  quietEndLabel: string;
  hourLabel: string;
  minuteLabel: string;
  notificationBody: string;
  channelName: string;
  mealLabels: Record<MealID, string>;
};

const CLOCK_KEYS = ["breakfast", "lunch", "dinner", "snack", "trainingStart"] as const;

export const DEFAULT_REMINDER_PREFS: ReminderPrefs = {
  mealEnabled: {
    breakfast: false,
    lunch: false,
    dinner: false,
    snack: false,
    pre: false,
    post: false,
  },
  clocks: {
    breakfast: { hour: 8, minute: 0 },
    lunch: { hour: 12, minute: 0 },
    dinner: { hour: 18, minute: 30 },
    snack: { hour: 21, minute: 0 },
    trainingStart: { hour: 17, minute: 30 },
  },
  quietHours: {
    enabled: true,
    start: { hour: 22, minute: 0 },
    end: { hour: 7, minute: 0 },
  },
};

function isClockHM(value: unknown): value is ClockHM {
  if (!value || typeof value !== "object") return false;
  const clock = value as { hour?: unknown; minute?: unknown };
  return (
    typeof clock.hour === "number" &&
    Number.isInteger(clock.hour) &&
    clock.hour >= 0 &&
    clock.hour <= 23 &&
    typeof clock.minute === "number" &&
    Number.isInteger(clock.minute) &&
    clock.minute >= 0 &&
    clock.minute <= 59
  );
}

function resolveClock(raw: unknown, fallback: ClockHM): ClockHM {
  return isClockHM(raw) ? { hour: raw.hour, minute: raw.minute } : fallback;
}

export function resolveReminderPrefs(raw: unknown): ReminderPrefs {
  if (!raw || typeof raw !== "object") return DEFAULT_REMINDER_PREFS;
  const record = raw as {
    mealEnabled?: unknown;
    clocks?: unknown;
    quietHours?: unknown;
  };
  const enabledRaw = record.mealEnabled && typeof record.mealEnabled === "object" ? (record.mealEnabled as Record<string, unknown>) : {};
  const mealEnabled = Object.fromEntries(MEAL_IDS.map((id) => [id, enabledRaw[id] === true])) as Record<MealID, boolean>;
  const clocksRaw = record.clocks && typeof record.clocks === "object" ? (record.clocks as Record<string, unknown>) : {};
  const clocks = Object.fromEntries(
    CLOCK_KEYS.map((key) => [key, resolveClock(clocksRaw[key], DEFAULT_REMINDER_PREFS.clocks[key])]),
  ) as ReminderPrefs["clocks"];
  const quietRaw = record.quietHours && typeof record.quietHours === "object" ? (record.quietHours as Record<string, unknown>) : {};
  return {
    mealEnabled,
    clocks,
    quietHours: {
      enabled: typeof quietRaw.enabled === "boolean" ? quietRaw.enabled : DEFAULT_REMINDER_PREFS.quietHours.enabled,
      start: resolveClock(quietRaw.start, DEFAULT_REMINDER_PREFS.quietHours.start),
      end: resolveClock(quietRaw.end, DEFAULT_REMINDER_PREFS.quietHours.end),
    },
  };
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatClock(clock: ClockHM): string {
  return `${pad2(clock.hour)}:${pad2(clock.minute)}`;
}

function addMinutesToClock(clock: ClockHM, delta: number): ClockHM {
  const day = 24 * 60;
  const total = (((clock.hour * 60 + clock.minute + delta) % day) + day) % day;
  return { hour: Math.floor(total / 60), minute: total % 60 };
}

export function preClockFromTraining(trainingStart: ClockHM): ClockHM {
  return addMinutesToClock(trainingStart, -PRE_OFFSET_MINUTES);
}

export function postClockFromTraining(trainingStart: ClockHM): ClockHM {
  return addMinutesToClock(trainingStart, POST_OFFSET_MINUTES);
}

function dateAt(dateKey: string, hour: number, minute: number): Date {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

function fireAtFor(meal: MealPreset, prefs: ReminderPrefs, dateKey: string): Date {
  const role = mealRole(meal);
  const training = prefs.clocks.trainingStart;
  if (role === "pre") {
    return dateAt(dateKey, training.hour, training.minute - PRE_OFFSET_MINUTES);
  }
  if (role === "post") {
    return dateAt(dateKey, training.hour, training.minute + POST_OFFSET_MINUTES);
  }
  if (role === "breakfast") return dateAt(dateKey, prefs.clocks.breakfast.hour, prefs.clocks.breakfast.minute);
  if (role === "snack") return dateAt(dateKey, prefs.clocks.snack.hour, prefs.clocks.snack.minute);
  const clock = meal.id === "dinner" ? prefs.clocks.dinner : prefs.clocks.lunch;
  return dateAt(dateKey, clock.hour, clock.minute);
}

function minutesOf(clock: ClockHM): number {
  return clock.hour * 60 + clock.minute;
}

function inQuietHours(at: Date, quiet: ReminderPrefs["quietHours"]): boolean {
  if (!quiet.enabled) return false;
  const mins = at.getHours() * 60 + at.getMinutes();
  const start = minutesOf(quiet.start);
  const end = minutesOf(quiet.end);
  if (start === end) return false;
  if (start < end) return mins >= start && mins < end;
  return mins >= start || mins < end;
}

export function nextReminderFires(input: NextReminderFiresInput): ReminderFire[] {
  const prefs = resolveReminderPrefs(input.prefs);
  return input.meals.flatMap((meal) => {
    if (!isValidMealID(meal.id) || prefs.mealEnabled[meal.id] !== true) return [];
    if (input.entries.some((entry) => entry.dateKey === input.dateKey && entry.mealID === meal.id && entry.grams > 0)) {
      return [];
    }
    const at = fireAtFor(meal, prefs, input.dateKey);
    const fireAtMs = at.getTime();
    if (fireAtMs <= input.nowMs) return [];
    if (inQuietHours(at, prefs.quietHours)) return [];
    return [{ dateKey: input.dateKey, mealID: meal.id, mealName: meal.name, fireAtMs }];
  });
}

export function formatReminderCopy(): ReminderCopy {
  return {
    screenTitle: "餐次提醒",
    profileTitle: "餐次提醒",
    profileBody: "按餐开启，练前练后跟训练时间走",
    profileEnter: "进入",
    webBanner: "通知只在 iPhone 和 Android 生效",
    deniedBanner: "系统未授权通知，仍可改提醒计划",
    mealsSection: "餐次",
    trainingSection: "训练",
    quietSection: "静默时段",
    trainingStartLabel: "训练开始",
    preOffsetHint: "练前 = 训练开始前 45 分钟",
    postOffsetHint: "练后 = 训练开始后 30 分钟",
    quietHint: "落在静默时段的提醒会跳过，不会延后",
    quietStartLabel: "开始",
    quietEndLabel: "结束",
    hourLabel: "时",
    minuteLabel: "分",
    notificationBody: "该记这餐了",
    channelName: "餐次提醒",
    mealLabels: {
      breakfast: "早饭",
      lunch: "午饭",
      dinner: "晚饭",
      snack: "零食 / 夜宵",
      pre: "练前",
      post: "练后",
    },
  };
}

export function reminderEnableLabel(label: string, enabled: boolean): string {
  return enabled ? `关闭${label}提醒` : `开启${label}提醒`;
}

export function reminderTimeLabel(label: string): string {
  return `${label}时间`;
}

export function reminderNotificationTitle(mealName: string): string {
  return mealName;
}

export function reminderPrefsEqual(a: ReminderPrefs, b: ReminderPrefs): boolean {
  return (
    MEAL_IDS.every((id) => a.mealEnabled[id] === b.mealEnabled[id]) &&
    CLOCK_KEYS.every((key) => a.clocks[key].hour === b.clocks[key].hour && a.clocks[key].minute === b.clocks[key].minute) &&
    a.quietHours.enabled === b.quietHours.enabled &&
    a.quietHours.start.hour === b.quietHours.start.hour &&
    a.quietHours.start.minute === b.quietHours.start.minute &&
    a.quietHours.end.hour === b.quietHours.end.hour &&
    a.quietHours.end.minute === b.quietHours.end.minute
  );
}
