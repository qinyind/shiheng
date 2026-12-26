import { z } from "zod";

/**
 * 食衡 Meal Meter v2 共享领域与 API 契约（Single Source of Truth）
 * 严格对齐三端定稿（#12），供 @diet/domain、services/server (/api/v1) 与 apps/web 零漂移共用。
 */

// ---------------------------------------------------------------------------
// 1. 强制枚举常量（严禁跨生熟态模糊匹配）
// ---------------------------------------------------------------------------

export const FOOD_STATES = [
  "raw",
  "cooked_boiled",
  "cooked_steamed",
  "cooked_stirfried",
  "cooked_baked",
  "cooked_fried",
  "dried",
  "ready_to_eat",
] as const;
export const FoodStateSchema = z.enum(FOOD_STATES);
export type FoodState = z.infer<typeof FoodStateSchema>;

export const WEIGHT_BASES = ["edible", "as_purchased"] as const;
export const WeightBasisSchema = z.enum(WEIGHT_BASES);
export type WeightBasis = z.infer<typeof WeightBasisSchema>;

export const POROSITY_CLASSES = ["none", "dense", "medium", "sponge"] as const;
export const PorosityClassSchema = z.enum(POROSITY_CLASSES);
export type PorosityClass = z.infer<typeof PorosityClassSchema>;

export const OIL_TIERS = ["light", "normal", "heavy"] as const;
export const OilTierSchema = z.enum(OIL_TIERS);
export type OilTier = z.infer<typeof OilTierSchema>;

export const OIL_QUICK_OPTIONS = ["light", "normal", "heavy", "rinsed"] as const;
export const OilQuickOptionSchema = z.enum(OIL_QUICK_OPTIONS);
export type OilQuickOption = z.infer<typeof OilQuickOptionSchema>;

export const FOOD_SOURCES = [
  "personal",
  "team",
  "gb28050_ocr",
  "cfct6",
  "tfda",
  "usda_foundation",
  "usda_sr_legacy",
] as const;
export const FoodSourceSchema = z.enum(FOOD_SOURCES);
export type FoodSource = z.infer<typeof FoodSourceSchema>;

export const FOOD_CATEGORIES = [
  "grain",
  "noodle",
  "tuber",
  "poultry",
  "red_meat",
  "seafood",
  "egg",
  "soy_tofu",
  "dairy",
  "vegetable",
  "mushroom",
  "fruit",
  "legume",
  "nut_seed",
  "oil_fat",
  "condiment",
  "beverage",
  "snack_prepared",
] as const;
export const FoodCategorySchema = z.enum(FOOD_CATEGORIES);
export type FoodCategory = z.infer<typeof FoodCategorySchema>;

export const SEXES = ["male", "female"] as const;
export const SexSchema = z.enum(SEXES);
export type Sex = z.infer<typeof SexSchema>;

export const GOALS = ["cut", "maintain", "gain"] as const;
export const GoalSchema = z.enum(GOALS);
export type Goal = z.infer<typeof GoalSchema>;

export const BMR_FORMULAS = ["mifflin_st_jeor", "tinsley_bw", "katch_mcardle"] as const;
export const BmrFormulaSchema = z.enum(BMR_FORMULAS);
export type BmrFormula = z.infer<typeof BmrFormulaSchema>;

export const ACTIVITY_LEVELS = ["sedentary", "light", "moderate", "active", "very_active"] as const;
export const ActivityLevelSchema = z.enum(ACTIVITY_LEVELS);
export type ActivityLevel = z.infer<typeof ActivityLevelSchema>;

export const DAY_TYPES = ["training", "rest"] as const;
export const DayTypeSchema = z.enum(DAY_TYPES);
export type DayType = z.infer<typeof DayTypeSchema>;

export const DAY_STATUSES = ["complete", "rough", "skipped", "feast"] as const;
export const DayStatusSchema = z.enum(DAY_STATUSES);
export type DayStatus = z.infer<typeof DayStatusSchema>;

export const MEAL_SLOTS = ["breakfast", "lunch", "dinner", "snack"] as const;
export const MealSlotSchema = z.enum(MEAL_SLOTS);
export type MealSlot = z.infer<typeof MealSlotSchema>;

export const CONFIDENCE_LEVELS = ["high", "medium", "low"] as const;
export const ConfidenceLevelSchema = z.enum(CONFIDENCE_LEVELS);
export type ConfidenceLevel = z.infer<typeof ConfidenceLevelSchema>;

export const REMEDIATION_OPTION_CODES = ["A", "B", "C"] as const;
export const RemediationOptionCodeSchema = z.enum(REMEDIATION_OPTION_CODES);
export type RemediationOptionCode = z.infer<typeof RemediationOptionCodeSchema>;

export const REMEDIATION_OPTION_KEYS = ["flip_page", "gentle_spread", "eat_move_combo"] as const;
export const RemediationOptionKeySchema = z.enum(REMEDIATION_OPTION_KEYS);
export type RemediationOptionKey = z.infer<typeof RemediationOptionKeySchema>;

export const ASSISTANT_DECIDE_MODES = ["fridge", "menu", "compare"] as const;
export const AssistantDecideModeSchema = z.enum(ASSISTANT_DECIDE_MODES);
export type AssistantDecideMode = z.infer<typeof AssistantDecideModeSchema>;

export const WEIGHT_SOURCES = ["manual", "apple_health_shortcut", "smart_scale"] as const;
export const WeightSourceSchema = z.enum(WEIGHT_SOURCES);
export type WeightSource = z.infer<typeof WeightSourceSchema>;

