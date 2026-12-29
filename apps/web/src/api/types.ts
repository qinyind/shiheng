import type { FoodState, OilTier, PorosityClass } from "../lib/nutritionCalc";

export type DayType = "training" | "rest";
export type DayStatus = "complete" | "rough" | "skipped" | "feast";
export type MealSlot = "breakfast" | "lunch" | "dinner" | "snack";
export type WeightBasis = "edible" | "as_purchased";
export type DecideMode = "fridge" | "nearby" | "menu" | "compare";
export type ScheduleEventType = "normal" | "feast" | "travel";
export type CookingMode = "self_cook" | "mixed" | "takeout_friendly";
export type GroceryCategory =
  | "protein"
  | "vegetable"
  | "staple"
  | "dairy_soy"
  | "seasoning_nut";
export type RemediationOptionCode = "A" | "B" | "C";
export type RemediationOptionKey = "flip_page" | "gentle_spread" | "eat_move_combo";
export type GoalType = "cut" | "maintain" | "gain";
export type BmrFormula = "mifflin_st_jeor" | "tinsley_bw" | "katch_mcardle";

export interface MacroTotals {
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG?: number;
  sodiumMg?: number;
}

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  webhookToken: string;
  onboardingCompleted: boolean;
}

export interface LoginResponse {
  token: string;
  user: AuthUser;
}

export interface MealItemRecord {
  id: string;
  name: string;
  foodId?: string | null;
  foodTier?: 0 | 1 | 2;
  grams: number;
  state: FoodState;
  weightBasis: WeightBasis;
  ediblePct: number;
  yieldFactor?: number;
  porosityClass?: PorosityClass;
  oilTier?: OilTier;
  rinsed?: boolean;
  rawEquivGrams?: number;
  absorbedOilG?: number;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  basePer100g?: MacroTotals;
  source?: string;
  needsConfirmation?: boolean;
  verificationNotes?: string[];
}

export interface MealRecord {
  id: string;
  logDate: string;
  mealSlot: MealSlot;
  title: string;
  loggedAt: string;
  source?: string;
  confidence?: "high" | "medium" | "low";
  oilTier: OilTier;
  rinsed: boolean;
  totalGrams?: number;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  note?: string | null;
  photoUrl?: string | null;
  items: MealItemRecord[];
}

export interface WeekBudgetSummary {
  startDate: string;
  endDate: string;
  targetKcal: number;
  consumedKcal: number;
  remainingKcal: number;
  excessKcal: number;
  weeklyImpactPct: number;
  daysLogged: number;
  avgDailyKcal: number;
}

export interface ActiveRemediation {
  id: string;
  triggerDate: string;
  optionCode: RemediationOptionCode;
  optionKey: RemediationOptionKey;
  title: string;
  summary?: string;
  dailyDeltaKcal: number;
  remainingDays: number;
  writtenOffKcal?: number;
}

export interface TodaySuggestion {
  headline: string;
  text: string;
  actionLabel?: string;
  targetMode: DecideMode;
}

export type TodayHandoffAction =
  | "dismiss"
  | "mark_rough"
  | "flip_page"
  | "gentle_spread"
  | "confirm_trained"
  | "defer_training_to_today";

export interface YesterdayHandoff {
  kind: "incomplete_log" | "excess_budget" | "training_check";
  yesterdayDate: string;
  headline: string;
  description: string;
  consumedKcal?: number;
  targetKcal?: number;
  excessKcal?: number;
  weeklyImpactPct?: number;
  spreadDays?: number;
  dailyDeltaKcal?: number;
}

export interface YesterdayMealPreview {
  id: string;
  mealSlot: MealSlot;
  title: string;
  kcal: number;
  proteinG: number;
  photoUrl?: string | null;
}

