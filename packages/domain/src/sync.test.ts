import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_PROFILE } from "./constants.ts";
import { DEFAULT_HAPTIC_ENABLED } from "./logFeedback.ts";
import { DEFAULT_THEME_ID } from "./theme.ts";
import { DEFAULT_REMINDER_PREFS, type ReminderPrefs } from "./reminders.ts";
import { isSameState, merge } from "./sync.ts";
import type { SavedEntry, SavedState } from "./sync.ts";
import type { DayTargetSnapshot } from "./types.ts";

const entry = (id: string, dateKey = "2026-08-06"): SavedEntry => ({ id, dateKey, mealID: "breakfast", foodName: "熟米饭", grams: 100, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } });

// dateKey 由外层 dayTargets 的键决定，快照自身不含日期字段。
const snapshot = (overrides: Partial<DayTargetSnapshot> = {}): DayTargetSnapshot => ({
  dayType: "training",
  target: { carbs: 191.75, protein: 107.86, fat: 60, kcal: 1738.45 },
  planLabel: "5 减脂 · 晚饭前训练",
  weight: 73,
  ...overrides,
});

const state = (overrides: Partial<SavedState> = {}): SavedState => ({
  profile: DEFAULT_PROFILE,
  entries: [],
  customFoods: [],
  dayTypes: {},
  dayTargets: {},
  deletedEntryIDs: [],
  deletedFoodIDs: [],
  // 存量夹具默认已完成：缺字段的已有 SavedState 视为 grandfather。
  setupCompleted: true,
  trainingDaysPerWeek: null,
  favorites: {},
  defaultPortions: {},
  templates: [],
  deletedTemplateIDs: [],
  reminderPrefs: DEFAULT_REMINDER_PREFS,
  hapticEnabled: DEFAULT_HAPTIC_ENABLED,
  themeId: DEFAULT_THEME_ID,
  weightLogs: [],
  deletedWeightDates: [],
  planVersions: [],
  ...overrides,
});

test("merge keeps local profile", () => {
  const local = state({ profile: { ...DEFAULT_PROFILE, weight: 80 } });
  const remote = state({ profile: { ...DEFAULT_PROFILE, weight: 70 } });
  assert.equal(merge(local, remote).profile.weight, 80);
});

test("merge unions entries, prefers local on id conflict, sorts by dateKey", () => {
  const local = state({ entries: [entry("dup"), entry("1", "2026-08-05")] });
  const remote = state({ entries: [entry("2"), entry("dup", "2026-08-06")] });
  const merged = merge(local, remote);
  assert.deepEqual(merged.entries.map((e) => e.id).sort(), ["1", "2", "dup"]);
  assert.equal(merged.entries.find((e) => e.id === "dup")!.foodName, "熟米饭");
});

test("merge drops tombstoned entries and unions tombstones", () => {
  const local = state({ entries: [entry("a")], deletedEntryIDs: ["b"] });
  const remote = state({ entries: [entry("b")], deletedEntryIDs: ["c"] });
  const merged = merge(local, remote);
  assert.deepEqual(merged.entries.map((e) => e.id), ["a"]);
  assert.deepEqual(merged.deletedEntryIDs.sort(), ["b", "c"]);
});

test("merge keeps local dayTypes on key conflict", () => {
  const local = state({ dayTypes: { "2026-08-06": "training" } });
  const remote = state({ dayTypes: { "2026-08-06": "rest" } });
  assert.equal(merge(local, remote).dayTypes["2026-08-06"], "training");
});

test("merge unions custom foods preferring local", () => {
  const local = state({
    customFoods: [{ id: "f1", name: "我的鸡胸", category: "我的食材", per100: { carbs: 0, protein: 25, fat: 4, kcal: 136 } }],
  });
  const remote = state({
    customFoods: [{ id: "f1", name: "远程鸡胸", category: "我的食材", per100: { carbs: 0, protein: 20, fat: 4, kcal: 120 } }],
  });
  assert.equal(merge(local, remote).customFoods[0].name, "我的鸡胸");
});

