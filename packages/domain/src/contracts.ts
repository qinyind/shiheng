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

export const CHAT_CARD_TYPES = [
  "meal_edit_preview",
  "weight_insight",
  "memory_suggestion",
] as const;
export const ChatCardTypeSchema = z.enum(CHAT_CARD_TYPES);
export type ChatCardType = z.infer<typeof ChatCardTypeSchema>;

export function isValidDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export const DateKeySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD")
  .refine(isValidDateKey, "Invalid calendar date");
export type DateKey = z.infer<typeof DateKeySchema>;

export const TimeHHMMSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:MM");

export const IsoTimestampSchema = z
  .string()
  .trim()
  .pipe(z.iso.datetime({ offset: true }))
  .refine((value) => Number.isFinite(Date.parse(value)), "Expected valid ISO-8601 timestamp");
export type IsoTimestamp = z.infer<typeof IsoTimestampSchema>;

export function isValidIanaTimeZone(value: string): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export const IanaTimezoneSchema = z
  .string()
  .trim()
  .min(1, "Timezone is required")
  .max(64, "Timezone is too long")
  .refine(isValidIanaTimeZone, "Invalid IANA timezone");
export type IanaTimezone = z.infer<typeof IanaTimezoneSchema>;

export const PHOTO_URL_MAX_LENGTH = 2048;
export const PHOTO_DATA_URL_MAX_LENGTH = 32_768;
const PHOTO_DATA_URL_PATTERN = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

export function isValidPhotoUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (PHOTO_DATA_URL_PATTERN.test(trimmed)) {
    return trimmed.length <= PHOTO_DATA_URL_MAX_LENGTH;
  }
  if (trimmed.length > PHOTO_URL_MAX_LENGTH) return false;
  // Allow single-slash app-relative paths (reject protocol-relative // and backslashes/whitespace/control chars)
  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//") || trimmed.includes("\\")) return false;
    return !/[\u0000-\u001f\u007f\s]/.test(trimmed);
  }
  // Allow strict HTTPS URLs only (no http:, javascript:, file:, data:, etc.)
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    return Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export const PhotoUrlSchema = z
  .string()
  .trim()
  .refine(
    isValidPhotoUrl,
    "photoUrl must be an HTTPS URL, app-relative path, or bounded JPEG/PNG/WebP data URL",
  );
export type PhotoUrl = z.infer<typeof PhotoUrlSchema>;

export const MealPhotoUrlInputSchema = z.preprocess((raw) => {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string") return raw;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith("blob:")) return null;
  return trimmed;
}, PhotoUrlSchema.nullable());
export type MealPhotoUrlInput = z.infer<typeof MealPhotoUrlInputSchema>;

export const OilInputSchema = z.object({
  oilTier: z.union([OilTierSchema, z.literal("rinsed")]).default("normal"),
  rinsed: z.boolean().default(false),
});
export type OilInput = z.infer<typeof OilInputSchema>;

export { normalizeOilInput } from "./oilMatrix.ts";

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
  id: z.string().max(128).optional(),
  name: z.string().trim().min(1).max(120),
  foodId: z.string().nullable().optional(),
  foodTier: FoodSourceTierSchema.nullable().optional(),
  category: FoodCategorySchema.optional(),
  state: FoodStateSchema.default("ready_to_eat"),
  weightBasis: WeightBasisSchema.default("edible"),
  grams: z.coerce.number().finite().positive().max(10000),
  rawEquivGrams: z.coerce.number().finite().min(0).nullable().optional(),
  yieldFactor: z.coerce.number().finite().positive().nullable().optional(),
  ediblePct: z.coerce.number().finite().min(1).max(100).default(100),
  porosityClass: PorosityClassSchema.default("none"),
  oilTier: z.union([OilTierSchema, z.literal("rinsed")]).default("normal"),
  rinsed: z.boolean().default(false),
  absorbedOilG: z.coerce.number().finite().min(0).default(0),
  kcal: z.coerce.number().finite().min(0).max(20000),
  proteinG: z.coerce.number().finite().min(0).max(20000).optional(),
  carbsG: z.coerce.number().finite().min(0).max(20000).optional(),
  fatG: z.coerce.number().finite().min(0).max(20000).optional(),
  protein: z.coerce.number().finite().min(0).max(20000).optional(),
  carbs: z.coerce.number().finite().min(0).max(20000).optional(),
  fat: z.coerce.number().finite().min(0).max(20000).optional(),
  basePer100g: MacrosSchema.optional(),
  source: z.string().max(40).default("manual"),
  needsConfirmation: z.boolean().default(false),
  verificationNotes: z.array(z.string().max(200)).max(20).default([]),
});
export type MealItemInput = z.infer<typeof MealItemInputSchema>;

export const MealItemSchema = MealItemInputSchema.extend({
  id: z.string().min(1),
  oilTier: OilTierSchema,
  rawEquivGrams: z.number().min(0),
  proteinG: z.number().min(0),
  carbsG: z.number().min(0),
  fatG: z.number().min(0),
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
  timezone: IanaTimezoneSchema.default("Asia/Shanghai"),
  onboardingCompleted: z.boolean().default(true),
});
export type UserProfile = z.infer<typeof UserProfileSchema>;

export const UpdateProfileRequestSchema = z.object({
  displayName: z.string().trim().max(80).optional(),
  sex: SexSchema.optional(),
  age: z.coerce.number().int().min(14).max(95).optional(),
  heightCm: z.coerce.number().finite().min(120).max(230).optional(),
  weightKg: z.coerce.number().finite().min(30).max(250).optional(),
  currentTdeeKcal: z
    .union([z.literal(""), z.null(), z.coerce.number().finite().min(1000).max(6000)])
    .optional(),
  bodyFatPct: z
    .union([z.literal(""), z.null(), z.coerce.number().finite().min(4).max(60)])
    .optional(),
  activityLevel: ActivityLevelSchema.optional(),
  goal: z.string().min(1).max(32).optional(),
  goalRatePct: z.coerce.number().finite().min(-25).max(15).optional(),
  bmrFormula: z.string().min(1).max(32).optional(),
  trainingDayCarbSplit: z.boolean().optional(),
  trainingDaySplit: z.boolean().optional(),
  trainingDayCarbSplitEnabled: z.boolean().optional(),
  trainingDaysPerWeek: z.coerce.number().int().min(0).max(7).optional(),
  proteinGPerKg: z.coerce.number().finite().min(1.2).max(3.5).optional(),
  fatGPerKg: z.coerce.number().finite().min(0.5).max(1.8).optional(),
  timezone: IanaTimezoneSchema.optional(),
  onboardingCompleted: z.boolean().optional(),
});
export type UpdateProfileRequest = z.infer<typeof UpdateProfileRequestSchema>;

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
  visionConfigured: z.boolean().optional(),
  amapConfigured: z.boolean().optional(),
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
  timezone: IanaTimezoneSchema.default("Asia/Shanghai"),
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