export interface TodayResponse {
  date: string;
  dayType: DayType;
  dayStatus: DayStatus;
  targets: MacroTotals & {
    baseKcal?: number;
    remediationDeltaKcal?: number;
    preFeastBufferKcal?: number;
    daytimeTargetKcal?: number;
    source?: string;
  };
  schedule?: {
    eventType: ScheduleEventType;
    bufferKcal: number;
    note?: string | null;
    preFeastBuffer?: PreFeastBufferPlan | null;
  } | null;
  consumed: MacroTotals;
  remaining: MacroTotals;
  progress: {
    kcalPct: number;
    proteinPct: number;
    carbsPct: number;
    fatPct: number;
  };
  weekBudget: WeekBudgetSummary;
  meals: MealRecord[];
  yesterdayMeals?: YesterdayMealPreview[];
  yesterdayLunch?: {
    id?: string;
    mealSlot?: MealSlot;
    title: string;
    kcal: number;
    proteinG: number;
    photoUrl?: string | null;
  } | null;
  suggestion: TodaySuggestion | null;
  activeRemediation: ActiveRemediation | null;
  yesterdayHandoff?: YesterdayHandoff | null;
}

export interface FoodSearchItem {
  id: string;
  name: string;
  aliases?: string[];
  brand?: string | null;
  barcode?: string | null;
  category?: string;
  tier: 0 | 1 | 2;
  source: string;
  state: FoodState;
  weightBasis?: WeightBasis;
  ediblePct: number;
  porosityClass: PorosityClass;
  servingSizeG?: number;
  servingUnit?: string;
  packageNetG?: number | null;
  servingNote?: string | null;
  yieldCategory?: string;
  yieldFactor: number;
  kcalPer100g: number;
  proteinPer100g: number;
  carbsPer100g: number;
  fatPer100g: number;
  fiberPer100g?: number;
  sodiumMgPer100g?: number;
}

export interface MealTemplate {
  id: string;
  name: string;
  mealSlot: MealSlot;
  oilTier: OilTier;
  rinsed: boolean;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  items: MealItemRecord[];
}

export interface TrendPoint {
  date: string;
  rawWeightKg: number | null;
  emaWeightKg: number | null;
  winsorized?: boolean;
  interpolated?: boolean;
  bodyFatPct?: number | null;
  source?: string | null;
}

export interface TrendResponse {
  days: number;
  series: TrendPoint[];
  latestWeightKg: number | null;
  latestEmaKg: number | null;
  weeklyDeltaKg: number | null;
  syncedToday: boolean;
  fluctuation: {
    date: string;
    deltaKg: number;
    emaDeltaKg?: number;
    status?: string;
    likelyWaterRetention?: boolean;
    label: string;
    explanation: string;
  } | null;
  calibration: {
    status:
      | "active"
      | "cold_start"
      | "cold_start_locked"
      | "early_check"
      | "calibrated"
      | "insufficient_data"
      | "damped";
    statusNote: string;
    nextAdjustLabel: string;
    daysTracked?: number;
    minColdStartDays?: number;
    weighInsLast7d?: number;
    minWeighIns7d?: number;
    completeMealDaysLast7d?: number;
    minCompleteDays7d?: number;
    excludedDaysLast14d?: number;
    lowConfidenceKcalShare?: number;
    dampingLambda?: number;
    estimatedTdeeKcal: number | null;
    previousTdeeKcal?: number | null;
    observedTdeeKcal?: number | null;
    recommendedTdeeKcal?: number | null;
    weeklyDeltaKcal?: number | null;
    clamped?: boolean;
    skipReason?: string | null;
    canApplyCalibration?: boolean;
    tdeeSource?: "calibrated" | "cold_start";
  };
}

export interface UserMemory {
  summaryText: string;
  updatedAt: string;
  maxLength?: number;
}

export interface SafetyFloors {
  bmrKcal?: number;
  ffmKg?: number;
  minKcal: number;
  minProteinG: number;
  minFatRegularG: number;
  minFatEmergencyG?: number;
  maxDailyDeductionKcal?: number;
}

export interface UserProfileFields {
  userId?: string;
  displayName: string;
  sex: "male" | "female";
  age: number;
  heightCm: number;
  weightKg: number;
  bodyFatPct: number | null;
  activityLevel: "sedentary" | "light" | "moderate" | "active" | "very_active";
  goal: GoalType;
  goalRatePct: number;
  bmrFormula: BmrFormula;
  trainingDayCarbSplit: boolean;
  proteinGPerKg: number;
  fatGPerKg: number;
  currentTdeeKcal?: number | null;
  timezone?: string;
  onboardingCompleted?: boolean;
}

