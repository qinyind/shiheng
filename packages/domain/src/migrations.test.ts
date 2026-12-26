import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_PROFILE } from "./constants.ts";
import { DEFAULT_HAPTIC_ENABLED } from "./logFeedback.ts";
import { DEFAULT_THEME_ID } from "./theme.ts";
import { DEFAULT_REMINDER_PREFS } from "./reminders.ts";
import { LEGACY_MEAL_ID_MAP, fromWebState, hasLegacyMealIDs, legacyMealIDMapFor, maybeMigrateEntries, migrateDayLogs, migrateEntries, migrateMetas, normalizeImport, normalizeStoredState } from "./migrations.ts";
import type { DayLog, FoodEntry, MealPreset } from "./types.ts";

const entry = (id: string): FoodEntry => ({ id, foodId: "rice", name: "熟米饭", grams: 100, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } });

test("LEGACY_MEAL_ID_MAP maps positioned ids to real meals", () => {
  assert.equal(LEGACY_MEAL_ID_MAP["breakfast-pre"], "breakfast");
  assert.equal(LEGACY_MEAL_ID_MAP["lunch-post"], "lunch");
  assert.equal(LEGACY_MEAL_ID_MAP["dinner-post"], "dinner");
  assert.equal(LEGACY_MEAL_ID_MAP["dinner-pre"], "dinner");
});

test("migrateDayLogs merges legacy ids into real meals", () => {
  const logs: Record<string, DayLog> = {
    "2026-08-06": { "breakfast-pre": [entry("a")], "lunch-post": [entry("b")] },
  };
  const migrated = migrateDayLogs(logs);
  assert.deepEqual(Object.keys(migrated["2026-08-06"]).sort(), ["breakfast", "lunch"]);
  assert.equal(migrated["2026-08-06"].breakfast.length, 1);
});

test("migrateEntries leaves already-canonical meal ids unchanged", () => {
  const entries = [
    { id: "1", dateKey: "2026-08-06", mealID: "breakfast", foodName: "早饭", grams: 100, per100: { carbs: 1, protein: 1, fat: 1, kcal: 1 } },
  ];
  const migrated = migrateEntries(entries, "beforeDinner");
  assert.equal(migrated[0].mealID, "breakfast");
  assert.equal(migrated[0], entries[0]);
});

test("migrateDayLog merges multiple legacy ids into the same real meal", () => {
  const logs: Record<string, DayLog> = {
    "2026-08-06": { "breakfast-pre": [entry("a")], breakfast: [entry("b")] },
  };
  const migrated = migrateDayLogs(logs);
  assert.equal(migrated["2026-08-06"].breakfast.length, 2);
});

test("migrateMetas rewrites meal ids in snapshot meals", () => {
  const metas = {
    "2026-08-06": {
      dayType: "training" as const,
      target: { carbs: 1, protein: 1, fat: 1, kcal: 1 },
      planLabel: "5 减脂 · 晚饭前练",
      weight: 73,
      meals: [{ id: "dinner-post", name: "晚饭", note: "", carbShare: 0.35, proteinShare: 0.3 }],
    },
  };
  assert.equal(migrateMetas(metas)["2026-08-06"].meals[0].id, "dinner");
});

test("legacyMealIDMapFor covers every timing and falls back to stable ids", () => {
  assert.equal(legacyMealIDMapFor("breakfastEarly").a, "breakfast");
  assert.equal(legacyMealIDMapFor("breakfastLate").b, "lunch");
  assert.equal(legacyMealIDMapFor("beforeLunch").other, "dinner");
  assert.equal(legacyMealIDMapFor("beforeDinner").other, "lunch");
  assert.equal(legacyMealIDMapFor("afterDinner").other, "lunch");
  assert.equal(legacyMealIDMapFor("beforeLunch").a, "breakfast");
  assert.equal(legacyMealIDMapFor("beforeLunch").c, "dinner");
});

