import { per100FromPortion } from "./calcs.ts";
import type { AiIngredient, Macro } from "./types.ts";

export type EntryOriginal = {
  foodName: string;
  grams: number;
  per100: Macro;
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isMacro(value: unknown): value is Macro {
  if (!value || typeof value !== "object") return false;
  const rec = value as Record<string, unknown>;
  return isFiniteNumber(rec.carbs) && isFiniteNumber(rec.protein) && isFiniteNumber(rec.fat) && isFiniteNumber(rec.kcal);
}

export function resolveEntryOriginal(raw: unknown): EntryOriginal | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.foodName !== "string" || !rec.foodName.trim()) return undefined;
  if (!isFiniteNumber(rec.grams) || !(rec.grams > 0)) return undefined;
  if (!isMacro(rec.per100)) return undefined;
  return { foodName: rec.foodName.trim(), grams: rec.grams, per100: rec.per100 };
}

export function entryOriginalFromIngredient(ingredient: AiIngredient | null | undefined): EntryOriginal | undefined {
  if (!ingredient) return undefined;
  const foodName = ingredient.name.trim();
  if (!foodName || !(ingredient.grams > 0)) return undefined;
  return {
    foodName,
    grams: ingredient.grams,
    per100: per100FromPortion(ingredient.grams, ingredient),
  };
}

export function originalsEqual(a: EntryOriginal | undefined, b: EntryOriginal | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.foodName === b.foodName &&
    a.grams === b.grams &&
    a.per100.carbs === b.per100.carbs &&
    a.per100.protein === b.per100.protein &&
    a.per100.fat === b.per100.fat &&
    a.per100.kcal === b.per100.kcal
  );
}