test("merge drops tombstoned custom foods", () => {
  const local = state({ customFoods: [{ id: "f1", name: "我的鸡胸", category: "我的食材", per100: { carbs: 0, protein: 25, fat: 4, kcal: 136 } }] });
  const remote = state({ deletedFoodIDs: ["f1"] });
  assert.equal(merge(local, remote).customFoods.length, 0);
});

// ---- isSameState：语义相等（entries/foods 按 id、dayTypes 按键、tombstone 按集合）----

test("isSameState returns true for identical states", () => {
  const a = state({ entries: [entry("1")], dayTypes: { "2026-08-06": "training" }, deletedEntryIDs: ["x"] });
  const b = state({ entries: [entry("1")], dayTypes: { "2026-08-06": "training" }, deletedEntryIDs: ["x"] });
  assert.equal(isSameState(a, b), true);
});

test("isSameState returns false when profile differs", () => {
  const a = state({ profile: { ...DEFAULT_PROFILE, weight: 80 } });
  const b = state({ profile: { ...DEFAULT_PROFILE, weight: 70 } });
  assert.equal(isSameState(a, b), false);
});

test("isSameState treats entries with same ids in different order as equal", () => {
  const a = state({ entries: [entry("1", "2026-08-05"), entry("2", "2026-08-06")] });
  const b = state({ entries: [entry("2", "2026-08-06"), entry("1", "2026-08-05")] });
  assert.equal(isSameState(a, b), true);
});

test("isSameState returns false when an entry differs in grams", () => {
  const a = state({ entries: [entry("1")] });
  const b = state({ entries: [{ ...entry("1"), grams: 200 }] });
  assert.equal(isSameState(a, b), false);
});

test("isSameState treats tombstones with same set in different order as equal", () => {
  const a = state({ deletedEntryIDs: ["a", "b"], deletedFoodIDs: ["f1"] });
  const b = state({ deletedEntryIDs: ["b", "a"], deletedFoodIDs: ["f1"] });
  assert.equal(isSameState(a, b), true);
});

test("isSameState returns false when tombstone set differs", () => {
  const a = state({ deletedEntryIDs: ["a"] });
  const b = state({ deletedEntryIDs: ["a", "b"] });
  assert.equal(isSameState(a, b), false);
});

test("isSameState returns false when dayTypes key or value differs", () => {
  const a = state({ dayTypes: { "2026-08-06": "training" } });
  const b = state({ dayTypes: { "2026-08-06": "rest" } });
  assert.equal(isSameState(a, b), false);
  const c = state({ dayTypes: { "2026-08-05": "training" } });
  assert.equal(isSameState(a, c), false);
});

test("isSameState compares custom foods by id", () => {
  const food = { id: "f1", name: "我的鸡胸", category: "我的食材", per100: { carbs: 0, protein: 25, fat: 4, kcal: 136 } };
  const a = state({ customFoods: [food] });
  const b = state({ customFoods: [{ ...food, per100: { ...food.per100, protein: 20 } }] });
  assert.equal(isSameState(a, b), false);
});

// ---- F0-05 dayTargets：merge 与 isSameState ----

test("merge unions dayTargets for days with entries, local wins on key conflict", () => {
  const local = state({
    entries: [entry("e1", "2026-08-06")],
    dayTargets: { "2026-08-06": snapshot({ weight: 80 }) },
  });
  const remote = state({
    entries: [entry("e2", "2026-08-05")],
    dayTargets: { "2026-08-06": snapshot({ weight: 73 }), "2026-08-05": snapshot() },
  });
  const merged = merge(local, remote);
  assert.equal(merged.dayTargets["2026-08-06"].weight, 80); // 本地赢
  assert.deepEqual(merged.dayTargets["2026-08-05"], snapshot()); // 并集
});