test("migrateEntries maps native legacy meal ids by current timing", () => {
  const entries = [
    { id: "1", dateKey: "2026-08-06", mealID: "a", foodName: "早饭", grams: 100, per100: { carbs: 1, protein: 1, fat: 1, kcal: 1 } },
    { id: "2", dateKey: "2026-08-06", mealID: "other", foodName: "午饭", grams: 100, per100: { carbs: 1, protein: 1, fat: 1, kcal: 1 } },
  ];
  const migrated = migrateEntries(entries, "beforeDinner");
  assert.equal(migrated[0].mealID, "breakfast");
  assert.equal(migrated[1].mealID, "lunch");
});

test("fromWebState flattens logs and metas into SavedState", () => {
  const meal: MealPreset = { id: "breakfast", name: "早饭", note: "", carbShare: 0.2, proteinShare: 0.2 };
  const state = fromWebState({
    profile: DEFAULT_PROFILE,
    logs: { "2026-08-06": { breakfast: [entry("a")] } },
    metas: {
      "2026-08-06": { dayType: "rest", target: { carbs: 1, protein: 1, fat: 1, kcal: 1 }, planLabel: "5 减脂 · 晚饭前练", weight: 73, meals: [meal] },
    },
  });
  assert.equal(state.entries.length, 1);
  assert.equal(state.entries[0].dateKey, "2026-08-06");
  assert.equal(state.entries[0].mealID, "breakfast");
  assert.equal(state.entries[0].foodName, "熟米饭");
  assert.equal(state.dayTypes["2026-08-06"], "rest");
});

test("fromWebState migrates legacy positioned meal ids", () => {
  const state = fromWebState({ profile: DEFAULT_PROFILE, logs: { "2026-08-06": { "breakfast-pre": [entry("a")] } } });
  assert.equal(state.entries[0].mealID, "breakfast");
});

test("normalizeStoredState distinguishes web and native shapes", () => {
  assert.equal(normalizeStoredState({ profile: DEFAULT_PROFILE, logs: {} })?.kind, "web");
  assert.equal(
    normalizeStoredState({ profile: DEFAULT_PROFILE, entries: [], customFoods: [], dayTypes: {}, deletedEntryIDs: [], deletedFoodIDs: [] })?.kind,
    "native",
  );
  assert.equal(normalizeStoredState(null), null);
});

test("normalizeStoredState returns null for object matching neither shape", () => {
  assert.equal(normalizeStoredState({ profile: DEFAULT_PROFILE }), null);
  assert.equal(normalizeStoredState({ logs: {} }), null);
});

test("legacyMealIDMapFor afterLunch/lateNight/none mappings", () => {
  assert.equal(legacyMealIDMapFor("afterLunch").other, "dinner");
  assert.equal(legacyMealIDMapFor("afterLunch").a, "breakfast");
  assert.equal(legacyMealIDMapFor("afterLunch").c, "dinner");
  assert.equal(legacyMealIDMapFor("lateNight").d, "post");
  assert.equal(legacyMealIDMapFor("lateNight").c, "dinner");
  assert.equal(legacyMealIDMapFor("none").a, "breakfast");
  assert.equal(legacyMealIDMapFor("none").c, "dinner");
});

test("legacyMealIDMapFor never treats pre/post as legacy keys", () => {
  assert.equal(legacyMealIDMapFor("beforeLunch").post, undefined);
  assert.equal(legacyMealIDMapFor("beforeDinner").post, undefined);
  assert.equal(legacyMealIDMapFor("afterDinner").pre, undefined);
  assert.equal(legacyMealIDMapFor("afterLunch").pre, undefined);
});

test("legacyMealIDMapFor falls back b/d/other so migration self-extinguishes", () => {
  assert.equal(legacyMealIDMapFor("beforeDinner").b, "lunch");
  assert.equal(legacyMealIDMapFor("beforeDinner").d, "dinner");
  assert.equal(legacyMealIDMapFor("none").b, "lunch");
  assert.equal(legacyMealIDMapFor("none").d, "dinner");
  assert.equal(legacyMealIDMapFor("lateNight").other, "lunch");
});

