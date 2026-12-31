import type {
  Gb28050BlockReason,
  Gb28050CheckResult,
  Gb28050LabelInput,
  Macros,
} from "./contracts.ts";
import { round } from "./numbers.ts";

/**
 * GB 28050 预包装食品营养成分表 OCR 自检与规范化模块
 *
 * 权威依据：
 * 1. GB 28050-2011 / GB 28050-2025《食品安全国家标准 预包装食品营养标签通则》：
 *    - 能量折算系数：蛋白质 17 kJ/g、碳水化合物 17 kJ/g、脂肪 37 kJ/g、膳食纤维 8 kJ/g
 *    - “0”界限值：能量 ≤ 17 kJ / 100g (≈ 4.06 kcal) 可标示为 0
 * 2. ISO 80000-5 / NIST 热化学卡路里换算：1 kcal = 4.184 kJ
 * 3. Atwater 通用产热系数：蛋白质 4 kcal/g、碳水化合物 4 kcal/g、脂肪 9 kcal/g
 * 4. 阻断策略：串列（三大营养素质量之和 > 105g/100g）或能量核验偏差 > 25% 直接阻断落库并给出原因。
 */

export const GB28050_KJ_FACTORS = {
  protein: 17,
  carbs: 17,
  fat: 37,
  fiber: 8,
} as const;

export const ATWATER_KCAL_FACTORS = {
  protein: 4,
  carbs: 4,
  fat: 9,
} as const;

export const KJ_PER_KCAL = 4.184;

/** 阻断落库的能量偏差红线（百分点 25%，高于 GB 28050 ±20% 常规允差以兼容修约并拦截 OCR 误识别） */
export const GB28050_BLOCK_DEVIATION_PCT = 25;

/** 三大营养素质量之和上限（g/100g，留 5g 容差给标示修约） */
export const MAX_MACRO_SUM_PER_100G = 105;

/** GB 28050 “0能量”阈值（≤17 kJ ≈ 4.06 kcal，取 5 kcal 避免除零误伤零卡饮品） */
export const ZERO_ENERGY_TOLERANCE_KCAL = 5;

function scaleMacros(m: Macros, factor: number): Macros {
  return {
    kcal: round(m.kcal * factor, 1),
    proteinG: round(m.proteinG * factor, 2),
    carbsG: round(m.carbsG * factor, 2),
    fatG: round(m.fatG * factor, 2),
    ...(m.fiberG !== undefined ? { fiberG: round(m.fiberG * factor, 2) } : {}),
    ...(m.sodiumMg !== undefined ? { sodiumMg: round(m.sodiumMg * factor, 1) } : {}),
  };
}