export interface ProfileResponse {
  profile: UserProfileFields;
  safetyFloors: SafetyFloors;
  webhookToken: string;
  webhookUrl?: string;
  webhookConnected: boolean;
}

export interface ReminderRule {
  enabled: boolean;
  maxPerDay: number;
  lunchTime: string;
  dinnerTime: string;
  quietStart?: string;
  quietEnd?: string;
  skipIfLogged: boolean;
  timezone?: string;
  sentCountToday?: number;
  sentSlotsToday?: string[];
}

export interface RemindersResponse {
  rule: ReminderRule;
  vapidPublicKey: string;
  pushSubscribed: boolean;
  subscriptionCount?: number;
}

export interface AiQuota {
  dailyLimit: number;
  usedToday?: number;
  remaining: number;
}

export interface AiStatusResponse {
  configured: boolean;
  visionConfigured?: boolean;
  amapConfigured?: boolean;
  dailyLimit: number;
  usedToday?: number;
  remaining: number;
  activeRequests?: number;
  queuedRequests?: number;
  maxConcurrent?: number;
}

export interface RemediationOption {
  code: RemediationOptionCode;
  key: RemediationOptionKey;
  title: string;
  recommended?: boolean;
  description: string;
  dailyDeltaKcal: number;
  spreadDays: number;
  totalDeductedKcal?: number;
  exerciseNetKcal?: number;
  exerciseSuggestion?: string | null;
  writtenOffKcal?: number;
}

export interface RemediationPreviewResponse {
  triggerDate: string;
  excessKcal: number;
  spreadDays?: number;
  weeklyImpactPct: number;
  safetyFloors: SafetyFloors;
  proteinRescue: {
    triggered: boolean;
    proteinDeficitG: number;
    suggestion: string;
  } | null;
  options: RemediationOption[];
}

export interface ParseMealResponse {
  preview: {
    title: string;
    logDate?: string;
    mealSlot: MealSlot;
    oilTier: OilTier;
    rinsed: boolean;
    confidence: "high" | "medium" | "low";
    needsConfirmation: boolean;
    summary: string;
    provenanceNote?: string;
    totals: MacroTotals & { absorbedOilG?: number; oilKcal?: number };
    items: MealItemRecord[];
    warnings: string[];
  };
  cached: boolean;
  quota: AiQuota;
}

export interface OcrLabelResponse {
  messageId?: string;
  preview: {
    name: string;
    brand?: string;
    barcode?: string;
    basis: "per_100g" | "per_serving";
    servingSizeG: number;
    originalUnit: "kJ" | "kcal";
    convertedFromKj: boolean;
    servingUnit?: string | null;
    servingUnitG?: number | null;
    netContentG?: number | null;
    netContentNote?: string | null;
    per100g: MacroTotals;
    perServing?: MacroTotals;
    atwaterCheck: {
      declaredKcal: number;
      calculatedKcal: number;
      deviationPct: number;
      passed: boolean;
    };
    blocked: boolean;
    blockReason?: string | null;
    warnings: string[];
  };
  cached: boolean;
  quota: AiQuota;
}

export interface DecideRecommendationItem {
  name: string;
  amountLabel: string;
  grams?: number;
  highlight?: boolean;
}

export interface DecideRecommendation {
  id: string;
  title: string;
  subtitle?: string;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  tags?: string[];
  items: DecideRecommendationItem[];
  reason: string;
}

export interface DecideResponse {
  mode: DecideMode;
  reply: string;
  remainingBudget: MacroTotals;
  recommendations: DecideRecommendation[];
  quota: AiQuota;
}

export interface BudgetRecommendationOption {
  id: string;
  label: string;
  title: string;
  recommended: boolean;
  rationale: string;
  totals: MacroTotals;
  displayItems: Array<{
    name: string;
    grams: number;
    unitLabel: string;
    kcal: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
    source: string;
  }>;
  mealPayload: {
    date: string;
    mealSlot: MealSlot;
    title: string;
    oilTier: OilTier;
    rinsed: boolean;
    items: MealItemRecord[];
  };
}