test("fromWebState carries non-empty customFoods into SavedState", () => {
  const state = fromWebState({
    profile: DEFAULT_PROFILE,
    logs: {},
    customFoods: [
      { id: "cf1", name: "鸡胸肉", category: "肉类", carbs: 0, protein: 31, fat: 3.6, kcal: 165 },
      { id: "cf2", name: "燕麦", category: "主食", carbs: 60, protein: 13, fat: 7, kcal: 379 },
    ],
  });
  assert.equal(state.customFoods.length, 2);
  assert.deepEqual(state.customFoods[0], {
    id: "cf1",
    name: "鸡胸肉",
    category: "肉类",
    per100: { carbs: 0, protein: 31, fat: 3.6, kcal: 165 },
  });
  assert.deepEqual(state.customFoods[1].per100, { carbs: 60, protein: 13, fat: 7, kcal: 379 });
});

const savedEntry = (id: string, mealID: string) => ({ id, dateKey: "2026-08-06", mealID, foodName: "熟米饭", grams: 100, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } });

test("hasLegacyMealIDs returns true when any meal id is legacy", () => {
  assert.equal(hasLegacyMealIDs([savedEntry("1", "a")]), true);
  assert.equal(hasLegacyMealIDs([savedEntry("1", "dinner-pre")]), true);
  assert.equal(hasLegacyMealIDs([savedEntry("1", "pre"), savedEntry("2", "other")]), true);
});

test("hasLegacyMealIDs returns false for all-current meal ids", () => {
  assert.equal(hasLegacyMealIDs([]), false);
  const current = ["breakfast", "lunch", "dinner", "snack", "pre", "post"].map((mealID, i) => savedEntry(String(i), mealID));
  assert.equal(hasLegacyMealIDs(current), false);
});

test("maybeMigrateEntries leaves current pre/post unchanged under colliding timings", () => {
  const pre = [savedEntry("1", "pre")];
  const result = maybeMigrateEntries(pre, "afterDinner");
  assert.equal(result, pre); // 同一数组引用：无旧 ID 时不迁移
  assert.equal(result[0].mealID, "pre");

  const post = [savedEntry("1", "post")];
  const result2 = maybeMigrateEntries(post, "beforeDinner");
  assert.equal(result2, post);
  assert.equal(result2[0].mealID, "post");
});

test("maybeMigrateEntries migrates legacy ids", () => {
  const entries = [savedEntry("1", "a"), savedEntry("2", "other")];
  const migrated = maybeMigrateEntries(entries, "beforeDinner");
  assert.equal(migrated[0].mealID, "breakfast");
  assert.equal(migrated[1].mealID, "lunch");
});

test("maybeMigrateEntries migrates mixed legacy and preserves current entries", () => {
  // 用 afterDinner（旧代码会把 pre→dinner 的碰撞 timing）验证：pre 永不被改写
  const entries = [savedEntry("1", "pre"), savedEntry("2", "a")];
  const migrated = maybeMigrateEntries(entries, "afterDinner");
  assert.equal(migrated[0].mealID, "pre");
  assert.equal(migrated[0], entries[0]); // 未映射的当前条目保持原引用
  assert.equal(migrated[1].mealID, "breakfast");
});

test("maybeMigrateEntries burns all legacy ids in one pass (gate self-extinguishes)", () => {
  const entries = [savedEntry("1", "b"), savedEntry("2", "d"), savedEntry("3", "other"), savedEntry("4", "post")];
  const migrated = maybeMigrateEntries(entries, "beforeDinner");
  assert.equal(hasLegacyMealIDs(migrated), false);
  assert.equal(migrated.find((e) => e.id === "4")?.mealID, "post");
});

// ---- F0-05：dayTargets 字段兜底 ----

test("fromWebState returns empty dayTargets (legacy Web metas snapshots still stripped)", () => {
  const state = fromWebState({
    profile: DEFAULT_PROFILE,
    logs: { "2026-08-06": { breakfast: [entry("a")] } },
    metas: {
      "2026-08-06": { dayType: "rest", target: { carbs: 1, protein: 1, fat: 1, kcal: 1 }, planLabel: "5 减脂 · 晚饭前练", weight: 73, meals: [] },
    },
  });
  assert.deepEqual(state.dayTargets, {});
  // metas 快照字段仍被剥离，dayType 折进 dayTypes
  assert.equal(state.dayTypes["2026-08-06"], "rest");
});

