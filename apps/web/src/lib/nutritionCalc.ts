/**
 * 前端交互层实时营养重算辅助（用于助手确认卡微调克重与 4 档烹调油切换的 0ms 响应）
 *
 * 权威依据（与 packages/domain/src/oilMatrix.ts & services/server/src/nutritionDomain.mjs 1:1 严格同源）：
 * - Atwater 宏量产热系数（Merrill & Watt, USDA Handbook 74）：蛋白质 4 kcal/g、碳水 4 kcal/g、脂肪 9 kcal/g；
 * - 生熟得率折算（Bognár 2002 / USDA Cooking Yields）：W_raw_equiv = W_cooked / yieldFactor；
 * - 烹调油计算双轨：
 *   1. 主路径（AI 显式估油）：餐次包含独立「烹调油（估算）」条目时，4 档油度直接按 0.5/1.0/1.35/0.65 缩放该条目，其他食材绝不二次叠油；
 *   2. 兜底路径（手动查库/旧记录无显式油条目）：按 Bognár (2002) 校准二维吸油矩阵与 20% 饱和上限计算。
 */

import { ATWATER_KCAL_FACTORS } from "@diet/domain/gb28050";
import {
  BAKED_BASE_OIL_RATES,
  DEEPFRY_BASE_OIL_RATES,
  MAX_OIL_ABSORPTION_RATE,
  OIL_KCAL_PER_GRAM,
  OIL_TIER_MULTIPLIERS,
  RINSED_OIL_MULTIPLIER,
  STIRFRY_BASE_OIL_RATES,
  calculateAbsorbedOil,
  getBaseOilAbsorptionRate,
  normalizeOilInput,
} from "@diet/domain/oilMatrix";
import { toEdibleGrams, toRawEquivalentGrams } from "@diet/domain/yieldFactors";
import type { FoodState, OilQuickOption, OilTier, PorosityClass } from "@diet/domain";

export type { FoodState, PorosityClass, OilTier };
export type OilUiChoice = OilQuickOption;

export const OIL_BASE_RATE: Record<PorosityClass, number> = {
  ...STIRFRY_BASE_OIL_RATES,
};

export const OIL_COOKING_STATES: ReadonlySet<FoodState> = new Set([
  "cooked_stirfried",
  "cooked_baked",
  "cooked_fried",
]);

/** 完整二维吸油矩阵（直接由 @diet/domain oilMatrix 导出，干烤默认 0%） */
export const OIL_BASE_RATES: Record<PorosityClass, Record<FoodState, number>> = {
  none: {
    raw: 0,
    dried: 0,
    ready_to_eat: 0,
    cooked_boiled: 0,
    cooked_steamed: 0,
    cooked_stirfried: STIRFRY_BASE_OIL_RATES.none,
    cooked_baked: 0,
    cooked_fried: DEEPFRY_BASE_OIL_RATES.none,
  },
  dense: {
    raw: 0,
    dried: 0,
    ready_to_eat: 0,
    cooked_boiled: 0,
    cooked_steamed: 0,
    cooked_stirfried: STIRFRY_BASE_OIL_RATES.dense,
    cooked_baked: 0,
    cooked_fried: DEEPFRY_BASE_OIL_RATES.dense,
  },
  medium: {
    raw: 0,
    dried: 0,
    ready_to_eat: 0,
    cooked_boiled: 0,
    cooked_steamed: 0,
    cooked_stirfried: STIRFRY_BASE_OIL_RATES.medium,
    cooked_baked: 0,
    cooked_fried: DEEPFRY_BASE_OIL_RATES.medium,
  },
  sponge: {
    raw: 0,
    dried: 0,
    ready_to_eat: 0,
    cooked_boiled: 0,
    cooked_steamed: 0,
    cooked_stirfried: STIRFRY_BASE_OIL_RATES.sponge,
    cooked_baked: 0,
    cooked_fried: DEEPFRY_BASE_OIL_RATES.sponge,
  },
};

export { BAKED_BASE_OIL_RATES, MAX_OIL_ABSORPTION_RATE, RINSED_OIL_MULTIPLIER };