export function verifyGb28050Label(input: Gb28050LabelInput): Gb28050CheckResult {
  const warnings: string[] = [];
  const blockReasons: Gb28050BlockReason[] = [];
  const basis = input.basis ?? "per_100g";
  const originalUnit = input.energyUnit ?? "unknown";
  const servingSizeG = input.servingSizeG ?? null;

  const numbersValid =
    Number.isFinite(input.declaredEnergy) &&
    Number.isFinite(input.proteinG) &&
    Number.isFinite(input.carbsG) &&
    Number.isFinite(input.fatG) &&
    input.declaredEnergy >= 0 &&
    input.proteinG >= 0 &&
    input.carbsG >= 0 &&
    input.fatG >= 0 &&
    (input.fiberG === undefined || (Number.isFinite(input.fiberG) && input.fiberG >= 0)) &&
    (input.sodiumMg === undefined || (Number.isFinite(input.sodiumMg) && input.sodiumMg >= 0));

  if (!numbersValid) {
    blockReasons.push("INVALID_NUMBER");
    return buildBlockedResult(
      basis,
      servingSizeG,
      originalUnit,
      blockReasons,
      "存在负数或非法数值，请重新核对营养成分表",
    );
  }

  if (
    basis === "per_serving" &&
    (servingSizeG === null || !Number.isFinite(servingSizeG) || servingSizeG <= 0)
  ) {
    blockReasons.push("MISSING_SERVING_SIZE");
    return buildBlockedResult(
      basis,
      servingSizeG,
      originalUnit,
      blockReasons,
      "按“每份”标示时必须填写有效的每份克重",
    );
  }

  // 在原标示基准（每100g或每份）下对比 17P+17C+37F (kJ) 与 4P+4C+9F (kcal)
  const rawExpectedKjBase =
    GB28050_KJ_FACTORS.protein * input.proteinG +
    GB28050_KJ_FACTORS.carbs * input.carbsG +
    GB28050_KJ_FACTORS.fat * input.fatG;
  const rawExpectedKjWithFiber =
    input.fiberG !== undefined
      ? rawExpectedKjBase + GB28050_KJ_FACTORS.fiber * input.fiberG
      : rawExpectedKjBase;
  const rawExpectedKcalBase =
    ATWATER_KCAL_FACTORS.protein * input.proteinG +
    ATWATER_KCAL_FACTORS.carbs * input.carbsG +
    ATWATER_KCAL_FACTORS.fat * input.fatG;

  const errKjBase =
    Math.abs(input.declaredEnergy - rawExpectedKjBase) / Math.max(rawExpectedKjBase, 80);
  const errKjFiber =
    Math.abs(input.declaredEnergy - rawExpectedKjWithFiber) / Math.max(rawExpectedKjWithFiber, 80);
  const expectedKjRaw = errKjFiber < errKjBase ? rawExpectedKjWithFiber : rawExpectedKjBase;
  const errKj = Math.min(errKjBase, errKjFiber);
  const errKcal =
    Math.abs(input.declaredEnergy - rawExpectedKcalBase) / Math.max(rawExpectedKcalBase, 20);

  let detectedUnit: "kJ" | "kcal";
  let convertedFromKj = false;
  let unitMismatchCorrected = false;

  if (originalUnit === "kJ") {
    detectedUnit = "kJ";
    convertedFromKj = true;
  } else if (originalUnit === "unknown") {
    if (rawExpectedKcalBase <= ZERO_ENERGY_TOLERANCE_KCAL) {
      detectedUnit = input.declaredEnergy > 20 ? "kJ" : "kcal";
      convertedFromKj = detectedUnit === "kJ";
    } else if (errKj < errKcal) {
      detectedUnit = "kJ";
      convertedFromKj = true;
      warnings.push("未标明能量单位，已按 GB 28050 自动识别为千焦 (kJ) 并换算为千卡 (kcal)");
    } else {
      detectedUnit = "kcal";
    }
  } else {
    if (
      rawExpectedKcalBase > 15 &&
      errKj <= 0.25 &&
      input.declaredEnergy > rawExpectedKcalBase * 2.2
    ) {
      detectedUnit = "kJ";
      convertedFromKj = true;
      unitMismatchCorrected = true;
      warnings.push("检测到能量数值符合千焦 (kJ) 标示（而非千卡），已自动除以 4.184 修正");
    } else {
      detectedUnit = "kcal";
    }
  }

  const declaredKcalRaw = convertedFromKj
    ? input.declaredEnergy / KJ_PER_KCAL
    : input.declaredEnergy;

  const rawMacros: Macros = {
    kcal: round(declaredKcalRaw, 1),
    proteinG: round(input.proteinG, 2),
    carbsG: round(input.carbsG, 2),
    fatG: round(input.fatG, 2),
    ...(input.fiberG !== undefined ? { fiberG: round(input.fiberG, 2) } : {}),
    ...(input.sodiumMg !== undefined ? { sodiumMg: round(input.sodiumMg, 1) } : {}),
  };

  const scaleTo100 = basis === "per_serving" && servingSizeG ? 100 / servingSizeG : 1;
  const per100g = scaleTo100 === 1 ? rawMacros : scaleMacros(rawMacros, scaleTo100);
  const perServing =
    basis === "per_serving"
      ? rawMacros
      : servingSizeG
        ? scaleMacros(per100g, servingSizeG / 100)
        : null;

  const expectedKjPer100g = round(expectedKjRaw * scaleTo100, 1);
  const calculatedKcal = round(
    ATWATER_KCAL_FACTORS.protein * per100g.proteinG +
      ATWATER_KCAL_FACTORS.carbs * per100g.carbsG +
      ATWATER_KCAL_FACTORS.fat * per100g.fatG +
      (per100g.fiberG !== undefined && errKjFiber < errKjBase
        ? (GB28050_KJ_FACTORS.fiber / KJ_PER_KCAL) * per100g.fiberG
        : 0),
    1,
  );

  // 物理校验 1：串列检测（单宏量 > 100g/100g 或三大宏量之和 > 105g/100g）
  const macroSum100g = per100g.proteinG + per100g.carbsG + per100g.fatG;
  if (per100g.proteinG > 100.5 || per100g.carbsG > 100.5 || per100g.fatG > 100.5) {
    blockReasons.push("POSSIBLE_COLUMN_SHIFT");
  }
  if (macroSum100g > MAX_MACRO_SUM_PER_100G) {
    blockReasons.push("MACRO_SUM_EXCEEDS_100G");
    if (!blockReasons.includes("POSSIBLE_COLUMN_SHIFT")) {
      blockReasons.push("POSSIBLE_COLUMN_SHIFT");
    }
  }

  // 物理校验 2：Atwater 能量守恒核验（偏差百分点 > 25% 阻断）
  let deviationPct = 0;
  if (per100g.kcal <= ZERO_ENERGY_TOLERANCE_KCAL && calculatedKcal <= ZERO_ENERGY_TOLERANCE_KCAL) {
    deviationPct = 0;
  } else {
    deviationPct = round(
      (Math.abs(per100g.kcal - calculatedKcal) / Math.max(calculatedKcal, 20)) * 100,
      1,
    );
  }
  const atwaterPassed = deviationPct <= GB28050_BLOCK_DEVIATION_PCT && per100g.kcal <= 920;

  if (!atwaterPassed) {
    blockReasons.push("ENERGY_MISMATCH_OVER_25PCT");
  }

  const blocked = blockReasons.length > 0;
  const blockReason = blocked
    ? formatBlockReason(blockReasons, deviationPct, round(macroSum100g, 1))
    : null;

  return {
    basis,
    servingSizeG,
    originalUnit,
    detectedUnit,
    convertedFromKj,
    unitMismatchCorrected,
    per100g,
    perServing,
    atwaterCheck: {
      declaredKcal: per100g.kcal,
      calculatedKcal,
      expectedKjPer100g,
      deviationPct,
      passed: atwaterPassed,
    },
    blocked,
    blockReasons,
    blockReason,
    warnings,
  };
}