test("normalizeStoredState fills dayTargets for native payload missing it", () => {
  const raw = {
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: {},
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  };
  const parsed = normalizeStoredState(raw);
  assert.equal(parsed?.kind, "native");
  assert.deepEqual(parsed?.state.dayTargets, {});
});

test("normalizeStoredState preserves existing dayTargets in native payload", () => {
  const raw = {
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: {},
    dayTargets: { "2026-08-06": { dayType: "training", target: { carbs: 1, protein: 1, fat: 1, kcal: 1 }, planLabel: "5 减脂 · 晚饭前训练", weight: 73 } },
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  };
  const parsed = normalizeStoredState(raw);
  assert.deepEqual(parsed?.state.dayTargets, raw.dayTargets);
});

// ---- F0-08：normalizeImport 导入前门（导出文件可再导入） ----

const completeNative = {
  profile: DEFAULT_PROFILE,
  entries: [
    { id: "e1", dateKey: "2026-08-16", mealID: "lunch", foodName: "熟米饭", grams: 100, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } },
  ],
  customFoods: [{ id: "f1", name: "熟鸡胸肉（我的）", category: "我的食材", per100: { carbs: 0, protein: 25, fat: 4, kcal: 136 } }],
  dayTypes: { "2026-08-16": "training" },
  dayTargets: { "2026-08-16": { dayType: "training", target: { carbs: 1, protein: 1, fat: 1, kcal: 1 }, planLabel: "5 减脂 · 晚饭前练", weight: 73 } },
  deletedEntryIDs: [],
  deletedFoodIDs: [],
};

test("normalizeImport passes a complete native payload through unchanged", () => {
  const parsed = normalizeImport(completeNative);
  assert.ok(parsed);
  assert.deepEqual(parsed.profile, DEFAULT_PROFILE);
  assert.equal(parsed.entries.length, 1);
  assert.equal(parsed.customFoods.length, 1);
  assert.deepEqual(parsed.deletedEntryIDs, []);
});

test("normalizeImport fills missing arrays/objects so applyState never crashes", () => {
  // 导出文件可能缺 customFoods/deletedEntryIDs/deletedFoodIDs/dayTypes/dayTargets
  const raw = { profile: DEFAULT_PROFILE, entries: [] };
  const parsed = normalizeImport(raw);
  assert.ok(parsed);
  assert.deepEqual(parsed.customFoods, []);
  assert.deepEqual(parsed.deletedEntryIDs, []);
  assert.deepEqual(parsed.deletedFoodIDs, []);
  assert.deepEqual(parsed.dayTypes, {});
  assert.deepEqual(parsed.dayTargets, {});
  assert.deepEqual(parsed.entries, []);
});

test("normalizeImport fills missing arrays with a non-empty native payload too", () => {
  const raw = {
    profile: DEFAULT_PROFILE,
    entries: completeNative.entries,
    customFoods: undefined,
    dayTypes: undefined,
  };
  const parsed = normalizeImport(raw);
  assert.ok(parsed);
  assert.equal(parsed.entries.length, 1); // entries 保留
  assert.deepEqual(parsed.customFoods, []);
  assert.deepEqual(parsed.dayTypes, {});
  assert.deepEqual(parsed.deletedEntryIDs, []);
});

test("normalizeImport rejects non-objects and missing profile/entries", () => {
  assert.equal(normalizeImport(null), null);
  assert.equal(normalizeImport("text"), null);
  assert.equal(normalizeImport({}), null);
  assert.equal(normalizeImport({ profile: DEFAULT_PROFILE }), null);
  assert.equal(normalizeImport({ entries: [] }), null);
});

