import { normalizeOilInput } from "./contracts.ts";
import type {
  CanonicalFood,
  FoodCategory,
  FoodSource,
  FoodSourceTier,
  FoodState,
  Macros,
  MealItemProvenance,
  OilTier,
  PhysicalGateResult,
  PhysicalGateWarning,
  PorosityClass,
  WeightBasis,
} from "./contracts.ts";
import { round } from "./numbers.ts";
import { calculateAbsorbedOil, OIL_KCAL_PER_GRAM } from "./oilMatrix.ts";
import { lookupYieldFactor, toEdibleGrams, toRawEquivalentGrams } from "./yieldFactors.ts";

/**
 * 高精度食物算餐核心与三道物理自检门
 *
 * 权威依据：
 * 1. Atwater & Bryant (1900) / USDA 通用能量折算：E = 4P + 4C + 9F (kcal)
 * 2. CFCT 第6版 & USDA SR Legacy 各类食材能量密度包络（用于捕捉生熟混淆、10倍小数错位）
 * 3. 严格状态机匹配：严禁剥离生熟词或跨生熟态模糊匹配，仅允许：
 *    (a) 完全同态直查（state 严格一致）
 *    (b) 熟态需求 -> 生/干态权威记录 + 显式 Bognár/USDA Yield Factor 折算 + 二维吸油矩阵
 */

/** 百分比字段统一使用百分点尺度（对齐 #12）：15 表示 15%，40 表示 40% */
export const ATWATER_DEVIATION_WARN_PCT = 15;
export const DUAL_TRACK_DIVERGENCE_PCT = 40;

export const FOOD_SOURCE_TIER_MAP: Readonly<Record<FoodSource, FoodSourceTier>> = {
  personal: 0,
  team: 0,
  gb28050_ocr: 0,
  cfct6: 1,
  tfda: 1,
  usda_foundation: 2,
  usda_sr_legacy: 2,
};

export function sourceTierFor(source: FoodSource): FoodSourceTier {
  return FOOD_SOURCE_TIER_MAP[source];
}

export function isCookedState(state: FoodState): boolean {
  return (
    state === "cooked_boiled" ||
    state === "cooked_steamed" ||
    state === "cooked_stirfried" ||
    state === "cooked_baked" ||
    state === "cooked_fried"
  );
}

/**
 * 各类食材 × 烹调态能量密度包络区间（kcal / 100g 可食部）
 * 来源：CFCT 第6版标准版 + USDA SR Legacy 统计上下界（区分 raw / dried / cooked_wet / cooked_oil / ready_to_eat）
 */
type EnvelopeStateBucket = "raw" | "dried" | "cooked_wet" | "cooked_oil" | "ready_to_eat";

function bucketForState(state: FoodState): EnvelopeStateBucket {
  if (state === "raw") return "raw";
  if (state === "dried") return "dried";
  if (state === "cooked_boiled" || state === "cooked_steamed" || state === "cooked_baked")
    return "cooked_wet";
  if (state === "cooked_stirfried" || state === "cooked_fried") return "cooked_oil";
  return "ready_to_eat";
}

export const CATEGORY_DENSITY_ENVELOPES: Readonly<
  Record<FoodCategory, Readonly<Record<EnvelopeStateBucket, readonly [number, number]>>>
