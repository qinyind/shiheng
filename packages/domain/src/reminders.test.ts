import test from "node:test";
import assert from "node:assert/strict";
import { REST_MEALS } from "./constants.ts";
import { trainingMeals } from "./plans.ts";
import {
  DEFAULT_REMINDER_PREFS,
  POST_OFFSET_MINUTES,
  PRE_OFFSET_MINUTES,
  formatClock,
  formatReminderCopy,
  nextReminderFires,
  postClockFromTraining,
  preClockFromTraining,
  reminderEnableLabel,
  reminderNotificationTitle,
  reminderTimeLabel,
  resolveReminderPrefs,
  type ReminderPrefs,
} from "./reminders.ts";
import type { MealID } from "./constants.ts";
import type { MealPreset } from "./types.ts";

const DATE = "2026-08-16";
const BEFORE_DINNER = trainingMeals("beforeDinner");
const BREAKFAST_EARLY = trainingMeals("breakfastEarly");

function at(dateKey: string, hour: number, minute: number): number {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
}

function prefs(patch: {
  mealEnabled?: Partial<Record<MealID, boolean>>;
  clocks?: Partial<ReminderPrefs["clocks"]>;
  quietHours?: Partial<ReminderPrefs["quietHours"]>;
} = {}): ReminderPrefs {
  return {
    mealEnabled: { ...DEFAULT_REMINDER_PREFS.mealEnabled, ...patch.mealEnabled },
    clocks: { ...DEFAULT_REMINDER_PREFS.clocks, ...patch.clocks },
    quietHours: { ...DEFAULT_REMINDER_PREFS.quietHours, ...patch.quietHours },
  };
}

function fires(input: {
  prefs: ReminderPrefs;
  meals?: MealPreset[];
  entries?: Array<{ dateKey: string; mealID: string; grams: number }>;
  dateKey?: string;
  nowMs?: number;
}) {
  return nextReminderFires({
    prefs: input.prefs,
    meals: input.meals ?? BEFORE_DINNER,
    entries: input.entries ?? [],
    dateKey: input.dateKey ?? DATE,
    nowMs: input.nowMs ?? at(DATE, 6, 0),
  });
}

test("DEFAULT_REMINDER_PREFS is all-off with locked clocks and quiet 22:00–07:00", () => {
  assert.equal(PRE_OFFSET_MINUTES, 45);
  assert.equal(POST_OFFSET_MINUTES, 30);
  assert.deepEqual(DEFAULT_REMINDER_PREFS.mealEnabled, {
    breakfast: false,
    lunch: false,
    dinner: false,
    snack: false,
    pre: false,
    post: false,
  });
  assert.deepEqual(DEFAULT_REMINDER_PREFS.clocks, {
    breakfast: { hour: 8, minute: 0 },
    lunch: { hour: 12, minute: 0 },
    dinner: { hour: 18, minute: 30 },
    snack: { hour: 21, minute: 0 },
    trainingStart: { hour: 17, minute: 30 },
  });
  assert.deepEqual(DEFAULT_REMINDER_PREFS.quietHours, {
    enabled: true,
    start: { hour: 22, minute: 0 },
    end: { hour: 7, minute: 0 },
  });
});

test("resolveReminderPrefs missing/invalid object → defaults (not grandfathered on)", () => {
  assert.deepEqual(resolveReminderPrefs(undefined), DEFAULT_REMINDER_PREFS);
  assert.deepEqual(resolveReminderPrefs(null), DEFAULT_REMINDER_PREFS);
  assert.deepEqual(resolveReminderPrefs("yes"), DEFAULT_REMINDER_PREFS);
  assert.deepEqual(resolveReminderPrefs({}), DEFAULT_REMINDER_PREFS);
});

test("resolveReminderPrefs keeps true flags and treats yes/1 as off", () => {
  const resolved = resolveReminderPrefs({
    mealEnabled: { breakfast: true, lunch: "yes", dinner: 1, snack: false },
  });
  assert.equal(resolved.mealEnabled.breakfast, true);
  assert.equal(resolved.mealEnabled.lunch, false);
  assert.equal(resolved.mealEnabled.dinner, false);
  assert.equal(resolved.mealEnabled.snack, false);
  assert.equal(resolved.mealEnabled.pre, false);
});

