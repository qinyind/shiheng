import test from "node:test";
import assert from "node:assert/strict";
import { findCopySources } from "./copyMeal.ts";
import type { SavedEntry } from "./sync.ts";
import type { Timing } from "./types.ts";

const SELECTED = "2026-08-16";
const YESTERDAY = "2026-08-15";
const TIMING: Timing = "beforeDinner";
const PER100 = { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 };

function entry(id: string, dateKey: string, mealID = "lunch", foodName = "熟米饭"): SavedEntry {
  return { id, dateKey, mealID, foodName, grams: 100, per100: PER100 };
}

function sources(overrides: Partial<Parameters<typeof findCopySources>[0]> = {}) {
  return findCopySources({
    selectedDate: SELECTED,
    mealID: "lunch",
    entries: [],
    dayTargets: {},
    dayTypes: {},
    timing: TIMING,
    ...overrides,
  });
}

test("no history → empty", () => {
  assert.deepEqual(sources(), []);
});

test("yesterday has lunch → one yesterday source with those rows", () => {
  const rice = entry("e1", YESTERDAY);
  const found = sources({ entries: [rice, entry("e2", YESTERDAY, "dinner")] });
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, "yesterday");
  assert.equal(found[0].dateKey, YESTERDAY);
  assert.deepEqual(found[0].entries, [rice]);
});

test("yesterday empty, older same-type day has lunch → lastSameType", () => {
  const found = sources({
    entries: [entry("e1", "2026-08-13")],
    dayTypes: { [SELECTED]: "training", "2026-08-13": "training" },
  });
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, "lastSameType");
  assert.equal(found[0].dateKey, "2026-08-13");
});

test("yesterday rest lunch + older training lunch, selected is training → two sources", () => {
  const yesterday = entry("y", YESTERDAY);
  const older = entry("t", "2026-08-13");
  const found = sources({
    entries: [yesterday, older],
    dayTypes: { [YESTERDAY]: "rest", "2026-08-13": "training", [SELECTED]: "training" },
  });
  assert.equal(found.length, 2);
  assert.equal(found[0].kind, "yesterday");
  assert.equal(found[0].dateKey, YESTERDAY);
  assert.equal(found[1].kind, "lastSameType");
  assert.equal(found[1].dateKey, "2026-08-13");
});

test("yesterday is training and has lunch, selected is training → yesterday only", () => {
  const found = sources({
    entries: [entry("y", YESTERDAY), entry("t", "2026-08-13")],
    dayTypes: { [SELECTED]: "training", [YESTERDAY]: "training", "2026-08-13": "training" },
  });
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, "yesterday");
  assert.equal(found[0].dateKey, YESTERDAY);
});

test("yesterday has dinner only → lunch query has no yesterday", () => {
  const found = sources({ entries: [entry("d", YESTERDAY, "dinner")] });
  assert.deepEqual(found, []);
});

test("older same-type day without this meal is skipped", () => {
  const found = sources({
    entries: [entry("skip", "2026-08-14", "dinner"), entry("hit", "2026-08-12")],
    dayTypes: { [SELECTED]: "training", "2026-08-14": "training", "2026-08-12": "training" },
  });
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, "lastSameType");
  assert.equal(found[0].dateKey, "2026-08-12");
});

test("pre query does not pick lunch rows", () => {
  const found = sources({
    mealID: "pre",
    entries: [entry("l", YESTERDAY, "lunch"), entry("p", "2026-08-13", "pre")],
    dayTypes: { [SELECTED]: "training", "2026-08-13": "training" },
  });
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, "lastSameType");
  assert.equal(found[0].entries[0].mealID, "pre");
});

test("historical selectedDate looks backward only, never today or future", () => {
  const found = sources({
    selectedDate: "2026-08-10",
    entries: [
      entry("future", "2026-08-16"),
      entry("selected", "2026-08-10"),
      entry("yest", "2026-08-09"),
      entry("older", "2026-08-07"),
    ],
  });
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, "yesterday");
  assert.equal(found[0].dateKey, "2026-08-09");
  assert.ok(found.every((source) => source.dateKey < "2026-08-10"));
});

test("source rows keep snapshot name and per100 even if not in FOODS", () => {
  const custom: SavedEntry = {
    id: "c1",
    dateKey: YESTERDAY,
    mealID: "lunch",
    foodName: "已删自定义",
    grams: 80,
    per100: { carbs: 10, protein: 20, fat: 5, kcal: 165 },
  };
  const found = sources({ entries: [custom] });
  assert.equal(found[0].entries[0].foodName, "已删自定义");
  assert.deepEqual(found[0].entries[0].per100, custom.per100);
  assert.equal(found[0].entries[0].grams, 80);
});

test("entry order on a source day is preserved", () => {
  const a = entry("a", YESTERDAY, "lunch", "熟米饭");
  const b = entry("b", YESTERDAY, "lunch", "熟鸡胸肉");
  const found = sources({ entries: [a, b] });
  assert.deepEqual(
    found[0].entries.map((item) => item.id),
    ["a", "b"],
  );
});

test("未确认的今天不把历史力训日当成 lastSameType", () => {
  const found = sources({
    setupCompleted: true,
    trainingDaysPerWeek: 4,
    entries: [entry("e1", "2026-08-13")],
    dayTypes: { "2026-08-13": "training" },
  });
  assert.deepEqual(found, []);
});

test("timing none + frozen training day in between still finds last rest", () => {
  const found = sources({
    timing: "none",
    entries: [entry("train", "2026-08-14"), entry("rest", "2026-08-12")],
    dayTargets: { "2026-08-14": { dayType: "training" } },
  });
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, "lastSameType");
  assert.equal(found[0].dateKey, "2026-08-12");
});
