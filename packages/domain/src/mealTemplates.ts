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

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isMacro(value: unknown): value is Macro {
  if (!value || typeof value !== "object") return false;
  const rec = value as Record<string, unknown>;
  return isFiniteNumber(rec.carbs) && isFiniteNumber(rec.protein) && isFiniteNumber(rec.fat) && isFiniteNumber(rec.kcal);
}

function parseTemplateItem(raw: unknown): SavedMealTemplateItem | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.foodName !== "string" || !rec.foodName.trim()) return null;
  if (!isFiniteNumber(rec.grams) || !(rec.grams > 0)) return null;
  if (!isMacro(rec.per100)) return null;
  return {
    foodName: rec.foodName,
    grams: rec.grams,
    per100: {
      carbs: rec.per100.carbs,
      protein: rec.per100.protein,
      fat: rec.per100.fat,
      kcal: rec.per100.kcal,
    },
  };
}

function parseTemplate(raw: unknown): SavedMealTemplate | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.id !== "string" || !rec.id) return null;
  if (typeof rec.name !== "string" || !rec.name.trim()) return null;
  if (rec.dayType !== "training" && rec.dayType !== "rest") return null;
  if (!Array.isArray(rec.items)) return null;
  const items = rec.items.map(parseTemplateItem).filter((item): item is SavedMealTemplateItem => item !== null);
  if (items.length === 0) return null;
  return {
    id: rec.id,
    name: rec.name,
    dayType: rec.dayType,
    items,
  };
}

export function resolveMealTemplates(raw: unknown): SavedMealTemplate[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, SavedMealTemplate>();
  for (const item of raw) {
    const parsed = parseTemplate(item);
    if (parsed) byId.set(parsed.id, parsed);
  }
  return [...byId.values()];
}

export function resolveDeletedTemplateIDs(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || !item || seen.has(item)) continue;
    seen.add(item);
    ids.push(item);
  }
  return ids;
}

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