test("resolveReminderPrefs invalid clock hour/minute falls back to that clock's default", () => {
  const resolved = resolveReminderPrefs({
    clocks: {
      breakfast: { hour: 24, minute: 0 },
      lunch: { hour: 12, minute: 60 },
      dinner: { hour: 19, minute: 15 },
    },
  });
  assert.deepEqual(resolved.clocks.breakfast, { hour: 8, minute: 0 });
  assert.deepEqual(resolved.clocks.lunch, { hour: 12, minute: 0 });
  assert.deepEqual(resolved.clocks.dinner, { hour: 19, minute: 15 });
});

test("resolveReminderPrefs quiet enabled missing/non-boolean → true", () => {
  assert.equal(resolveReminderPrefs({ quietHours: { start: { hour: 23, minute: 0 } } }).quietHours.enabled, true);
  assert.equal(resolveReminderPrefs({ quietHours: { enabled: "no" } }).quietHours.enabled, true);
  assert.equal(resolveReminderPrefs({ quietHours: { enabled: false } }).quietHours.enabled, false);
});

test("default prefs emit no fires", () => {
  assert.deepEqual(fires({ prefs: DEFAULT_REMINDER_PREFS }), []);
});

test("only breakfast on → 08:00 with meal name 早饭", () => {
  const result = fires({ prefs: prefs({ mealEnabled: { breakfast: true } }) });
  assert.equal(result.length, 1);
  assert.equal(result[0].dateKey, DATE);
  assert.equal(result[0].mealID, "breakfast");
  assert.equal(result[0].mealName, "早饭");
  assert.equal(result[0].fireAtMs, at(DATE, 8, 0));
});

test("beforeDinner pre uses training−45 not breakfast clock", () => {
  const result = fires({ prefs: prefs({ mealEnabled: { pre: true } }) });
  assert.equal(result.length, 1);
  assert.equal(result[0].mealID, "pre");
  assert.equal(result[0].mealName, "练前餐");
  assert.equal(result[0].fireAtMs, at(DATE, 16, 45));
});

test("beforeDinner dinner · 练后 uses training+30 not dinner clock", () => {
  const result = fires({ prefs: prefs({ mealEnabled: { dinner: true } }) });
  assert.equal(result.length, 1);
  assert.equal(result[0].mealID, "dinner");
  assert.equal(result[0].mealName, "晚饭 · 练后");
  assert.equal(result[0].fireAtMs, at(DATE, 18, 0));
});

test("lunch regular → 12:00; snack → 21:00", () => {
  const result = fires({ prefs: prefs({ mealEnabled: { lunch: true, snack: true } }) });
  assert.deepEqual(
    result.map((fire) => [fire.mealID, fire.fireAtMs]),
    [
      ["lunch", at(DATE, 12, 0)],
      ["snack", at(DATE, 21, 0)],
    ],
  );
});

test("breakfastEarly 早饭 · 练前 fires at 16:45 not 08:00", () => {
  const result = fires({
    prefs: prefs({ mealEnabled: { breakfast: true } }),
    meals: BREAKFAST_EARLY,
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].mealID, "breakfast");
  assert.equal(result[0].mealName, "早饭 · 练前");
  assert.equal(result[0].fireAtMs, at(DATE, 16, 45));
});

test("REST_MEALS ignores pre/post toggles and training clock", () => {
  const result = fires({
    prefs: prefs({
      mealEnabled: { pre: true, post: true, breakfast: true },
      clocks: { trainingStart: { hour: 5, minute: 0 } },
    }),
    meals: REST_MEALS,
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].mealID, "breakfast");
  assert.equal(result[0].fireAtMs, at(DATE, 8, 0));
});

test("grams > 0 on that date+meal skips; grams === 0 does not", () => {
  const enabled = prefs({ mealEnabled: { breakfast: true } });
  assert.deepEqual(
    fires({
      prefs: enabled,
      entries: [{ dateKey: DATE, mealID: "breakfast", grams: 100 }],
    }),
    [],
  );
  assert.equal(
    fires({
      prefs: enabled,
      entries: [{ dateKey: DATE, mealID: "breakfast", grams: 0 }],
    }).length,
    1,
  );
  assert.equal(
    fires({
      prefs: enabled,
      entries: [{ dateKey: "2026-08-15", mealID: "breakfast", grams: 100 }],
    }).length,
    1,
  );
});

test("fireAtMs <= nowMs is omitted", () => {
  const result = fires({
    prefs: prefs({ mealEnabled: { breakfast: true } }),
    nowMs: at(DATE, 8, 0),
  });
  assert.deepEqual(result, []);
});