export function getOilBaseRate(
  porosityClass: PorosityClass,
  state: FoodState,
  itemName = "",
  brushedOilOnBake = false,
): number {
  if (!OIL_COOKING_STATES.has(state)) return 0;
  const isPureOil = /油/.test(itemName) && porosityClass === "none";
  if (isPureOil) return 0;
  const effectivePorosity: PorosityClass = porosityClass === "none" ? "dense" : porosityClass;
  return getBaseOilAbsorptionRate(effectivePorosity, state, { brushedOilOnBake });
}

export const OIL_TIER_MULTIPLIER: Record<OilTier, number> = {
  ...OIL_TIER_MULTIPLIERS,
};

/** 烹调植物油产热系数（USDA Handbook 74 / Atwater 脂肪 9 kcal/g） */
export const KCAL_PER_GRAM_FAT = OIL_KCAL_PER_GRAM;
export const KCAL_PER_GRAM_PROTEIN = ATWATER_KCAL_FACTORS.protein;
export const KCAL_PER_GRAM_CARB = ATWATER_KCAL_FACTORS.carbs;

export interface EditableDraftItem {
  id: string;
  name: string;
  grams: number;
  state: FoodState;
  weightBasis: "edible" | "as_purchased";
  ediblePct: number;
  yieldFactor: number;
  porosityClass: PorosityClass;
  /** 干烤/空气炸锅默认不刷油（0%）；仅显式刷油时按 BAKED_BASE_OIL_RATES 计 */
  brushedOilOnBake?: boolean;
  /** 仅含食材本底（不含外加烹调油）的每 100g 熟/输入态营养值 */
  basePer100g: {
    kcal: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
  };
  /** 仅用于独立「烹调油（估算）」条目：对应常规油度 (normal=1.0) 的锚定克重 */
  oilAnchorGrams?: number;
  sourceLabel?: string;
}

export function isCookingOilItem(item: {
  name?: string;
  source?: string;
  sourceLabel?: string;
  grams?: number;
  fatG?: number;
  basePer100g?: { fatG: number };
}): boolean {
  const src = String(item.sourceLabel ?? item.source ?? "").toLowerCase();
  if (src === "ai_oil_estimate" || src === "oil_estimate") return true;
  const name = String(item.name ?? "").trim();
  if (!/^(烹调油|炒菜油|食用油|植物油|花生油|菜籽油|橄榄油|猪油|调和油|香油|麻油)/.test(name)) {
    return false;
  }
  if (item.basePer100g && item.basePer100g.fatG >= 75) return true;
  const g = Number(item.grams) || 0;
  const f = Number(item.fatG) || 0;
  return g > 0 && (f / g) * 100 >= 75;
}

export function getOilChoiceMultiplier(choice: OilUiChoice): number {
  const { oilTier, rinsed } = mapOilChoiceToDomain(choice);
  return OIL_TIER_MULTIPLIER[oilTier] * (rinsed ? RINSED_OIL_MULTIPLIER : 1);
}

export interface ComputedDraftItem extends EditableDraftItem {
  rawEquivG: number;
  absorbedOilG: number;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}

export interface ComputedDraftTotals {
  totalKcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  absorbedOilG: number;
  oilKcal: number;
  items: ComputedDraftItem[];
}

export function mapOilChoiceToDomain(choice: OilUiChoice): {
  oilTier: OilTier;
  rinsed: boolean;
} {
  return normalizeOilInput({ oilTier: choice });
}

export function mapDomainOilToChoice(oilTier: OilTier, rinsed: boolean): OilUiChoice {
  return rinsed ? "rinsed" : oilTier;
}