test("normalizeImport converts a web-shaped payload with defaults", () => {
  const parsed = normalizeImport({
    profile: DEFAULT_PROFILE,
    logs: { "2026-08-16": { breakfast: [entry("a")] } },
  });
  assert.ok(parsed);
  assert.equal(parsed.entries.length, 1);
  assert.deepEqual(parsed.customFoods, []);
  assert.deepEqual(parsed.deletedEntryIDs, []);
  assert.deepEqual(parsed.dayTargets, {});
});

// ---- F1-01：setupCompleted / trainingDaysPerWeek 迁移 ----

test("normalizeStoredState: missing setupCompleted on native payload → true (grandfather)", () => {
  const parsed = normalizeStoredState({
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: {},
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  });
  assert.equal(parsed?.state.setupCompleted, true);
  assert.equal(parsed?.state.trainingDaysPerWeek, null);
});

test("normalizeStoredState: explicit false and frequency kept; illegal frequency → null", () => {
  const parsed = normalizeStoredState({
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: {},
    deletedEntryIDs: [],
    deletedFoodIDs: [],
    setupCompleted: false,
    trainingDaysPerWeek: 4,
  });
  assert.equal(parsed?.state.setupCompleted, false);
  assert.equal(parsed?.state.trainingDaysPerWeek, 4);

  const bad = normalizeStoredState({
    profile: DEFAULT_PROFILE,
    entries: [],
    setupCompleted: true,
    trainingDaysPerWeek: 8,
  });
  assert.equal(bad?.state.trainingDaysPerWeek, null);
});

test("fromWebState: missing setup fields → completed true, frequency null", () => {
  const state = fromWebState({ profile: DEFAULT_PROFILE, logs: {} });
  assert.equal(state.setupCompleted, true);
  assert.equal(state.trainingDaysPerWeek, null);
});

test("normalizeImport: missing setup fields → completed true; explicit false kept", () => {
  const missing = normalizeImport({ profile: DEFAULT_PROFILE, entries: [] });
  assert.equal(missing?.setupCompleted, true);
  assert.equal(missing?.trainingDaysPerWeek, null);

  const skipped = normalizeImport({ profile: DEFAULT_PROFILE, entries: [], setupCompleted: false, trainingDaysPerWeek: 0 });
  assert.equal(skipped?.setupCompleted, false);
  assert.equal(skipped?.trainingDaysPerWeek, 0);
});

// ---- F1-03：favorites / defaultPortions 缺省 {}，不 grandfather ----

test("normalizeStoredState: missing favorites/portions → {}", () => {
  const parsed = normalizeStoredState({
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: {},
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  });
  assert.deepEqual(parsed?.state.favorites, {});
  assert.deepEqual(parsed?.state.defaultPortions, {});
});

test("normalizeStoredState: explicit favorites/portions kept", () => {
  const parsed = normalizeStoredState({
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: {},
    deletedEntryIDs: [],
    deletedFoodIDs: [],
    favorites: { 米饭: true },
    defaultPortions: { 米饭: 180 },
  });
  assert.deepEqual(parsed?.state.favorites, { 米饭: true });
  assert.deepEqual(parsed?.state.defaultPortions, { 米饭: 180 });
});

test("fromWebState: old web backup has empty favorites/portions", () => {
  const state = fromWebState({ profile: DEFAULT_PROFILE, logs: {} });
  assert.deepEqual(state.favorites, {});
  assert.deepEqual(state.defaultPortions, {});
});

test("normalizeImport: missing prefs → {}; explicit kept; old native backup still imports", () => {
  const missing = normalizeImport({ profile: DEFAULT_PROFILE, entries: [] });
  assert.ok(missing);
  assert.deepEqual(missing.favorites, {});
  assert.deepEqual(missing.defaultPortions, {});

  const explicit = normalizeImport({
    profile: DEFAULT_PROFILE,
    entries: [],
    favorites: { 米饭: true },
    defaultPortions: { 米饭: 180 },
  });
  assert.deepEqual(explicit?.favorites, { 米饭: true });
  assert.deepEqual(explicit?.defaultPortions, { 米饭: 180 });
});

