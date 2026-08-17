import { foodNameKey, suggestedGramsFor } from "./matching.ts";
import type { SavedEntry } from "./sync.ts";
import type { Food, Macro } from "./types.ts";

export type RecentFood = {
  key: string;
  foodName: string;
  grams: number;
  dateKey: string;
  mealID: string;
  per100: Macro;
};

// 当前餐次最近用过的食物：按 foodNameKey 去重，dateKey 新的赢、同日靠后的赢。
export function recentFoodsForMeal(
  entries: readonly SavedEntry[],
  mealID: string,
  limit = 8,
): RecentFood[] {
  type Winner = { entry: SavedEntry; index: number; key: string };
  const winners = new Map<string, Winner>();
  entries.forEach((entry, index) => {
    if (entry.mealID !== mealID || entry.grams <= 0) return;
    const key = foodNameKey(entry.foodName);
    if (!key) return;
    const prev = winners.get(key);
    if (!prev || entry.dateKey > prev.entry.dateKey || (entry.dateKey === prev.entry.dateKey && index > prev.index)) {
      winners.set(key, { entry, index, key });
    }
  });
  return [...winners.values()]
    .sort((a, b) => b.entry.dateKey.localeCompare(a.entry.dateKey) || b.index - a.index)
    .slice(0, limit)
    .map(({ entry, key }) => ({
      key,
      foodName: entry.foodName,
      grams: entry.grams,
      dateKey: entry.dateKey,
      mealID: entry.mealID,
      per100: entry.per100,
    }));
}

export function gramsForFood(
  name: string,
  defaultPortions: Record<string, number>,
  food: Pick<Food, "category">,
): number {
  const saved = defaultPortions[foodNameKey(name)];
  if (typeof saved === "number" && saved > 0) return saved;
  return suggestedGramsFor(food);
}

export function isFavorite(name: string, favorites: Record<string, boolean>): boolean {
  const key = foodNameKey(name);
  return !!key && favorites[key] === true;
}