export const LABEL_BASES = ["per_100g", "per_serving"] as const;
export const LabelBasisSchema = z.enum(LABEL_BASES);
export type LabelBasis = z.infer<typeof LabelBasisSchema>;

export const ENERGY_UNITS = ["kJ", "kcal", "unknown"] as const;
export const EnergyUnitSchema = z.enum(ENERGY_UNITS);
export type EnergyUnit = z.infer<typeof EnergyUnitSchema>;

export const CHAT_CARD_TYPES = ["meal_edit_preview", "weight_insight", "memory_suggestion"] as const;
export const ChatCardTypeSchema = z.enum(CHAT_CARD_TYPES);
export type ChatCardType = z.infer<typeof ChatCardTypeSchema>;

export const DateKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD");
export type DateKey = z.infer<typeof DateKeySchema>;

export const TimeHHMMSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:MM");

export const OilInputSchema = z.object({
  oilTier: z.union([OilTierSchema, z.literal("rinsed")]).default("normal"),
  rinsed: z.boolean().default(false),
});
export type OilInput = z.infer<typeof OilInputSchema>;

export function normalizeOilInput(input?: Partial<OilInput>): { oilTier: OilTier; rinsed: boolean } {
  const rawTier = input?.oilTier ?? "normal";
  if (rawTier === "rinsed") {
    return { oilTier: "normal", rinsed: true };
  }
  return { oilTier: rawTier, rinsed: Boolean(input?.rinsed) };
}

// ---------------------------------------------------------------------------
// 2. 核心营养、食物、餐次与物理校验结构
// ---------------------------------------------------------------------------

export const MacrosSchema = z.object({
  kcal: z.number().min(0),
  proteinG: z.number().min(0),
  carbsG: z.number().min(0),
  fatG: z.number().min(0),
  fiberG: z.number().min(0).optional(),
  sodiumMg: z.number().min(0).optional(),
});
export type Macros = z.infer<typeof MacrosSchema>;

export const FoodSourceTierSchema = z.union([z.literal(0), z.literal(1), z.literal(2)]);
export type FoodSourceTier = z.infer<typeof FoodSourceTierSchema>;

export const CanonicalFoodSchema = z.object({
  id: z.string().min(1),
  nameZh: z.string().min(1),
  nameEn: z.string().optional(),
  aliases: z.array(z.string()).default([]),
  category: FoodCategorySchema,
  yieldCategory: z.string().optional(),
  state: FoodStateSchema,
  weightBasis: WeightBasisSchema.default("edible"),
  ediblePct: z.number().min(1).max(100).default(100),
  porosityClass: PorosityClassSchema.default("none"),
  source: FoodSourceSchema,
  sourceTier: FoodSourceTierSchema,
  sourceRef: z.string().optional(),
  barcode: z.string().nullable().optional(),
  per100g: MacrosSchema,
  servingUnitName: z.string().nullable().optional(),
  servingGrams: z.number().positive().nullable().optional(),
});
export type CanonicalFood = z.infer<typeof CanonicalFoodSchema>;

/** `GET /api/v1/foods/search` 扁平返回项（对齐 #12） */
export const FoodSearchItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  brand: z.string().nullable().optional(),
  barcode: z.string().nullable().optional(),
  category: FoodCategorySchema,
  state: FoodStateSchema,
  ediblePct: z.number().min(1).max(100),
  porosityClass: PorosityClassSchema,
  servingSizeG: z.number().positive().nullable().optional(),
  kcalPer100g: z.number().min(0),
  proteinPer100g: z.number().min(0),
  carbsPer100g: z.number().min(0),
  fatPer100g: z.number().min(0),
  fiberPer100g: z.number().min(0).nullable().optional(),
  sodiumMgPer100g: z.number().min(0).nullable().optional(),
  source: FoodSourceSchema,
  tier: FoodSourceTierSchema,
  yieldCategory: z.string().nullable().optional(),
  yieldFactor: z.number().positive().nullable().optional(),
});
export type FoodSearchItem = z.infer<typeof FoodSearchItemSchema>;

export const PhysicalGateWarningCodeSchema = z.enum([
  "ATWATER_DEVIATION_OVER_15PCT",
  "DENSITY_OUT_OF_ENVELOPE",
  "DUAL_TRACK_DIVERGENCE_OVER_40PCT",
  "STATE_MISMATCH_NO_DIRECT_MATCH",
  "UNVERIFIED_AI_FALLBACK",
]);
export type PhysicalGateWarningCode = z.infer<typeof PhysicalGateWarningCodeSchema>;

export const PhysicalGateWarningSchema = z.object({
  code: PhysicalGateWarningCodeSchema,
  severity: z.enum(["info", "warning", "critical"]),
  message: z.string(),
  measured: z.number().optional(),
  expected: z.number().optional(),
});
export type PhysicalGateWarning = z.infer<typeof PhysicalGateWarningSchema>;

/** 百分比字段统一使用百分点尺度（如 18.5 表示 18.5%） */
export const PhysicalGateResultSchema = z.object({
  passed: z.boolean(),
  needsConfirmation: z.boolean(),
  atwaterExpectedKcal: z.number().min(0),
  atwaterDeviationPct: z.number().min(0),
  densityKcalPer100g: z.number().min(0),
  densityEnvelope: z.object({ min: z.number(), max: z.number() }).optional(),
  dualTrackDivergencePct: z.number().min(0).nullable().optional(),
  warnings: z.array(PhysicalGateWarningSchema),
});
export type PhysicalGateResult = z.infer<typeof PhysicalGateResultSchema>;

