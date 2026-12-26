import test from "node:test";
import assert from "node:assert/strict";
import { resolveDeletedTemplateIDs, resolveMealTemplates, sortTemplatesForDayType } from "./mealTemplates.ts";
import type { SavedMealTemplate } from "./mealTemplates.ts";
import type { Macro } from "./types.ts";

const RICE: Macro = { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 };

function template(id: string, dayType: SavedMealTemplate["dayType"], name = id): SavedMealTemplate {
  return { id, name, dayType, items: [{ foodName: "熟米饭", grams: 100, per100: RICE }] };
}

test("empty stays empty", () => {
  assert.deepEqual(sortTemplatesForDayType([], "training"), []);
});

test("matching dayType first, insertion order kept inside each group", () => {
  const list = [
    template("rest-1", "rest"),
    template("train-1", "training"),
    template("rest-2", "rest"),
    template("train-2", "training"),
  ];
  assert.deepEqual(
    sortTemplatesForDayType(list, "training").map((item) => item.id),
    ["train-1", "train-2", "rest-1", "rest-2"],
  );
  assert.deepEqual(
    sortTemplatesForDayType(list, "rest").map((item) => item.id),
    ["rest-1", "rest-2", "train-1", "train-2"],
  );
});

test("all matching keeps insertion order", () => {
  const list = [template("a", "training"), template("b", "training")];
  assert.deepEqual(
    sortTemplatesForDayType(list, "training").map((item) => item.id),
    ["a", "b"],
  );
});

test("does not mutate input", () => {
  const list = [template("rest-1", "rest"), template("train-1", "training")];
  const copy = [...list];
  sortTemplatesForDayType(list, "training");
  assert.deepEqual(list, copy);
});

test("resolveMealTemplates drops invalid templates/items and deduplicates by id", () => {
  assert.deepEqual(resolveMealTemplates(null), []);
  assert.deepEqual(resolveMealTemplates("bad"), []);
  const valid = template("t1", "training", "旧名");
  const updated = template("t1", "rest", "新名");
  const result = resolveMealTemplates([
    null,
    { id: "", name: "x", dayType: "training", items: [valid.items[0]] },
    { id: "bad-day", name: "x", dayType: "other", items: [valid.items[0]] },
    { id: "empty-items", name: "x", dayType: "training", items: [{ foodName: "", grams: 0, per100: RICE }] },
    { id: "bad-macro", name: "x", dayType: "training", items: [{ foodName: "饭", grams: 100, per100: { carbs: NaN } }] },
    valid,
    updated,
  ]);
  assert.equal(result.length, 1);
  assert.equal(result[0].name, "新名");
  assert.equal(result[0].dayType, "rest");
});

test("resolveDeletedTemplateIDs deduplicates valid strings", () => {
  assert.deepEqual(resolveDeletedTemplateIDs(undefined), []);
  assert.deepEqual(resolveDeletedTemplateIDs(["a", "", 123, "b", "a"]), ["a", "b"]);
});