export function calculateDraftNutrition(
  items: EditableDraftItem[],
  oilChoice: OilUiChoice,
): ComputedDraftTotals {
  const { oilTier, rinsed } = mapOilChoiceToDomain(oilChoice);
  const multiplier = getOilChoiceMultiplier(oilChoice);
  const hasExplicitOilItem = items.some((item) => isCookingOilItem(item));

  let totalKcal = 0;
  let proteinG = 0;
  let carbsG = 0;
  let fatG = 0;
  let absorbedOilG = 0;

  const computedItems: ComputedDraftItem[] = items.map((item) => {
    const safeGrams = Math.max(0, Number.isFinite(item.grams) ? item.grams : 0);

    if (hasExplicitOilItem && isCookingOilItem(item)) {
      const effectiveOilG =
        typeof item.oilAnchorGrams === "number" && Number.isFinite(item.oilAnchorGrams)
          ? Math.max(0, Math.round(item.oilAnchorGrams * multiplier))
          : Math.round(safeGrams);
      const itemKcal = effectiveOilG * KCAL_PER_GRAM_FAT;
      totalKcal += itemKcal;
      fatG += effectiveOilG;
      absorbedOilG += effectiveOilG;
      return {
        ...item,
        porosityClass: "none",
        grams: effectiveOilG,
        rawEquivG: effectiveOilG,
        absorbedOilG: 0,
        kcal: Math.round(itemKcal),
        proteinG: 0,
        carbsG: 0,
        fatG: Number(effectiveOilG.toFixed(1)),
      };
    }

    const safeEdiblePct = Math.min(
      100,
      Math.max(1, Number.isFinite(item.ediblePct) ? item.ediblePct : 100),
    );
    const edibleGrams = toEdibleGrams(safeGrams, item.weightBasis, safeEdiblePct);
    const scale = edibleGrams / 100;
    const yieldFactor = item.yieldFactor > 0 ? item.yieldFactor : 1;
    const rawEquivG = toRawEquivalentGrams(edibleGrams, yieldFactor);

    const isPureOil = /油/.test(String(item.name || "")) && item.porosityClass === "none";
    const effectivePorosity: PorosityClass =
      item.porosityClass === "none" && OIL_COOKING_STATES.has(item.state) && !isPureOil
        ? "dense"
        : item.porosityClass;
    const oilRes = hasExplicitOilItem
      ? { absorbedOilG: 0 }
      : calculateAbsorbedOil({
          rawGrams: rawEquivG,
          porosityClass: effectivePorosity,
          method: item.state,
          oilTier,
          rinsed,
          brushedOilOnBake: Boolean(item.brushedOilOnBake),
        });
    const itemOilG = oilRes.absorbedOilG;

    const baseKcal = item.basePer100g.kcal * scale;
    const itemProtein = item.basePer100g.proteinG * scale;
    const itemCarbs = item.basePer100g.carbsG * scale;
    const itemFat = item.basePer100g.fatG * scale + itemOilG;
    const itemKcal = baseKcal + itemOilG * KCAL_PER_GRAM_FAT;

    totalKcal += itemKcal;
    proteinG += itemProtein;
    carbsG += itemCarbs;
    fatG += itemFat;
    absorbedOilG += itemOilG;

    return {
      ...item,
      porosityClass: hasExplicitOilItem ? item.porosityClass : effectivePorosity,
      grams: Math.round(safeGrams),
      rawEquivG: Math.round(rawEquivG),
      absorbedOilG: Number(itemOilG.toFixed(1)),
      kcal: Math.round(itemKcal),
      proteinG: Number(itemProtein.toFixed(1)),
      carbsG: Number(itemCarbs.toFixed(1)),
      fatG: Number(itemFat.toFixed(1)),
    };
  });

  const roundedOilG = Math.round(absorbedOilG);
  const oilKcal = roundedOilG * KCAL_PER_GRAM_FAT;

  return {
    totalKcal: Math.round(totalKcal),
    proteinG: Math.round(proteinG),
    carbsG: Math.round(carbsG),
    fatG: Math.round(fatG),
    absorbedOilG: roundedOilG,
    oilKcal,
    items: computedItems,
  };
}

export function formatFoodStateLabel(state: FoodState): string {
  const labels: Record<FoodState, string> = {
    raw: "生重",
    cooked_boiled: "水煮熟重",
    cooked_steamed: "蒸煮熟重",
    cooked_stirfried: "炒制熟重",
    cooked_baked: "烘烤熟重",
    cooked_fried: "油炸熟重",
    dried: "干重",
    ready_to_eat: "即食",
  };
  return labels[state] ?? "熟重";
}

export function formatOilNote(
  oilChoice: OilUiChoice,
  absorbedOilG: number,
  oilKcal: number,
): string {
  if (oilChoice === "rinsed") {
    return `已过水去油，约 ${absorbedOilG}g (+${oilKcal} kcal)`;
  }
  return `含估算烹调油 ${absorbedOilG}g (+${oilKcal} kcal)`;
}