export interface BudgetRecommendationCardPayload {
  date: string;
  mealSlot: MealSlot;
  remaining: MacroTotals;
  maxMealProteinG: number;
  fatTight: boolean;
  options: BudgetRecommendationOption[];
  excludedItems: Array<{
    name: string;
    brand?: string;
    reason: string;
  }>;
  note?: string | null;
}

export type AssistantChatCardEvent =
  | {
      type: "meal_log_preview";
      payload: ParseMealResponse["preview"];
    }
  | {
      type: "budget_recommendation_card";
      payload: BudgetRecommendationCardPayload;
    }
  | {
      type: "weekly_plan_preview";
      payload: PlanCommandPreviewResponse["preview"];
    }
  | {
      type: "food_label_preview" | "ocr_label_preview";
      payload: OcrLabelResponse["preview"];
    }
  | {
      type: "weight_log_preview";
      payload: {
        weightKg: number;
        date: string;
        bodyFatPct?: number | null;
        deltaFromLastKg?: number | null;
        latestEmaKg?: number | null;
        note?: string;
      };
    }
  | {
      type: "meal_delete_preview";
      payload: {
        mealId: string;
        title: string;
        logDate: string;
        mealSlot: MealSlot;
        kcal: number;
        proteinG: number;
        reason?: string;
      };
    }
  | {
      type: "remediation_preview";
      payload: RemediationPreviewResponse;
    }
  | {
      type: "profile_update_preview";
      payload: {
        patch: Partial<UserProfileFields>;
        beforeProfile: Partial<UserProfileFields>;
        afterProfile: Partial<UserProfileFields>;
        beforeTargets: MacroTotals;
        afterTargets: MacroTotals;
      };
    }
  | {
      type: "energy_calibration_preview";
      payload: {
        methodLabel: string;
        rationale?: string | null;
        insufficientTrendData?: boolean;
        trendSkipReason?: string | null;
        phasePlan?: {
          stageName: string;
          durationWeeks: number;
          expectedWeeklyDeltaKg: number;
          milestoneTarget?: string | null;
          checkinRule?: string | null;
        } | null;
        patch: Partial<UserProfileFields>;
        afterProfile: Partial<UserProfileFields>;
        beforeTargets: MacroTotals & { tdeeKcal?: number; goalRatePct?: number };
        afterTargets: MacroTotals & { tdeeKcal?: number; goalRatePct?: number };
        afterTrainingTargets?: MacroTotals;
        afterRestTargets?: MacroTotals;
        breakdown: {
          bmrKcal: number;
          bmrFormulaUsed: string;
          bodyFatPct: number | null;
          bodyFatSource: string;
          resolvedNeatBand: string;
          neatPal: number;
          trainingSessionsPerWeek: number;
          exerciseDailyKcal: number;
          formulaTdeeKcal: number;
          recommendedTdeeKcal: number;
          nextTdeeKcal: number;
          observedTdeeKcal?: number | null;
          previousTdeeKcal?: number | null;
          source: string;
          trainingDaysPerWeek?: number;
        };
      };
    }
  | {
      type: "weekly_recipes_preview";
      payload: MealPlanRecord;
    }
  | {
      type: "nearby_places_card";
      payload: {
        amapConfigured: boolean;
        hasCoords?: boolean;
        remainingBudget: MacroTotals;
        savedPlaces: NearbyPlaceRecord[];
        discoveredPlaces: NearbyPlaceRecord[];
        notice?: string | null;
      };
    }
  | {
      type: "template_save_preview";
      payload: Omit<MealTemplate, "id">;
    }
  | {
      type: "team_food_update_preview";
      payload: {
        foodId: string;
        before: {
          name: string;
          brand?: string;
          servingSizeG: number;
          servingUnit: string;
          packageNetG?: number | null;
          kcalPer100g: number;
          perUnitKcal: number;
        };
        after: {
          name: string;
          brand?: string;
          servingSizeG: number;
          servingUnit: string;
          packageNetG?: number | null;
          kcalPer100g: number;
          perUnitKcal: number;
        };
        patch: Partial<Pick<FoodSearchItem, "name" | "brand" | "servingSizeG" | "servingUnit" | "packageNetG" | "servingNote" | "kcalPer100g" | "proteinPer100g" | "carbsPer100g" | "fatPer100g">>;
      };
    }
  | {
      type: "team_food_delete_preview";
      payload: {
        foodId: string;
        name: string;
        brand?: string;
        kcalPer100g: number;
        servingSizeG: number;
        servingUnit: string;
      };
    }
  | {
      type: "place_dish_save_preview";
      payload: {
        poiId: string;
        placeName: string;
        isNewPlace?: boolean;
        dish: {
          name: string;
          grams?: number;
          kcal: number;
          proteinG: number;
          carbsG: number;
          fatG: number;
          oilNote?: string;
          source?: string;
        };
      };
    }
  | {
      type: "card_bundle";
      cards: AssistantChatCardEvent[];
    }
  | {
      type: "meal_edit_preview" | "weight_insight" | "memory_suggestion";
      payload: Record<string, unknown>;
    };