test("merge prunes orphan dayTargets with no surviving entries", () => {
  const local = state({
    entries: [entry("e1", "2026-08-06")],
    dayTargets: { "2026-08-06": snapshot(), "2026-08-05": snapshot() },
  });
  const remote = state({
    entries: [entry("e2", "2026-08-04")],
    deletedEntryIDs: ["e2"],
    dayTargets: { "2026-08-04": snapshot(), "2026-08-03": snapshot() },
  });
  const merged = merge(local, remote);
  assert.deepEqual(Object.keys(merged.dayTargets), ["2026-08-06"]);
});

test("merge tolerates missing dayTargets on either side", () => {
  const local = state({ entries: [entry("e1", "2026-08-06")] }); // 旧 payload：无 dayTargets 字段
  const remote = state({ entries: [entry("e1", "2026-08-06")], dayTargets: { "2026-08-06": snapshot() } });
  assert.deepEqual(merge(local, remote).dayTargets["2026-08-06"], snapshot());
  assert.deepEqual(merge(remote, local).dayTargets["2026-08-06"], snapshot());
});

test("isSameState treats identical dayTargets as equal", () => {
  const a = state({ dayTargets: { "2026-08-06": snapshot() } });
  const b = state({ dayTargets: { "2026-08-06": snapshot() } });
  assert.equal(isSameState(a, b), true);
});

test("isSameState returns false when dayTarget target differs", () => {
  const a = state({ dayTargets: { "2026-08-06": snapshot({ target: { carbs: 190, protein: 107.86, fat: 60, kcal: 1738.45 } }) } });
  const b = state({ dayTargets: { "2026-08-06": snapshot() } });
  assert.equal(isSameState(a, b), false);
});

test("isSameState returns false when dayTarget dayType/planLabel/weight differ", () => {
  const base = { "2026-08-06": snapshot() };
  assert.equal(isSameState(state({ dayTargets: base }), state({ dayTargets: { "2026-08-06": snapshot({ dayType: "rest" }) } })), false);
  assert.equal(isSameState(state({ dayTargets: base }), state({ dayTargets: { "2026-08-06": snapshot({ planLabel: "9 增肌 · 晨间训练" }) } })), false);
  assert.equal(isSameState(state({ dayTargets: base }), state({ dayTargets: { "2026-08-06": snapshot({ weight: 80 }) } })), false);
});

test("isSameState treats missing timing/goal as equal and differs when only one side has them", () => {
  const without = snapshot();
  const withTiming = snapshot({ timing: "beforeDinner" });
  const withCutGoal = snapshot({ goal: "cut" });
  const withGainGoal = snapshot({ goal: "gain" });
  assert.equal(isSameState(state({ dayTargets: { "2026-08-06": without } }), state({ dayTargets: { "2026-08-06": snapshot() } })), true);
  assert.equal(isSameState(state({ dayTargets: { "2026-08-06": without } }), state({ dayTargets: { "2026-08-06": withTiming } })), false);
  assert.equal(isSameState(state({ dayTargets: { "2026-08-06": without } }), state({ dayTargets: { "2026-08-06": withCutGoal } })), false);
  assert.equal(isSameState(state({ dayTargets: { "2026-08-06": withCutGoal } }), state({ dayTargets: { "2026-08-06": withGainGoal } })), false);
  assert.equal(isSameState(state({ dayTargets: { "2026-08-06": withCutGoal } }), state({ dayTargets: { "2026-08-06": snapshot({ goal: "cut" }) } })), true);
});

test("isSameState returns false when dayTarget key set differs", () => {
  const a = state({ dayTargets: { "2026-08-06": snapshot() } });
  const b = state({ dayTargets: { "2026-08-06": snapshot(), "2026-08-05": snapshot() } });
  assert.equal(isSameState(a, b), false);
});

test("isSameState tolerates both sides missing dayTargets (old payload)", () => {
  const a = { ...state(), dayTargets: undefined as unknown as Record<string, DayTargetSnapshot> };
  const b = { ...state(), dayTargets: undefined as unknown as Record<string, DayTargetSnapshot> };
  assert.equal(isSameState(a, b), true);
});

