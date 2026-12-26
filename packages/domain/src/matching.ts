import { FOODS } from "./constants.ts";
import type { Food } from "./types.ts";

export function foodNameKey(name: string) {
  return name.toLowerCase()
    .replace(/[（(][^）)]*[）)]/g, "")
    .replace(/实际摄入|可食部|一般|蒸煮|清蒸|水煮|熟制/g, "")
    .replace(/[\s/·、_-]/g, "")
    .replace(/^(?:熟|生(?!(?:菜|姜|抽|蚝|粉|煎|酮|鱼片)))+/, "");
}

export function matchingFood(ingredientName: string, foods: Food[]) {
  const key = foodNameKey(ingredientName);
  if (!key) return undefined;
  return foods.find((food) => {
    const foodKey = foodNameKey(food.name);
    return foodKey === key || (Math.min(foodKey.length, key.length) >= 3 && (foodKey.includes(key) || key.includes(foodKey)));
  });
}

// F0-07：把「内置食物 id」解析到当前可用食物列表。同名自定义食物覆盖内置时（availableFoods 按
// foodNameKey 去重），内置 id 不在列表里 → 按 nameKey 精确落到覆盖版（用户更正过的宏），
// 保证「本餐推荐」点击后仍能添加、不会静默 no-op。
export function resolveFoodId(foods: Food[], foodId: string): Food | undefined {
  const byId = foods.find((food) => food.id === foodId);
  if (byId) return byId;
  const builtin = FOODS.find((food) => food.id === foodId);
  if (!builtin) return undefined;
  const key = foodNameKey(builtin.name);
  return foods.find((food) => foodNameKey(food.name) === key);
}

// F0-07：切换食物时重置的合理份量。按类目给默认（烹调油 100g=900kcal 不合理，脂肪类须小份）。
const SUGGESTED_GRAMS_BY_CATEGORY: Record<string, number> = {
  蔬菜: 150,
  脂肪: 15,
  主食: 100,
  蛋白质: 100,
  水果: 100,
  我的食材: 100,
};
export function suggestedGramsFor(food: Pick<Food, "category">): number {
  return SUGGESTED_GRAMS_BY_CATEGORY[food.category] ?? 100;
}
