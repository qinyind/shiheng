import test from "node:test";
import assert from "node:assert/strict";
import { sortTemplatesForDayType } from "./mealTemplates.ts";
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
