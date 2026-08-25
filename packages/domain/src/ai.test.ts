import test from "node:test";
import assert from "node:assert/strict";
import { applyIngredientEdit, asWholeEstimate, estimateFromWholeIngredient, formatAiResultModeCopy, wholeIngredientFromEstimate } from "./ai.ts";
import type { AiEstimate, AiIngredient } from "./types.ts";

const ingredient: AiIngredient = { name: "熟米饭", grams: 200, carbs: 60, protein: 5.2, fat: 0.6, kcal: 266 };

test("grams edit scales macros proportionally", () => {
  const next = applyIngredientEdit(ingredient, "grams", 100);
  assert.equal(next.grams, 100);
  assert.equal(next.carbs, 30);
  assert.equal(next.kcal, 133);
});

test("macro edit recalculates kcal", () => {
  const next = applyIngredientEdit(ingredient, "carbs", 80);
  assert.equal(next.kcal, round(80 * 4 + 5.2 * 4 + 0.6 * 9, 1));
});

test("name edit updates name only", () => {
  assert.equal(applyIngredientEdit(ingredient, "name", "糙米饭").name, "糙米饭");
  assert.equal(applyIngredientEdit(ingredient, "name", "糙米饭").grams, 200);
});

test("negative or empty numeric input clamps to zero", () => {
  const next = applyIngredientEdit(ingredient, "grams", -10);
  assert.equal(next.grams, 0);
  assert.equal(next.carbs, 0);
});

test("non-numeric value falls through to zero", () => {
  const next = applyIngredientEdit(ingredient, "grams", "abc");
  assert.equal(next.grams, 0);
  assert.equal(next.carbs, 0);
});

test("grams edit with zero base grams keeps ratio 1", () => {
  const zero = { name: "未知食物", grams: 0, carbs: 0, protein: 0, fat: 0, kcal: 0 };
  const next = applyIngredientEdit(zero, "grams", 50);
  assert.equal(next.grams, 50);
  assert.equal(next.carbs, 0);
  assert.equal(next.kcal, 0);
});

test("grams edit with zero kcal infers from macros", () => {
  const next = applyIngredientEdit({ name: "鸡胸", grams: 100, carbs: 0, protein: 25, fat: 4, kcal: 0 }, "grams", 150);
  assert.equal(next.protein, 37.5);
  assert.equal(next.fat, 6);
  assert.equal(next.kcal, 37.5 * 4 + 6 * 9);
});

test("kcal edit updates kcal without recalculating macros", () => {
  const next = applyIngredientEdit(ingredient, "kcal", 300);
  assert.equal(next.kcal, 300);
  assert.equal(next.carbs, 60);
});

test("protein and fat edits recalculate kcal", () => {
  const p = applyIngredientEdit(ingredient, "protein", 20);
  assert.equal(p.kcal, round(60 * 4 + 20 * 4 + 0.6 * 9, 1));
  const f = applyIngredientEdit(ingredient, "fat", 10);
  assert.equal(f.kcal, round(60 * 4 + 5.2 * 4 + 10 * 9, 1));
});

const dish: AiEstimate = {
  name: "鸡米饭",
  grams: 350,
  carbs: 60,
  protein: 35.2,
  fat: 8.6,
  kcal: 466,
  confidence: "high",
  note: "",
  ingredients: [
    { name: "熟米饭", grams: 200, carbs: 60, protein: 5.2, fat: 0.6, kcal: 266 },
    { name: "鸡胸肉", grams: 150, carbs: 0, protein: 30, fat: 8, kcal: 200 },
  ],
};

test("asWholeEstimate writes one ingredient with dish totals", () => {
  const whole = asWholeEstimate(dish);
  assert.equal(whole.ingredients.length, 1);
  assert.equal(whole.ingredients[0]?.name, "鸡米饭");
  assert.equal(whole.ingredients[0]?.grams, 350);
  assert.equal(whole.ingredients[0]?.kcal, 466);
  assert.equal(dish.ingredients.length, 2);
});

test("whole-mode gram edit scales totals and leaves parts intact", () => {
  const next = estimateFromWholeIngredient(dish, applyIngredientEdit(wholeIngredientFromEstimate(dish), "grams", 175));
  assert.equal(next.grams, 175);
  assert.equal(next.kcal, 233);
  assert.equal(next.ingredients.length, 2);
  assert.equal(next.ingredients[0]?.grams, 200);
});

test("formatAiResultModeCopy locks chrome", () => {
  const copy = formatAiResultModeCopy();
  assert.equal(copy.parts, "按食材");
  assert.equal(copy.whole, "整项");
  assert.equal(copy.addWhole, "整项加入记录");
});

function round(value: number, digits: number) {
  const p = 10 ** digits;
  return Math.round(value * p) / p;
}