export const MealItemProvenanceSchema = z.object({
  canonicalFoodId: z.string().nullable().optional(),
  canonicalFoodName: z.string().nullable().optional(),
  source: FoodSourceSchema.nullable().optional(),
  conversionMode: z.enum(["direct", "yield_converted", "ai_fallback"]),
  inputGrams: z.number().positive(),
  weightBasis: WeightBasisSchema,
  ediblePct: z.number().min(1).max(100),
  edibleGrams: z.number().min(0),
  yieldFactor: z.number().positive(),
  yieldSource: z.string().nullable().optional(),
  rawEquivGrams: z.number().min(0),
  porosityClass: PorosityClassSchema,
  oilTier: OilTierSchema,
  rinsed: z.boolean(),
  absorbedOilG: z.number().min(0),
  oilAddedKcal: z.number().min(0),
  gateResult: PhysicalGateResultSchema,
});
export type MealItemProvenance = z.infer<typeof MealItemProvenanceSchema>;

/** 餐食条目平铺营养素字段（对齐 #12） */
export const MealItemInputSchema = z.object({
  name: z.string().min(1),
  foodId: z.string().nullable().optional(),
  foodTier: FoodSourceTierSchema.nullable().optional(),
  category: FoodCategorySchema.optional(),
  state: FoodStateSchema,
  weightBasis: WeightBasisSchema.default("edible"),
  grams: z.number().positive().max(10000),
  rawEquivGrams: z.number().min(0).optional(),
  yieldFactor: z.number().positive().default(1),
  ediblePct: z.number().min(1).max(100).default(100),
  porosityClass: PorosityClassSchema.default("none"),
  oilTier: z.union([OilTierSchema, z.literal("rinsed")]).default("normal"),
  rinsed: z.boolean().default(false),
  absorbedOilG: z.number().min(0).default(0),
  kcal: z.number().min(0),
  proteinG: z.number().min(0),
  carbsG: z.number().min(0),
  fatG: z.number().min(0),
  basePer100g: MacrosSchema.optional(),
  source: z.string().default("manual"),
  needsConfirmation: z.boolean().default(false),
  verificationNotes: z.array(z.string()).default([]),
});
export type MealItemInput = z.infer<typeof MealItemInputSchema>;

export const MealItemSchema = MealItemInputSchema.extend({
  id: z.string().min(1),
  oilTier: OilTierSchema,
  rawEquivGrams: z.number().min(0),
});
export type MealItem = z.infer<typeof MealItemSchema>;

export const MealRecordSchema = z.object({
  id: z.string().min(1),
  logDate: DateKeySchema,
  mealSlot: MealSlotSchema,
  title: z.string().min(1),
  loggedAt: z.string(),
  source: z.string().default("manual"),
  confidence: ConfidenceLevelSchema.default("high"),
  oilTier: OilTierSchema.default("normal"),
  rinsed: z.boolean().default(false),
  totalGrams: z.number().min(0),
  kcal: z.number().min(0),
  proteinG: z.number().min(0),
  carbsG: z.number().min(0),
  fatG: z.number().min(0),
  note: z.string().nullable().optional(),
  photoUrl: z.string().nullable().optional(),
  items: z.array(MealItemSchema),
});
export type MealRecord = z.infer<typeof MealRecordSchema>;

// ---------------------------------------------------------------------------
// 3. 用户档案、记忆、体重与趋势
// ---------------------------------------------------------------------------

export const UserSummarySchema = z.object({
  id: z.string().min(1),
  username: z.string().min(1),
  displayName: z.string().min(1),
  webhookToken: z.string().min(1),
  onboardingCompleted: z.boolean(),
});
export type UserSummary = z.infer<typeof UserSummarySchema>;

/** `goalRatePct` 统一百分点尺度：减脂 -25..-15，维持 0，增肌 5..15（对齐 #12） */
export const UserProfileSchema = z.object({
  userId: z.string().optional(),
  displayName: z.string().optional(),
  sex: SexSchema,
  age: z.number().int().min(14).max(100),
  heightCm: z.number().min(100).max(250),
  weightKg: z.number().min(30).max(300),
  bodyFatPct: z.number().min(3).max(65).nullable().optional(),
  activityLevel: ActivityLevelSchema.default("moderate"),
  goal: GoalSchema,
  goalRatePct: z.number().min(-25).max(15).optional(),
  bmrFormula: BmrFormulaSchema.default("mifflin_st_jeor"),
  trainingDayCarbSplit: z.boolean().default(true),
  trainingDaysPerWeek: z.number().int().min(0).max(7).default(4),
  proteinGPerKg: z.number().min(1.6).max(3.0).optional(),
  fatGPerKg: z.number().min(0.6).max(2.0).optional(),
  currentTdeeKcal: z.number().min(1000).max(6500).optional(),
  timezone: z.string().default("Asia/Shanghai"),
  onboardingCompleted: z.boolean().default(true),
});
export type UserProfile = z.infer<typeof UserProfileSchema>;

export const UserMemorySchema = z.object({
  summaryText: z.string().max(300),
  updatedAt: z.string(),
  maxLength: z.number().int().default(300),
});
export type UserMemory = z.infer<typeof UserMemorySchema>;