export const SCHEDULE_EVENT_TYPES = ["normal", "feast", "travel"] as const;
export const ScheduleEventTypeSchema = z.enum(SCHEDULE_EVENT_TYPES);
export type ScheduleEventType = z.infer<typeof ScheduleEventTypeSchema>;

export const PreFeastBufferSchema = z.object({
  requestedBufferKcal: z.number().min(0),
  cappedBufferKcal: z.number().min(0),
  maxSafeBufferKcal: z.number().min(0),
  wasCapped: z.boolean(),
  adjustedDaytimeKcal: z.number().min(0),
  breakfastTargetKcal: z.number().min(0),
  lunchTargetKcal: z.number().min(0),
  dinnerBudgetKcal: z.number().min(0),
  proteinFloorG: z.number().min(0),
  fatFloorG: z.number().min(0),
  notice: z.string(),
  priorDayPlanDate: DateKeySchema.nullable().optional(),
  priorDayBufferKcal: z.number().min(0).optional(),
  sameDayBufferKcal: z.number().min(0).optional(),
  fatRegularFloorG: z.number().min(0).optional(),
});
export type PreFeastBuffer = z.infer<typeof PreFeastBufferSchema>;

export const YesterdayHandoffSchema = z.object({
  kind: z.enum(["incomplete_log", "excess_budget", "training_check"]),
  yesterdayDate: DateKeySchema,
  headline: z.string(),
  description: z.string(),
  consumedKcal: z.number().min(0).optional(),
  targetKcal: z.number().min(0).optional(),
  excessKcal: z.number().min(0).optional(),
  weeklyImpactPct: z.number().min(0).optional(),
  spreadDays: z.number().int().min(0).optional(),
  dailyDeltaKcal: z.number().optional(),
});
export type YesterdayHandoff = z.infer<typeof YesterdayHandoffSchema>;

export const YesterdayMealPreviewSchema = z.object({
  id: z.string(),
  mealSlot: MealSlotSchema,
  title: z.string(),
  kcal: z.number().min(0),
  proteinG: z.number().min(0),
  photoUrl: z.string().nullable().optional(),
});
export type YesterdayMealPreview = z.infer<typeof YesterdayMealPreviewSchema>;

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
    preFeastBufferKcal: z.number().min(0).optional(),
    daytimeTargetKcal: z.number().min(0).optional(),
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
  yesterdayMeals: z.array(YesterdayMealPreviewSchema).optional(),
  yesterdayLunch: MealRecordSchema.nullable(),
  suggestion: TodaySuggestionSchema.nullable(),
  activeRemediation: ActiveRemediationSummarySchema.nullable(),
  yesterdayHandoff: YesterdayHandoffSchema.nullable().optional(),
  schedule: z
    .object({
      eventType: ScheduleEventTypeSchema,
      bufferKcal: z.number().min(0),
      note: z.string().nullable(),
      preFeastBuffer: PreFeastBufferSchema.nullable(),
    })
    .optional(),
});
export type TodayResponse = z.infer<typeof TodayResponseSchema>;

export const CreateMealRequestSchema = z.object({
  logDate: DateKeySchema.optional(),
  date: DateKeySchema.optional(),
  mealSlot: MealSlotSchema.default("lunch"),
  title: z.string().max(120).optional(),
  loggedAt: IsoTimestampSchema.optional(),
  source: z.string().max(40).optional(),
  photoUrl: MealPhotoUrlInputSchema.optional(),
  oilTier: z.union([OilTierSchema, z.literal("rinsed")]).default("normal"),
  rinsed: z.boolean().default(false),
  confidence: ConfidenceLevelSchema.default("high"),
  items: z.array(MealItemInputSchema).min(1).max(30),
  note: z.string().max(300).nullable().optional(),
});
export type CreateMealRequest = z.infer<typeof CreateMealRequestSchema>;

export const UpdateMealRequestSchema = CreateMealRequestSchema.partial();
export type UpdateMealRequest = z.infer<typeof UpdateMealRequestSchema>;

export const TODAY_HANDOFF_ACTIONS = [
  "flip_page",
  "gentle_spread",
  "dismiss",
  "mark_rough",
  "confirm_trained",
  "defer_training_to_today",
] as const;
export const TodayHandoffActionSchema = z.enum(TODAY_HANDOFF_ACTIONS);
export type TodayHandoffAction = z.infer<typeof TodayHandoffActionSchema>;

export const TodayHandoffRequestSchema = z.object({
  date: DateKeySchema.optional(),
  action: TodayHandoffActionSchema,
});
export type TodayHandoffRequest = z.infer<typeof TodayHandoffRequestSchema>;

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
  q: z.string().trim().max(100).default(""),
  state: z.union([FoodStateSchema, z.literal("")]).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type FoodSearchQuery = z.infer<typeof FoodSearchQuerySchema>;

export const FoodSearchResponseSchema = z.object({
  foods: z.array(FoodSearchItemSchema),
});
export type FoodSearchResponse = z.infer<typeof FoodSearchResponseSchema>;

