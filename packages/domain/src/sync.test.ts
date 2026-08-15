import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_PROFILE } from "./constants.ts";
import { isSameState, merge } from "./sync.ts";
import type { SavedEntry, SavedState } from "./sync.ts";

const entry = (id: string, dateKey = "2026-08-06"): SavedEntry => ({ id, dateKey, mealID: "breakfast", foodName: "熟米饭", grams: 100, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } });

const state = (overrides: Partial<SavedState> = {}): SavedState => ({
  profile: DEFAULT_PROFILE,
  entries: [],
  customFoods: [],
  dayTypes: {},
  deletedEntryIDs: [],
  deletedFoodIDs: [],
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