export const UpdateMemoryRequestSchema = z
  .object({
    summaryText: z.string().max(300).optional(),
    content: z.string().max(300).optional(),
  })
  .refine((v) => v.summaryText !== undefined || v.content !== undefined, {
    message: "summaryText is required",
  });
export type UpdateMemoryRequest = z.infer<typeof UpdateMemoryRequestSchema>;

export const WeightLogSchema = z.object({
  id: z.string().min(1),
  date: DateKeySchema,
  weightKg: z.number().min(30).max(300),
  bodyFatPct: z.number().min(3).max(65).nullable().optional(),
  source: WeightSourceSchema.default("manual"),
  loggedAt: z.string(),
  note: z.string().nullable().optional(),
});
export type WeightLog = z.infer<typeof WeightLogSchema>;

export const DailyTargetSchema = z.object({
  date: DateKeySchema.optional(),
  dayType: DayTypeSchema,
  kcal: z.number().min(0),
  proteinG: z.number().min(0),
  carbsG: z.number().min(0),
  fatG: z.number().min(0),
  baseKcal: z.number().min(0),
  remediationDeltaKcal: z.number().default(0),
  source: z.enum(["cold_start", "adaptive"]).default("cold_start"),
  bmrKcal: z.number().min(0),
  tdeeKcal: z.number().min(0),
  minKcal: z.number().min(0),
  minProteinG: z.number().min(0),
  minFatRegularG: z.number().min(0),
});
export type DailyTarget = z.infer<typeof DailyTargetSchema>;

export const WeekBudgetSummarySchema = z.object({
  startDate: DateKeySchema,
  endDate: DateKeySchema,
  targetKcal: z.number().min(0),
  consumedKcal: z.number().min(0),
  remainingKcal: z.number(),
  excessKcal: z.number().min(0),
  weeklyImpactPct: z.number().min(0),
  daysLogged: z.number().int().min(0).max(7),
  avgDailyKcal: z.number().min(0),
});
export type WeekBudgetSummary = z.infer<typeof WeekBudgetSummarySchema>;

export const TrendPointSchema = z.object({
  date: DateKeySchema,
  rawWeightKg: z.number().nullable(),
  emaWeightKg: z.number(),
  winsorized: z.boolean(),
  interpolated: z.boolean(),
  bodyFatPct: z.number().nullable().optional(),
  source: WeightSourceSchema.nullable().optional(),
});
export type TrendPoint = z.infer<typeof TrendPointSchema>;

export const TdeeSkipReasonSchema = z.enum([
  "COLD_START_LOCK",
  "INSUFFICIENT_WEIGHTS",
  "INSUFFICIENT_COMPLETE_DAYS",
  "INSUFFICIENT_WINDOW_DATA",
]);
export type TdeeSkipReason = z.infer<typeof TdeeSkipReasonSchema>;

export const TdeeCalibrationStatusSchema = z.object({
  updated: z.boolean(),
  status: z.enum(["cold_start", "locked", "active"]),
  statusNote: z.string(),
  nextAdjustLabel: z.string(),
  daysTracked: z.number().int().min(0),
  minColdStartDays: z.number().int(),
  weighInsLast7d: z.number().int().min(0),
  minWeighIns7d: z.number().int(),
  completeMealDaysLast7d: z.number().int().min(0),
  minCompleteDays7d: z.number().int(),
  excludedDaysLast14d: z.number().int().min(0),
  lowConfidenceKcalShare: z.number().min(0).max(1),
  dampingLambda: z.number(),
  dampingHalved: z.boolean(),
  dampingReasons: z.array(z.string()),
  estimatedTdeeKcal: z.number(),
  previousTdeeKcal: z.number(),
  observedTdeeKcal: z.number().nullable(),
  recommendedTdeeKcal: z.number(),
  weeklyDeltaKcal: z.number(),
  clamped: z.boolean(),
  skipReason: TdeeSkipReasonSchema.nullable(),
  skipReasons: z.array(TdeeSkipReasonSchema),
});
export type TdeeCalibrationStatus = z.infer<typeof TdeeCalibrationStatusSchema>;

// ---------------------------------------------------------------------------
// 4. 事后补救与生理安全红线结构（对齐 #12）
// ---------------------------------------------------------------------------

export const RemediationSafetyFloorsSchema = z.object({
  bmrKcal: z.number(),
  ffmKg: z.number(),
  eaFloorKcal: z.number(),
  clinicalMinKcal: z.number(),
  minKcal: z.number(),
  minProteinG: z.number(),
  minFatRegularG: z.number(),
  minFatEmergencyG: z.number(),
  maxDailyDeductionKcal: z.number(),
  safeDailyDeductionKcal: z.number(),
});
export type RemediationSafetyFloors = z.infer<typeof RemediationSafetyFloorsSchema>;

export const ExerciseOffsetSchema = z.object({
  activityKey: z.string(),
  labelZh: z.string(),
  met: z.number().positive(),
  durationMinutes: z.number().int().positive(),
  grossKcal: z.number().min(0),
  netKcal: z.number().min(0),
  compensationFactor: z.number(),
  effectiveKcal: z.number().min(0).max(300),
});
export type ExerciseOffset = z.infer<typeof ExerciseOffsetSchema>;