> = {
  grain: {
    raw: [90, 420], // 含鲜甜玉米粒 (~106) 到生大米/小米 (~361)
    dried: [300, 420], // 干燕麦片/干谷物
    cooked_wet: [35, 250], // 含稀粥 (~45) 到蒸饭/馒头 (~230)，拦截生米 346 误标熟饭
    cooked_oil: [130, 320],
    ready_to_eat: [110, 420],
  },
  noodle: {
    raw: [190, 320], // 鲜湿面条 (~284)
    dried: [310, 410], // 干挂面/意面/荞麦面/干米粉
    cooked_wet: [85, 190], // 拦截干面 352 误标煮面
    cooked_oil: [130, 310],
    ready_to_eat: [100, 470],
  },
  tuber: {
    raw: [50, 155],
    dried: [280, 400],
    cooked_wet: [50, 200],
    cooked_oil: [110, 480],
    ready_to_eat: [60, 200],
  },
  poultry: {
    raw: [50, 260],
    dried: [250, 460],
    cooked_wet: [50, 310], // 含水煮鸭血 (~58) 到烤鸡翅 (~254)
    cooked_oil: [135, 390],
    ready_to_eat: [105, 320],
  },
  red_meat: {
    raw: [90, 440],
    dried: [240, 480], // 风干牛肉干 (~318)
    cooked_wet: [90, 500], // 含涮毛肚 (~96) 到红烧肉 (~388)
    cooked_oil: [150, 540],
    ready_to_eat: [120, 450],
  },
  seafood: {
    raw: [45, 240],
    dried: [180, 380],
    cooked_wet: [65, 280],
    cooked_oil: [90, 380],
    ready_to_eat: [70, 320],
  },
  egg: {
    raw: [45, 200],
    dried: [350, 620],
    cooked_wet: [45, 210],
    cooked_oil: [105, 300],
    ready_to_eat: [45, 220],
  },
  soy_tofu: {
    raw: [45, 280],
    dried: [340, 500], // 干腐竹 (~459)
    cooked_wet: [45, 280],
    cooked_oil: [90, 450],
    ready_to_eat: [40, 320],
  },
  dairy: {
    raw: [25, 430],
    dried: [330, 530],
    cooked_wet: [30, 420],
    cooked_oil: [80, 450],
    ready_to_eat: [25, 430],
  },
  vegetable: {
    raw: [8, 90],
    dried: [100, 340], // 干海带 (~128) / 干菜
    cooked_wet: [10, 100],
    cooked_oil: [25, 240],
    ready_to_eat: [10, 140],
  },
  mushroom: {
    raw: [15, 70],
    dried: [180, 340], // 干黑木耳 (~265) / 干香菇
    cooked_wet: [18, 100],
    cooked_oil: [40, 230],
    ready_to_eat: [20, 140],
  },
  fruit: {
    raw: [20, 175], // 西瓜 (~26) 到牛油果 (~160)
    dried: [220, 380],
    cooked_wet: [25, 160],
    cooked_oil: [60, 260],
    ready_to_eat: [20, 380],
  },
  legume: {
    raw: [90, 220],
    dried: [300, 460],
    cooked_wet: [85, 220],
    cooked_oil: [120, 320],
    ready_to_eat: [90, 260],
  },
  nut_seed: {
    raw: [450, 740],
    dried: [450, 740],
    cooked_wet: [450, 740],
    cooked_oil: [480, 760],
    ready_to_eat: [450, 740],
  },
  oil_fat: {
    raw: [700, 910],
    dried: [700, 910],
    cooked_wet: [700, 910],
    cooked_oil: [700, 910],
    ready_to_eat: [700, 910],
  },
  condiment: {
    raw: [0, 750],
    dried: [0, 750],
    cooked_wet: [0, 750],
    cooked_oil: [0, 750],
    ready_to_eat: [0, 750],
  },
  beverage: {
    raw: [0, 150],
    dried: [0, 450],
    cooked_wet: [0, 150],
    cooked_oil: [0, 150],
    ready_to_eat: [0, 150],
  },
  snack_prepared: {
    raw: [80, 620],
    dried: [200, 620],
    cooked_wet: [80, 420],
    cooked_oil: [140, 620],
    ready_to_eat: [80, 620],
  },
};

export function expectedAtwaterKcal(
  macros: Pick<Macros, "proteinG" | "carbsG" | "fatG" | "fiberG">,
): number {
  return round(4 * macros.proteinG + 4 * macros.carbsG + 9 * macros.fatG, 1);
}