export const CreateTeamFoodRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    aliases: z.array(z.string().trim().max(60)).max(20).default([]),
    brand: z.string().trim().max(160).nullable().optional(),
    category: FoodCategorySchema.optional(),
    state: FoodStateSchema.default("ready_to_eat"),
    ediblePct: z.coerce.number().finite().min(1).max(100).default(100),
    porosityClass: PorosityClassSchema.default("none"),
    barcode: z.string().trim().max(64).nullable().optional(),
    servingSizeG: z
      .union([z.coerce.number().finite().positive().max(5000), z.literal("")])
      .nullable()
      .optional(),
    servingUnit: z.string().trim().max(10).nullable().optional(),
    packageNetG: z
      .union([z.coerce.number().finite().positive().max(20000), z.literal("")])
      .nullable()
      .optional(),
    servingNote: z.string().trim().max(160).nullable().optional(),
    kcalPer100g: z.coerce.number().finite().min(0).max(1000).optional(),
    kcal: z.coerce.number().finite().min(0).max(1000).optional(),
    proteinPer100g: z.coerce.number().finite().min(0).max(1000).optional(),
    proteinG: z.coerce.number().finite().min(0).max(1000).optional(),
    protein: z.coerce.number().finite().min(0).max(1000).optional(),
    carbsPer100g: z.coerce.number().finite().min(0).max(1000).optional(),
    carbsG: z.coerce.number().finite().min(0).max(1000).optional(),
    carbs: z.coerce.number().finite().min(0).max(1000).optional(),
    fatPer100g: z.coerce.number().finite().min(0).max(1000).optional(),
    fatG: z.coerce.number().finite().min(0).max(1000).optional(),
    fat: z.coerce.number().finite().min(0).max(1000).optional(),
    fiberPer100g: z.coerce.number().finite().min(0).max(1000).nullable().optional(),
    fiberG: z.coerce.number().finite().min(0).max(1000).nullable().optional(),
    sodiumMgPer100g: z.coerce.number().finite().min(0).max(100000).nullable().optional(),
    sodiumMg: z.coerce.number().finite().min(0).max(100000).nullable().optional(),
    source: z.string().trim().max(40).optional(),
    forceSave: z.boolean().optional(),
    sharedWithTeam: z.boolean().optional(),
  })
  .refine((v) => v.kcalPer100g !== undefined || v.kcal !== undefined, {
    message: "kcalPer100g is required",
    path: ["kcalPer100g"],
  });
export type CreateTeamFoodRequest = z.infer<typeof CreateTeamFoodRequestSchema>;

export const UpdateTeamFoodRequestSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  brand: z.string().trim().max(80).nullable().optional(),
  barcode: z.string().trim().max(64).nullable().optional(),
  servingSizeG: z.coerce.number().finite().positive().max(5000).optional(),
  servingUnit: z.string().trim().max(10).nullable().optional(),
  packageNetG: z
    .union([z.coerce.number().finite().positive().max(20000), z.literal("")])
    .nullable()
    .optional(),
  servingNote: z.string().trim().max(80).nullable().optional(),
  kcalPer100g: z.coerce.number().finite().min(0).max(1000).optional(),
  proteinPer100g: z.coerce.number().finite().min(0).max(1000).optional(),
  carbsPer100g: z.coerce.number().finite().min(0).max(1000).optional(),
  fatPer100g: z.coerce.number().finite().min(0).max(1000).optional(),
});
export type UpdateTeamFoodRequest = z.infer<typeof UpdateTeamFoodRequestSchema>;

export const CreateMealTemplateRequestSchema = z.object({
  name: z.string().trim().min(1).max(80),
  mealSlot: MealSlotSchema.default("lunch"),
  items: z.array(MealItemInputSchema).min(1).max(30),
});
export type CreateMealTemplateRequest = z.infer<typeof CreateMealTemplateRequestSchema>;

export const ApplyMealTemplateRequestSchema = z.object({
  date: DateKeySchema.optional(),
  mealSlot: MealSlotSchema.optional(),
  scale: z.number().positive().max(5).default(1),
});
export type ApplyMealTemplateRequest = z.infer<typeof ApplyMealTemplateRequestSchema>;

// Trend & Weights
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
  logDate: DateKeySchema.optional(),
  date: DateKeySchema.optional(),
  weightKg: z.coerce.number().finite().min(25).max(300),
  bodyFatPct: z
    .union([z.literal(""), z.null(), z.coerce.number().finite().min(3).max(70)])
    .optional(),
  source: WeightSourceSchema.default("manual"),
  note: z.string().max(200).nullable().optional(),
  measuredAt: IsoTimestampSchema.optional(),
});
export type CreateWeightLogRequest = z.infer<typeof CreateWeightLogRequestSchema>;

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

export const RemediationApplyRequestSchema = z
  .object({
    date: DateKeySchema.optional(),
    optionCode: RemediationOptionCodeSchema.optional(),
    optionKey: RemediationOptionKeySchema.optional(),
    excessKcal: z.number().min(0).optional(),
    spreadDays: z.number().int().min(2).max(4).optional(),
  })
  .refine((v) => v.optionCode !== undefined || v.optionKey !== undefined, {
    message: "optionCode or optionKey is required",
  });
export type RemediationApplyRequest = z.infer<typeof RemediationApplyRequestSchema>;

export const RemediationApplyResponseSchema = z.object({
  plan: RemediationPlanSchema,
});
export type RemediationApplyResponse = z.infer<typeof RemediationApplyResponseSchema>;

// Assistant (parse-meal / ocr-label / decide / chat)
export const OCR_RAW_TEXT_MAX_LENGTH = 4000;

export const OcrLabelRequestSchema = z.object({
  rawText: z.string().max(OCR_RAW_TEXT_MAX_LENGTH).optional(),
  text: z.string().max(OCR_RAW_TEXT_MAX_LENGTH).optional(),
  barcode: z.string().max(64).nullable().optional(),
  productName: z.string().max(100).optional(),
  name: z.string().max(100).optional(),
});
export type OcrLabelRequest = z.infer<typeof OcrLabelRequestSchema>;

export const ParseMealRequestSchema = z.object({
  description: z.string().max(2000).optional(),
  text: z.string().max(2000).optional(),
  mealSlot: MealSlotSchema.optional(),
  oilTier: z.union([OilTierSchema, z.literal("rinsed")]).default("normal"),
  rinsed: z
    .union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")])
    .default(false),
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
  mode: AssistantDecideModeSchema.default("fridge"),
  prompt: z.string().max(1000).optional(),
  text: z.string().max(1000).optional(),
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
  message: z.string().trim().min(1).max(2000),
  date: DateKeySchema.optional(),
  mealId: z.string().optional(),
  stream: z.boolean().optional(),
});
export type AssistantChatRequest = z.infer<typeof AssistantChatRequestSchema>;