export const RemediationDailyAdjustmentSchema = z.object({
  date: DateKeySchema,
  deltaKcal: z.number(),
  targetKcal: z.number().min(0),
  targetProteinG: z.number().min(0),
  targetCarbsG: z.number().min(0),
  targetFatG: z.number().min(0),
  exerciseKcalNet: z.number().min(0),
  exerciseSuggestion: z.string().nullable(),
});
export type RemediationDailyAdjustment = z.infer<typeof RemediationDailyAdjustmentSchema>;

export const RemediationOptionSchema = z.object({
  code: RemediationOptionCodeSchema,
  key: RemediationOptionKeySchema,
  title: z.string(),
  description: z.string(),
  recommended: z.boolean(),
  spreadDays: z.number().int().min(0).max(4),
  dailyDeltaKcal: z.number(),
  totalDeductedKcal: z.number().min(0),
  exerciseNetKcal: z.number().min(0),
  exerciseSuggestion: z.string().nullable(),
  exerciseOffset: ExerciseOffsetSchema.nullable().optional(),
  writtenOffKcal: z.number().min(0),
  floorHit: z.boolean(),
  dailyAdjustments: z.array(RemediationDailyAdjustmentSchema),
});
export type RemediationOption = z.infer<typeof RemediationOptionSchema>;

export const ProteinRescueSuggestionSchema = z.object({
  triggered: z.boolean(),
  proteinDeficitG: z.number().min(0),
  suppressedForCalorieSafety: z.boolean(),
  suggestion: z.string(),
  suggestions: z.array(
    z.object({
      name: z.string(),
      grams: z.number().positive(),
      proteinG: z.number().min(0),
      fatG: z.number().min(0),
      kcal: z.number().min(0),
    }),
  ),
});
export type ProteinRescueSuggestion = z.infer<typeof ProteinRescueSuggestionSchema>;

export const ActiveRemediationSummarySchema = z.object({
  id: z.string().min(1),
  triggerDate: DateKeySchema,
  optionCode: RemediationOptionCodeSchema,
  optionKey: RemediationOptionKeySchema,
  title: z.string(),
  summary: z.string(),
  dailyDeltaKcal: z.number(),
  remainingDays: z.number().int().min(0),
  writtenOffKcal: z.number().min(0),
  dailyAdjustments: z.array(RemediationDailyAdjustmentSchema),
});
export type ActiveRemediationSummary = z.infer<typeof ActiveRemediationSummarySchema>;

export const RemediationPlanSchema = ActiveRemediationSummarySchema.extend({
  excessKcal: z.number().min(0),
  spreadDays: z.number().int().min(0).max(4),
  active: z.boolean(),
  createdAt: z.string(),
});
export type RemediationPlan = z.infer<typeof RemediationPlanSchema>;

// ---------------------------------------------------------------------------
// 5. GB 28050 包装标签与 AI 配额（对齐 #12）
// ---------------------------------------------------------------------------

export const Gb28050LabelInputSchema = z.object({
  name: z.string().optional(),
  brand: z.string().optional(),
  barcode: z.string().nullable().optional(),
  basis: LabelBasisSchema.default("per_100g"),
  servingSizeG: z.number().positive().nullable().optional(),
  declaredEnergy: z.number(),
  energyUnit: EnergyUnitSchema.default("unknown"),
  proteinG: z.number(),
  carbsG: z.number(),
  fatG: z.number(),
  fiberG: z.number().optional(),
  sodiumMg: z.number().optional(),
});
export type Gb28050LabelInput = z.infer<typeof Gb28050LabelInputSchema>;

export const Gb28050BlockReasonSchema = z.enum([
  "INVALID_NUMBER",
  "MISSING_SERVING_SIZE",
  "MACRO_SUM_EXCEEDS_100G",
  "ENERGY_MISMATCH_OVER_25PCT",
  "POSSIBLE_COLUMN_SHIFT",
]);
export type Gb28050BlockReason = z.infer<typeof Gb28050BlockReasonSchema>;

export const Gb28050CheckResultSchema = z.object({
  basis: LabelBasisSchema,
  servingSizeG: z.number().positive().nullable(),
  originalUnit: EnergyUnitSchema,
  detectedUnit: z.enum(["kJ", "kcal"]),
  convertedFromKj: z.boolean(),
  unitMismatchCorrected: z.boolean(),
  per100g: MacrosSchema,
  perServing: MacrosSchema.nullable(),
  atwaterCheck: z.object({
    declaredKcal: z.number(),
    calculatedKcal: z.number(),
    expectedKjPer100g: z.number(),
    deviationPct: z.number(),
    passed: z.boolean(),
  }),
  blocked: z.boolean(),
  blockReasons: z.array(Gb28050BlockReasonSchema),
  blockReason: z.string().nullable(),
  warnings: z.array(z.string()),
});
export type Gb28050CheckResult = z.infer<typeof Gb28050CheckResultSchema>;

export const AiQuotaStatusSchema = z.object({
  dailyLimit: z.number().int().min(0),
  usedToday: z.number().int().min(0),
  remaining: z.number().int().min(0),
});
export type AiQuotaStatus = z.infer<typeof AiQuotaStatusSchema>;

export const AiStatusResponseSchema = AiQuotaStatusSchema.extend({
  configured: z.boolean(),
  activeRequests: z.number().int().min(0),
  queuedRequests: z.number().int().min(0),
  maxConcurrent: z.number().int().min(1),
});
export type AiStatusResponse = z.infer<typeof AiStatusResponseSchema>;

// ---------------------------------------------------------------------------
// 6. 餐次模板与推送提醒（扁平规则对齐 #12）
// ---------------------------------------------------------------------------