/**
 * FAO (2003) 膳食纤维净碳水产热估算：可发酵膳食纤维约 2 kcal/g (8 kJ/g)
 * 当营养表中的 carbsG 为“总碳水（含纤维）”时，同时对比总碳水与扣纤维净碳水的 Atwater 理论值，避免误伤香菇/魔芋/奇亚籽等高纤天然食材。
 */
function expectedAtwaterKcalFiberAdjusted(
  macros: Pick<Macros, "proteinG" | "carbsG" | "fatG" | "fiberG">,
): number {
  const fiber = Math.min(macros.carbsG, Math.max(0, macros.fiberG ?? 0));
  const availableCarbs = macros.carbsG - fiber;
  return round(4 * macros.proteinG + 4 * availableCarbs + 2 * fiber + 9 * macros.fatG, 1);
}

export function sumMacros(items: readonly Macros[]): Macros {
  let kcal = 0;
  let proteinG = 0;
  let carbsG = 0;
  let fatG = 0;
  let fiberG = 0;
  let hasFiber = false;
  let sodiumMg = 0;
  let hasSodium = false;

  for (const m of items) {
    kcal += m.kcal;
    proteinG += m.proteinG;
    carbsG += m.carbsG;
    fatG += m.fatG;
    if (m.fiberG !== undefined) {
      fiberG += m.fiberG;
      hasFiber = true;
    }
    if (m.sodiumMg !== undefined) {
      sodiumMg += m.sodiumMg;
      hasSodium = true;
    }
  }

  return {
    kcal: round(kcal, 1),
    proteinG: round(proteinG, 1),
    carbsG: round(carbsG, 1),
    fatG: round(fatG, 1),
    ...(hasFiber ? { fiberG: round(fiberG, 1) } : {}),
    ...(hasSodium ? { sodiumMg: round(sodiumMg, 1) } : {}),
  };
}

/**
 * 质量守恒与水煮/清蒸含水率物理边界（USDA FoodData Central / Bognár 2002）：
 * - 任意食物每 100g 中 P+C+F 不能超过 100g（兼容 GB 28050 5% 测定允差 -> 105g）；
 * - 水煮态（cooked_boiled）保留 ≥40% 水分（干物质 P+C+F ≤ 60 g/100g）；
 * - 清蒸态（cooked_steamed，含致密面点如馒头 ~55 g/100g）保留 ≥35% 水分（P+C+F ≤ 65 g/100g）。
 */
const MAX_DRY_MACRO_G_PER_100G_BOILED = 60;
const MAX_DRY_MACRO_G_PER_100G_STEAMED = 65;
const MAX_DRY_MACRO_G_PER_100G_PHYSICAL = 105;

export interface PhysicalGateInput {
  macros: Macros;
  edibleGrams: number;
  category?: FoodCategory;
  state: FoodState;
  aiEstimateKcal?: number | null;
}

/**
 * 三道物理自检门：
 * 1. Atwater 热量守恒校验（|kcal - (4P+4C+9F)| / max(expected, 20) > 15% 标警）
 * 2. 品类能量密度包络校验（kcal / 100g 落出对应品类与烹调态区间标警）
 * 3. 双轨交叉校验（查表折算与 AI 独立估算偏差 > 40% 返回 needsConfirmation: true）
 */