// ---- F0-06 已知局限固化 ----
// 本地 8s 窗口内可撤销单条删除；但若 tombstone 已 push 上服务器，merge 的 tombstone 并集
// 会把被撤销的条目再次删除。这是 opaque jsonb 整块替换 + tombstone 语义决定的，本地 Undo 无法绕过。
// 此测试固化该行为，避免未来被误当 bug「修复」。
test("F0-06 已知局限：远端 tombstone 并集会再次删除本地撤销的条目", () => {
  const local = state({ entries: [entry("e1")], deletedEntryIDs: [] });
  const remote = state({ entries: [], deletedEntryIDs: ["e1"] });
  const merged = merge(local, remote);
  assert.equal(merged.entries.some((e) => e.id === "e1"), false);
  assert.deepEqual(merged.deletedEntryIDs, ["e1"]);
});

// ---- F1-01：setupCompleted OR、trainingDaysPerWeek 本地赢、isSameState ----

test("merge setupCompleted is OR: either device complete ⇒ complete", () => {
  assert.equal(merge(state({ setupCompleted: true }), state({ setupCompleted: false })).setupCompleted, true);
  assert.equal(merge(state({ setupCompleted: false }), state({ setupCompleted: true })).setupCompleted, true);
  assert.equal(merge(state({ setupCompleted: false }), state({ setupCompleted: false })).setupCompleted, false);
});

test("merge treats remote missing setupCompleted as grandfather complete", () => {
  const local = state({ setupCompleted: false });
  const remote = state();
  delete (remote as { setupCompleted?: boolean }).setupCompleted;
  assert.equal(merge(local, remote).setupCompleted, true);
});

test("merge trainingDaysPerWeek keeps local", () => {
  const local = state({ trainingDaysPerWeek: 4 });
  const remote = state({ trainingDaysPerWeek: 6 });
  assert.equal(merge(local, remote).trainingDaysPerWeek, 4);
});

test("isSameState returns false when only setupCompleted differs", () => {
  assert.equal(isSameState(state({ setupCompleted: true }), state({ setupCompleted: false })), false);
});

test("isSameState returns false when only trainingDaysPerWeek differs", () => {
  assert.equal(isSameState(state({ trainingDaysPerWeek: 4 }), state({ trainingDaysPerWeek: null })), false);
});

// ---- F1-03：favorites / defaultPortions merge 与 isSameState ----

test("merge unions favorites and portions, local wins on key conflict", () => {
  const local = state({ favorites: { 米饭: false, 西兰花: true }, defaultPortions: { 米饭: 180 } });
  const remote = state({
    favorites: { 米饭: true, 鸡胸肉: true },
    defaultPortions: { 米饭: 100, 鸡胸肉: 150 },
  });
  const merged = merge(local, remote);
  assert.equal(merged.favorites["米饭"], false);
  assert.equal(merged.favorites["西兰花"], true);
  assert.equal(merged.favorites["鸡胸肉"], true);
  assert.equal(merged.defaultPortions["米饭"], 180);
  assert.equal(merged.defaultPortions["鸡胸肉"], 150);
});

test("merge tolerates missing favorites/portions on either side", () => {
  const withMaps = state({ favorites: { 米饭: true }, defaultPortions: { 米饭: 180 } });
  const missing = state();
  delete (missing as { favorites?: Record<string, boolean> }).favorites;
  delete (missing as { defaultPortions?: Record<string, number> }).defaultPortions;
  assert.equal(merge(missing, withMaps).favorites["米饭"], true);
  assert.equal(merge(missing, withMaps).defaultPortions["米饭"], 180);
  assert.equal(merge(withMaps, missing).favorites["米饭"], true);
  assert.equal(merge(withMaps, missing).defaultPortions["米饭"], 180);
});

test("merge: local missing key + remote true → true", () => {
  const local = state({ favorites: {} });
  const remote = state({ favorites: { 米饭: true } });
  assert.equal(merge(local, remote).favorites["米饭"], true);
});

