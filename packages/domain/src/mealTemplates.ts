import type { DayType, Macro } from "./types.ts";

export type SavedMealTemplateItem = {
  foodName: string;
  grams: number;
  per100: Macro;
};

export type SavedMealTemplate = {
  id: string;
  name: string;
  dayType: DayType;
  items: SavedMealTemplateItem[];
};

// 当天 dayType 的模板在前，组内保持插入序。标签只用来排序，不绑定餐次。
export function sortTemplatesForDayType(
  templates: readonly SavedMealTemplate[],
  dayType: DayType,
): SavedMealTemplate[] {
  const matching: SavedMealTemplate[] = [];
  const others: SavedMealTemplate[] = [];
  for (const template of templates) {
    if (template.dayType === dayType) matching.push(template);
    else others.push(template);
  }
  return [...matching, ...others];
}