export const AssistantAgentRequestSchema = z.object({
  message: z.string().max(2000).optional(),
  description: z.string().max(2000).optional(),
  text: z.string().max(2000).optional(),
  date: z.union([DateKeySchema, z.literal("")]).optional(),
  viewingDate: z
    .union([DateKeySchema, z.literal("")])
    .nullable()
    .optional(),
  mealSlot: z.union([MealSlotSchema, z.literal("")]).optional(),
  oilTier: z.union([OilTierSchema, z.literal("rinsed"), z.literal("")]).optional(),
  rinsed: z.union([z.boolean(), z.enum(["true", "false", ""])]).optional(),
  mealId: z
    .union([z.string().uuid(), z.literal("")])
    .nullable()
    .optional(),
  draftSummary: z.string().max(400).nullable().optional(),
  deepThink: z.union([z.boolean(), z.enum(["true", "false", ""])]).optional(),
  lat: z
    .union([z.coerce.number().finite().min(-90).max(90), z.literal("")])
    .nullable()
    .optional(),
  lng: z
    .union([z.coerce.number().finite().min(-180).max(180), z.literal("")])
    .nullable()
    .optional(),
  stream: z.union([z.boolean(), z.enum(["true", "false", ""])]).optional(),
});
export type AssistantAgentRequest = z.infer<typeof AssistantAgentRequestSchema>;

export const ASSISTANT_CARD_MAX_BYTES = 16_384;

export const MealEditPreviewItemSchema = z.object({
  id: z.string().max(128).optional(),
  name: z.string().trim().min(1).max(120),
  foodId: z.string().max(128).nullable().optional(),
  state: FoodStateSchema.default("ready_to_eat"),
  weightBasis: WeightBasisSchema.default("edible"),
  grams: z.number().finite().positive().max(10_000),
  kcal: z.number().finite().min(0).max(20_000),
  proteinG: z.number().finite().min(0).max(2_000).default(0),
  carbsG: z.number().finite().min(0).max(5_000).default(0),
  fatG: z.number().finite().min(0).max(2_000).default(0),
  oilTier: z.union([OilTierSchema, z.literal("rinsed")]).optional(),
  rinsed: z.boolean().optional(),
  porosityClass: PorosityClassSchema.optional(),
  ediblePct: z.number().finite().min(1).max(100).optional(),
  yieldFactor: z.number().finite().positive().max(20).optional(),
  absorbedOilG: z.number().finite().min(0).max(500).optional(),
  source: z.string().max(40).optional(),
});
export type MealEditPreviewItem = z.infer<typeof MealEditPreviewItemSchema>;

export const MealEditPreviewCardPayloadSchema = z
  .object({
    mealId: z.string().min(1).max(128).optional(),
    mode: z.string().max(40).optional(),
    title: z.string().trim().min(1).max(120).optional(),
    mealSlot: MealSlotSchema.optional(),
    oilTier: z.union([OilTierSchema, z.literal("rinsed")]).optional(),
    rinsed: z.boolean().optional(),
    note: z.string().max(300).nullable().optional(),
    items: z.array(MealEditPreviewItemSchema).min(1).max(30).optional(),
  })
  .strict()
  .refine(
    (v) =>
      v.mealId !== undefined ||
      v.title !== undefined ||
      v.mealSlot !== undefined ||
      v.oilTier !== undefined ||
      v.rinsed !== undefined ||
      v.note !== undefined ||
      v.items !== undefined,
    { message: "meal_edit_preview payload must contain at least one editable field" },
  );
export type MealEditPreviewCardPayload = z.infer<typeof MealEditPreviewCardPayloadSchema>;

export const WeightInsightCardPayloadSchema = z
  .object({
    latestWeightKg: z.number().finite().min(20).max(350).nullable().optional(),
    latestEmaKg: z.number().finite().min(20).max(350).nullable().optional(),
    deltaKg: z.number().finite().min(-50).max(50).nullable().optional(),
    likelyWaterRetention: z.boolean().optional(),
    takeaway: z.string().trim().min(1).max(500),
  })
  .strict();
export type WeightInsightCardPayload = z.infer<typeof WeightInsightCardPayloadSchema>;

export const MemorySuggestionCardPayloadSchema = z
  .object({
    proposedSummaryText: z.string().trim().min(1).max(300),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();
export type MemorySuggestionCardPayload = z.infer<typeof MemorySuggestionCardPayloadSchema>;

export const AssistantChatCardSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("meal_edit_preview"),
      payload: MealEditPreviewCardPayloadSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("weight_insight"),
      payload: WeightInsightCardPayloadSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("memory_suggestion"),
      payload: MemorySuggestionCardPayloadSchema,
    })
    .strict(),
]);
export type AssistantChatCard = z.infer<typeof AssistantChatCardSchema>;