test("quiet wrap skips 22:00 and 06:59, keeps 21:59 and 07:00", () => {
  const skip2200 = fires({
    prefs: prefs({
      mealEnabled: { snack: true },
      clocks: { snack: { hour: 22, minute: 0 } },
    }),
    nowMs: at(DATE, 20, 0),
  });
  assert.deepEqual(skip2200, []);
  const keep2159 = fires({
    prefs: prefs({
      mealEnabled: { snack: true },
      clocks: { snack: { hour: 21, minute: 59 } },
    }),
    nowMs: at(DATE, 20, 0),
  });
  assert.equal(keep2159.length, 1);
  assert.equal(keep2159[0].fireAtMs, at(DATE, 21, 59));

  const skip0659 = fires({
    prefs: prefs({
      mealEnabled: { breakfast: true },
      clocks: { breakfast: { hour: 6, minute: 59 } },
    }),
    nowMs: at(DATE, 5, 0),
  });
  assert.deepEqual(skip0659, []);

  const keep0700 = fires({
    prefs: prefs({
      mealEnabled: { breakfast: true },
      clocks: { breakfast: { hour: 7, minute: 0 } },
    }),
    nowMs: at(DATE, 5, 0),
  });
  assert.equal(keep0700[0].fireAtMs, at(DATE, 7, 0));
});

test("quiet disabled keeps 23:00", () => {
  const result = fires({
    prefs: prefs({
      mealEnabled: { snack: true },
      clocks: { snack: { hour: 23, minute: 0 } },
      quietHours: { enabled: false, start: { hour: 22, minute: 0 }, end: { hour: 7, minute: 0 } },
    }),
    nowMs: at(DATE, 20, 0),
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].fireAtMs, at(DATE, 23, 0));
});

test("training 00:20 → pre previous calendar day 23:35, same dateKey/mealID", () => {
  const result = fires({
    prefs: prefs({
      mealEnabled: { pre: true },
      clocks: { trainingStart: { hour: 0, minute: 20 } },
      quietHours: { enabled: false, start: { hour: 22, minute: 0 }, end: { hour: 7, minute: 0 } },
    }),
    nowMs: at("2026-08-15", 20, 0),
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].dateKey, DATE);
  assert.equal(result[0].mealID, "pre");
  assert.equal(result[0].fireAtMs, at("2026-08-15", 23, 35));
});

test("derived pre/post clocks wrap the day", () => {
  assert.deepEqual(preClockFromTraining({ hour: 17, minute: 30 }), { hour: 16, minute: 45 });
  assert.deepEqual(postClockFromTraining({ hour: 17, minute: 30 }), { hour: 18, minute: 0 });
  assert.deepEqual(preClockFromTraining({ hour: 0, minute: 20 }), { hour: 23, minute: 35 });
});

test("formatReminderCopy and helpers lock chrome", () => {
  const copy = formatReminderCopy();
  assert.equal(copy.screenTitle, "餐次提醒");
  assert.equal(copy.profileTitle, "餐次提醒");
  assert.equal(copy.profileBody, "按餐开启，练前练后跟训练时间走");
  assert.equal(copy.webBanner, "通知只在 iPhone 和 Android 生效");
  assert.equal(copy.deniedBanner, "系统未授权通知，仍可改提醒计划");
  assert.equal(copy.trainingStartLabel, "训练开始");
  assert.equal(copy.quietSection, "静默时段");
  assert.equal(copy.notificationBody, "该记这餐了");
  assert.equal(copy.mealsSection, "餐次");
  assert.equal(copy.trainingSection, "训练");
  assert.equal(copy.preOffsetHint, "练前 = 训练开始前 45 分钟");
  assert.equal(copy.postOffsetHint, "练后 = 训练开始后 30 分钟");
  assert.equal(copy.quietHint, "落在静默时段的提醒会跳过，不会延后");
  assert.equal(copy.mealLabels.breakfast, "早饭");
  assert.equal(copy.mealLabels.pre, "练前");
  assert.equal(copy.mealLabels.post, "练后");
  assert.equal(copy.mealLabels.snack, "零食 / 夜宵");
  assert.equal(formatClock({ hour: 8, minute: 0 }), "08:00");
  assert.equal(formatClock({ hour: 18, minute: 30 }), "18:30");
  assert.equal(reminderEnableLabel("早饭", false), "开启早饭提醒");
  assert.equal(reminderEnableLabel("早饭", true), "关闭早饭提醒");
  assert.equal(reminderTimeLabel("午饭"), "午饭时间");
  assert.equal(reminderNotificationTitle("晚饭 · 练后"), "晚饭 · 练后");
});