// ---- F1-04：templates / deletedTemplateIDs 缺省 []，不 grandfather ----

test("normalizeStoredState: missing templates → []", () => {
  const parsed = normalizeStoredState({
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: {},
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  });
  assert.deepEqual(parsed?.state.templates, []);
  assert.deepEqual(parsed?.state.deletedTemplateIDs, []);
});

test("normalizeStoredState: explicit templates kept", () => {
  const templates = [{ id: "t1", name: "训练午饭", dayType: "training" as const, items: [{ foodName: "熟米饭", grams: 100, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } }] }];
  const parsed = normalizeStoredState({
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: {},
    deletedEntryIDs: [],
    deletedFoodIDs: [],
    templates,
    deletedTemplateIDs: ["gone"],
  });
  assert.deepEqual(parsed?.state.templates, templates);
  assert.deepEqual(parsed?.state.deletedTemplateIDs, ["gone"]);
});

test("fromWebState: old web backup has empty templates", () => {
  const state = fromWebState({ profile: DEFAULT_PROFILE, logs: {} });
  assert.deepEqual(state.templates, []);
  assert.deepEqual(state.deletedTemplateIDs, []);
});

test("normalizeImport: missing templates → []; explicit kept", () => {
  const missing = normalizeImport({ profile: DEFAULT_PROFILE, entries: [] });
  assert.ok(missing);
  assert.deepEqual(missing.templates, []);
  assert.deepEqual(missing.deletedTemplateIDs, []);

  const templates = [{ id: "t1", name: "训练午饭", dayType: "training" as const, items: [{ foodName: "熟米饭", grams: 100, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } }] }];
  const explicit = normalizeImport({
    profile: DEFAULT_PROFILE,
    entries: [],
    templates,
    deletedTemplateIDs: ["gone"],
  });
  assert.deepEqual(explicit?.templates, templates);
  assert.deepEqual(explicit?.deletedTemplateIDs, ["gone"]);
});

// ---- F2-04：reminderPrefs 缺字段 = 默认全关，不 grandfather 成开启 ----

test("normalizeStoredState: missing reminderPrefs → defaults all-off", () => {
  const parsed = normalizeStoredState({
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: {},
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  });
  assert.deepEqual(parsed?.state.reminderPrefs, DEFAULT_REMINDER_PREFS);
  assert.equal(parsed?.state.reminderPrefs.mealEnabled.breakfast, false);
});

test("normalizeStoredState: explicit reminderPrefs kept", () => {
  const reminderPrefs = {
    ...DEFAULT_REMINDER_PREFS,
    mealEnabled: { ...DEFAULT_REMINDER_PREFS.mealEnabled, breakfast: true },
  };
  const parsed = normalizeStoredState({
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: {},
    deletedEntryIDs: [],
    deletedFoodIDs: [],
    reminderPrefs,
  });
  assert.equal(parsed?.state.reminderPrefs.mealEnabled.breakfast, true);
});

test("fromWebState: old web backup has default-off reminderPrefs", () => {
  const state = fromWebState({ profile: DEFAULT_PROFILE, logs: {} });
  assert.deepEqual(state.reminderPrefs, DEFAULT_REMINDER_PREFS);
});

test("normalizeImport: missing reminderPrefs → defaults; explicit kept", () => {
  const missing = normalizeImport({ profile: DEFAULT_PROFILE, entries: [] });
  assert.deepEqual(missing?.reminderPrefs, DEFAULT_REMINDER_PREFS);

  const explicit = normalizeImport({
    profile: DEFAULT_PROFILE,
    entries: [],
    reminderPrefs: { ...DEFAULT_REMINDER_PREFS, mealEnabled: { ...DEFAULT_REMINDER_PREFS.mealEnabled, lunch: true } },
  });
  assert.equal(explicit?.reminderPrefs.mealEnabled.lunch, true);
});

test("normalizeStoredState: missing hapticEnabled → true", () => {
  const parsed = normalizeStoredState({
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: {},
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  });
  assert.equal(parsed?.state.hapticEnabled, true);
});