test("isSameState returns false when only favorites differ", () => {
  assert.equal(isSameState(state({ favorites: { 米饭: true } }), state()), false);
});

test("isSameState returns false when only defaultPortions differ", () => {
  assert.equal(isSameState(state({ defaultPortions: { 米饭: 180 } }), state()), false);
});

test("isSameState treats {米饭:false} as different from {}", () => {
  assert.equal(isSameState(state({ favorites: { 米饭: false } }), state({ favorites: {} })), false);
});

test("isSameState treats both sides missing favorites/portions as equal", () => {
  const a = { ...state(), favorites: undefined as unknown as Record<string, boolean>, defaultPortions: undefined as unknown as Record<string, number> };
  const b = { ...state(), favorites: undefined as unknown as Record<string, boolean>, defaultPortions: undefined as unknown as Record<string, number> };
  assert.equal(isSameState(a, b), true);
});

test("isSameState treats same maps with different key order as equal", () => {
  const a = state({ favorites: { 米饭: true, 西兰花: false }, defaultPortions: { 米饭: 180, 西兰花: 150 } });
  const b = state({ favorites: { 西兰花: false, 米饭: true }, defaultPortions: { 西兰花: 150, 米饭: 180 } });
  assert.equal(isSameState(a, b), true);
});

// ---- F1-04：templates / deletedTemplateIDs merge 与 isSameState ----

const riceItem = { foodName: "熟米饭", grams: 100, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } };
const lunchTpl = (id: string, name = "训练午饭") => ({
  id,
  name,
  dayType: "training" as const,
  items: [riceItem],
});

test("merge unions templates, prefers local on id conflict, drops tombstones", () => {
  const local = state({
    templates: [lunchTpl("t1", "本地午饭"), lunchTpl("t2")],
    deletedTemplateIDs: ["t3"],
  });
  const remote = state({
    templates: [lunchTpl("t1", "远端午饭"), lunchTpl("t3"), lunchTpl("t4")],
    deletedTemplateIDs: ["t5"],
  });
  const merged = merge(local, remote);
  assert.deepEqual(merged.templates.map((item) => item.id).sort(), ["t1", "t2", "t4"]);
  assert.equal(merged.templates.find((item) => item.id === "t1")?.name, "本地午饭");
  assert.deepEqual(merged.deletedTemplateIDs.sort(), ["t3", "t5"]);
});

test("merge tolerates missing templates/tombstones on either side", () => {
  const withTemplates = state({ templates: [lunchTpl("t1")], deletedTemplateIDs: ["gone"] });
  const missing = state();
  delete (missing as { templates?: unknown }).templates;
  delete (missing as { deletedTemplateIDs?: unknown }).deletedTemplateIDs;
  assert.equal(merge(missing, withTemplates).templates[0].id, "t1");
  assert.deepEqual(merge(missing, withTemplates).deletedTemplateIDs, ["gone"]);
  assert.equal(merge(withTemplates, missing).templates[0].id, "t1");
});

test("isSameState returns false when only templates differ", () => {
  assert.equal(isSameState(state({ templates: [lunchTpl("t1")] }), state()), false);
});

test("isSameState returns false when only deletedTemplateIDs differ", () => {
  assert.equal(isSameState(state({ deletedTemplateIDs: ["t1"] }), state()), false);
});

test("isSameState treats template item order as meaningful", () => {
  const chicken = { foodName: "熟鸡胸肉", grams: 150, per100: { carbs: 0, protein: 25, fat: 4, kcal: 136 } };
  const a = state({ templates: [{ id: "t1", name: "午饭", dayType: "training", items: [riceItem, chicken] }] });
  const b = state({ templates: [{ id: "t1", name: "午饭", dayType: "training", items: [chicken, riceItem] }] });
  assert.equal(isSameState(a, b), false);
});

