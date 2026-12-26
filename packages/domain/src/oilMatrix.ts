import { normalizeOilInput } from "./contracts.ts";
import type { FoodState, OilTier, PorosityClass } from "./contracts.ts";
import { round } from "./numbers.ts";

/**
 * 二维吸油矩阵（2D Oil Absorption Matrix）
 *
 * 权威依据：
 * 1. Bognár, A. (2002). "Tables on Weight Yield of Food and Retention Factors...", Section 4:
 *    Fat uptake during frying, pan-frying and sautéing.
 * 2. USDA Food Surveys Research Group (FSRG) Cooking Fat Absorption Factors.
 * 3. 中式烹调食材吸油率实测研究（中国营养学会 / CFCT 6th 烹调油脂折算）。
 *
 * 核心公式：
 *   absorbedOilG = rawG * baseRate(porosityClass, method) * tierMultiplier * rinseMultiplier
 *   oilAddedKcal = absorbedOilG * 9  (Atwater 脂肪产热系数 9 kcal/g)
 */

export type OilCookingMethod = FoodState | "cold_dressed";

/** Atwater 脂肪产热系数（kcal/g，纯烹调植物油约 100% 脂肪） */
export const OIL_KCAL_PER_GRAM = 9;

/**
 * 炒制（cooked_stirfried）四档基础吸油率（相对生重 rawG）：
 * - none   (蒸煮凉拌/无吸油): 0%
 * - dense  (致密瘦肉与绿叶菜): 4.5%
 * - medium (炒蛋与常规炒菜): 10%
 * - sponge (海绵蔬菜如茄子/豆泡与过油挂糊): 20%
 */
export const STIRFRY_BASE_OIL_RATES: Readonly<Record<PorosityClass, number>> = {
  none: 0,
  dense: 0.045,
  medium: 0.1,
  sponge: 0.2,
};

/**
 * 油炸/过油（cooked_fried）基础吸油率（Bognár 2002 深油炸实测）：
 * 致密未挂糊肉类 ~10%，常规切块 ~15%，海绵/挂糊 ~20%
 */
export const DEEPFRY_BASE_OIL_RATES: Readonly<Record<PorosityClass, number>> = {
  none: 0,
  dense: 0.1,
  medium: 0.15,
  sponge: 0.2,
};

/** 餐馆/家庭烹调油量档位乘数 */
export const OIL_TIER_MULTIPLIERS: Readonly<Record<OilTier, number>> = {
  light: 0.5,
  normal: 1.0,
  heavy: 1.6,
};

/** 过水涮油残留乘数（约去除 35% 表面附着浮油，保留 65%） */
export const RINSED_OIL_MULTIPLIER = 0.65;

/**
 * 根据食材多孔度分级与烹调方式查二维基础吸油率。
 * 蒸、煮、凉拌、生食、干制、即食、干烤默认基础吸油率为 0%。
 */
export function getBaseOilAbsorptionRate(
  porosityClass: PorosityClass,
  method: OilCookingMethod,
  options?: { brushedOilOnBake?: boolean },
): number {
  switch (method) {
    case "raw":
    case "cooked_boiled":
    case "cooked_steamed":
    case "dried":
    case "ready_to_eat":
    case "cold_dressed":
      return 0;
    case "cooked_baked":
      // 干烤/空气炸锅不刷油默认 0%；若显式刷油按同档炒制一半计（表面涂刷）
      return options?.brushedOilOnBake ? STIRFRY_BASE_OIL_RATES[porosityClass] * 0.5 : 0;
    case "cooked_stirfried":
      return STIRFRY_BASE_OIL_RATES[porosityClass];
    case "cooked_fried":
      return DEEPFRY_BASE_OIL_RATES[porosityClass];
  }
}

export interface OilAbsorptionInput {
  rawGrams: number;
  porosityClass: PorosityClass;
  method: OilCookingMethod;
  oilTier?: OilTier | "rinsed";
  rinsed?: boolean;
  brushedOilOnBake?: boolean;
}

export interface OilAbsorptionResult {
  oilTier: OilTier;
  rinsed: boolean;
  baseRate: number;
  tierMultiplier: number;
  rinseMultiplier: number;
  absorbedOilG: number;
  addedFatG: number;
  addedKcal: number;
}

export function calculateAbsorbedOil(input: OilAbsorptionInput): OilAbsorptionResult {
  if (!Number.isFinite(input.rawGrams) || input.rawGrams < 0) {
    throw new RangeError("rawGrams must be a finite non-negative number");
  }
  const normalized = normalizeOilInput({
    oilTier: input.oilTier,
    rinsed: input.rinsed,
  });
  const baseRate = getBaseOilAbsorptionRate(input.porosityClass, input.method, {
    brushedOilOnBake: input.brushedOilOnBake,
  });
  const tierMultiplier = OIL_TIER_MULTIPLIERS[normalized.oilTier];
  const rinseMultiplier = normalized.rinsed ? RINSED_OIL_MULTIPLIER : 1.0;

  const absorbedOilG = round(input.rawGrams * baseRate * tierMultiplier * rinseMultiplier, 2);
  const addedFatG = absorbedOilG;
  const addedKcal = round(absorbedOilG * OIL_KCAL_PER_GRAM, 1);

  return {
    oilTier: normalized.oilTier,
    rinsed: normalized.rinsed,
    baseRate,
    tierMultiplier,
    rinseMultiplier,
    absorbedOilG,
    addedFatG,
    addedKcal,
  };
}
