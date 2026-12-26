import test from "node:test";
import assert from "node:assert/strict";
import { FOODS } from "./constants.ts";
import { foodNameKey, matchingFood, resolveFoodId, suggestedGramsFor } from "./matching.ts";

test("foodNameKey strips descriptors and punctuation", () => {
  assert.equal(foodNameKey("熟米饭"), "米饭");
  assert.equal(foodNameKey("生鸡胸肉"), "鸡胸肉");
  assert.equal(foodNameKey("香蕉（可食部）"), "香蕉");
  assert.equal(foodNameKey("一般熟瘦肉"), "瘦肉");
  assert.equal(foodNameKey("花生"), "花生");
  assert.equal(foodNameKey("花生酱"), "花生酱");
  assert.equal(foodNameKey("生菜"), "生菜");
  assert.equal(foodNameKey("水煮生菜"), "生菜");
  assert.equal(foodNameKey("熟花生"), "花生");
});

test("matchingFood finds built-in foods by normalized key", () => {
  assert.equal(matchingFood("低糖瘦肉干", FOODS)?.id, "jerky");
  assert.equal(matchingFood("香蕉", FOODS)?.id, "banana");
  assert.equal(matchingFood("苹果（可食部）", FOODS)?.id, "apple");
});

test("matchingFood returns undefined for unknown foods", () => {
  assert.equal(matchingFood("油炸臭豆腐", FOODS), undefined);
});

// ---- F0-07 推荐解析与份量建议 ----

test("resolveFoodId finds exact id in the candidate list", () => {
  assert.equal(resolveFoodId(FOODS, "rice")?.id, "rice");
  assert.equal(resolveFoodId(FOODS, "rice")?.name, "熟米饭");
});

test("resolveFoodId falls back to same-name custom food when builtin is overridden", () => {
  const custom = { id: "custom-rice", name: "熟米饭", category: "我的食材", carbs: 28, protein: 3, fat: 0.2, kcal: 120 };
  const food = resolveFoodId([custom], "rice");
  assert.equal(food?.id, "custom-rice");
  assert.equal(food?.kcal, 120);
});

test("resolveFoodId returns undefined for unknown foodId", () => {
  assert.equal(resolveFoodId(FOODS, "not-a-food"), undefined);
});

test("suggestedGramsFor returns per-category portions", () => {
  assert.equal(suggestedGramsFor({ category: "蔬菜" }), 150);
  assert.equal(suggestedGramsFor({ category: "脂肪" }), 15);
  assert.equal(suggestedGramsFor({ category: "主食" }), 100);
  assert.equal(suggestedGramsFor({ category: "蛋白质" }), 100);
  assert.equal(suggestedGramsFor({ category: "我的食材" }), 100);
  assert.equal(suggestedGramsFor({ category: "未知类别" }), 100);
});
