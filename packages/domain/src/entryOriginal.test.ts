import test from "node:test";
import assert from "node:assert/strict";
import { entryOriginalFromIngredient, resolveEntryOriginal } from "./entryOriginal.ts";
import { per100FromPortion } from "./calcs.ts";

const RICE = { name: "熟米饭", grams: 100, carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 };

test("resolveEntryOriginal missing/invalid → undefined; never drops caller", () => {
  assert.equal(resolveEntryOriginal(undefined), undefined);
  assert.equal(resolveEntryOriginal(null), undefined);
  assert.equal(resolveEntryOriginal(""), undefined);
  assert.equal(resolveEntryOriginal({}), undefined);
  assert.equal(resolveEntryOriginal({ foodName: "熟米饭", grams: 0, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } }), undefined);
  assert.equal(resolveEntryOriginal({ foodName: "", grams: 100, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } }), undefined);
  assert.equal(resolveEntryOriginal({ foodName: "熟米饭", grams: 100, per100: { carbs: 30 } }), undefined);
});

test("resolveEntryOriginal roundtrips a valid snapshot", () => {
  const original = {
    foodName: "熟米饭",
    grams: 100,
    per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 },
  };
  assert.deepEqual(resolveEntryOriginal(original), original);
});

test("entryOriginalFromIngredient skips empty name and non-positive grams", () => {
  assert.equal(entryOriginalFromIngredient(undefined), undefined);
  assert.equal(entryOriginalFromIngredient({ ...RICE, name: "   " }), undefined);
  assert.equal(entryOriginalFromIngredient({ ...RICE, grams: 0 }), undefined);
  assert.equal(entryOriginalFromIngredient({ ...RICE, grams: -10 }), undefined);
});

test("entryOriginalFromIngredient snapshots name/grams/per100", () => {
  assert.deepEqual(entryOriginalFromIngredient(RICE), {
    foodName: "熟米饭",
    grams: 100,
    per100: per100FromPortion(100, RICE),
  });
});