export interface AssistantHistoryItem {
  id: string;
  role: "user" | "assistant";
  mode: string;
  content: string;
  cardPayload: AssistantChatCardEvent | null;
  createdAt: string;
}

// ============================================================
// Phase 2 Types: Aligned 1:1 with #45 /api/v1 Contract
// ============================================================

export interface PreFeastBufferPlan {
  requestedBufferKcal: number;
  cappedBufferKcal: number;
  maxSafeBufferKcal: number;
  wasCapped: boolean;
  adjustedDaytimeKcal: number;
  breakfastTargetKcal: number;
  lunchTargetKcal: number;
  dinnerBudgetKcal: number;
  proteinFloorG: number;
  fatFloorG: number;
  notice?: string | null;
}

export interface WeeklyScheduleDay {
  planDate: string;
  weekday: number; // 1..7 (Mon..Sun)
  dayType: DayType;
  eventType: ScheduleEventType;
  bufferKcal: number;
  requestedBufferKcal?: number;
  cappedBufferKcal?: number;
  note?: string | null;
  baseTargetKcal: number;
  effectiveTargetKcal: number;
  targetProteinG: number;
  targetCarbsG: number;
  targetFatG: number;
  preFeastBuffer: PreFeastBufferPlan | null;
  updatedAt?: string | null;
}

export interface RecipeMealIngredient {
  name: string;
  edibleGrams: number;
  rawGrams?: number;
  ediblePct?: number;
  category?: GroceryCategory | string;
}

export interface RecipeDayMeal {
  mealSlot: MealSlot;
  title: string;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  prepMinutes?: number | null;
  cookingNote?: string | null;
  tip?: string | null;
  ingredients: RecipeMealIngredient[];
}

export interface RecipeDayPlan {
  planDate: string;
  weekday: number;
  dayType: DayType;
  eventType: ScheduleEventType;
  targetKcal: number;
  totalKcal?: number;
  totalProteinG?: number;
  totalCarbsG?: number;
  totalFatG?: number;
  meals: RecipeDayMeal[];
}

export interface GroceryItem {
  id: string;
  name: string;
  category: GroceryCategory;
  categoryLabel: string;
  edibleGrams: number;
  ediblePct: number;
  purchaseGrams: number;
  checked: boolean;
  usedInDays: string[];
}

export interface MealPlanPreferences {
  daysCount: number;
  budgetCny?: number | null;
  cookingMode: CookingMode;
  dislikes?: string[];
  includeStaples?: boolean;
}

export interface MealPlanRecord {
  id?: string;
  weekStartDate: string;
  title: string;
  summary?: string | null;
  preferences: MealPlanPreferences;
  days: RecipeDayPlan[];
  groceryList: GroceryItem[];
  createdAt?: string;
  updatedAt?: string;
}

export interface WeeklyPlanResponse {
  weekStartDate: string;
  weekEndDate: string;
  days: WeeklyScheduleDay[];
  safetyFloors: SafetyFloors;
  mealPlan: MealPlanRecord | null;
}

export interface PlanCommandDaySnapshot {
  dayType: DayType;
  eventType: ScheduleEventType;
  bufferKcal: number;
  note?: string | null;
}

export interface PlanCommandDayChange {
  planDate: string;
  weekday: number;
  before: PlanCommandDaySnapshot;
  after: PlanCommandDaySnapshot;
  preFeastBuffer: PreFeastBufferPlan | null;
  safetyNotice?: string | null;
}