test("isSameState treats templates with same ids in different array order as equal", () => {
  const a = state({ templates: [lunchTpl("t1"), lunchTpl("t2", "休息午饭")] });
  const b = state({ templates: [lunchTpl("t2", "休息午饭"), lunchTpl("t1")] });
  assert.equal(isSameState(a, b), true);
});

test("isSameState treats both sides missing templates as equal", () => {
  const a = { ...state(), templates: undefined as unknown as [], deletedTemplateIDs: undefined as unknown as [] };
  const b = { ...state(), templates: undefined as unknown as [], deletedTemplateIDs: undefined as unknown as [] };
  assert.equal(isSameState(a, b), true);
});

// ---- F2-04：reminderPrefs 整包本地赢；缺字段 = 默认全关 ----

const breakfastOn: ReminderPrefs = {
  ...DEFAULT_REMINDER_PREFS,
  mealEnabled: { ...DEFAULT_REMINDER_PREFS.mealEnabled, breakfast: true },
};

test("merge reminderPrefs keeps local whole object", () => {
  const local = state({ reminderPrefs: breakfastOn });
  const remote = state({
    reminderPrefs: {
      ...DEFAULT_REMINDER_PREFS,
      mealEnabled: { ...DEFAULT_REMINDER_PREFS.mealEnabled, lunch: true },
    },
  });
  assert.equal(merge(local, remote).reminderPrefs.mealEnabled.breakfast, true);
  assert.equal(merge(local, remote).reminderPrefs.mealEnabled.lunch, false);
});

test("merge missing local reminderPrefs → defaults (not remote enabled)", () => {
  const local = state();
  delete (local as { reminderPrefs?: ReminderPrefs }).reminderPrefs;
  const remote = state({ reminderPrefs: breakfastOn });
  assert.deepEqual(merge(local, remote).reminderPrefs, DEFAULT_REMINDER_PREFS);
});

test("isSameState returns false when only a reminder toggle differs", () => {
  assert.equal(isSameState(state({ reminderPrefs: breakfastOn }), state()), false);
});

test("isSameState returns false when only a reminder clock differs", () => {
  const shifted = {
    ...DEFAULT_REMINDER_PREFS,
    clocks: { ...DEFAULT_REMINDER_PREFS.clocks, breakfast: { hour: 7, minute: 30 } },
  };
  assert.equal(isSameState(state({ reminderPrefs: shifted }), state()), false);
});

test("isSameState treats missing reminderPrefs as default-off equal", () => {
  const a = { ...state(), reminderPrefs: undefined as unknown as ReminderPrefs };
  const b = { ...state(), reminderPrefs: undefined as unknown as ReminderPrefs };
  assert.equal(isSameState(a, b), true);
  assert.equal(isSameState(a, state()), true);
});

test("merge hapticEnabled keeps local", () => {
  const local = state({ hapticEnabled: false });
  const remote = state({ hapticEnabled: true });
  assert.equal(merge(local, remote).hapticEnabled, false);
});

test("merge missing local hapticEnabled → true (not remote false)", () => {
  const local = state();
  delete (local as { hapticEnabled?: boolean }).hapticEnabled;
  const remote = state({ hapticEnabled: false });
  assert.equal(merge(local, remote).hapticEnabled, true);
});

test("isSameState returns false when only hapticEnabled differs", () => {
  assert.equal(isSameState(state({ hapticEnabled: false }), state()), false);
});

test("merge themeId keeps local", () => {
  const local = state({ themeId: "navy" });
  const remote = state({ themeId: "crimson" });
  assert.equal(merge(local, remote).themeId, "navy");
});

test("merge missing local themeId → warm-green (not remote)", () => {
  const local = state();
  delete (local as { themeId?: string }).themeId;
  const remote = state({ themeId: "navy" });
  assert.equal(merge(local, remote).themeId, DEFAULT_THEME_ID);
});

test("isSameState returns false when only themeId differs", () => {
  assert.equal(isSameState(state({ themeId: "navy" }), state()), false);
});