export function runPhysicalGates(input: PhysicalGateInput): PhysicalGateResult {
  const warnings: PhysicalGateWarning[] = [];
  let needsConfirmation = false;

  // Gate 1: Atwater conservation (百分点尺度，高纤天然食材兼容 FAO 2003 2 kcal/g 膳食纤维校正)
  const atwaterBase = expectedAtwaterKcal(input.macros);
  const atwaterFiberAdj =
    input.macros.fiberG !== undefined && input.macros.fiberG > 0
      ? expectedAtwaterKcalFiberAdjusted(input.macros)
      : atwaterBase;
  const atwaterExpected =
    Math.abs(input.macros.kcal - atwaterFiberAdj) < Math.abs(input.macros.kcal - atwaterBase)
      ? atwaterFiberAdj
      : atwaterBase;

  let atwaterDeviationPct = 0;
  if (input.macros.kcal > 10 || atwaterExpected > 10) {
    atwaterDeviationPct = round(
      (Math.abs(input.macros.kcal - atwaterExpected) / Math.max(atwaterExpected, 20)) * 100,
      1,
    );
  }
  if (atwaterDeviationPct > ATWATER_DEVIATION_WARN_PCT) {
    warnings.push({
      code: "ATWATER_DEVIATION_OVER_15PCT",
      severity: "warning",
      message: `热量与三大营养素 Atwater 推算偏差 ${atwaterDeviationPct}%（超过 15% 警戒线）`,
      measured: input.macros.kcal,
      expected: atwaterExpected,
    });
  }

  // Gate 2: Category energy density envelope
  const densityKcalPer100g =
    input.edibleGrams > 0 ? round((input.macros.kcal / input.edibleGrams) * 100, 1) : 0;
  let densityEnvelope: { min: number; max: number } | undefined;
  if (input.category && input.edibleGrams > 0) {
    const bucket = bucketForState(input.state);
    const [min, max] = CATEGORY_DENSITY_ENVELOPES[input.category][bucket];
    densityEnvelope = { min, max };
    if (densityKcalPer100g < min || densityKcalPer100g > max) {
      warnings.push({
        code: "DENSITY_OUT_OF_ENVELOPE",
        severity: "warning",
        message: `能量密度 ${densityKcalPer100g} kcal/100g 超出该品类与烹调态常规区间 [${min}, ${max}]，请检查生熟状态或克重`,
        measured: densityKcalPer100g,
        expected: round((min + max) / 2, 0),
      });
      needsConfirmation = true;
    }
  }

  // Gate 2b: Mass-conservation & boiled/steamed hydration bound (works even when category is unknown)
  if (input.edibleGrams > 0 && !warnings.some((w) => w.code === "DENSITY_OUT_OF_ENVELOPE")) {
    const dryMacroPer100g = round(
      ((input.macros.proteinG + input.macros.carbsG + input.macros.fatG) / input.edibleGrams) * 100,
      1,
    );
    if (dryMacroPer100g > MAX_DRY_MACRO_G_PER_100G_PHYSICAL) {
      warnings.push({
        code: "DENSITY_OUT_OF_ENVELOPE",
        severity: "warning",
        message: `每 100g 宏量营养素合计 ${dryMacroPer100g}g 超过质量守恒上限，请复核克重或营养值`,
        measured: dryMacroPer100g,
        expected: 100,
      });
      needsConfirmation = true;
    } else if (
      (input.state === "cooked_boiled" && dryMacroPer100g > MAX_DRY_MACRO_G_PER_100G_BOILED) ||
      (input.state === "cooked_steamed" && dryMacroPer100g > MAX_DRY_MACRO_G_PER_100G_STEAMED)
    ) {
      warnings.push({
        code: "DENSITY_OUT_OF_ENVELOPE",
        severity: "warning",
        message: `每 100g 干物质合计 ${dryMacroPer100g}g，含水率低于水煮/清蒸食物物理下限，疑似将干重热量误标为熟态`,
        measured: dryMacroPer100g,
        expected:
          input.state === "cooked_boiled"
            ? MAX_DRY_MACRO_G_PER_100G_BOILED
            : MAX_DRY_MACRO_G_PER_100G_STEAMED,
      });
      needsConfirmation = true;
    }
  }

  // Gate 3: Dual-track cross-check (deterministic table calculation vs independent AI estimate)
  let dualTrackDivergencePct: number | null = null;
  if (
    input.aiEstimateKcal !== undefined &&
    input.aiEstimateKcal !== null &&
    Number.isFinite(input.aiEstimateKcal)
  ) {
    const denom = Math.max(input.macros.kcal, input.aiEstimateKcal, 50);
    dualTrackDivergencePct = round(
      (Math.abs(input.macros.kcal - input.aiEstimateKcal) / denom) * 100,
      1,
    );
    if (dualTrackDivergencePct > DUAL_TRACK_DIVERGENCE_PCT) {
      needsConfirmation = true;
      warnings.push({
        code: "DUAL_TRACK_DIVERGENCE_OVER_40PCT",
        severity: "critical",
        message: `权威表折算 (${input.macros.kcal} kcal) 与 AI 估算 (${round(input.aiEstimateKcal, 1)} kcal) 偏差 ${dualTrackDivergencePct}%（>40%），需人工确认`,
        measured: input.macros.kcal,
        expected: round(input.aiEstimateKcal, 1),
      });
    }
  }

  return {
    passed: warnings.length === 0,
    needsConfirmation,
    atwaterExpectedKcal: atwaterExpected,
    atwaterDeviationPct,
    densityKcalPer100g,
    ...(densityEnvelope ? { densityEnvelope } : {}),
    dualTrackDivergencePct,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 严格生熟态食物匹配（严禁剥离生熟词或跨态模糊匹配）
// ---------------------------------------------------------------------------

function normalizeQuery(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, "");
}

function textMatchScore(queryNorm: string, food: CanonicalFood): number {
  if (!queryNorm) return 0;
  const nameNorm = normalizeQuery(food.nameZh);
  const enNorm = food.nameEn ? normalizeQuery(food.nameEn) : "";
  const aliasesNorm = food.aliases.map(normalizeQuery);

  if (
    nameNorm === queryNorm ||
    aliasesNorm.includes(queryNorm) ||
    (enNorm && enNorm === queryNorm)
  ) {
    return 100;
  }
  if (nameNorm.startsWith(queryNorm) || aliasesNorm.some((a) => a.startsWith(queryNorm))) {
    return 80;
  }
  if (
    nameNorm.includes(queryNorm) ||
    aliasesNorm.some((a) => a.includes(queryNorm)) ||
    (enNorm && enNorm.includes(queryNorm))
  ) {
    return 60;
  }
  if (queryNorm.includes(nameNorm) && nameNorm.length >= 2) {
    return 50;
  }
  return 0;
}

export interface StrictFoodMatchResult {
  matched: boolean;
  conversionMode: "direct" | "yield_converted" | "none";
  food: CanonicalFood | null;
  yieldFactor: number;
  yieldSource: string | null;
  reason?: "NOT_FOUND" | "STATE_MISMATCH";
}

/**
 * 严格按生熟态匹配食物库：
 * 1. 优先完全同态匹配（food.state === requestedState），按来源 Tier (0 > 1 > 2) 与文本匹配度排序。
 * 2. 若需求为熟态且无同态记录，仅当库中存在同食材的 raw/dried 记录且 yieldFactors 表有显式得率时，走 yield_converted。
 * 3. 若仅存在不兼容态（例如求 raw 但库中只有 cooked_steamed，或求 cooked_fried 却只有 cooked_boiled），严格返回 matched: false (STATE_MISMATCH)。
 */
export function matchFoodStrictly(params: {
  query: string;
  state: FoodState;
  catalog: readonly CanonicalFood[];
  preferredFoodId?: string | null;
}): StrictFoodMatchResult {
  const queryNorm = normalizeQuery(params.query);

  // 如果指定了 canonicalFoodId，同样必须执行严格状态校验
  if (params.preferredFoodId) {
    const exactById = params.catalog.find((f) => f.id === params.preferredFoodId);
    if (exactById) {
      if (exactById.state === params.state) {
        return {
          matched: true,
          conversionMode: "direct",
          food: exactById,
          yieldFactor: 1,
          yieldSource: null,
        };
      }
      if (
        isCookedState(params.state) &&
        (exactById.state === "raw" || exactById.state === "dried") &&
        exactById.yieldCategory
      ) {
        const yf = lookupYieldFactor(exactById.yieldCategory, params.state, exactById.state);
        if (yf) {
          return {
            matched: true,
            conversionMode: "yield_converted",
            food: exactById,
            yieldFactor: yf.yieldFactor,
            yieldSource: yf.source,
          };
        }
      }
      return {
        matched: false,
        conversionMode: "none",
        food: null,
        yieldFactor: 1,
        yieldSource: null,
        reason: "STATE_MISMATCH",
      };
    }
  }

  const textCandidates = params.catalog
    .map((food) => ({ food, score: textMatchScore(queryNorm, food) }))
    .filter((entry) => entry.score > 0);

  if (textCandidates.length === 0) {
    return {
      matched: false,
      conversionMode: "none",
      food: null,
      yieldFactor: 1,
      yieldSource: null,
      reason: "NOT_FOUND",
    };
  }

  const sortRanked = <T extends { food: CanonicalFood; score: number }>(list: T[]): T[] =>
    [...list].sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const tierDiff = sourceTierFor(a.food.source) - sourceTierFor(b.food.source);
      if (tierDiff !== 0) return tierDiff;
      return a.food.nameZh.length - b.food.nameZh.length;
    });

  // 1. 完全同态匹配
  const exactStateCandidates = sortRanked(
    textCandidates.filter((c) => c.food.state === params.state),
  );
  if (exactStateCandidates.length > 0) {
    return {
      matched: true,
      conversionMode: "direct",
      food: exactStateCandidates[0].food,
      yieldFactor: 1,
      yieldSource: null,
    };
  }

  // 2. 熟态请求 -> 生/干态基准 + 显式生熟得率折算
  if (isCookedState(params.state)) {
    const yieldBridges = sortRanked(
      textCandidates
        .filter(
          (c) =>
            (c.food.state === "raw" || c.food.state === "dried") && Boolean(c.food.yieldCategory),
        )
        .map((c) => ({
          ...c,
          yf: lookupYieldFactor(
            c.food.yieldCategory!,
            params.state,
            c.food.state as "raw" | "dried",
          ),
        }))
        .filter((c): c is typeof c & { yf: NonNullable<typeof c.yf> } => c.yf !== null),
    );

    if (yieldBridges.length > 0) {
      return {
        matched: true,
        conversionMode: "yield_converted",
        food: yieldBridges[0].food,
        yieldFactor: yieldBridges[0].yf.yieldFactor,
        yieldSource: yieldBridges[0].yf.source,
      };
    }
  }

  // 3. 命中名称但生熟态不兼容：严禁跨态模糊匹配
  return {
    matched: false,
    conversionMode: "none",
    food: null,
    yieldFactor: 1,
    yieldSource: null,
    reason: "STATE_MISMATCH",
  };
}