export interface PlanCommandPreviewResponse {
  preview: {
    weekStartDate: string;
    summary: string;
    changes: PlanCommandDayChange[];
    warnings: string[];
  };
  quota?: AiQuota;
}

export interface GenerateRecipesResponse {
  preview: MealPlanRecord;
  quota?: AiQuota;
}

// ============================================================
// Phase 2 Types: Nearby Places (Amap poi_id) & Saved Flywheel
// ============================================================

export interface PlaceDishRecord {
  id: string;
  placeId?: string;
  poiId: string;
  name: string;
  grams?: number | null;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  oilNote?: string | null;
  source?: string;
  createdAt?: string;
}

export interface ChainMatchedItem {
  id?: string;
  brand?: string;
  name: string;
  category?: string;
  grams?: number;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  tip?: string;
}

export interface NearbyPlaceAiSuggestion {
  summary: string;
  recommendedDishes: string[];
  avoidTips: string[];
  source: "ai" | "rule_fallback" | "chain_db";
}

export interface NearbyPlaceRecord {
  poiId: string;
  placeId?: string | null;
  name: string;
  category?: string | null;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  distanceM?: number | null;
  avgCostCny?: number | null;
  businessHours?: string | null;
  visited: boolean;
  visitCount: number;
  lastVisitedAt?: string | null;
  fitnessScore?: number | null;
  fitScore?: number | null;
  oilRating?: OilTier | null;
  note?: string | null;
  dishes: PlaceDishRecord[];
  chainMatches?: ChainMatchedItem[];
  aiSuggestion?: NearbyPlaceAiSuggestion | null;
}

export interface NearbyPlacesResponse {
  amapConfigured: boolean;
  cacheHit: boolean;
  coordSystem: "gcj02" | "wgs84";
  remainingBudget: MacroTotals;
  savedPlaces: NearbyPlaceRecord[];
  discoveredPlaces: NearbyPlaceRecord[];
  places: NearbyPlaceRecord[];
  notice: string | null;
}

// ============================================================
// Phase 2 Types: Weekly Flexible Adherence & Hidden Insights
// ============================================================

export type AdherenceDayStatus = "green" | "feast" | "missed" | "unlogged" | "upcoming";

export interface WeeklyAdherenceDay {
  date: string;
  weekday: number;
  status: AdherenceDayStatus;
  consumedKcal?: number | null;
  targetKcal?: number | null;
  proteinG?: number | null;
  targetProteinG?: number | null;
}

export type HiddenPatternCode =
  | "weekend_spillover"
  | "low_protein_lunch_evening_overage"
  | "high_low_confidence_share"
  | "fast_loss_rate"
  | "weight_plateau";

export interface HiddenPatternInsight {
  code: HiddenPatternCode | string;
  severity: "info" | "warning";
  title: string;
  detail: string;
  suggestion: string;
  metrics?: Record<string, unknown>;
}

export interface WeeklyInsightsResponse {
  weekKey: string;
  weekStartDate: string;
  weekEndDate: string;
  dismissed: boolean;
  adherence: {
    targetDays: number;
    totalDays: number;
    greenDays: number;
    feastDays: number;
    loggedDays: number;
    achieved: boolean;
    headline: string;
    days: WeeklyAdherenceDay[];
  };
  patternAnalysis: {
    status: "ready" | "insufficient_data";
    daysTracked: number;
    minRequiredDays: number;
    daysRemaining: number;
    patterns: HiddenPatternInsight[];
  };
  summaryLines: string[];
}

// ============================================================
// Phase 2 Types: Hold-to-Talk Audio Parse
// ============================================================

export interface ParseAudioResponse {
  intent?: "meal" | "plan_command";
  transcript: string;
  durationSec?: number | null;
  preview: ParseMealResponse["preview"] | null;
  cached?: boolean;
  quota?: AiQuota;
}

export interface TranscribeAudioResponse {
  transcript: string;
  durationSec?: number | null;
  quota?: AiQuota;
}

export interface ParseAudioFallbackError {
  error: string;
  fallback: "dictation";
}