test("isSameState treats missing themeId as default equal", () => {
  const a = { ...state(), themeId: undefined as unknown as typeof DEFAULT_THEME_ID };
  const b = { ...state(), themeId: undefined as unknown as typeof DEFAULT_THEME_ID };
  assert.equal(isSameState(a, b), true);
});

test("isSameState treats missing hapticEnabled as default-on equal", () => {
  const a = { ...state(), hapticEnabled: undefined as unknown as boolean };
  const b = { ...state(), hapticEnabled: undefined as unknown as boolean };
  assert.equal(isSameState(a, b), true);
  assert.equal(isSameState(a, state()), true);
});

// ---- F3-01：weightLogs 同日本地赢；tombstone 挡住远端复活 ----

const weigh = (dateKey: string, kg: number, source: "manual" | "import" = "manual") => ({ dateKey, kg, source });

test("merge weightLogs prefers local on same date, unions other dates, drops tombstones", () => {
  const local = state({
    weightLogs: [weigh("2026-08-16", 74), weigh("2026-08-10", 72)],
    deletedWeightDates: ["2026-08-12"],
  });
  const remote = state({
    weightLogs: [weigh("2026-08-16", 80), weigh("2026-08-12", 71), weigh("2026-08-11", 73)],
    deletedWeightDates: ["2026-08-09"],
  });
  const merged = merge(local, remote);
  assert.deepEqual(
    merged.weightLogs,
    [weigh("2026-08-10", 72), weigh("2026-08-11", 73), weigh("2026-08-16", 74)],
  );
  assert.deepEqual(merged.deletedWeightDates.sort(), ["2026-08-09", "2026-08-12"]);
});

test("merge local re-log of a tombstoned date clears that tombstone", () => {
  const local = state({ weightLogs: [weigh("2026-08-12", 71)] });
  const remote = state({
    weightLogs: [weigh("2026-08-12", 70)],
    deletedWeightDates: ["2026-08-12"],
  });
  const merged = merge(local, remote);
  assert.deepEqual(merged.weightLogs, [weigh("2026-08-12", 71)]);
  assert.equal(merged.deletedWeightDates.includes("2026-08-12"), false);
});

test("merge tolerates missing weightLogs on either side", () => {
  const withLogs = state({ weightLogs: [weigh("2026-08-16", 74)], deletedWeightDates: ["2026-08-10"] });
  const missing = state();
  delete (missing as { weightLogs?: unknown }).weightLogs;
  delete (missing as { deletedWeightDates?: unknown }).deletedWeightDates;
  assert.deepEqual(merge(missing, withLogs).weightLogs, [weigh("2026-08-16", 74)]);
  assert.deepEqual(merge(withLogs, missing).weightLogs, [weigh("2026-08-16", 74)]);
  assert.deepEqual(merge(withLogs, missing).deletedWeightDates, ["2026-08-10"]);
});

test("isSameState returns false when only weightLogs differ", () => {
  assert.equal(isSameState(state({ weightLogs: [weigh("2026-08-16", 74)] }), state()), false);
});

test("isSameState returns false when only deletedWeightDates differ", () => {
  assert.equal(isSameState(state({ deletedWeightDates: ["2026-08-16"] }), state()), false);
});

test("isSameState treats weightLogs with same dates in different order as equal", () => {
  const a = state({ weightLogs: [weigh("2026-08-10", 72), weigh("2026-08-16", 74)] });
  const b = state({ weightLogs: [weigh("2026-08-16", 74), weigh("2026-08-10", 72)] });
  assert.equal(isSameState(a, b), true);
});

test("isSameState treats both sides missing weightLogs as equal", () => {
  const a = { ...state(), weightLogs: undefined as unknown as [], deletedWeightDates: undefined as unknown as [] };
  const b = { ...state(), weightLogs: undefined as unknown as [], deletedWeightDates: undefined as unknown as [] };
  assert.equal(isSameState(a, b), true);
  assert.equal(isSameState(a, state()), true);
});