// ---------------------------------------------------------------------------
// 食材端到端高精度算餐引擎
// ---------------------------------------------------------------------------

export interface CalculateMealItemInput {
  name: string;
  grams: number;
  state: FoodState;
  weightBasis?: WeightBasis;
  ediblePctOverride?: number;
  porosityOverride?: PorosityClass;
  oilTier?: OilTier | "rinsed";
  rinsed?: boolean;
  brushedOilOnBake?: boolean;
  category?: FoodCategory;
  preferredFoodId?: string | null;
  catalog: readonly CanonicalFood[];
  aiFallbackMacros?: Macros | null;
  aiEstimateKcal?: number | null;
}

export interface CalculateMealItemResult {
  macros: Macros;
  provenance: MealItemProvenance;
}

export function calculateMealItem(input: CalculateMealItemInput): CalculateMealItemResult {
  if (!Number.isFinite(input.grams) || input.grams <= 0) {
    throw new RangeError("grams must be a positive finite number");
  }
  const weightBasis: WeightBasis = input.weightBasis ?? "edible";
  const oilNorm = normalizeOilInput({ oilTier: input.oilTier, rinsed: input.rinsed });

  const match = matchFoodStrictly({
    query: input.name,
    state: input.state,
    catalog: input.catalog,
    preferredFoodId: input.preferredFoodId,
  });

  if (match.matched && match.food) {
    const food = match.food;
    const ediblePct = input.ediblePctOverride ?? food.ediblePct ?? 100;
    const edibleGrams = toEdibleGrams(input.grams, weightBasis, ediblePct);
    const porosityClass: PorosityClass = input.porosityOverride ?? food.porosityClass;

    if (match.conversionMode === "yield_converted") {
      // 熟食 -> 生/干基准：W_raw_equiv = W_edible / YF，再叠加二维吸油矩阵
      const rawEquivalentGrams = toRawEquivalentGrams(edibleGrams, match.yieldFactor);
      const scale = rawEquivalentGrams / 100;
      const oil = calculateAbsorbedOil({
        rawGrams: rawEquivalentGrams,
        porosityClass,
        method: input.state,
        oilTier: oilNorm.oilTier,
        rinsed: oilNorm.rinsed,
        brushedOilOnBake: input.brushedOilOnBake,
      });

      const baseProtein = food.per100g.proteinG * scale;
      const baseCarbs = food.per100g.carbsG * scale;
      const baseFat = food.per100g.fatG * scale;
      const baseKcal = food.per100g.kcal * scale;

      const macros: Macros = {
        kcal: round(baseKcal + oil.addedKcal, 1),
        proteinG: round(baseProtein, 1),
        carbsG: round(baseCarbs, 1),
        fatG: round(baseFat + oil.addedFatG, 1),
        ...(food.per100g.fiberG !== undefined
          ? { fiberG: round(food.per100g.fiberG * scale, 1) }
          : {}),
        ...(food.per100g.sodiumMg !== undefined
          ? { sodiumMg: round(food.per100g.sodiumMg * scale, 1) }
          : {}),
      };

      const gateResult = runPhysicalGates({
        macros,
        edibleGrams,
        category: input.category ?? food.category,
        state: input.state,
        aiEstimateKcal: input.aiEstimateKcal,
      });

      return {
        macros,
        provenance: {
          canonicalFoodId: food.id,
          canonicalFoodName: food.nameZh,
          source: food.source,
          conversionMode: "yield_converted",
          inputGrams: input.grams,
          weightBasis,
          ediblePct,
          edibleGrams,
          yieldFactor: match.yieldFactor,
          yieldSource: match.yieldSource,
          rawEquivGrams: rawEquivalentGrams,
          porosityClass,
          oilTier: oil.oilTier,
          rinsed: oil.rinsed,
          absorbedOilG: oil.absorbedOilG,
          oilAddedKcal: oil.addedKcal,
          gateResult,
        },
      };
    }

    // 完全同态直查：不重复生熟折算；若本身是炒/炸熟品条目，按档位相对 normal 做吸油差量修正（避免重复加油）
    const scale = edibleGrams / 100;
    const isAlreadyOiledCooked = food.state === "cooked_stirfried" || food.state === "cooked_fried";
    let oilDeltaG = 0;
    let absorbedOilG = 0;

    if (isAlreadyOiledCooked) {
      const selectedOil = calculateAbsorbedOil({
        rawGrams: edibleGrams,
        porosityClass,
        method: input.state,
        oilTier: oilNorm.oilTier,
        rinsed: oilNorm.rinsed,
      });
      const baselineOil = calculateAbsorbedOil({
        rawGrams: edibleGrams,
        porosityClass,
        method: input.state,
        oilTier: "normal",
        rinsed: false,
      });
      absorbedOilG = selectedOil.absorbedOilG;
      oilDeltaG = round(selectedOil.absorbedOilG - baselineOil.absorbedOilG, 2);
    }

    const rawFat = food.per100g.fatG * scale;
    const adjustedFat = Math.max(0, rawFat + oilDeltaG);
    const effectiveOilDeltaG = adjustedFat - rawFat;
    const oilAddedKcal = round(effectiveOilDeltaG * OIL_KCAL_PER_GRAM, 1);

    const macros: Macros = {
      kcal: round(Math.max(0, food.per100g.kcal * scale + oilAddedKcal), 1),
      proteinG: round(food.per100g.proteinG * scale, 1),
      carbsG: round(food.per100g.carbsG * scale, 1),
      fatG: round(adjustedFat, 1),
      ...(food.per100g.fiberG !== undefined
        ? { fiberG: round(food.per100g.fiberG * scale, 1) }
        : {}),
      ...(food.per100g.sodiumMg !== undefined
        ? { sodiumMg: round(food.per100g.sodiumMg * scale, 1) }
        : {}),
    };

    const gateResult = runPhysicalGates({
      macros,
      edibleGrams,
      category: input.category ?? food.category,
      state: input.state,
      aiEstimateKcal: input.aiEstimateKcal,
    });

    return {
      macros,
      provenance: {
        canonicalFoodId: food.id,
        canonicalFoodName: food.nameZh,
        source: food.source,
        conversionMode: "direct",
        inputGrams: input.grams,
        weightBasis,
        ediblePct,
        edibleGrams,
        yieldFactor: 1,
        yieldSource: null,
        rawEquivGrams: edibleGrams,
        porosityClass,
        oilTier: oilNorm.oilTier,
        rinsed: oilNorm.rinsed,
        absorbedOilG: Math.max(0, absorbedOilG),
        oilAddedKcal: Math.max(0, oilAddedKcal),
        gateResult,
      },
    };
  }

  // 无严格匹配时退回 AI 独立估算，必须标记 needsConfirmation 并走三道物理自检门
  const ediblePct = input.ediblePctOverride ?? 100;
  const edibleGrams = toEdibleGrams(input.grams, weightBasis, ediblePct);
  const fallback: Macros = input.aiFallbackMacros ?? { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 };
  const gateResult = runPhysicalGates({
    macros: fallback,
    edibleGrams,
    category: input.category,
    state: input.state,
    aiEstimateKcal: null,
  });

  const extraWarnings: PhysicalGateWarning[] = [...gateResult.warnings];
  if (match.reason === "STATE_MISMATCH") {
    extraWarnings.push({
      code: "STATE_MISMATCH_NO_DIRECT_MATCH",
      severity: "warning",
      message: "食物库中无对应生熟态记录，已阻止跨生熟态模糊匹配，采用 AI 估算并需人工确认",
    });
  } else {
    extraWarnings.push({
      code: "UNVERIFIED_AI_FALLBACK",
      severity: "info",
      message: "未命中权威食物库，当前为 AI 独立估算，建议确认克重与用油",
    });
  }

  return {
    macros: {
      kcal: round(fallback.kcal, 1),
      proteinG: round(fallback.proteinG, 1),
      carbsG: round(fallback.carbsG, 1),
      fatG: round(fallback.fatG, 1),
      ...(fallback.fiberG !== undefined ? { fiberG: round(fallback.fiberG, 1) } : {}),
      ...(fallback.sodiumMg !== undefined ? { sodiumMg: round(fallback.sodiumMg, 1) } : {}),
    },
    provenance: {
      canonicalFoodId: null,
      canonicalFoodName: null,
      source: null,
      conversionMode: "ai_fallback",
      inputGrams: input.grams,
      weightBasis,
      ediblePct,
      edibleGrams,
      yieldFactor: 1,
      yieldSource: null,
      rawEquivGrams: edibleGrams,
      porosityClass: input.porosityOverride ?? "none",
      oilTier: oilNorm.oilTier,
      rinsed: oilNorm.rinsed,
      absorbedOilG: 0,
      oilAddedKcal: 0,
      gateResult: {
        ...gateResult,
        passed: false,
        needsConfirmation: true,
        warnings: extraWarnings,
      },
    },
  };
}
