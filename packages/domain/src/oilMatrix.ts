import type { FoodState, OilInput, OilTier, PorosityClass } from "./contracts.ts";
import { round } from "./numbers.ts";

export function normalizeOilInput(input?: Partial<OilInput>): {
  oilTier: OilTier;
  rinsed: boolean;
} {
  const rawTier = input?.oilTier ?? "normal";
  if (rawTier === "rinsed") {
    return { oilTier: "normal", rinsed: true };
  }
  return { oilTier: rawTier, rinsed: Boolean(input?.rinsed) };
}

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
 * 依据 Bognár (2002) 煎炒蔬菜/肉类吸油实测（2–10g/100g，茄子等海绵体 ~14–16%）与 CFCT 6th：
 * - none   (蒸煮凉拌/无吸油): 0%
 * - dense  (致密瘦肉、根茎与常规绿叶/茎菜): 3.5%
 * - medium (炒蛋、豆腐、番茄等易挂油食材): 7.0%
 * - sponge (海绵蔬菜如茄子/豆泡/菌菇与干煸): 14.0%
 */
export const STIRFRY_BASE_OIL_RATES: Readonly<Record<PorosityClass, number>> = {
  none: 0,
  dense: 0.035,
  medium: 0.07,
  sponge: 0.14,
};

/**
 * 刷油烘烤/香煎（cooked_baked + brushedOilOnBake）基础吸油率（相对生重 rawG）
 */
export const BAKED_BASE_OIL_RATES: Readonly<Record<PorosityClass, number>> = {
  none: 0,
  dense: 0.015,
  medium: 0.03,
  sponge: 0.06,
};

/**
 * 油炸/过油（cooked_fried）基础吸油率（Bognár 2002 深油炸实测 6–18%）：
 * 致密未挂糊肉类 ~8%，常规切块 ~12%，海绵/挂糊 ~18%
 */
export const DEEPFRY_BASE_OIL_RATES: Readonly<Record<PorosityClass, number>> = {
  none: 0,
  dense: 0.08,
  medium: 0.12,
  sponge: 0.18,
};

/** 餐馆/家庭烹调油量档位乘数（以常规 normal=1.0 为锚点） */
export const OIL_TIER_MULTIPLIERS: Readonly<Record<OilTier, number>> = {
  light: 0.5,
  normal: 1.0,
  heavy: 1.35,
};

/** 过水涮油残留乘数（约去除 35% 表面附着浮油，保留 65%） */
export const RINSED_OIL_MULTIPLIER = 0.65;

/**
 * 单食材物理吸油饱和上限（相对生重 rawG，Bognár 2002 饱和吸油极限：
 * 即使重油档也不得线性飙出 30%–40% 反物理吸油率）
 */
export const MAX_OIL_ABSORPTION_RATE = 0.2;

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
      // 干烤/空气炸锅不刷油默认 0%；若显式刷油按表面刷油率计
      return options?.brushedOilOnBake ? BAKED_BASE_OIL_RATES[porosityClass] : 0;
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

  const cappedRate = Math.min(MAX_OIL_ABSORPTION_RATE, baseRate * tierMultiplier) * rinseMultiplier;
  const absorbedOilG = round(input.rawGrams * cappedRate, 2);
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