function formatBlockReason(
  reasons: Gb28050BlockReason[],
  deviationPct: number,
  macroSum100g: number,
): string {
  const parts: string[] = [];
  if (reasons.includes("MACRO_SUM_EXCEEDS_100G") || reasons.includes("POSSIBLE_COLUMN_SHIFT")) {
    parts.push(`疑似 OCR 串列或把 NRV%/钠读入克重（每100g 三大营养素之和达 ${macroSum100g}g）`);
  }
  if (reasons.includes("ENERGY_MISMATCH_OVER_25PCT")) {
    parts.push(`能量与蛋白质/碳水/脂肪推算偏差达 ${deviationPct}%（超过 25% 阻断阈值）`);
  }
  return parts.join("；") || "营养成分表校验未通过，请核对后重试";
}

function buildBlockedResult(
  basis: "per_100g" | "per_serving",
  servingSizeG: number | null,
  originalUnit: "kJ" | "kcal" | "unknown",
  blockReasons: Gb28050BlockReason[],
  blockReason: string,
): Gb28050CheckResult {
  const zero: Macros = { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 };
  return {
    basis,
    servingSizeG,
    originalUnit,
    detectedUnit: originalUnit === "kJ" ? "kJ" : "kcal",
    convertedFromKj: false,
    unitMismatchCorrected: false,
    per100g: zero,
    perServing: null,
    atwaterCheck: {
      declaredKcal: 0,
      calculatedKcal: 0,
      expectedKjPer100g: 0,
      deviationPct: 100,
      passed: false,
    },
    blocked: true,
    blockReasons,
    blockReason,
    warnings: [],
  };
}
