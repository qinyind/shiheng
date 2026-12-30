import { z } from "zod";
import { CanonicalFoodSchema } from "./contracts.ts";
import type { CanonicalFood, FoodSearchItem, FoodState } from "./contracts.ts";
import { sourceTierFor } from "./foodMath.ts";
import { lookupYieldFactor } from "./yieldFactors.ts";

/**
 * 权威基础食物库种子加载器与分级检索（Tier 0 个人/团队 > Tier 1 CFCT/TFDA > Tier 2 USDA）
 */

const SeedListSchema = z.array(CanonicalFoodSchema);

let cachedSeedCatalog: readonly CanonicalFood[] | null = null;

export function loadCanonicalFoodSeed(): readonly CanonicalFood[] {
  if (cachedSeedCatalog) return cachedSeedCatalog;
  const fsMod = (
    globalThis.process as unknown as {
      getBuiltinModule?: (
        id: string,
      ) => { readFileSync: (url: URL, encoding: "utf8") => string } | undefined;
    }
  )?.getBuiltinModule?.("node:fs");
  if (!fsMod) {
    throw new Error("loadCanonicalFoodSeed() requires a Node.js runtime with node:fs");
  }
  const seedUrl = new URL("../data/canonical-foods-seed.json", import.meta.url);
  const rawJson = fsMod.readFileSync(seedUrl, "utf8");
  const parsed = SeedListSchema.parse(JSON.parse(rawJson));
  cachedSeedCatalog = Object.freeze(parsed);
  return cachedSeedCatalog;
}

export function toFoodSearchItem(food: CanonicalFood): FoodSearchItem {
  const defaultYf =
    food.yieldCategory && (food.state === "raw" || food.state === "dried")
      ? (lookupYieldFactor(food.yieldCategory, "cooked_boiled", food.state)?.yieldFactor ??
        lookupYieldFactor(food.yieldCategory, "cooked_steamed", food.state)?.yieldFactor ??
        lookupYieldFactor(food.yieldCategory, "cooked_stirfried", food.state)?.yieldFactor ??
        null)
      : null;

  return {
    id: food.id,
    name: food.nameZh,
    aliases: food.aliases,
    brand: null,
    barcode: food.barcode ?? null,
    category: food.category,
    state: food.state,
    ediblePct: food.ediblePct,
    porosityClass: food.porosityClass,
    servingSizeG: food.servingGrams ?? null,
    kcalPer100g: food.per100g.kcal,
    proteinPer100g: food.per100g.proteinG,
    carbsPer100g: food.per100g.carbsG,
    fatPer100g: food.per100g.fatG,
    fiberPer100g: food.per100g.fiberG ?? null,
    sodiumMgPer100g: food.per100g.sodiumMg ?? null,
    source: food.source,
    tier: sourceTierFor(food.source),
    yieldCategory: food.yieldCategory ?? null,
    yieldFactor: defaultYf,
  };
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, "");
}

/**
 * 分级检索食物库：
 * - 若传入 state，严格过滤同生熟态（绝不跨态返回误导选项）
 * - 排序权重：Tier 0 (个人/团队/OCR) > Tier 1 (CFCT6/TFDA 中文权威库) > Tier 2 (USDA)
 */
export function searchFoodCatalog(params: {
  catalog: readonly CanonicalFood[];
  query?: string;
  state?: FoodState;
  limit?: number;
}): CanonicalFood[] {
  const q = normalizeText(params.query ?? "");
  const limit = Math.max(1, Math.min(100, params.limit ?? 20));

  const filtered = params.catalog.filter((item) => {
    if (params.state && item.state !== params.state) return false;
    if (!q) return true;
    const zh = normalizeText(item.nameZh);
    const en = item.nameEn ? normalizeText(item.nameEn) : "";
    if (zh.includes(q) || (en && en.includes(q))) return true;
    return item.aliases.some((alias) => normalizeText(alias).includes(q));
  });

  const scored = filtered.map((item) => {
    let relevance = 0;
    if (q) {
      const zh = normalizeText(item.nameZh);
      const en = item.nameEn ? normalizeText(item.nameEn) : "";
      const aliases = item.aliases.map(normalizeText);
      if (zh === q || aliases.includes(q) || (en && en === q)) relevance = 100;
      else if (zh.startsWith(q) || aliases.some((a) => a.startsWith(q))) relevance = 80;
      else relevance = 50;
    }
    return { item, tier: sourceTierFor(item.source), relevance };
  });

  scored.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (b.relevance !== a.relevance) return b.relevance - a.relevance;
    return a.item.nameZh.length - b.item.nameZh.length;
  });

  return scored.slice(0, limit).map((s) => s.item);
}