export const MealTemplateItemSchema = z.object({
  foodId: z.string().nullable().optional(),
  name: z.string().min(1),
  state: FoodStateSchema,
  weightBasis: WeightBasisSchema.default("edible"),
  grams: z.number().positive(),
  oilTier: OilTierSchema.default("normal"),
  rinsed: z.boolean().default(false),
  kcal: z.number().min(0),
  proteinG: z.number().min(0),
  carbsG: z.number().min(0),
  fatG: z.number().min(0),
});
export type MealTemplateItem = z.infer<typeof MealTemplateItemSchema>;

export const MealTemplateSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  mealSlot: MealSlotSchema,
  kcal: z.number().min(0),
  proteinG: z.number().min(0),
  carbsG: z.number().min(0),
  fatG: z.number().min(0),
  items: z.array(MealTemplateItemSchema),
  useCount: z.number().int().min(0).default(0),
  createdAt: z.string(),
});
export type MealTemplate = z.infer<typeof MealTemplateSchema>;

export const ReminderRuleSchema = z.object({
  enabled: z.boolean(),
  maxPerDay: z.number().int().min(0).max(2).default(2),
  lunchTime: TimeHHMMSchema.default("12:30"),
  dinnerTime: TimeHHMMSchema.default("18:30"),
  quietStart: TimeHHMMSchema.default("22:30"),
  quietEnd: TimeHHMMSchema.default("07:30"),
  skipIfLogged: z.boolean().default(true),
  timezone: z.string().default("Asia/Shanghai"),
  sentCountToday: z.number().int().min(0).default(0),
  sentSlotsToday: z.array(MealSlotSchema).default([]),
});
export type ReminderRule = z.infer<typeof ReminderRuleSchema>;

export const RemindersResponseSchema = z.object({
  rule: ReminderRuleSchema,
  vapidPublicKey: z.string().nullable(),
  pushSubscribed: z.boolean(),
  subscriptionCount: z.number().int().min(0),
});
export type RemindersResponse = z.infer<typeof RemindersResponseSchema>;

export const UpdateRemindersRequestSchema = ReminderRuleSchema.omit({
  sentCountToday: true,
  sentSlotsToday: true,
}).partial();
export type UpdateRemindersRequest = z.infer<typeof UpdateRemindersRequestSchema>;

// ---------------------------------------------------------------------------
// 7. /api/v1 请求与响应契约（严格对齐 #12）
// ---------------------------------------------------------------------------

// Auth
export const LoginRequestSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(128),
  deviceName: z.string().max(80).optional(),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const LoginResponseSchema = z.object({
  token: z.string().min(1),
  user: UserSummarySchema,
});
export type LoginResponse = z.infer<typeof LoginResponseSchema>;

export const AuthMeResponseSchema = z.object({
  user: UserSummarySchema,
});
export type AuthMeResponse = z.infer<typeof AuthMeResponseSchema>;

// Profile
export const ProfileResponseSchema = z.object({
  profile: UserProfileSchema,
  safetyFloors: RemediationSafetyFloorsSchema,
  webhookToken: z.string(),
  webhookUrl: z.string(),
  webhookConnected: z.boolean(),
});
export type ProfileResponse = z.infer<typeof ProfileResponseSchema>;

// Today & Meals & Day Status
export const TodaySuggestionSchema = z.object({
  headline: z.string(),
  text: z.string(),
  actionLabel: z.string(),
  targetMode: AssistantDecideModeSchema,
});
export type TodaySuggestion = z.infer<typeof TodaySuggestionSchema>;

export const TodayResponseSchema = z.object({
  date: DateKeySchema,
  dayType: DayTypeSchema,
  dayStatus: DayStatusSchema,
  targets: z.object({
    kcal: z.number().min(0),
    proteinG: z.number().min(0),
    carbsG: z.number().min(0),
    fatG: z.number().min(0),
    baseKcal: z.number().min(0),
    remediationDeltaKcal: z.number(),
    source: z.enum(["cold_start", "adaptive"]),
  }),
  consumed: MacrosSchema,
  remaining: z.object({
    kcal: z.number(),
    proteinG: z.number(),
    carbsG: z.number(),
    fatG: z.number(),
  }),
  progress: z.object({
    kcalPct: z.number().min(0),
    proteinPct: z.number().min(0),
    carbsPct: z.number().min(0),
    fatPct: z.number().min(0),
  }),
  weekBudget: WeekBudgetSummarySchema,
  meals: z.array(MealRecordSchema),
  yesterdayLunch: MealRecordSchema.nullable(),
  suggestion: TodaySuggestionSchema.nullable(),
  activeRemediation: ActiveRemediationSummarySchema.nullable(),
});
export type TodayResponse = z.infer<typeof TodayResponseSchema>;

export const CreateMealRequestSchema = z.object({
  logDate: DateKeySchema.optional(),
  date: DateKeySchema.optional(),
  mealSlot: MealSlotSchema,
  title: z.string().min(1).max(120),
  photoUrl: z.string().nullable().optional(),
  oilTier: z.union([OilTierSchema, z.literal("rinsed")]).default("normal"),
  rinsed: z.boolean().default(false),
  confidence: ConfidenceLevelSchema.default("high"),
  items: z.array(MealItemInputSchema).min(1),
  note: z.string().max(300).nullable().optional(),
});
export type CreateMealRequest = z.infer<typeof CreateMealRequestSchema>;