test("normalizeStoredState: explicit hapticEnabled false kept", () => {
  const parsed = normalizeStoredState({
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: {},
    deletedEntryIDs: [],
    deletedFoodIDs: [],
    hapticEnabled: false,
  });
  assert.equal(parsed?.state.hapticEnabled, false);
});

test("fromWebState: old web backup has default-on hapticEnabled", () => {
  const state = fromWebState({ profile: DEFAULT_PROFILE, logs: {} });
  assert.equal(state.hapticEnabled, DEFAULT_HAPTIC_ENABLED);
  assert.equal(state.themeId, DEFAULT_THEME_ID);
});

test("normalizeStoredState: missing themeId → warm-green", () => {
  const parsed = normalizeStoredState({
    profile: DEFAULT_PROFILE,
    entries: [],
  });
  assert.equal(parsed?.state.themeId, DEFAULT_THEME_ID);
});

test("normalizeStoredState: explicit themeId kept", () => {
  const parsed = normalizeStoredState({
    profile: DEFAULT_PROFILE,
    entries: [],
    themeId: "navy",
  });
  assert.equal(parsed?.state.themeId, "navy");
});

test("normalizeImport: missing themeId → warm-green; explicit kept", () => {
  const missing = normalizeImport({ profile: DEFAULT_PROFILE, entries: [] });
  assert.equal(missing?.themeId, DEFAULT_THEME_ID);
  const explicit = normalizeImport({ profile: DEFAULT_PROFILE, entries: [], themeId: "charcoal" });
  assert.equal(explicit?.themeId, "charcoal");
});

test("normalizeImport: missing hapticEnabled → true; explicit kept", () => {
  const missing = normalizeImport({ profile: DEFAULT_PROFILE, entries: [] });
  assert.equal(missing?.hapticEnabled, true);
  const explicit = normalizeImport({ profile: DEFAULT_PROFILE, entries: [], hapticEnabled: false });
  assert.equal(explicit?.hapticEnabled, false);
});

// ---- F3-01：weightLogs / deletedWeightDates 缺字段 = []，不 grandfather ----

test("normalizeStoredState: missing weightLogs → []", () => {
  const parsed = normalizeStoredState({
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: {},
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  });
  assert.deepEqual(parsed?.state.weightLogs, []);
  assert.deepEqual(parsed?.state.deletedWeightDates, []);
});

test("normalizeStoredState: explicit weightLogs kept; invalid rows dropped", () => {
  const parsed = normalizeStoredState({
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: {},
    deletedEntryIDs: [],
    deletedFoodIDs: [],
    weightLogs: [
      { dateKey: "2026-08-16", kg: 74, source: "manual" },
      { dateKey: "nope", kg: 70, source: "manual" },
    ],
    deletedWeightDates: ["2026-08-10", "bad"],
  });
  assert.deepEqual(parsed?.state.weightLogs, [{ dateKey: "2026-08-16", kg: 74, source: "manual" }]);
  assert.deepEqual(parsed?.state.deletedWeightDates, ["2026-08-10"]);
});

test("fromWebState: old web backup has empty weightLogs", () => {
  const state = fromWebState({ profile: DEFAULT_PROFILE, logs: {} });
  assert.deepEqual(state.weightLogs, []);
  assert.deepEqual(state.deletedWeightDates, []);
});

test("normalizeImport: missing weightLogs → []; explicit kept", () => {
  const missing = normalizeImport({ profile: DEFAULT_PROFILE, entries: [] });
  assert.deepEqual(missing?.weightLogs, []);
  assert.deepEqual(missing?.deletedWeightDates, []);
  const explicit = normalizeImport({
    profile: DEFAULT_PROFILE,
    entries: [],
    weightLogs: [{ dateKey: "2026-08-16", kg: 74, source: "import" }],
    deletedWeightDates: ["2026-08-10"],
  });
  assert.deepEqual(explicit?.weightLogs, [{ dateKey: "2026-08-16", kg: 74, source: "import" }]);
  assert.deepEqual(explicit?.deletedWeightDates, ["2026-08-10"]);
});