const plan = (id: string, planLabel = "8 减脂 · 无训练安排") => ({
  id,
  effectiveDate: "2026-08-22",
  goal: "cut" as const,
  timing: "none" as const,
  planLabel,
  reason: "手动调整方案",
});

test("merge planVersions prefers local on same id and unions others", () => {
  const local = state({ planVersions: [plan("a", "local"), plan("b")] });
  const remote = state({ planVersions: [plan("a", "remote"), plan("c")] });
  const merged = merge(local, remote);
  assert.deepEqual(
    merged.planVersions.map((item) => item.id).sort(),
    ["a", "b", "c"],
  );
  assert.equal(merged.planVersions.find((item) => item.id === "a")?.planLabel, "local");
});

test("merge tolerates missing planVersions on either side", () => {
  const withVersions = state({ planVersions: [plan("a")] });
  const missing = state();
  delete (missing as { planVersions?: unknown }).planVersions;
  assert.deepEqual(merge(missing, withVersions).planVersions, [plan("a")]);
  assert.deepEqual(merge(withVersions, missing).planVersions, [plan("a")]);
});

test("isSameState returns false when only planVersions differ", () => {
  assert.equal(isSameState(state({ planVersions: [plan("a")] }), state()), false);
});

test("isSameState treats planVersions with same ids in different order as equal", () => {
  const a = state({ planVersions: [plan("a"), plan("b")] });
  const b = state({ planVersions: [plan("b"), plan("a")] });
  assert.equal(isSameState(a, b), true);
});

test("isSameState treats both sides missing planVersions as equal", () => {
  const a = { ...state(), planVersions: undefined as unknown as [] };
  const b = { ...state(), planVersions: undefined as unknown as [] };
  assert.equal(isSameState(a, b), true);
  assert.equal(isSameState(a, state()), true);
});

test("isSameState treats missing entry source as equal to explicit manual", () => {
  const missing = state({ entries: [entry("1")] });
  const manual = state({ entries: [{ ...entry("1"), source: "manual" }] });
  assert.equal(isSameState(missing, manual), true);
});

test("isSameState returns false when only entry source differs", () => {
  const manual = state({ entries: [{ ...entry("1"), source: "manual" }] });
  const ai = state({ entries: [{ ...entry("1"), source: "ai" }] });
  assert.equal(isSameState(manual, ai), false);
});

test("isSameState treats missing entry original as equal", () => {
  const missing = state({ entries: [{ ...entry("1"), source: "ai" }] });
  const alsoMissing = state({ entries: [{ ...entry("1"), source: "ai" }] });
  assert.equal(isSameState(missing, alsoMissing), true);
});

test("isSameState returns false when only entry original differs", () => {
  const none = state({ entries: [{ ...entry("1"), source: "ai" }] });
  const snap = {
    foodName: "熟米饭",
    grams: 100,
    per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 },
  };
  const withOriginal = state({ entries: [{ ...entry("1"), source: "ai", original: snap }] });
  const otherGrams = state({
    entries: [{ ...entry("1"), source: "ai", original: { ...snap, grams: 150 } }],
  });
  assert.equal(isSameState(none, withOriginal), false);
  assert.equal(isSameState(withOriginal, otherGrams), false);
});

test("isSameState handles duplicate tombstone/entry IDs and partial states safely", () => {
  const dupTombstones = state({ deletedEntryIDs: ["x", "x"] });
  const missingY = state({ deletedEntryIDs: ["x", "y"] });
  const dedupedX = state({ deletedEntryIDs: ["x"] });
  assert.equal(isSameState(dupTombstones, missingY), false);
  assert.equal(isSameState(dupTombstones, dedupedX), true);

  const dupEntries = state({ entries: [entry("1"), entry("1")] });
  const twoEntries = state({ entries: [entry("1"), entry("2")] });
  assert.equal(isSameState(dupEntries, twoEntries), false);

  const partialRemote = { profile: state().profile } as unknown as ReturnType<typeof state>;
  const merged = merge(state({ entries: [entry("1")] }), partialRemote);
  assert.equal(merged.entries.length, 1);
});