export const UpdateMealRequestSchema = CreateMealRequestSchema.partial();
export type UpdateMealRequest = z.infer<typeof UpdateMealRequestSchema>;

export const MealMutationResponseSchema = z.object({
  meal: MealRecordSchema,
});
export type MealMutationResponse = z.infer<typeof MealMutationResponseSchema>;

export const RepeatYesterdayRequestSchema = z.object({
  date: DateKeySchema.optional(),
  mealSlot: MealSlotSchema.optional(),
});
export type RepeatYesterdayRequest = z.infer<typeof RepeatYesterdayRequestSchema>;

export const RepeatYesterdayResponseSchema = z.object({
  meals: z.array(MealRecordSchema),
  copiedCount: z.number().int().min(0),
});
export type RepeatYesterdayResponse = z.infer<typeof RepeatYesterdayResponseSchema>;

export const UpdateDayStatusRequestSchema = z.object({
  dayType: DayTypeSchema.optional(),
  dayStatus: DayStatusSchema.optional(),
  note: z.string().max(300).nullable().optional(),
});
export type UpdateDayStatusRequest = z.infer<typeof UpdateDayStatusRequestSchema>;

// Foods & Templates
export const FoodSearchQuerySchema = z.object({
  q: z.string().default(""),
  state: FoodStateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type FoodSearchQuery = z.infer<typeof FoodSearchQuerySchema>;

export const FoodSearchResponseSchema = z.object({
  foods: z.array(FoodSearchItemSchema),
});
export type FoodSearchResponse = z.infer<typeof FoodSearchResponseSchema>;

export const CreateTeamFoodRequestSchema = z.object({
  name: z.string().min(1).max(120),
  aliases: z.array(z.string()).default([]),
  brand: z.string().max(80).nullable().optional(),
  category: FoodCategorySchema,
  state: FoodStateSchema,
  ediblePct: z.number().min(1).max(100).default(100),
  porosityClass: PorosityClassSchema.default("none"),
  barcode: z.string().max(64).nullable().optional(),
  servingSizeG: z.number().positive().nullable().optional(),
  kcalPer100g: z.number().min(0),
  proteinPer100g: z.number().min(0),
  carbsPer100g: z.number().min(0),
  fatPer100g: z.number().min(0),
  fiberPer100g: z.number().min(0).nullable().optional(),
  sodiumMgPer100g: z.number().min(0).nullable().optional(),
});
export type CreateTeamFoodRequest = z.infer<typeof CreateTeamFoodRequestSchema>;

export const CreateMealTemplateRequestSchema = z.object({
  name: z.string().min(1).max(80),
  mealSlot: MealSlotSchema,
  items: z.array(MealTemplateItemSchema).min(1),
});
export type CreateMealTemplateRequest = z.infer<typeof CreateMealTemplateRequestSchema>;

export const ApplyMealTemplateRequestSchema = z.object({
  date: DateKeySchema.optional(),
  mealSlot: MealSlotSchema.optional(),
  scale: z.number().positive().max(5).default(1),
});
export type ApplyMealTemplateRequest = z.infer<typeof ApplyMealTemplateRequestSchema>;

// Trend & Weights & Webhook
export const WeightFluctuationSchema = z.object({
  date: DateKeySchema,
  deltaKg: z.number(),
  emaDeltaKg: z.number(),
  status: z.enum(["steady", "water_spike", "water_drop"]),
  likelyWaterRetention: z.boolean(),
  label: z.string(),
  explanation: z.string(),
});
export type WeightFluctuation = z.infer<typeof WeightFluctuationSchema>;

export const TrendResponseSchema = z.object({
  days: z.number().int().positive(),
  series: z.array(TrendPointSchema),
  latestWeightKg: z.number().nullable(),
  latestEmaKg: z.number().nullable(),
  weeklyDeltaKg: z.number().nullable(),
  syncedToday: z.boolean(),
  fluctuation: WeightFluctuationSchema.nullable(),
  calibration: TdeeCalibrationStatusSchema,
});
export type TrendResponse = z.infer<typeof TrendResponseSchema>;

export const CreateWeightLogRequestSchema = z.object({
  date: DateKeySchema.optional(),
  weightKg: z.number().min(30).max(300),
  bodyFatPct: z.number().min(3).max(65).nullable().optional(),
  source: WeightSourceSchema.default("manual"),
  note: z.string().max(200).nullable().optional(),
});
export type CreateWeightLogRequest = z.infer<typeof CreateWeightLogRequestSchema>;

export const WebhookWeightRequestSchema = z
  .object({
    weightKg: z.number().positive().optional(),
    weight: z.number().positive().optional(),
    bodyFatPct: z.number().min(3).max(65).nullable().optional(),
    logDate: DateKeySchema.optional(),
    date: DateKeySchema.optional(),
    unit: z.enum(["kg", "lb"]).default("kg"),
  })
  .refine((v) => v.weightKg !== undefined || v.weight !== undefined, {
    message: "Either weightKg or weight is required",
  });
export type WebhookWeightRequest = z.infer<typeof WebhookWeightRequestSchema>;

// Remediation
export const RemediationPreviewRequestSchema = z.object({
  date: DateKeySchema.optional(),
  excessKcal: z.number().min(0).optional(),
  proteinDeficitG: z.number().min(0).optional(),
  spreadDays: z.number().int().min(2).max(4).optional(),
});
export type RemediationPreviewRequest = z.infer<typeof RemediationPreviewRequestSchema>;

export const RemediationPreviewResponseSchema = z.object({
  triggerDate: DateKeySchema,
  excessKcal: z.number().min(0),
  weeklyImpactPct: z.number().min(0),
  safetyFloors: RemediationSafetyFloorsSchema,
  proteinRescue: ProteinRescueSuggestionSchema.nullable(),
  options: z.array(RemediationOptionSchema).length(3),
});
export type RemediationPreviewResponse = z.infer<typeof RemediationPreviewResponseSchema>;

export const RemediationApplyRequestSchema = z.object({
  date: DateKeySchema.optional(),
  optionCode: RemediationOptionCodeSchema,
  excessKcal: z.number().min(0).optional(),
  spreadDays: z.number().int().min(2).max(4).optional(),
});
export type RemediationApplyRequest = z.infer<typeof RemediationApplyRequestSchema>;

export const RemediationApplyResponseSchema = z.object({
  plan: RemediationPlanSchema,
});
export type RemediationApplyResponse = z.infer<typeof RemediationApplyResponseSchema>;

// Assistant (parse-meal / ocr-label / decide / chat)
export const ParseMealRequestSchema = z.object({
  description: z.string().max(1000).optional(),
  mealSlot: MealSlotSchema.optional(),
  oilTier: z.union([OilTierSchema, z.literal("rinsed")]).default("normal"),
  rinsed: z.boolean().default(false),
  date: DateKeySchema.optional(),
});
export type ParseMealRequest = z.infer<typeof ParseMealRequestSchema>;

export const ParseMealPreviewSchema = z.object({
  title: z.string(),
  mealSlot: MealSlotSchema,
  oilTier: OilTierSchema,
  rinsed: z.boolean(),
  confidence: ConfidenceLevelSchema,
  needsConfirmation: z.boolean(),
  summary: z.string(),
  totals: MacrosSchema,
  items: z.array(MealItemInputSchema),
  warnings: z.array(z.string()),
});
export type ParseMealPreview = z.infer<typeof ParseMealPreviewSchema>;

export const ParseMealResponseSchema = z.object({
  preview: ParseMealPreviewSchema,
  cached: z.boolean(),
  quota: AiQuotaStatusSchema,
});
export type ParseMealResponse = z.infer<typeof ParseMealResponseSchema>;

export const OcrLabelPreviewSchema = Gb28050CheckResultSchema.extend({
  name: z.string().nullable(),
  brand: z.string().nullable(),
  barcode: z.string().nullable(),
});
export type OcrLabelPreview = z.infer<typeof OcrLabelPreviewSchema>;

export const OcrLabelResponseSchema = z.object({
  preview: OcrLabelPreviewSchema,
  cached: z.boolean(),
  quota: AiQuotaStatusSchema,
});
export type OcrLabelResponse = z.infer<typeof OcrLabelResponseSchema>;

export const AssistantDecideRequestSchema = z.object({
  mode: AssistantDecideModeSchema,
  prompt: z.string().max(1000).optional(),
  date: DateKeySchema.optional(),
});
export type AssistantDecideRequest = z.infer<typeof AssistantDecideRequestSchema>;

export const AssistantRecommendationCardSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  subtitle: z.string(),
  kcal: z.number().min(0),
  proteinG: z.number().min(0),
  carbsG: z.number().min(0),
  fatG: z.number().min(0),
  tags: z.array(z.string()).default([]),
  items: z.array(z.string()).default([]),
  reason: z.string(),
});
export type AssistantRecommendationCard = z.infer<typeof AssistantRecommendationCardSchema>;