export const AssistantChatSseEventSchema = z.discriminatedUnion("event", [
  z.object({
    event: z.literal("delta"),
    data: z.object({ text: z.string() }),
  }),
  z.object({
    event: z.literal("card"),
    data: AssistantChatCardSchema,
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

// ---------------------------------------------------------------------------
// 8. Phase 2 扩展契约：周排班/聚餐蓄水/食谱采买、高德好店飞轮、跨周洞察、语音解析
//    三端严格对齐 #45 与 #46 定稿（100% 向后兼容 Phase 1）
//    注：ScheduleEventTypeSchema 与 PreFeastBufferSchema 已在 Section 7 声明供 TodayResponse 复用
// ---------------------------------------------------------------------------

export const GROCERY_CATEGORIES = [
  "protein",
  "vegetable",
  "staple",
  "dairy_soy",
  "seasoning_nut",
] as const;
export const GroceryCategorySchema = z.enum(GROCERY_CATEGORIES);
export type GroceryCategory = z.infer<typeof GroceryCategorySchema>;

export const RECIPE_COOKING_MODES = ["self_cook", "mixed", "takeout_friendly"] as const;
export const RecipeCookingModeSchema = z.enum(RECIPE_COOKING_MODES);
export type RecipeCookingMode = z.infer<typeof RecipeCookingModeSchema>;

export const PLACE_OIL_RATINGS = ["light", "normal", "heavy"] as const;
export const PlaceOilRatingSchema = z.enum(PLACE_OIL_RATINGS);
export type PlaceOilRating = z.infer<typeof PlaceOilRatingSchema>;

export const PLACE_DISH_SOURCES = [
  "user_logged",
  "evergreen_chain",
  "ai_estimated",
  "manual",
] as const;
export const PlaceDishSourceSchema = z.enum(PLACE_DISH_SOURCES);
export type PlaceDishSource = z.infer<typeof PlaceDishSourceSchema>;

export const WEEKLY_ADHERENCE_DAY_STATUSES = [
  "green",
  "feast",
  "missed",
  "unlogged",
  "upcoming",
] as const;
export const WeeklyAdherenceDayStatusSchema = z.enum(WEEKLY_ADHERENCE_DAY_STATUSES);
export type WeeklyAdherenceDayStatus = z.infer<typeof WeeklyAdherenceDayStatusSchema>;

export const HIDDEN_PATTERN_CODES = [
  "weekend_spillover",
  "low_protein_lunch_evening_overage",
  "high_low_confidence_share",
  "fast_loss_rate",
  "weight_plateau",
] as const;
export const HiddenPatternCodeSchema = z.enum(HIDDEN_PATTERN_CODES);
export type HiddenPatternCode = z.infer<typeof HiddenPatternCodeSchema>;

export const IsoWeekdaySchema = z.number().int().min(1).max(7);
export type IsoWeekday = z.infer<typeof IsoWeekdaySchema>;

export const IsoWeekKeySchema = z
  .string()
  .regex(/^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/, "Expected YYYY-Www");
export type IsoWeekKey = z.infer<typeof IsoWeekKeySchema>;

// 8.1 周训练排班、聚餐提前蓄水与 AI 食谱/采买清单

export const WeeklyScheduleDaySchema = z.object({
  planDate: DateKeySchema,
  weekday: IsoWeekdaySchema,
  dayType: DayTypeSchema,
  eventType: ScheduleEventTypeSchema.default("normal"),
  bufferKcal: z.number().min(0).max(2000).default(0),
  requestedBufferKcal: z.number().min(0).max(2000).default(0),
  cappedBufferKcal: z.number().min(0).default(0),
  note: z.string().max(300).nullable().default(null),
  baseTargetKcal: z.number().min(0),
  effectiveTargetKcal: z.number().min(0),
  targetProteinG: z.number().min(0),
  targetCarbsG: z.number().min(0),
  targetFatG: z.number().min(0),
  preFeastBuffer: PreFeastBufferSchema.nullable().default(null),
  updatedAt: z.string().nullable().optional(),
});
export type WeeklyScheduleDay = z.infer<typeof WeeklyScheduleDaySchema>;

export const GroceryItemSchema = z.object({
  id: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(120),
  category: GroceryCategorySchema,
  categoryLabel: z.string().trim().min(1).max(60),
  edibleGrams: z.number().finite().min(0).max(100_000),
  ediblePct: z.number().finite().min(1).max(100).default(100),
  purchaseGrams: z.number().finite().min(0).max(100_000),
  checked: z.boolean().default(false),
  usedInDays: z.array(DateKeySchema).max(7).default([]),
});
export type GroceryItem = z.infer<typeof GroceryItemSchema>;

export const MealPlanPreferencesSchema = z.object({
  daysCount: z.number().int().min(1).max(7).default(7),
  budgetCny: z.number().finite().positive().max(100_000).nullable().default(null),
  cookingMode: RecipeCookingModeSchema.default("self_cook"),
  dislikes: z.array(z.string().trim().max(40)).max(12).default([]),
  includeStaples: z.boolean().default(true),
});
export type MealPlanPreferences = z.infer<typeof MealPlanPreferencesSchema>;

export const RecipeIngredientSchema = z.object({
  name: z.string().trim().min(1).max(100),
  category: GroceryCategorySchema,
  edibleGrams: z.number().finite().positive().max(50_000),
  ediblePct: z.number().finite().min(1).max(100).optional(),
  state: FoodStateSchema.optional(),
  yieldCategory: z.string().max(60).nullable().optional(),
  yieldFactor: z.number().finite().positive().max(20).optional(),
});
export type RecipeIngredient = z.infer<typeof RecipeIngredientSchema>;

export const RecipeMealSchema = z.object({
  mealSlot: MealSlotSchema,
  title: z.string().trim().min(1).max(120),
  kcal: z.number().finite().min(0).max(20_000),
  proteinG: z.number().finite().min(0).max(2_000),
  carbsG: z.number().finite().min(0).max(2_000),
  fatG: z.number().finite().min(0).max(2_000),
  prepMinutes: z.number().int().min(0).max(1440).nullable().optional(),
  cookingNote: z.string().max(240).nullable().optional(),
  ingredients: z.array(RecipeIngredientSchema).max(30).default([]),
});
export type RecipeMeal = z.infer<typeof RecipeMealSchema>;

export const RecipeDaySchema = z.object({
  planDate: DateKeySchema,
  weekday: IsoWeekdaySchema,
  dayType: DayTypeSchema,
  eventType: ScheduleEventTypeSchema.default("normal"),
  targetKcal: z.number().finite().min(0).max(20_000),
  totalKcal: z.number().finite().min(0).max(20_000),
  totalProteinG: z.number().finite().min(0).max(2_000),
  totalCarbsG: z.number().finite().min(0).max(2_000),
  totalFatG: z.number().finite().min(0).max(2_000),
  meals: z.array(RecipeMealSchema).max(8),
});
export type RecipeDay = z.infer<typeof RecipeDaySchema>;

export const RecipePlanPreviewSchema = z.object({
  weekStartDate: DateKeySchema,
  title: z.string().trim().min(1).max(120),
  preferences: MealPlanPreferencesSchema,
  days: z.array(RecipeDaySchema).max(7),
  groceryList: z.array(GroceryItemSchema).max(200),
  summary: z.string().max(500).nullable().default(null),
});
export type RecipePlanPreview = z.infer<typeof RecipePlanPreviewSchema>;

export const RecipePlanSchema = RecipePlanPreviewSchema.extend({
  id: z.string().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type RecipePlan = z.infer<typeof RecipePlanSchema>;

export const WeeklyPlanResponseSchema = z.object({
  weekStartDate: DateKeySchema,
  weekEndDate: DateKeySchema,
  days: z.array(WeeklyScheduleDaySchema).length(7),
  safetyFloors: RemediationSafetyFloorsSchema,
  mealPlan: RecipePlanSchema.nullable(),
});
export type WeeklyPlanResponse = z.infer<typeof WeeklyPlanResponseSchema>;

export const UpdateScheduleDayRequestSchema = z
  .object({
    planDate: DateKeySchema.optional(),
    date: DateKeySchema.optional(),
    dayType: DayTypeSchema.optional(),
    eventType: ScheduleEventTypeSchema.optional(),
    bufferKcal: z.number().min(0).max(2000).optional(),
    note: z.string().max(300).nullable().optional(),
  })
  .refine((v) => v.planDate !== undefined || v.date !== undefined, {
    message: "Either planDate or date is required",
  });
export type UpdateScheduleDayRequest = z.infer<typeof UpdateScheduleDayRequestSchema>;

export const BatchUpdateScheduleRequestSchema = z.object({
  startDate: DateKeySchema.optional(),
  days: z.array(UpdateScheduleDayRequestSchema).min(1).max(7),
});
export type BatchUpdateScheduleRequest = z.infer<typeof BatchUpdateScheduleRequestSchema>;

export const GenerateRecipesRequestSchema = z.object({
  startDate: DateKeySchema.optional(),
  daysCount: z.coerce.number().int().min(1).max(7).default(7),
  budgetCny: z.coerce.number().finite().positive().max(100_000).nullable().optional(),
  cookingMode: RecipeCookingModeSchema.default("mixed"),
  dislikes: z.array(z.string().trim().max(40)).max(12).default([]),
  includeStaples: z.boolean().default(true),
});
export type GenerateRecipesRequest = z.infer<typeof GenerateRecipesRequestSchema>;

export const GenerateRecipesResponseSchema = z.object({
  preview: RecipePlanPreviewSchema,
  quota: AiQuotaStatusSchema,
});
export type GenerateRecipesResponse = z.infer<typeof GenerateRecipesResponseSchema>;

export const SaveRecipeIngredientInputSchema = z.object({
  name: z.string().trim().min(1).max(100),
  category: GroceryCategorySchema.optional(),
  edibleGrams: z.coerce.number().finite().min(0).max(50_000).optional(),
  grams: z.coerce.number().finite().min(0).max(50_000).optional(),
  ediblePct: z.coerce.number().finite().min(1).max(100).optional(),
  state: FoodStateSchema.optional(),
  yieldCategory: z.string().max(60).nullable().optional(),
  yieldFactor: z.coerce.number().finite().positive().max(20).optional(),
});

export const SaveRecipeMealInputSchema = z.object({
  mealSlot: MealSlotSchema.default("lunch"),
  title: z.string().trim().min(1).max(120),
  kcal: z.coerce.number().finite().min(0).max(20_000).default(0),
  proteinG: z.coerce.number().finite().min(0).max(2_000).default(0),
  carbsG: z.coerce.number().finite().min(0).max(2_000).default(0),
  fatG: z.coerce.number().finite().min(0).max(2_000).default(0),
  prepMinutes: z.coerce.number().int().min(0).max(1440).nullable().optional(),
  cookingNote: z.string().max(240).nullable().optional(),
  ingredients: z.array(SaveRecipeIngredientInputSchema).max(30).default([]),
});

export const SaveRecipeDayInputSchema = z.object({
  planDate: DateKeySchema.optional(),
  date: DateKeySchema.optional(),
  weekday: IsoWeekdaySchema.optional(),
  dayType: DayTypeSchema.optional(),
  eventType: ScheduleEventTypeSchema.optional(),
  targetKcal: z.coerce.number().finite().min(0).max(20_000).optional(),
  totalKcal: z.coerce.number().finite().min(0).max(20_000).optional(),
  totalProteinG: z.coerce.number().finite().min(0).max(2_000).optional(),
  totalCarbsG: z.coerce.number().finite().min(0).max(2_000).optional(),
  totalFatG: z.coerce.number().finite().min(0).max(2_000).optional(),
  meals: z.array(SaveRecipeMealInputSchema).max(8).default([]),
});

export const SaveGroceryItemInputSchema = z.object({
  id: z.string().trim().min(1).max(120).optional(),
  name: z.string().trim().min(1).max(120),
  category: GroceryCategorySchema.optional(),
  categoryLabel: z.string().trim().max(60).optional(),
  edibleGrams: z.coerce.number().finite().min(0).max(100_000).optional(),
  ediblePct: z.coerce.number().finite().min(1).max(100).optional(),
  purchaseGrams: z.coerce.number().finite().min(0).max(100_000).optional(),
  checked: z.boolean().optional(),
  usedInDays: z.array(DateKeySchema).max(7).optional(),
});

export const SaveRecipePlanRequestSchema = z.object({
  weekStartDate: DateKeySchema,
  title: z.string().trim().min(1).max(120),
  preferences: MealPlanPreferencesSchema.partial().optional(),
  days: z.array(SaveRecipeDayInputSchema).min(1).max(7),
  groceryList: z.array(SaveGroceryItemInputSchema).max(200).optional(),
  summary: z.string().max(500).nullable().optional(),
});
export type SaveRecipePlanRequest = z.infer<typeof SaveRecipePlanRequestSchema>;

export const UpdateGroceryChecklistRequestSchema = z
  .object({
    itemId: z.string().trim().min(1).max(120).optional(),
    checked: z.boolean().optional(),
    items: z
      .array(
        z.object({
          id: z.string().trim().min(1).max(120),
          checked: z.boolean(),
        }),
      )
      .min(1)
      .max(200)
      .optional(),
  })
  .refine(
    (v) =>
      (v.itemId !== undefined && v.checked !== undefined) ||
      (v.items !== undefined && v.items.length > 0),
    {
      message: "Provide { itemId, checked } or non-empty items array",
    },
  );
export type UpdateGroceryChecklistRequest = z.infer<typeof UpdateGroceryChecklistRequestSchema>;

export const PlanCommandRequestSchema = z.object({
  command: z.string().min(1).max(500),
  startDate: DateKeySchema.optional(),
});
export type PlanCommandRequest = z.infer<typeof PlanCommandRequestSchema>;

export const PlanCommandDaySnapshotSchema = z.object({
  dayType: DayTypeSchema,
  eventType: ScheduleEventTypeSchema,
  bufferKcal: z.number().min(0),
  note: z.string().nullable(),
});
export type PlanCommandDaySnapshot = z.infer<typeof PlanCommandDaySnapshotSchema>;

export const PlanCommandChangeSchema = z.object({
  planDate: DateKeySchema,
  weekday: IsoWeekdaySchema,
  before: PlanCommandDaySnapshotSchema,
  after: PlanCommandDaySnapshotSchema,
  preFeastBuffer: PreFeastBufferSchema.nullable().default(null),
  safetyNotice: z.string().nullable().default(null),
});
export type PlanCommandChange = z.infer<typeof PlanCommandChangeSchema>;

export const PlanCommandPreviewSchema = z.object({
  weekStartDate: DateKeySchema,
  summary: z.string(),
  changes: z.array(PlanCommandChangeSchema),
  warnings: z.array(z.string()).default([]),
});
export type PlanCommandPreview = z.infer<typeof PlanCommandPreviewSchema>;

export const PlanCommandResponseSchema = z.object({
  preview: PlanCommandPreviewSchema,
  quota: AiQuotaStatusSchema,
});
export type PlanCommandResponse = z.infer<typeof PlanCommandResponseSchema>;

// 8.2 高德外食地理数学、连锁长青单品库与好店沉淀飞轮

export const ChainItemSchema = z.object({
  id: z.string().min(1),
  brand: z.string().min(1),
  name: z.string().min(1),
  category: z.string().min(1),
  grams: z.number().positive(),
  kcal: z.number().min(0),
  proteinG: z.number().min(0),
  carbsG: z.number().min(0),
  fatG: z.number().min(0),
  tip: z.string(),
});
export type ChainItem = z.infer<typeof ChainItemSchema>;

export const PlaceDishSchema = z.object({
  id: z.string().min(1),
  placeId: z.string().min(1),
  poiId: z.string().min(1),
  name: z.string().min(1),
  grams: z.number().positive(),
  kcal: z.number().min(0),
  proteinG: z.number().min(0),
  carbsG: z.number().min(0),
  fatG: z.number().min(0),
  oilNote: z.string().nullable().default(null),
  source: PlaceDishSourceSchema.default("user_logged"),
  createdAt: z.string(),
});
export type PlaceDish = z.infer<typeof PlaceDishSchema>;

export const PlaceAiSuggestionSchema = z.object({
  summary: z.string(),
  recommendedDishes: z.array(z.string()).default([]),
  avoidTips: z.array(z.string()).default([]),
  source: z.enum(["ai", "rule_fallback", "chain_db"]),
});
export type PlaceAiSuggestion = z.infer<typeof PlaceAiSuggestionSchema>;

export const SavedPlaceSchema = z.object({
  id: z.string().min(1),
  poiId: z.string().min(1),
  name: z.string().min(1),
  category: z.string().default("餐饮"),
  address: z.string().default(""),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  distanceM: z.number().min(0).nullable().optional(),
  avgCostCny: z.number().min(0).nullable().default(null),
  businessHours: z.string().nullable().default(null),
  fitnessScore: z.number().min(0).max(100).default(70),
  oilRating: PlaceOilRatingSchema.nullable().default(null),
  visitCount: z.number().int().min(0).default(1),
  note: z.string().max(300).nullable().default(null),
  lastVisitedAt: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
  dishes: z.array(PlaceDishSchema).default([]),
});
export type SavedPlace = z.infer<typeof SavedPlaceSchema>;

export const NearbyPlaceSchema = z.object({
  poiId: z.string().min(1),
  placeId: z.string().nullable().default(null),
  name: z.string().min(1),
  category: z.string().default("餐饮"),
  address: z.string().default(""),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  distanceM: z.number().min(0),
  avgCostCny: z.number().min(0).nullable().default(null),
  businessHours: z.string().nullable().default(null),
  visited: z.boolean(),
  visitCount: z.number().int().min(0).default(0),
  lastVisitedAt: z.string().nullable().default(null),
  fitnessScore: z.number().min(0).max(100),
  fitScore: z.number().min(0).max(100),
  oilRating: PlaceOilRatingSchema.nullable().default(null),
  note: z.string().max(300).nullable().default(null),
  dishes: z.array(PlaceDishSchema).default([]),
  chainMatches: z.array(ChainItemSchema).default([]),
  aiSuggestion: PlaceAiSuggestionSchema.nullable().default(null),
});
export type NearbyPlace = z.infer<typeof NearbyPlaceSchema>;

export const NearbyPlacesRequestSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  radiusM: z.number().int().min(300).max(3000).default(1500),
  types: z.string().max(40).default("050000"),
  budgetCny: z.number().positive().nullable().optional(),
  date: DateKeySchema.optional(),
  mealSlot: MealSlotSchema.optional(),
});
export type NearbyPlacesRequest = z.infer<typeof NearbyPlacesRequestSchema>;

export const NearbyPlacesResponseSchema = z.object({
  amapConfigured: z.boolean(),
  cacheHit: z.boolean(),
  coordSystem: z.enum(["gcj02", "wgs84"]),
  remainingBudget: z.object({
    kcal: z.number(),
    proteinG: z.number(),
    carbsG: z.number(),
    fatG: z.number(),
  }),
  savedPlaces: z.array(NearbyPlaceSchema),
  discoveredPlaces: z.array(NearbyPlaceSchema),
  places: z.array(NearbyPlaceSchema),
  notice: z.string().nullable().default(null),
});
export type NearbyPlacesResponse = z.infer<typeof NearbyPlacesResponseSchema>;

export const UpsertSavedPlaceRequestSchema = z.object({
  poiId: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(120),
  category: z.string().trim().max(100).default(""),
  address: z.string().trim().max(200).default(""),
  lat: z.coerce.number().finite().min(-90).max(90),
  lng: z.coerce.number().finite().min(-180).max(180),
  avgCostCny: z.coerce.number().finite().min(0).max(100_000).nullable().optional(),
  businessHours: z.string().trim().max(120).nullable().optional(),
  fitnessScore: z.coerce.number().finite().min(0).max(100).optional(),
  oilRating: PlaceOilRatingSchema.nullable().optional(),
  note: z.string().trim().max(240).nullable().optional(),
});
export type UpsertSavedPlaceRequest = z.infer<typeof UpsertSavedPlaceRequestSchema>;

export const EmbeddedSavedPlaceInputSchema = UpsertSavedPlaceRequestSchema.omit({
  poiId: true,
  lat: true,
  lng: true,
}).extend({
  lat: z
    .union([z.coerce.number().finite().min(-90).max(90), z.literal("")])
    .nullable()
    .optional(),
  lng: z
    .union([z.coerce.number().finite().min(-180).max(180), z.literal("")])
    .nullable()
    .optional(),
});

export const CreatePlaceDishRequestSchema = z.object({
  name: z.string().trim().min(1).max(100),
  grams: z.coerce.number().finite().positive().max(5000).default(100),
  kcal: z.coerce.number().finite().min(0).max(10_000),
  proteinG: z.coerce.number().finite().min(0).max(10_000).optional(),
  protein: z.coerce.number().finite().min(0).max(10_000).optional(),
  carbsG: z.coerce.number().finite().min(0).max(10_000).optional(),
  carbs: z.coerce.number().finite().min(0).max(10_000).optional(),
  fatG: z.coerce.number().finite().min(0).max(10_000).optional(),
  fat: z.coerce.number().finite().min(0).max(10_000).optional(),
  oilNote: z.string().trim().max(120).nullable().optional(),
  source: PlaceDishSourceSchema.default("user_logged"),
  place: EmbeddedSavedPlaceInputSchema.optional(),
});
export type CreatePlaceDishRequest = z.infer<typeof CreatePlaceDishRequestSchema>;

export const LogPlaceDishRequestSchema = z.object({
  logDate: DateKeySchema.optional(),
  date: DateKeySchema.optional(),
  mealSlot: MealSlotSchema.default("lunch"),
  scale: z.number().positive().max(5).default(1),
  oilTier: z.union([OilTierSchema, z.literal("rinsed")]).default("normal"),
  rinsed: z.boolean().default(false),
  note: z.string().max(300).nullable().optional(),
});
export type LogPlaceDishRequest = z.infer<typeof LogPlaceDishRequestSchema>;

// 8.3 跨周隐形漏洞归因与低压力周弹性达标

export const WeeklyAdherenceDaySchema = z.object({
  date: DateKeySchema,
  weekday: IsoWeekdaySchema,
  status: WeeklyAdherenceDayStatusSchema,
  consumedKcal: z.number().min(0),
  targetKcal: z.number().min(0),
  proteinG: z.number().min(0),
  targetProteinG: z.number().min(0),
});
export type WeeklyAdherenceDay = z.infer<typeof WeeklyAdherenceDaySchema>;

export const WeeklyAdherenceSchema = z.object({
  targetDays: z.number().int().min(1).max(7).default(5),
  totalDays: z.literal(7).default(7),
  greenDays: z.number().int().min(0).max(7),
  feastDays: z.number().int().min(0).max(7),
  loggedDays: z.number().int().min(0).max(7),
  achieved: z.boolean(),
  headline: z.string(),
  days: z.array(WeeklyAdherenceDaySchema).length(7),
});
export type WeeklyAdherence = z.infer<typeof WeeklyAdherenceSchema>;

export const HiddenPatternSchema = z.object({
  code: HiddenPatternCodeSchema,
  severity: z.enum(["info", "warning"]),
  title: z.string().min(1),
  detail: z.string().min(1),
  suggestion: z.string().min(1),
  metrics: z.record(z.string(), z.number()),
});
export type HiddenPattern = z.infer<typeof HiddenPatternSchema>;

export const PatternAnalysisSchema = z.object({
  status: z.enum(["ready", "insufficient_data"]),
  daysTracked: z.number().int().min(0),
  minRequiredDays: z.number().int().min(1).default(14),
  daysRemaining: z.number().int().min(0),
  patterns: z.array(HiddenPatternSchema),
});
export type PatternAnalysis = z.infer<typeof PatternAnalysisSchema>;

export const WeeklyInsightsResponseSchema = z.object({
  weekKey: IsoWeekKeySchema,
  weekStartDate: DateKeySchema,
  weekEndDate: DateKeySchema,
  dismissed: z.boolean().default(false),
  adherence: WeeklyAdherenceSchema,
  patternAnalysis: PatternAnalysisSchema,
  summaryLines: z.array(z.string()),
});
export type WeeklyInsightsResponse = z.infer<typeof WeeklyInsightsResponseSchema>;

export const DismissInsightRequestSchema = z.object({
  weekKey: IsoWeekKeySchema.optional(),
  date: DateKeySchema.optional(),
});
export type DismissInsightRequest = z.infer<typeof DismissInsightRequestSchema>;

// 8.4 按住说话语音解析契约

export const AudioParseResponseSchema = z.object({
  transcript: z.string().min(1),
  durationSec: z.number().min(0).max(30).nullable(),
  preview: ParseMealPreviewSchema,
  quota: AiQuotaStatusSchema,
});
export type AudioParseResponse = z.infer<typeof AudioParseResponseSchema>;

export const AudioParseFallbackResponseSchema = z.object({
  error: z.string().min(1),
  fallback: z.literal("dictation"),
});
export type AudioParseFallbackResponse = z.infer<typeof AudioParseFallbackResponseSchema>;

// ---------------------------------------------------------------------------
// 9. 向后兼容枚举适配器（统一 FoodSource / DailyTarget.source / TdeeCalibrationStatus）
// ---------------------------------------------------------------------------

export const DAILY_TARGET_SOURCES = ["cold_start", "adaptive"] as const;
export type DailyTargetSource = (typeof DAILY_TARGET_SOURCES)[number];
export type LegacyDailyTargetSource = DailyTargetSource | "calibrated";

export const TDEE_CALIBRATION_STATUS_VALUES = ["cold_start", "locked", "active"] as const;
export type CanonicalTdeeCalibrationStatus = (typeof TDEE_CALIBRATION_STATUS_VALUES)[number];
export type LegacyTdeeCalibrationStatus =
  | CanonicalTdeeCalibrationStatus
  | "cold_start_locked"
  | "insufficient_data"
  | "early_check"
  | "calibrated";

/**
 * 将历史 PostgreSQL / 服务端食物来源标签映射为权威 FoodSource 枚举：
 * - "cfct" -> "cfct6"
 * - "user_custom" / "扫码食物库" -> "personal"
 * - 其余已对齐枚举原样返回；无法识别时返回 null
 */
export function normalizeFoodSource(source?: string | null): FoodSource | null {
  if (!source) return null;
  const trimmed = String(source).trim();
  const lower = trimmed.toLowerCase();
  if (lower === "cfct" || lower === "cfct6") return "cfct6";
  if (lower === "user_custom" || trimmed === "扫码食物库") return "personal";
  if ((FOOD_SOURCES as readonly string[]).includes(lower)) {
    return lower as FoodSource;
  }
  return null;
}

/**
 * 将 DailyTarget.source 历史值（"calibrated"）归一为权威值（"adaptive"）
 */
export function normalizeTargetSource(source?: string | null): DailyTargetSource {
  const lower = String(source ?? "")
    .trim()
    .toLowerCase();
  if (lower === "adaptive" || lower === "calibrated") return "adaptive";
  return "cold_start";
}

/**
 * 将 TDEE 校准状态历史值归一为权威三态（cold_start / locked / active）
 */
export function normalizeTdeeCalibrationStatus(
  status?: string | null,
): CanonicalTdeeCalibrationStatus {
  const lower = String(status ?? "")
    .trim()
    .toLowerCase();
  switch (lower) {
    case "cold_start":
    case "cold_start_locked":
      return "cold_start";
    case "locked":
    case "insufficient_data":
      return "locked";
    case "active":
    case "calibrated":
    case "early_check":
      return "active";
    default:
      return "locked";
  }
}