export const AssistantDecideResponseSchema = z.object({
  mode: AssistantDecideModeSchema,
  reply: z.string(),
  remainingBudget: z.object({
    kcal: z.number(),
    proteinG: z.number(),
    carbsG: z.number(),
    fatG: z.number(),
  }),
  recommendations: z.array(AssistantRecommendationCardSchema),
  quota: AiQuotaStatusSchema,
});
export type AssistantDecideResponse = z.infer<typeof AssistantDecideResponseSchema>;

export const AssistantChatRequestSchema = z.object({
  message: z.string().min(1).max(2000),
  date: DateKeySchema.optional(),
  mealId: z.string().optional(),
  stream: z.boolean().default(true),
});
export type AssistantChatRequest = z.infer<typeof AssistantChatRequestSchema>;

export const AssistantChatSseEventSchema = z.discriminatedUnion("event", [
  z.object({
    event: z.literal("delta"),
    data: z.object({ text: z.string() }),
  }),
  z.object({
    event: z.literal("card"),
    data: z.object({
      type: ChatCardTypeSchema,
      payload: z.record(z.string(), z.unknown()),
    }),
  }),
  z.object({
    event: z.literal("done"),
    data: z.object({
      messageId: z.string(),
      quota: AiQuotaStatusSchema,
    }),
  }),
  z.object({
    event: z.literal("error"),
    data: z.object({ error: z.string() }),
  }),
]);
export type AssistantChatSseEvent = z.infer<typeof AssistantChatSseEventSchema>;

// Push Subscriptions
export const PushSubscribeRequestSchema = z.object({
  subscription: z.object({
    endpoint: z.string().url(),
    keys: z.object({
      p256dh: z.string().min(1),
      auth: z.string().min(1),
    }),
  }),
  deviceLabel: z.string().max(80).optional(),
});
export type PushSubscribeRequest = z.infer<typeof PushSubscribeRequestSchema>;
