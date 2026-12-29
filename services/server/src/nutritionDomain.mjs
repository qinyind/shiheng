import { randomUUID } from "node:crypto";

// ---------------------------------------------------------------------------
// Authoritative Domain Enums (aligned with packages/domain contracts & #12)
// ---------------------------------------------------------------------------

export const FOOD_STATES = Object.freeze([
  "raw",
  "cooked_boiled",
  "cooked_steamed",
  "cooked_stirfried",
  "cooked_baked",
  "cooked_fried",
  "dried",
  "ready_to_eat",
]);

export const WEIGHT_BASES = Object.freeze(["edible", "as_purchased"]);
export const POROSITY_CLASSES = Object.freeze(["none", "dense", "medium", "sponge"]);
export const OIL_TIERS = Object.freeze(["light", "normal", "heavy"]);
export const OIL_COOKING_STATES = Object.freeze([
  "cooked_stirfried",
  "cooked_baked",
  "cooked_fried",
]);
export const DAY_TYPES = Object.freeze(["training", "rest"]);
export const DAY_STATUSES = Object.freeze(["complete", "rough", "skipped", "feast"]);
export const MEAL_SLOTS = Object.freeze(["breakfast", "lunch", "dinner", "snack"]);
export const DECIDE_MODES = Object.freeze(["fridge", "menu", "compare"]);
export const GOALS = Object.freeze(["cut", "maintain", "gain"]);
export const BMR_FORMULAS = Object.freeze(["mifflin_st_jeor", "tinsley_bw", "katch_mcardle"]);
export const REMEDIATION_OPTIONS = Object.freeze({
  A: "flip_page",
  B: "gentle_spread",
  C: "eat_move_combo",
});

// ---------------------------------------------------------------------------
// Authoritative Physical & Sports Nutrition Constants
// ---------------------------------------------------------------------------

// Atwater general factors (Atwater 1900; FAO Food & Nutrition Paper 77, 2003): kcal/g
export const ATWATER_KCAL = Object.freeze({ protein: 4, carbs: 4, fat: 9 });
// GB 28050-2011 Table 1 energy conversion factors: kJ/g
export const GB28050_KJ = Object.freeze({ protein: 17, carbs: 17, fat: 37 });
// ISO 80000-5 / GB 28050 thermochemical calorie conversion: 1 kcal = 4.184 kJ
export const KJ_PER_KCAL = 4.184;
// NIST exact pound-to-kilogram conversion factor
export const KG_PER_LB = 0.45359237;
// Wishnofsky (1958) / Hall (2008) body mass energy density equivalent for 14-day TDEE differential
export const KCAL_PER_KG_BODY_MASS = 7700;

// 20-day span Exponential Moving Average smoothing factor: alpha = 2 / (span + 1)
export const EMA_SPAN_DAYS = 20;
export const EMA_ALPHA = 2 / (EMA_SPAN_DAYS + 1);
export const EMA_WINSORIZE_KG = 2.0;

// Dynamic TDEE guardrails (aligned with adaptive macro coaching literature)
export const TDEE_COLD_START_DAYS = 14;
export const TDEE_MIN_WEIGH_INS_7D = 3;
export const TDEE_MIN_COMPLETE_DAYS_7D = 5;
export const TDEE_BASE_DAMPING_LAMBDA = 0.2;
export const TDEE_LOW_CONFIDENCE_SHARE_LIMIT = 0.4;
export const TDEE_MAX_WEEKLY_DELTA_KCAL = 100;
export const TDEE_MAX_WEEKLY_DELTA_PCT = 0.035;

// Black (2000, Int J Obes 24:1119-1130) / Goldberg et al. (1991, Eur J Clin Nutr 45:569-581):
// Single-day (n=1) lower 95% confidence limit EI:BMR (~0.76) for implausible dietary under-reporting,
// further capped at 60% of daily target so intentional aggressive cut days never false-trigger.
export const GOLDBERG_SINGLE_DAY_EI_BMR_LOWER_CL = 0.76;
export const INCOMPLETE_LOG_TARGET_SHARE_CAP = 0.6;
// Minimum single-day excess (> ~12% label/portion variance) where a 3-day spread (>= ~85 kcal/d) is meaningful
export const MORNING_HANDOFF_MIN_EXCESS_KCAL = 250;
export const TODAY_HANDOFF_ACTIONS = Object.freeze([
  "dismiss",
  "mark_rough",
  "flip_page",
  "gentle_spread",
  "confirm_trained",
  "defer_training_to_today",
]);

// Pontzer et al. (2021, Current Biology) constrained total energy expenditure: ~28% compensation -> 72% net retained
export const PONTZER_NET_RETENTION = 0.72;
export const EXERCISE_NET_CAP_KCAL = 300;
// ACSM Compendium of Physical Activities (2024): brisk walking (5.6 km/h) = 4.3 METs
export const BRISK_WALK_MET = 4.3;

// Activity multipliers (FAO/WHO/UNU 2001 Physical Activity Level reference bands)
export const ACTIVITY_MULTIPLIERS = Object.freeze({
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9,
});

// Step-defined non-exercise activity PAL bands (FAO/WHO/UNU 2001 & Tudor-Locke et al. 2011)
// Excludes structured resistance training so gym sessions are never double-counted.
export const NEAT_STEP_BAND_PAL = Object.freeze({
  sedentary: 1.2,
  light: 1.3,
  moderate: 1.42,
  active: 1.55,
  very_active: 1.7,
});

// ACSM Compendium of Physical Activities (2024): 5.0 MET moderate/vigorous resistance training minus 1.0 resting MET
export const RESISTANCE_TRAINING_NET_MET = 4.0;

// ACE (2009) body fat category midpoints for visual physique self-report fallback when no tape/scale exists
export const ACE_PHYSIQUE_BF_MIDPOINTS = Object.freeze({
  male: { lean: 13, average: 18, soft_midsection: 23, overweight: 29 },
  female: { lean: 21, average: 26, soft_midsection: 31, overweight: 37 },
});

// Schoenfeld & Aragon (2018), Journal of the International Society of Sports Nutrition 15:10:
// Per-sitting muscle protein synthesis plateau lies around 0.40–0.55 g/kg/meal.
export const PER_MEAL_MPS_PROTEIN_G_PER_KG = 0.55;
export const LIGHT_SNACK_PROTEIN_G_PER_KG = 0.45;
export const PROTEIN_DENSE_MIN_G_PER_100G = 20;
export const PROTEIN_DENSE_MIN_KCAL_SHARE = 0.45;
export const CARB_SOURCE_MIN_G_PER_100G = 15;
export const LOW_FAT_PER_100G_THRESHOLD = 4.0;
export const HIGH_FAT_SERVING_G_THRESHOLD = 4.0;
export const FAT_TIGHT_REMAINING_G_THRESHOLD = 3.0;
// Practical single-sitting cap for powdered supplements measured in small scoops (<=10g/scoop, e.g. 5g -> max 9 scoops / 45g)
export const MINI_SCOOP_UNIT_MAX_G = 10;
export const MAX_SINGLE_SITTING_POWDER_G = 45;

// 2D Oil Absorption Matrix base rates (fraction of raw-equivalent food mass)
// Strictly aligned 1:1 with packages/domain/src/oilMatrix.ts (Bognar 2002; USDA FSRG; CFCT 6th)
export const OIL_BASE_RATES = Object.freeze({
  none: {
    raw: 0,
    dried: 0,
    ready_to_eat: 0,
    cooked_boiled: 0,
    cooked_steamed: 0,
    cooked_stirfried: 0,
    cooked_baked: 0,
    cooked_fried: 0,
  },
  dense: {
    raw: 0,
    dried: 0,
    ready_to_eat: 0,
    cooked_boiled: 0,
    cooked_steamed: 0,
    cooked_stirfried: 0.035,
    cooked_baked: 0.015,
    cooked_fried: 0.08,
  },
  medium: {
    raw: 0,
    dried: 0,
    ready_to_eat: 0,
    cooked_boiled: 0,
    cooked_steamed: 0,
    cooked_stirfried: 0.07,
    cooked_baked: 0.03,
    cooked_fried: 0.12,
  },
  sponge: {
    raw: 0,
    dried: 0,
    ready_to_eat: 0,
    cooked_boiled: 0,
    cooked_steamed: 0,
    cooked_stirfried: 0.14,
    cooked_baked: 0.06,
    cooked_fried: 0.18,
  },
});

export const OIL_TIER_MULTIPLIERS = Object.freeze({
  light: 0.5,
  normal: 1.0,
  heavy: 1.35,
});

export const RINSED_OIL_MULTIPLIER = 0.65;

// Bognar (2002) physical saturation cap (fraction of raw-equivalent mass)
export const MAX_OIL_ABSORPTION_RATE = 0.2;

// Mass conservation & hydration bounds for water/steam-cooked foods (USDA FoodData Central / Bognar 2002):
// Water + Protein + Carbs + Fat <= 100 g/100g (allowing +5g GB 28050 analytical tolerance).
// Water-boiled foods retain >=40% moisture (P+C+F <= 60 g/100g); steamed foods including dense doughs (~55 g/100g) retain >=35% moisture (P+C+F <= 65 g/100g).
export const MAX_DRY_MACRO_G_PER_100G_BOILED = 60;
export const MAX_DRY_MACRO_G_PER_100G_STEAMED = 65;
export const MAX_DRY_MACRO_G_PER_100G_PHYSICAL = 105;

// Category energy density physical envelopes (kcal per 100g)
export const CATEGORY_KCAL_ENVELOPES = Object.freeze({
  grain_cooked: [70, 220],
  grain_raw: [300, 420],
  protein_lean: [70, 290],
  protein_fatty: [160, 450],
  vegetable: [8, 120],
  tuber: [55, 160],
  fruit: [20, 140],
  dairy: [25, 420],
  soy: [40, 460],
  oil_fat: [700, 910],
  nut_seed: [450, 760],
  beverage: [0, 160],
  other: [0, 910],
});

// ---------------------------------------------------------------------------
// Cooking Yield Factors Seed (Bognar 2002 / USDA Cooking Yields)
// ---------------------------------------------------------------------------

export const SEED_YIELD_FACTORS = Object.freeze([
  { id: "10000000-0000-4000-8000-000000000001", category: "rice", label: "大米蒸煮", fromState: "raw", toState: "cooked_steamed", yieldFactor: 2.35, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000002", category: "rice", label: "大米水煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 2.35, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000003", category: "brown_rice", label: "糙米蒸煮", fromState: "raw", toState: "cooked_steamed", yieldFactor: 2.25, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000004", category: "noodles_dry", label: "干面水煮", fromState: "dried", toState: "cooked_boiled", yieldFactor: 2.6, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000005", category: "pasta_dry", label: "意面水煮", fromState: "dried", toState: "cooked_boiled", yieldFactor: 2.4, source: "USDA Cooking Yields" },
  { id: "10000000-0000-4000-8000-000000000006", category: "oats_dry", label: "燕麦水煮", fromState: "dried", toState: "cooked_boiled", yieldFactor: 3.0, source: "USDA Cooking Yields" },
  { id: "10000000-0000-4000-8000-000000000007", category: "quinoa", label: "藜麦水煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 2.7, source: "USDA Cooking Yields" },
  { id: "10000000-0000-4000-8000-000000000008", category: "poultry_breast", label: "去皮禽胸水煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.75, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000009", category: "poultry_breast", label: "去皮禽胸蒸制", fromState: "raw", toState: "cooked_steamed", yieldFactor: 0.76, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000010", category: "poultry_breast", label: "去皮禽胸煎炒", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.75, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000011", category: "poultry_breast", label: "去皮禽胸烤制", fromState: "raw", toState: "cooked_baked", yieldFactor: 0.74, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000012", category: "poultry_thigh", label: "去皮鸡腿肉煎炒", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.72, source: "USDA Cooking Yields" },
  { id: "10000000-0000-4000-8000-000000000013", category: "poultry_thigh", label: "去皮鸡腿肉炖煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.68, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000014", category: "lean_beef", label: "瘦牛肉炒制", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.7, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000015", category: "lean_beef", label: "瘦牛肉炖卤", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.62, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000016", category: "lean_beef", label: "瘦牛肉烤煎", fromState: "raw", toState: "cooked_baked", yieldFactor: 0.72, source: "USDA Cooking Yields" },
  { id: "10000000-0000-4000-8000-000000000017", category: "lean_pork", label: "猪里脊炒制", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.7, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000018", category: "lean_pork", label: "猪瘦肉炖煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.64, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000019", category: "fish", label: "鱼类清蒸", fromState: "raw", toState: "cooked_steamed", yieldFactor: 0.8, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000020", category: "fish", label: "鱼类水煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.8, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000021", category: "fish", label: "鱼类煎烤", fromState: "raw", toState: "cooked_baked", yieldFactor: 0.78, source: "USDA Cooking Yields" },
  { id: "10000000-0000-4000-8000-000000000022", category: "shrimp", label: "虾仁白灼", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.8, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000023", category: "shrimp", label: "虾仁滑炒", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.78, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000024", category: "egg", label: "鸡蛋水煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.98, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000025", category: "egg", label: "鸡蛋炒制", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.92, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000026", category: "vegetable_leafy", label: "绿叶菜焯水", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.85, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000027", category: "vegetable_leafy", label: "绿叶菜清炒", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.85, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000028", category: "vegetable_cruciferous", label: "西兰花焯煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.92, source: "USDA Cooking Yields" },
  { id: "10000000-0000-4000-8000-000000000029", category: "vegetable_sponge", label: "茄子炒制", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.82, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000030", category: "tuber", label: "薯类蒸煮", fromState: "raw", toState: "cooked_steamed", yieldFactor: 0.95, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000031", category: "tuber", label: "薯类烘烤", fromState: "raw", toState: "cooked_baked", yieldFactor: 0.82, source: "USDA Cooking Yields" },
  { id: "10000000-0000-4000-8000-000000000032", category: "tofu", label: "豆腐煎炒", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.9, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000033", category: "mushroom", label: "菌菇炒制", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.75, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000034", category: "legume_dry", label: "干豆焖煮", fromState: "dried", toState: "cooked_boiled", yieldFactor: 2.3, source: "Bognar 2002 / USDA" },
  // ---- Full alignment with packages/domain/src/yieldFactors.ts (canonical-foods-seed.json categories) ----
  { id: "10000000-0000-4000-8000-000000000101", category: "rice_white", label: "大米/白米饭蒸煮", fromState: "raw", toState: "cooked_steamed", yieldFactor: 2.35, source: "Bognar 2002 / CFCT 6th" },
  { id: "10000000-0000-4000-8000-000000000102", category: "rice_white", label: "大米/白米饭水煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 2.35, source: "Bognar 2002 / CFCT 6th" },
  { id: "10000000-0000-4000-8000-000000000103", category: "rice_brown", label: "糙米/杂粮饭蒸煮", fromState: "raw", toState: "cooked_steamed", yieldFactor: 2.25, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000104", category: "rice_brown", label: "糙米/杂粮饭水煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 2.25, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000105", category: "rice_porridge", label: "大米粥熬煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 6.5, source: "CFCT 6th" },
  { id: "10000000-0000-4000-8000-000000000106", category: "oats_rolled", label: "燕麦片水煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 3.0, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000107", category: "oats_rolled", label: "燕麦片干煮", fromState: "dried", toState: "cooked_boiled", yieldFactor: 3.0, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000108", category: "noodles_fresh", label: "鲜湿面条水煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 1.6, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000109", category: "vermicelli_dry", label: "干粉丝/米粉水煮", fromState: "dried", toState: "cooked_boiled", yieldFactor: 2.8, source: "CFCT 6th" },
  { id: "10000000-0000-4000-8000-000000000110", category: "wheat_flour_steamed", label: "小麦面粉蒸制", fromState: "raw", toState: "cooked_steamed", yieldFactor: 1.45, source: "CFCT 6th" },
  { id: "10000000-0000-4000-8000-000000000111", category: "dumpling", label: "生饺子水煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 1.25, source: "CFCT 6th" },
  { id: "10000000-0000-4000-8000-000000000112", category: "legumes_dry", label: "干豆类水煮", fromState: "dried", toState: "cooked_boiled", yieldFactor: 2.3, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000113", category: "legumes_dry", label: "干豆类蒸煮", fromState: "dried", toState: "cooked_steamed", yieldFactor: 2.3, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000114", category: "poultry_breast_skinless", label: "去皮鸡胸肉水煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.75, source: "USDA Cooking Yields 2012" },
  { id: "10000000-0000-4000-8000-000000000115", category: "poultry_breast_skinless", label: "去皮鸡胸肉蒸制", fromState: "raw", toState: "cooked_steamed", yieldFactor: 0.75, source: "USDA Cooking Yields 2012" },
  { id: "10000000-0000-4000-8000-000000000116", category: "poultry_breast_skinless", label: "去皮鸡胸肉炒制", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.75, source: "USDA Cooking Yields 2012" },
  { id: "10000000-0000-4000-8000-000000000117", category: "poultry_breast_skinless", label: "去皮鸡胸肉烘烤", fromState: "raw", toState: "cooked_baked", yieldFactor: 0.75, source: "USDA Cooking Yields 2012" },
  { id: "10000000-0000-4000-8000-000000000118", category: "poultry_thigh_skinless", label: "去皮鸡腿肉水煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.72, source: "USDA Cooking Yields 2012" },
  { id: "10000000-0000-4000-8000-000000000119", category: "poultry_thigh_skinless", label: "去皮鸡腿肉蒸制", fromState: "raw", toState: "cooked_steamed", yieldFactor: 0.72, source: "USDA Cooking Yields 2012" },
  { id: "10000000-0000-4000-8000-000000000120", category: "poultry_thigh_skinless", label: "去皮鸡腿肉炒制", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.72, source: "USDA Cooking Yields 2012" },
  { id: "10000000-0000-4000-8000-000000000121", category: "poultry_thigh_skinless", label: "去皮鸡腿肉烘烤", fromState: "raw", toState: "cooked_baked", yieldFactor: 0.72, source: "USDA Cooking Yields 2012" },
  { id: "10000000-0000-4000-8000-000000000122", category: "poultry_wing", label: "鸡翅中烤/卤", fromState: "raw", toState: "cooked_baked", yieldFactor: 0.74, source: "USDA Cooking Yields 2012" },
  { id: "10000000-0000-4000-8000-000000000123", category: "poultry_wing", label: "鸡翅中卤煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.74, source: "USDA Cooking Yields 2012" },
  { id: "10000000-0000-4000-8000-000000000124", category: "poultry_wing", label: "鸡翅中煎炒", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.74, source: "USDA Cooking Yields 2012" },
  { id: "10000000-0000-4000-8000-000000000125", category: "duck_breast", label: "鸭胸煮/卤", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.7, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000126", category: "duck_breast", label: "鸭胸煎炒", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.7, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000127", category: "duck_breast", label: "鸭胸烘烤", fromState: "raw", toState: "cooked_baked", yieldFactor: 0.7, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000128", category: "beef_lean", label: "瘦牛肉炒制", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.7, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000129", category: "beef_lean", label: "瘦牛肉煎烤", fromState: "raw", toState: "cooked_baked", yieldFactor: 0.7, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000130", category: "beef_lean", label: "瘦牛肉炖卤", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.62, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000131", category: "beef_lean", label: "瘦牛肉蒸制", fromState: "raw", toState: "cooked_steamed", yieldFactor: 0.62, source: "Bognar 2002 / USDA" },
  { id: "10000000-0000-4000-8000-000000000132", category: "beef_brisket", label: "牛腩炖煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.6, source: "USDA Cooking Yields 2012" },
  { id: "10000000-0000-4000-8000-000000000133", category: "pork_lean", label: "瘦猪肉炒制", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.7, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000134", category: "pork_lean", label: "瘦猪肉煎烤", fromState: "raw", toState: "cooked_baked", yieldFactor: 0.7, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000135", category: "pork_lean", label: "瘦猪肉炖煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.62, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000136", category: "pork_lean", label: "瘦猪肉蒸制", fromState: "raw", toState: "cooked_steamed", yieldFactor: 0.62, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000137", category: "pork_fatty", label: "五花肉/排骨炖煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.65, source: "USDA Cooking Yields 2012" },
  { id: "10000000-0000-4000-8000-000000000138", category: "pork_fatty", label: "五花肉炒制", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.65, source: "USDA Cooking Yields 2012" },
  { id: "10000000-0000-4000-8000-000000000139", category: "pork_fatty", label: "五花肉烘烤", fromState: "raw", toState: "cooked_baked", yieldFactor: 0.65, source: "USDA Cooking Yields 2012" },
  { id: "10000000-0000-4000-8000-000000000140", category: "lamb_lean", label: "瘦羊肉炒制", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.7, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000141", category: "lamb_lean", label: "瘦羊肉烘烤", fromState: "raw", toState: "cooked_baked", yieldFactor: 0.7, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000142", category: "lamb_lean", label: "瘦羊肉涮煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.64, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000143", category: "meat_minced", label: "肉丸水煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.78, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000144", category: "meat_minced", label: "肉丸蒸制", fromState: "raw", toState: "cooked_steamed", yieldFactor: 0.78, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000145", category: "meat_fried_battered", label: "挂糊炸肉油炸", fromState: "raw", toState: "cooked_fried", yieldFactor: 0.85, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000146", category: "offal", label: "动物内脏炒制", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.72, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000147", category: "offal", label: "动物内脏卤煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.72, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000148", category: "fish", label: "鱼类煎炒", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.76, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000149", category: "shrimp", label: "虾仁清蒸", fromState: "raw", toState: "cooked_steamed", yieldFactor: 0.8, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000150", category: "shrimp", label: "虾仁烘烤", fromState: "raw", toState: "cooked_baked", yieldFactor: 0.76, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000151", category: "shellfish_squid", label: "贝类/鱿鱼白灼", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.65, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000152", category: "shellfish_squid", label: "贝类/鱿鱼清蒸", fromState: "raw", toState: "cooked_steamed", yieldFactor: 0.65, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000153", category: "shellfish_squid", label: "贝类/鱿鱼炒制", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.65, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000154", category: "egg", label: "鸡蛋蒸制", fromState: "raw", toState: "cooked_steamed", yieldFactor: 0.98, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000155", category: "tofu_firm", label: "老豆腐/豆干煎炒", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.85, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000156", category: "tofu_firm", label: "老豆腐/豆干烘烤", fromState: "raw", toState: "cooked_baked", yieldFactor: 0.85, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000157", category: "tofu_soft", label: "嫩豆腐蒸制", fromState: "raw", toState: "cooked_steamed", yieldFactor: 0.95, source: "CFCT 6th" },
  { id: "10000000-0000-4000-8000-000000000158", category: "tofu_soft", label: "嫩豆腐水煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.95, source: "CFCT 6th" },
  { id: "10000000-0000-4000-8000-000000000159", category: "dried_tofu_skin", label: "干腐竹泡发水煮", fromState: "dried", toState: "cooked_boiled", yieldFactor: 2.4, source: "CFCT 6th" },
  { id: "10000000-0000-4000-8000-000000000160", category: "dried_tofu_skin", label: "干腐竹泡发炒制", fromState: "dried", toState: "cooked_stirfried", yieldFactor: 2.4, source: "CFCT 6th" },
  { id: "10000000-0000-4000-8000-000000000161", category: "vegetable_general", label: "常规蔬菜炒制", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.85, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000162", category: "vegetable_general", label: "常规蔬菜焯煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.85, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000163", category: "vegetable_general", label: "常规蔬菜清蒸", fromState: "raw", toState: "cooked_steamed", yieldFactor: 0.85, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000164", category: "vegetable_leafy", label: "绿叶菜清蒸", fromState: "raw", toState: "cooked_steamed", yieldFactor: 0.8, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000165", category: "vegetable_watery", label: "瓜茄类炒制", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.82, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000166", category: "vegetable_watery", label: "瓜茄类炖煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.82, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000167", category: "vegetable_watery", label: "瓜茄类清蒸", fromState: "raw", toState: "cooked_steamed", yieldFactor: 0.82, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000168", category: "root_vegetable", label: "根茎蔬菜炒制", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.88, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000169", category: "root_vegetable", label: "根茎蔬菜焯煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.88, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000170", category: "root_vegetable", label: "根茎蔬菜清蒸", fromState: "raw", toState: "cooked_steamed", yieldFactor: 0.88, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000171", category: "sprouts", label: "豆芽类炒制", fromState: "raw", toState: "cooked_stirfried", yieldFactor: 0.82, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000172", category: "sprouts", label: "豆芽类焯水", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.82, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000173", category: "mushroom", label: "鲜菌菇焯煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.75, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000174", category: "mushroom", label: "鲜菌菇清蒸", fromState: "raw", toState: "cooked_steamed", yieldFactor: 0.75, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000175", category: "dried_fungus", label: "干木耳/干香菇泡发煮", fromState: "dried", toState: "cooked_boiled", yieldFactor: 4.5, source: "CFCT 6th" },
  { id: "10000000-0000-4000-8000-000000000176", category: "dried_fungus", label: "干木耳/干香菇泡发炒", fromState: "dried", toState: "cooked_stirfried", yieldFactor: 4.5, source: "CFCT 6th" },
  { id: "10000000-0000-4000-8000-000000000177", category: "dried_kelp", label: "干海带泡发煮", fromState: "dried", toState: "cooked_boiled", yieldFactor: 3.5, source: "CFCT 6th" },
  { id: "10000000-0000-4000-8000-000000000178", category: "tuber", label: "薯类水煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.95, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000179", category: "corn", label: "玉米蒸制", fromState: "raw", toState: "cooked_steamed", yieldFactor: 0.96, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000180", category: "corn", label: "玉米水煮", fromState: "raw", toState: "cooked_boiled", yieldFactor: 0.96, source: "Bognar 2002" },
  { id: "10000000-0000-4000-8000-000000000181", category: "nuts_seeds", label: "坚果烘烤", fromState: "raw", toState: "cooked_baked", yieldFactor: 0.94, source: "Bognar 2002" },
]);

// ---------------------------------------------------------------------------
// Canonical Foods Seed (CFCT 6th Ed / TFDA Tier 1 + USDA Foundation/SR Tier 2)
// ---------------------------------------------------------------------------

export const SEED_CANONICAL_FOODS = Object.freeze([
  { id: "20000000-0000-4000-8000-000000000001", name: "熟米饭", aliases: ["白米饭", "蒸米饭", "米饭(熟)"], category: "grain_cooked", state: "cooked_steamed", ediblePct: 100, porosityClass: "none", kcalPer100g: 116, proteinPer100g: 2.6, carbsPer100g: 25.9, fatPer100g: 0.3, fiberPer100g: 0.3, sodiumMgPer100g: 2, source: "cfct", tier: 1, sourceCode: "CFCT-01-1-101", yieldCategory: "rice" },
  { id: "20000000-0000-4000-8000-000000000002", name: "大米", aliases: ["生大米", "粳米(生)", "白米(生)"], category: "grain_raw", state: "raw", ediblePct: 100, porosityClass: "none", kcalPer100g: 346, proteinPer100g: 7.4, carbsPer100g: 77.9, fatPer100g: 0.8, fiberPer100g: 0.7, sodiumMgPer100g: 4, source: "cfct", tier: 1, sourceCode: "CFCT-01-1-001", yieldCategory: "rice" },
  { id: "20000000-0000-4000-8000-000000000003", name: "糙米饭", aliases: ["熟糙米", "糙米(熟)"], category: "grain_cooked", state: "cooked_steamed", ediblePct: 100, porosityClass: "none", kcalPer100g: 123, proteinPer100g: 2.7, carbsPer100g: 25.6, fatPer100g: 1.0, fiberPer100g: 1.8, sodiumMgPer100g: 4, source: "cfct", tier: 1, sourceCode: "CFCT-01-1-105", yieldCategory: "brown_rice" },
  { id: "20000000-0000-4000-8000-000000000004", name: "水煮面条", aliases: ["熟面条", "挂面(熟)"], category: "grain_cooked", state: "cooked_boiled", ediblePct: 100, porosityClass: "none", kcalPer100g: 137, proteinPer100g: 4.5, carbsPer100g: 28.0, fatPer100g: 0.6, fiberPer100g: 1.0, sodiumMgPer100g: 120, source: "cfct", tier: 1, sourceCode: "CFCT-01-2-102", yieldCategory: "noodles_dry" },
  { id: "20000000-0000-4000-8000-000000000005", name: "干挂面", aliases: ["挂面(干)", "干面条"], category: "grain_raw", state: "dried", ediblePct: 100, porosityClass: "none", kcalPer100g: 348, proteinPer100g: 11.2, carbsPer100g: 73.0, fatPer100g: 1.2, fiberPer100g: 2.2, sodiumMgPer100g: 380, source: "cfct", tier: 1, sourceCode: "CFCT-01-2-002", yieldCategory: "noodles_dry" },
  { id: "20000000-0000-4000-8000-000000000006", name: "燕麦片", aliases: ["生燕麦", "即食燕麦片(干)"], category: "grain_raw", state: "dried", ediblePct: 100, porosityClass: "none", kcalPer100g: 377, proteinPer100g: 13.7, carbsPer100g: 66.9, fatPer100g: 6.7, fiberPer100g: 9.8, sodiumMgPer100g: 5, source: "cfct", tier: 1, sourceCode: "CFCT-01-4-001", yieldCategory: "oats_dry" },
  { id: "20000000-0000-4000-8000-000000000007", name: "全麦吐司", aliases: ["全麦面包"], category: "grain_cooked", state: "ready_to_eat", ediblePct: 100, porosityClass: "none", kcalPer100g: 247, proteinPer100g: 9.5, carbsPer100g: 43.0, fatPer100g: 3.4, fiberPer100g: 6.0, sodiumMgPer100g: 420, source: "cfct", tier: 1, sourceCode: "CFCT-01-2-201", yieldCategory: null },
  { id: "20000000-0000-4000-8000-000000000008", name: "蒸红薯", aliases: ["熟红薯", "地瓜(蒸)"], category: "tuber", state: "cooked_steamed", ediblePct: 90, porosityClass: "none", kcalPer100g: 90, proteinPer100g: 1.6, carbsPer100g: 20.7, fatPer100g: 0.2, fiberPer100g: 2.5, sodiumMgPer100g: 28, source: "cfct", tier: 1, sourceCode: "CFCT-02-1-101", yieldCategory: "tuber" },
  { id: "20000000-0000-4000-8000-000000000009", name: "蒸土豆", aliases: ["熟土豆", "马铃薯(蒸)"], category: "tuber", state: "cooked_steamed", ediblePct: 94, porosityClass: "none", kcalPer100g: 81, proteinPer100g: 2.0, carbsPer100g: 17.8, fatPer100g: 0.1, fiberPer100g: 1.8, sodiumMgPer100g: 4, source: "cfct", tier: 1, sourceCode: "CFCT-02-1-102", yieldCategory: "tuber" },
  { id: "20000000-0000-4000-8000-000000000010", name: "蒸玉米", aliases: ["甜玉米(熟)", "玉米棒"], category: "tuber", state: "cooked_steamed", ediblePct: 55, porosityClass: "none", kcalPer100g: 106, proteinPer100g: 3.4, carbsPer100g: 22.8, fatPer100g: 1.2, fiberPer100g: 2.9, sodiumMgPer100g: 5, source: "cfct", tier: 1, sourceCode: "CFCT-01-3-101", yieldCategory: null },
  { id: "20000000-0000-4000-8000-000000000011", name: "馒头", aliases: ["白馒头"], category: "grain_cooked", state: "cooked_steamed", ediblePct: 100, porosityClass: "none", kcalPer100g: 223, proteinPer100g: 7.0, carbsPer100g: 47.0, fatPer100g: 1.1, fiberPer100g: 1.3, sodiumMgPer100g: 165, source: "cfct", tier: 1, sourceCode: "CFCT-01-2-110", yieldCategory: null },
  { id: "20000000-0000-4000-8000-000000000012", name: "鸡胸肉(生)", aliases: ["生鸡胸肉", "去皮鸡胸肉(生)"], category: "protein_lean", state: "raw", ediblePct: 100, porosityClass: "dense", kcalPer100g: 118, proteinPer100g: 24.6, carbsPer100g: 0.6, fatPer100g: 1.9, fiberPer100g: 0, sodiumMgPer100g: 45, source: "cfct", tier: 1, sourceCode: "CFCT-09-1-001", yieldCategory: "poultry_breast" },
  { id: "20000000-0000-4000-8000-000000000013", name: "熟鸡胸肉", aliases: ["水煮鸡胸肉", "鸡胸肉(水煮)"], category: "protein_lean", state: "cooked_boiled", ediblePct: 100, porosityClass: "dense", kcalPer100g: 157, proteinPer100g: 31.0, carbsPer100g: 0.5, fatPer100g: 3.2, fiberPer100g: 0, sodiumMgPer100g: 65, source: "cfct", tier: 1, sourceCode: "CFCT-09-1-101", yieldCategory: "poultry_breast" },
  { id: "20000000-0000-4000-8000-000000000014", name: "煎鸡胸肉", aliases: ["香煎鸡胸肉", "炒鸡胸肉"], category: "protein_lean", state: "cooked_stirfried", ediblePct: 100, porosityClass: "dense", kcalPer100g: 165, proteinPer100g: 31.0, carbsPer100g: 0.6, fatPer100g: 3.6, fiberPer100g: 0, sodiumMgPer100g: 74, source: "cfct", tier: 1, sourceCode: "CFCT-09-1-102", yieldCategory: "poultry_breast" },
  { id: "20000000-0000-4000-8000-000000000015", name: "去皮鸡腿肉(生)", aliases: ["生鸡腿肉"], category: "protein_lean", state: "raw", ediblePct: 100, porosityClass: "dense", kcalPer100g: 138, proteinPer100g: 19.9, carbsPer100g: 0, fatPer100g: 6.2, fiberPer100g: 0, sodiumMgPer100g: 77, source: "cfct", tier: 1, sourceCode: "CFCT-09-1-005", yieldCategory: "poultry_thigh" },
  { id: "20000000-0000-4000-8000-000000000016", name: "瘦牛肉(生)", aliases: ["牛里脊(生)", "牛腱子(生)"], category: "protein_lean", state: "raw", ediblePct: 100, porosityClass: "dense", kcalPer100g: 113, proteinPer100g: 21.3, carbsPer100g: 0.2, fatPer100g: 2.8, fiberPer100g: 0, sodiumMgPer100g: 54, source: "cfct", tier: 1, sourceCode: "CFCT-08-2-001", yieldCategory: "lean_beef" },
  { id: "20000000-0000-4000-8000-000000000017", name: "卤牛肉", aliases: ["酱牛肉", "熟牛腱"], category: "protein_lean", state: "cooked_boiled", ediblePct: 100, porosityClass: "dense", kcalPer100g: 185, proteinPer100g: 31.5, carbsPer100g: 1.5, fatPer100g: 5.5, fiberPer100g: 0, sodiumMgPer100g: 580, source: "cfct", tier: 1, sourceCode: "CFCT-08-2-101", yieldCategory: "lean_beef" },
  { id: "20000000-0000-4000-8000-000000000018", name: "猪里脊(生)", aliases: ["瘦猪肉(生)"], category: "protein_lean", state: "raw", ediblePct: 100, porosityClass: "dense", kcalPer100g: 143, proteinPer100g: 20.3, carbsPer100g: 1.5, fatPer100g: 6.2, fiberPer100g: 0, sodiumMgPer100g: 57, source: "cfct", tier: 1, sourceCode: "CFCT-08-1-002", yieldCategory: "lean_pork" },
  { id: "20000000-0000-4000-8000-000000000019", name: "虾仁(生)", aliases: ["基围虾仁(生)", "生虾仁"], category: "protein_lean", state: "raw", ediblePct: 100, porosityClass: "dense", kcalPer100g: 85, proteinPer100g: 18.6, carbsPer100g: 0.8, fatPer100g: 0.8, fiberPer100g: 0, sodiumMgPer100g: 133, source: "cfct", tier: 1, sourceCode: "CFCT-12-3-001", yieldCategory: "shrimp" },
  { id: "20000000-0000-4000-8000-000000000020", name: "白灼虾仁", aliases: ["熟虾仁", "水煮虾仁"], category: "protein_lean", state: "cooked_boiled", ediblePct: 100, porosityClass: "dense", kcalPer100g: 106, proteinPer100g: 23.0, carbsPer100g: 0.9, fatPer100g: 1.0, fiberPer100g: 0, sodiumMgPer100g: 165, source: "cfct", tier: 1, sourceCode: "CFCT-12-3-101", yieldCategory: "shrimp" },
  { id: "20000000-0000-4000-8000-000000000021", name: "三文鱼(生)", aliases: ["大西洋鲑(生)"], category: "protein_fatty", state: "raw", ediblePct: 100, porosityClass: "dense", kcalPer100g: 208, proteinPer100g: 20.4, carbsPer100g: 0, fatPer100g: 13.4, fiberPer100g: 0, sodiumMgPer100g: 59, source: "cfct", tier: 1, sourceCode: "CFCT-12-1-018", yieldCategory: "fish" },
  { id: "20000000-0000-4000-8000-000000000022", name: "清蒸鲈鱼", aliases: ["鲈鱼(蒸)"], category: "protein_lean", state: "cooked_steamed", ediblePct: 72, porosityClass: "dense", kcalPer100g: 124, proteinPer100g: 23.5, carbsPer100g: 0.2, fatPer100g: 3.1, fiberPer100g: 0, sodiumMgPer100g: 140, source: "cfct", tier: 1, sourceCode: "CFCT-12-1-109", yieldCategory: "fish" },
  { id: "20000000-0000-4000-8000-000000000023", name: "水煮鸡蛋", aliases: ["白煮蛋", "鸡蛋(熟)"], category: "protein_lean", state: "cooked_boiled", ediblePct: 88, porosityClass: "none", kcalPer100g: 144, proteinPer100g: 12.8, carbsPer100g: 1.1, fatPer100g: 9.8, fiberPer100g: 0, sodiumMgPer100g: 131, source: "cfct", tier: 1, sourceCode: "CFCT-11-1-101", yieldCategory: "egg" },
  { id: "20000000-0000-4000-8000-000000000024", name: "鸡蛋(生)", aliases: ["生鸡蛋", "全蛋"], category: "protein_lean", state: "raw", ediblePct: 88, porosityClass: "medium", kcalPer100g: 143, proteinPer100g: 12.6, carbsPer100g: 0.7, fatPer100g: 9.5, fiberPer100g: 0, sodiumMgPer100g: 142, source: "cfct", tier: 1, sourceCode: "CFCT-11-1-001", yieldCategory: "egg" },
  { id: "20000000-0000-4000-8000-000000000025", name: "北豆腐", aliases: ["老豆腐", "卤水豆腐"], category: "soy", state: "raw", ediblePct: 100, porosityClass: "medium", kcalPer100g: 98, proteinPer100g: 12.2, carbsPer100g: 1.5, fatPer100g: 4.8, fiberPer100g: 0.4, sodiumMgPer100g: 7, source: "cfct", tier: 1, sourceCode: "CFCT-03-1-002", yieldCategory: "tofu" },
  { id: "20000000-0000-4000-8000-000000000026", name: "油豆泡", aliases: ["豆腐泡", "油豆腐"], category: "soy", state: "cooked_fried", ediblePct: 100, porosityClass: "sponge", kcalPer100g: 244, proteinPer100g: 17.1, carbsPer100g: 5.5, fatPer100g: 17.6, fiberPer100g: 0.8, sodiumMgPer100g: 12, source: "cfct", tier: 1, sourceCode: "CFCT-03-1-015", yieldCategory: "tofu" },
  { id: "20000000-0000-4000-8000-000000000027", name: "西兰花(焯水)", aliases: ["熟西兰花", "水煮西兰花"], category: "vegetable", state: "cooked_boiled", ediblePct: 100, porosityClass: "dense", kcalPer100g: 35, proteinPer100g: 2.8, carbsPer100g: 6.6, fatPer100g: 0.4, fiberPer100g: 3.0, sodiumMgPer100g: 33, source: "cfct", tier: 1, sourceCode: "CFCT-04-4-101", yieldCategory: "vegetable_cruciferous" },
  { id: "20000000-0000-4000-8000-000000000028", name: "西兰花(生)", aliases: ["生西兰花"], category: "vegetable", state: "raw", ediblePct: 81, porosityClass: "dense", kcalPer100g: 34, proteinPer100g: 2.8, carbsPer100g: 6.6, fatPer100g: 0.4, fiberPer100g: 2.6, sodiumMgPer100g: 33, source: "cfct", tier: 1, sourceCode: "CFCT-04-4-001", yieldCategory: "vegetable_cruciferous" },
  { id: "20000000-0000-4000-8000-000000000029", name: "生菜", aliases: ["球生菜", "叶用莴苣"], category: "vegetable", state: "raw", ediblePct: 92, porosityClass: "dense", kcalPer100g: 16, proteinPer100g: 1.4, carbsPer100g: 2.2, fatPer100g: 0.3, fiberPer100g: 1.0, sodiumMgPer100g: 28, source: "cfct", tier: 1, sourceCode: "CFCT-04-3-004", yieldCategory: "vegetable_leafy" },
  { id: "20000000-0000-4000-8000-000000000030", name: "上海青(生)", aliases: ["小白菜", "青菜(生)"], category: "vegetable", state: "raw", ediblePct: 90, porosityClass: "dense", kcalPer100g: 15, proteinPer100g: 1.5, carbsPer100g: 2.3, fatPer100g: 0.2, fiberPer100g: 1.1, sodiumMgPer100g: 65, source: "cfct", tier: 1, sourceCode: "CFCT-04-3-001", yieldCategory: "vegetable_leafy" },
  { id: "20000000-0000-4000-8000-000000000031", name: "茄子(生)", aliases: ["长茄子(生)", "紫茄子"], category: "vegetable", state: "raw", ediblePct: 86, porosityClass: "sponge", kcalPer100g: 25, proteinPer100g: 1.0, carbsPer100g: 5.9, fatPer100g: 0.2, fiberPer100g: 2.5, sodiumMgPer100g: 2, source: "cfct", tier: 1, sourceCode: "CFCT-04-5-003", yieldCategory: "vegetable_sponge" },
  { id: "20000000-0000-4000-8000-000000000032", name: "番茄", aliases: ["西红柿"], category: "vegetable", state: "raw", ediblePct: 97, porosityClass: "medium", kcalPer100g: 18, proteinPer100g: 0.9, carbsPer100g: 3.9, fatPer100g: 0.2, fiberPer100g: 1.2, sodiumMgPer100g: 5, source: "cfct", tier: 1, sourceCode: "CFCT-04-5-001", yieldCategory: null },
  { id: "20000000-0000-4000-8000-000000000033", name: "黄瓜", aliases: ["青瓜"], category: "vegetable", state: "raw", ediblePct: 94, porosityClass: "dense", kcalPer100g: 16, proteinPer100g: 0.8, carbsPer100g: 2.9, fatPer100g: 0.2, fiberPer100g: 0.5, sodiumMgPer100g: 4, source: "cfct", tier: 1, sourceCode: "CFCT-04-5-006", yieldCategory: null },
  { id: "20000000-0000-4000-8000-000000000034", name: "香蕉", aliases: ["香蕉果肉"], category: "fruit", state: "raw", ediblePct: 64, porosityClass: "none", kcalPer100g: 89, proteinPer100g: 1.1, carbsPer100g: 22.8, fatPer100g: 0.3, fiberPer100g: 2.6, sodiumMgPer100g: 1, source: "cfct", tier: 1, sourceCode: "CFCT-06-4-001", yieldCategory: null },
  { id: "20000000-0000-4000-8000-000000000035", name: "苹果", aliases: ["红富士苹果"], category: "fruit", state: "raw", ediblePct: 86, porosityClass: "none", kcalPer100g: 52, proteinPer100g: 0.3, carbsPer100g: 13.8, fatPer100g: 0.2, fiberPer100g: 2.4, sodiumMgPer100g: 1, source: "cfct", tier: 1, sourceCode: "CFCT-06-1-001", yieldCategory: null },
  { id: "20000000-0000-4000-8000-000000000036", name: "蓝莓", aliases: ["鲜蓝莓"], category: "fruit", state: "raw", ediblePct: 100, porosityClass: "none", kcalPer100g: 57, proteinPer100g: 0.7, carbsPer100g: 14.5, fatPer100g: 0.3, fiberPer100g: 2.4, sodiumMgPer100g: 1, source: "cfct", tier: 1, sourceCode: "CFCT-06-3-004", yieldCategory: null },
  { id: "20000000-0000-4000-8000-000000000037", name: "全脂纯牛奶", aliases: ["纯牛奶", "牛奶"], category: "dairy", state: "ready_to_eat", ediblePct: 100, porosityClass: "none", kcalPer100g: 62, proteinPer100g: 3.2, carbsPer100g: 4.8, fatPer100g: 3.3, fiberPer100g: 0, sodiumMgPer100g: 43, source: "cfct", tier: 1, sourceCode: "CFCT-10-1-001", yieldCategory: null },
  { id: "20000000-0000-4000-8000-000000000038", name: "脱脂牛奶", aliases: ["0脂纯牛奶"], category: "dairy", state: "ready_to_eat", ediblePct: 100, porosityClass: "none", kcalPer100g: 34, proteinPer100g: 3.4, carbsPer100g: 5.0, fatPer100g: 0.1, fiberPer100g: 0, sodiumMgPer100g: 44, source: "cfct", tier: 1, sourceCode: "CFCT-10-1-003", yieldCategory: null },
  { id: "20000000-0000-4000-8000-000000000039", name: "无糖希腊酸奶", aliases: ["希腊酸奶", "0蔗糖酸奶"], category: "dairy", state: "ready_to_eat", ediblePct: 100, porosityClass: "none", kcalPer100g: 59, proteinPer100g: 10.2, carbsPer100g: 3.6, fatPer100g: 0.4, fiberPer100g: 0, sodiumMgPer100g: 36, source: "tfda", tier: 1, sourceCode: "TFDA-D-102", yieldCategory: null },
  { id: "20000000-0000-4000-8000-000000000040", name: "烹调植物油", aliases: ["食用油", "花生油", "菜籽油", "橄榄油"], category: "oil_fat", state: "ready_to_eat", ediblePct: 100, porosityClass: "none", kcalPer100g: 899, proteinPer100g: 0, carbsPer100g: 0, fatPer100g: 99.9, fiberPer100g: 0, sodiumMgPer100g: 0, source: "cfct", tier: 1, sourceCode: "CFCT-18-1-001", yieldCategory: null },
  { id: "20000000-0000-4000-8000-000000000041", name: "巴旦木", aliases: ["大杏仁", "原味巴旦木"], category: "nut_seed", state: "ready_to_eat", ediblePct: 100, porosityClass: "none", kcalPer100g: 579, proteinPer100g: 21.2, carbsPer100g: 21.6, fatPer100g: 49.9, fiberPer100g: 12.5, sodiumMgPer100g: 1, source: "cfct", tier: 1, sourceCode: "CFCT-07-1-003", yieldCategory: null },
  { id: "20000000-0000-4000-8000-000000000042", name: "美式黑咖啡", aliases: ["黑咖啡", "冰美式"], category: "beverage", state: "ready_to_eat", ediblePct: 100, porosityClass: "none", kcalPer100g: 2, proteinPer100g: 0.1, carbsPer100g: 0, fatPer100g: 0, fiberPer100g: 0, sodiumMgPer100g: 2, source: "tfda", tier: 1, sourceCode: "TFDA-B-001", yieldCategory: null },
  { id: "20000000-0000-4000-8000-000000000043", name: "乳清蛋白粉", aliases: ["分离乳清蛋白", "Whey Protein"], category: "protein_lean", state: "dried", ediblePct: 100, porosityClass: "none", kcalPer100g: 393, proteinPer100g: 80.0, carbsPer100g: 8.0, fatPer100g: 4.5, fiberPer100g: 0, sodiumMgPer100g: 210, source: "usda_sr_legacy", tier: 2, sourceCode: "USDA-16160", yieldCategory: null },
  { id: "20000000-0000-4000-8000-000000000044", name: "牛油果", aliases: ["鳄梨", "Avocado"], category: "fruit", state: "raw", ediblePct: 74, porosityClass: "none", kcalPer100g: 160, proteinPer100g: 2.0, carbsPer100g: 8.5, fatPer100g: 14.7, fiberPer100g: 6.7, sodiumMgPer100g: 7, source: "usda_foundation", tier: 2, sourceCode: "USDA-171705", yieldCategory: null },
  { id: "20000000-0000-4000-8000-000000000045", name: "鸡胸肉(USDA生)", aliases: ["Chicken breast raw"], category: "protein_lean", state: "raw", ediblePct: 100, porosityClass: "dense", kcalPer100g: 120, proteinPer100g: 22.5, carbsPer100g: 0, fatPer100g: 2.6, fiberPer100g: 0, sodiumMgPer100g: 45, source: "usda_foundation", tier: 2, sourceCode: "USDA-171077", yieldCategory: "poultry_breast" },
  { id: "20000000-0000-4000-8000-000000000046", name: "熟意面", aliases: ["水煮意大利面", "Pasta cooked"], category: "grain_cooked", state: "cooked_boiled", ediblePct: 100, porosityClass: "none", kcalPer100g: 158, proteinPer100g: 5.8, carbsPer100g: 30.9, fatPer100g: 0.9, fiberPer100g: 1.8, sodiumMgPer100g: 1, source: "usda_sr_legacy", tier: 2, sourceCode: "USDA-20121", yieldCategory: "pasta_dry" },
  { id: "20000000-0000-4000-8000-000000000047", name: "烤三文鱼", aliases: ["香煎三文鱼", "Salmon baked"], category: "protein_fatty", state: "cooked_baked", ediblePct: 100, porosityClass: "dense", kcalPer100g: 206, proteinPer100g: 22.1, carbsPer100g: 0, fatPer100g: 12.4, fiberPer100g: 0, sodiumMgPer100g: 61, source: "usda_sr_legacy", tier: 2, sourceCode: "USDA-15209", yieldCategory: "fish" },
  { id: "20000000-0000-4000-8000-000000000048", name: "无糖花生酱", aliases: ["纯花生酱", "Peanut butter"], category: "nut_seed", state: "ready_to_eat", ediblePct: 100, porosityClass: "none", kcalPer100g: 598, proteinPer100g: 22.2, carbsPer100g: 22.3, fatPer100g: 51.4, fiberPer100g: 5.0, sodiumMgPer100g: 17, source: "usda_foundation", tier: 2, sourceCode: "USDA-172470", yieldCategory: null },
]);

// ---------------------------------------------------------------------------
// Utility & Normalizer Helpers
// ---------------------------------------------------------------------------

export function round1(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

export function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function clamp(value, min, max) {
  return Math.min(Math.max(Number(value), min), max);
}

export function normalizeGoal(value) {
  const clean = String(value || "cut").trim().toLowerCase();
  if (clean === "bulk" || clean === "gain") return "gain";
  if (clean === "maintain") return "maintain";
  return "cut";
}

export function normalizeBmrFormula(value) {
  const clean = String(value || "mifflin_st_jeor").trim().toLowerCase();
  if (clean === "tinsley" || clean === "tinsley_bw") return "tinsley_bw";
  if (clean === "katch" || clean === "katch_mcardle") return "katch_mcardle";
  return "mifflin_st_jeor";
}

export function normalizeOilSelection(oilTier = "normal", rinsed = false) {
  const rawTier = String(oilTier || "normal").trim().toLowerCase();
  if (rawTier === "rinsed") {
    return { oilTier: "normal", rinsed: true };
  }
  const normalizedTier = OIL_TIERS.includes(rawTier) ? rawTier : "normal";
  return { oilTier: normalizedTier, rinsed: Boolean(rinsed) };
}

export function formatDateInTimeZone(date = new Date(), timeZone = "Asia/Shanghai") {
  try {
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const formatted = formatter.format(date);
    if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) return formatted;
  } catch {
    // Fallback to UTC ISO date if invalid timezone string
  }
  return date.toISOString().slice(0, 10);
}

export function isValidIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function addDays(isoDate, deltaDays) {
  const base = new Date(`${isoDate}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + deltaDays);
  return base.toISOString().slice(0, 10);
}

export function diffDays(startIso, endIso) {
  const a = new Date(`${startIso}T00:00:00Z`).getTime();
  const b = new Date(`${endIso}T00:00:00Z`).getTime();
  return Math.round((b - a) / 86_400_000);
}

// ---------------------------------------------------------------------------
// 1. Yield Conversion, 2D Oil Absorption & 3 Physics Sanity Gates
// ---------------------------------------------------------------------------

export function calculateYieldConversion({
  grams,
  weightBasis = "edible",
  ediblePct = 100,
  yieldFactor = 1.0,
}) {
  const safeGrams = Math.max(0, Number(grams) || 0);
  const safeEdiblePct = clamp(Number(ediblePct) || 100, 1, 100);
  const safeYf = Number(yieldFactor) > 0 ? Number(yieldFactor) : 1.0;

  // W_edible = W_gross * ediblePct / 100
  const edibleGrams = weightBasis === "as_purchased" ? (safeGrams * safeEdiblePct) / 100 : safeGrams;
  // W_raw_equiv = W_cooked / YF
  const rawEquivGrams = edibleGrams / safeYf;

  return {
    edibleGrams: round1(edibleGrams),
    rawEquivGrams: round1(rawEquivGrams),
    ediblePct: safeEdiblePct,
    yieldFactor: round2(safeYf),
  };
}

export function isCookingOilItem(item) {
  if (!item || typeof item !== "object") return false;
  const source = String(item.source || "").toLowerCase();
  if (source === "ai_oil_estimate" || source === "oil_estimate") return true;
  const name = String(item.name || "").trim();
  if (!/^(烹调油|炒菜油|食用油|植物油|花生油|菜籽油|橄榄油|猪油|调和油|香油|麻油)/.test(name)) {
    return false;
  }
  const grams = Number(item.grams) || 0;
  const fat = Number(item.fatG ?? item.fat) || 0;
  if (grams > 0 && (fat / grams) * 100 >= 75) return true;
  return Number(item.basePer100g?.fatG) >= 75;
}

export function buildExplicitCookingOilItem({
  grams,
  oilTier = "normal",
  rinsed = false,
  source = "ai_oil_estimate",
  name = "烹调油（估算）",
  note = "",
}) {
  const normalized = normalizeOilSelection(oilTier, rinsed);
  const safeGrams = round1(clamp(Number(grams) || 0, 0, 150));
  const kcal = round1(safeGrams * ATWATER_KCAL.fat);
  const notes = [];
  if (note) {
    notes.push(String(note));
  } else {
    notes.push(`AI 结合菜品油度估算实际摄入烹调油约 ${safeGrams}g（+${kcal} kcal），可在确认卡或详情页直接微调`);
  }
  return {
    id: randomUUID(),
    name: String(name || "烹调油（估算）").trim().slice(0, 80),
    foodId: null,
    foodTier: null,
    state: "ready_to_eat",
    weightBasis: "edible",
    grams: safeGrams,
    rawEquivGrams: safeGrams,
    yieldFactor: 1.0,
    ediblePct: 100,
    porosityClass: "none",
    oilTier: normalized.oilTier,
    rinsed: normalized.rinsed,
    absorbedOilG: 0,
    kcal,
    proteinG: 0,
    carbsG: 0,
    fatG: safeGrams,
    basePer100g: { kcal: 900, proteinG: 0, carbsG: 0, fatG: 100 },
    source,
    needsConfirmation: false,
    verificationNotes: notes,
  };
}

export function calculateAbsorbedOil({
  rawEquivGrams,
  porosityClass = "none",
  state = "ready_to_eat",
  oilTier = "normal",
  rinsed = false,
}) {
  const normalized = normalizeOilSelection(oilTier, rinsed);
  const porosity = POROSITY_CLASSES.includes(porosityClass) ? porosityClass : "none";
  const foodState = FOOD_STATES.includes(state) ? state : "ready_to_eat";
  const baseRate = OIL_BASE_RATES[porosity]?.[foodState] ?? 0;
  const tierMult = OIL_TIER_MULTIPLIERS[normalized.oilTier] ?? 1.0;
  const rinseMult = normalized.rinsed ? RINSED_OIL_MULTIPLIER : 1.0;
  const effectiveRate = Math.min(MAX_OIL_ABSORPTION_RATE, baseRate * tierMult) * rinseMult;
  const absorbedOilG = Math.max(0, (Number(rawEquivGrams) || 0) * effectiveRate);
  return {
    absorbedOilG: round1(absorbedOilG),
    addedFatG: round1(absorbedOilG),
    addedKcal: round1(absorbedOilG * ATWATER_KCAL.fat),
    baseRate,
    oilTier: normalized.oilTier,
    rinsed: normalized.rinsed,
  };
}

export function checkAtwaterConsistency({ kcal, proteinG, carbsG, fatG, tolerance = 0.15 }) {
  const calc = proteinG * ATWATER_KCAL.protein + carbsG * ATWATER_KCAL.carbs + fatG * ATWATER_KCAL.fat;
  const declared = Number(kcal) || 0;
  const denom = Math.max(calc, declared, 1);
  const deviationPct = Math.abs(declared - calc) / denom;
  const passed = declared <= 20 && calc <= 20 ? true : deviationPct <= tolerance;
  return {
    declaredKcal: round1(declared),
    calculatedKcal: round1(calc),
    deviationPct: round1(deviationPct * 100),
    passed,
  };
}

export function verifyMealItem({
  rawItem,
  matchedFood = null,
  rawFoodFallback = null,
  yieldFactor = null,
  oilTier = "normal",
  rinsed = false,
  skipOilAbsorption = false,
}) {
  const normalizedOil = normalizeOilSelection(rawItem.oilTier ?? oilTier, rawItem.rinsed ?? rinsed);
  const state = FOOD_STATES.includes(rawItem.state) ? rawItem.state : matchedFood?.state || "ready_to_eat";
  const weightBasis = WEIGHT_BASES.includes(rawItem.weightBasis) ? rawItem.weightBasis : "edible";
  const grams = Math.max(0.1, Number(rawItem.grams) || 100);
  const ediblePct = Number(rawItem.ediblePct ?? matchedFood?.ediblePct ?? rawFoodFallback?.ediblePct ?? 100);
  const porosityClass = POROSITY_CLASSES.includes(rawItem.porosityClass)
    ? rawItem.porosityClass
    : matchedFood?.porosityClass || rawFoodFallback?.porosityClass || "none";

  const verificationNotes = [];
  let needsConfirmation = false;

  const aiEstimate = {
    kcal: Math.max(0, Number(rawItem.aiKcal ?? rawItem.kcal) || 0),
    proteinG: Math.max(0, Number(rawItem.aiProteinG ?? rawItem.proteinG ?? rawItem.protein) || 0),
    carbsG: Math.max(0, Number(rawItem.aiCarbsG ?? rawItem.carbsG ?? rawItem.carbs) || 0),
    fatG: Math.max(0, Number(rawItem.aiFatG ?? rawItem.fatG ?? rawItem.fat) || 0),
  };

  let baseKcal = aiEstimate.kcal;
  let baseProteinG = aiEstimate.proteinG;
  let baseCarbsG = aiEstimate.carbsG;
  let baseFatG = aiEstimate.fatG;
  let effectiveYield = yieldFactor && yieldFactor > 0 ? yieldFactor : 1.0;
  let foodId = null;
  let foodTier = null;
  let source = "ai_estimate";
  let category = "other";

  let conversion = calculateYieldConversion({
    grams,
    weightBasis,
    ediblePct,
    yieldFactor: effectiveYield,
  });

  let basePer100g = {
    kcal: grams > 0 ? round1((aiEstimate.kcal / grams) * 100) : 0,
    proteinG: grams > 0 ? round1((aiEstimate.proteinG / grams) * 100) : 0,
    carbsG: grams > 0 ? round1((aiEstimate.carbsG / grams) * 100) : 0,
    fatG: grams > 0 ? round1((aiEstimate.fatG / grams) * 100) : 0,
  };

  if (matchedFood && matchedFood.state === state) {
    foodId = matchedFood.id;
    foodTier = matchedFood.tier ?? 0;
    source = matchedFood.source || "catalog";
    category = matchedFood.category || "other";
    const factor = conversion.edibleGrams / 100;
    baseKcal = matchedFood.kcalPer100g * factor;
    baseProteinG = matchedFood.proteinPer100g * factor;
    baseCarbsG = matchedFood.carbsPer100g * factor;
    baseFatG = matchedFood.fatPer100g * factor;
    basePer100g = {
      kcal: round1(matchedFood.kcalPer100g),
      proteinG: round1(matchedFood.proteinPer100g),
      carbsG: round1(matchedFood.carbsPer100g),
      fatG: round1(matchedFood.fatPer100g),
    };
    verificationNotes.push(`命中同态食物库「${matchedFood.name}」(${source})`);
  } else if (rawFoodFallback && yieldFactor && yieldFactor > 0) {
    foodId = rawFoodFallback.id;
    foodTier = rawFoodFallback.tier ?? 1;
    source = `${rawFoodFallback.source || "catalog"}+yield`;
    category = rawFoodFallback.category || "other";
    const factor = conversion.rawEquivGrams / 100;
    baseKcal = rawFoodFallback.kcalPer100g * factor;
    baseProteinG = rawFoodFallback.proteinPer100g * factor;
    baseCarbsG = rawFoodFallback.carbsPer100g * factor;
    baseFatG = rawFoodFallback.fatPer100g * factor;
    basePer100g = {
      kcal: round1(rawFoodFallback.kcalPer100g / yieldFactor),
      proteinG: round1(rawFoodFallback.proteinPer100g / yieldFactor),
      carbsG: round1(rawFoodFallback.carbsPer100g / yieldFactor),
      fatG: round1(rawFoodFallback.fatPer100g / yieldFactor),
    };
    verificationNotes.push(
      `按生熟得率 ${round2(yieldFactor)} 折算生重 ${conversion.rawEquivGrams}g（参考「${rawFoodFallback.name}」）`,
    );
  } else {
    conversion = calculateYieldConversion({ grams, weightBasis, ediblePct, yieldFactor: 1.0 });
    effectiveYield = 1.0;
  }

  const isPureOil =
    category === "oil_fat" ||
    isCookingOilItem(rawItem) ||
    (/油/.test(String(rawItem.name || "")) && porosityClass === "none");
  const isAlreadyOiledCookedMatch = Boolean(
    matchedFood &&
      matchedFood.state === state &&
      (state === "cooked_stirfried" || state === "cooked_fried") &&
      Number(matchedFood.fatPer100g) >= 4.0,
  );
  // Conservative physical guard: stir-fried / baked / fried dishes must never default to 0% oil absorption
  const effectivePorosityClass =
    porosityClass === "none" &&
    OIL_COOKING_STATES.includes(state) &&
    !isPureOil &&
    !["grain_cooked", "beverage", "oil_fat"].includes(category)
      ? matchedFood?.porosityClass && matchedFood.porosityClass !== "none"
        ? matchedFood.porosityClass
        : rawFoodFallback?.porosityClass && rawFoodFallback.porosityClass !== "none"
          ? rawFoodFallback.porosityClass
          : "dense"
      : porosityClass;

  let oilCalc;
  let addedOilFatG = 0;
  let addedOilKcal = 0;

  if (skipOilAbsorption || isPureOil) {
    oilCalc = {
      absorbedOilG: 0,
      addedFatG: 0,
      addedKcal: 0,
      oilTier: normalizedOil.oilTier,
      rinsed: normalizedOil.rinsed,
    };
  } else if (isAlreadyOiledCookedMatch) {
    // Already-cooked stir-fried/fried catalog entries (e.g. 红烧茄子 14g fat/100g, 西红柿炒鸡蛋 8.4g)
    // already embed baseline normal-tier oil: apply only relative delta vs normal (never double-count!)
    const selectedOil = calculateAbsorbedOil({
      rawEquivGrams: conversion.edibleGrams,
      porosityClass: effectivePorosityClass,
      state,
      oilTier: normalizedOil.oilTier,
      rinsed: normalizedOil.rinsed,
    });
    const baselineOil = calculateAbsorbedOil({
      rawEquivGrams: conversion.edibleGrams,
      porosityClass: effectivePorosityClass,
      state,
      oilTier: "normal",
      rinsed: false,
    });
    const deltaG = round1(selectedOil.absorbedOilG - baselineOil.absorbedOilG);
    const clampedFat = Math.max(0, baseFatG + deltaG);
    addedOilFatG = round1(clampedFat - baseFatG);
    addedOilKcal = round1(addedOilFatG * ATWATER_KCAL.fat);
    // Normalize basePer100g to oil-free baseline so frontend 0ms oil-tier toggles never double-count
    if (conversion.edibleGrams > 0 && baselineOil.absorbedOilG > 0) {
      const baseOilPer100g = (baselineOil.absorbedOilG / conversion.edibleGrams) * 100;
      const strippedFat = Math.max(0, basePer100g.fatG - baseOilPer100g);
      const removedFat = basePer100g.fatG - strippedFat;
      basePer100g = {
        ...basePer100g,
        fatG: round1(strippedFat),
        kcal: round1(Math.max(0, basePer100g.kcal - removedFat * ATWATER_KCAL.fat)),
      };
    }
    oilCalc = {
      absorbedOilG: selectedOil.absorbedOilG,
      addedFatG: addedOilFatG,
      addedKcal: addedOilKcal,
      oilTier: selectedOil.oilTier,
      rinsed: selectedOil.rinsed,
    };
    if (addedOilFatG !== 0) {
      verificationNotes.push(
        `成品菜已含常规烹调油，按当前油度微调 ${addedOilFatG > 0 ? `+${addedOilFatG}` : addedOilFatG}g 油`,
      );
    }
  } else {
    oilCalc = calculateAbsorbedOil({
      rawEquivGrams: conversion.rawEquivGrams,
      porosityClass: effectivePorosityClass,
      state,
      oilTier: normalizedOil.oilTier,
      rinsed: normalizedOil.rinsed,
    });
    addedOilFatG = oilCalc.addedFatG;
    addedOilKcal = oilCalc.addedKcal;
  }

  const finalKcal = round1(Math.max(0, baseKcal + addedOilKcal));
  const finalProteinG = round1(baseProteinG);
  const finalCarbsG = round1(baseCarbsG);
  const finalFatG = round1(Math.max(0, baseFatG + addedOilFatG));

  if (!isAlreadyOiledCookedMatch && oilCalc.absorbedOilG > 0) {
    verificationNotes.push(
      `二维吸油矩阵计入约 ${oilCalc.absorbedOilG}g 烹调油（+${oilCalc.addedKcal} kcal）`,
    );
  }

  // Gate 1: Atwater calorie conservation (>15% alert)
  const atwater = checkAtwaterConsistency({
    kcal: finalKcal,
    proteinG: finalProteinG,
    carbsG: finalCarbsG,
    fatG: finalFatG,
    tolerance: 0.15,
  });
  if (!atwater.passed) {
    verificationNotes.push(`热量守恒偏差 ${atwater.deviationPct}%（建议复核三大营养素）`);
    needsConfirmation = true;
  }

  // Gate 2: Category energy density envelope + mass-conservation hydration check
  const envelope = CATEGORY_KCAL_ENVELOPES[category] || CATEGORY_KCAL_ENVELOPES.other;
  const kcalPer100g = conversion.edibleGrams > 0 ? (finalKcal / conversion.edibleGrams) * 100 : 0;
  if (kcalPer100g > envelope[1] * 1.15 || (kcalPer100g > 0 && kcalPer100g < envelope[0] * 0.7)) {
    verificationNotes.push(`能量密度 ${round1(kcalPer100g)} kcal/100g 超出常见区间`);
    needsConfirmation = true;
  }

  const dryMacroPer100g =
    conversion.edibleGrams > 0
      ? ((finalProteinG + finalCarbsG + finalFatG) / conversion.edibleGrams) * 100
      : 0;
  if (dryMacroPer100g > MAX_DRY_MACRO_G_PER_100G_PHYSICAL) {
    verificationNotes.push(
      `每 100g 宏量营养素合计 ${round1(dryMacroPer100g)}g 超过 100g 质量守恒上限，请复核克重或营养值`,
    );
    needsConfirmation = true;
  } else if (
    (state === "cooked_boiled" && dryMacroPer100g > MAX_DRY_MACRO_G_PER_100G_BOILED) ||
    (state === "cooked_steamed" && dryMacroPer100g > MAX_DRY_MACRO_G_PER_100G_STEAMED)
  ) {
    verificationNotes.push(
      `每 100g 干物质合计 ${round1(dryMacroPer100g)}g，含水率低于水煮/清蒸食物物理下限，疑似将干重热量误标为熟态`,
    );
    needsConfirmation = true;
  }

  // Gate 3: Dual-track cross-check (lookup+yield+oil vs AI independent estimate >40% deviation)
  if ((matchedFood || rawFoodFallback) && aiEstimate.kcal > 20 && finalKcal > 20) {
    const dualDiff = Math.abs(finalKcal - aiEstimate.kcal) / Math.max(finalKcal, aiEstimate.kcal, 1);
    if (dualDiff > 0.4) {
      needsConfirmation = true;
      verificationNotes.push(
        `查表折算 (${finalKcal} kcal) 与 AI 估算 (${round1(aiEstimate.kcal)} kcal) 偏差 ${round1(dualDiff * 100)}%，需确认分量或做法`,
      );
    }
  }

  return {
    id: rawItem.id || randomUUID(),
    name: String(rawItem.name || "未命名食材").trim().slice(0, 80),
    foodId,
    foodTier,
    state,
    weightBasis,
    grams: round1(grams),
    rawEquivGrams: conversion.rawEquivGrams,
    yieldFactor: round2(effectiveYield),
    ediblePct: conversion.ediblePct,
    porosityClass: effectivePorosityClass,
    oilTier: oilCalc.oilTier,
    rinsed: oilCalc.rinsed,
    absorbedOilG: oilCalc.absorbedOilG,
    kcal: finalKcal,
    proteinG: finalProteinG,
    carbsG: finalCarbsG,
    fatG: finalFatG,
    basePer100g,
    source,
    needsConfirmation,
    verificationNotes,
  };
}

// ---------------------------------------------------------------------------
// 2. GB 28050 Packaged Label Verification & kJ/kcal Auto-Conversion
// ---------------------------------------------------------------------------

export function verifyGb28050Label(input) {
  const basis = input.basis === "per_serving" ? "per_serving" : "per_100g";
  const servingSizeG = Math.max(1, Number(input.servingSizeG) || 100);
  const proteinG = Math.max(0, Number(input.proteinG ?? input.protein) || 0);
  const carbsG = Math.max(0, Number(input.carbsG ?? input.carbs) || 0);
  const fatG = Math.max(0, Number(input.fatG ?? input.fat) || 0);
  const fiberG = Math.max(0, Number(input.fiberG ?? input.fiber) || 0);
  const sodiumMg = Math.max(0, Number(input.sodiumMg) || 0);
  const rawEnergy = Math.max(0, Number(input.energyValue ?? input.kcal) || 0);
  const declaredUnit = String(input.energyUnit || "auto").trim().toLowerCase();

  const expectedKj = proteinG * GB28050_KJ.protein + carbsG * GB28050_KJ.carbs + fatG * GB28050_KJ.fat;
  const expectedKcal = proteinG * ATWATER_KCAL.protein + carbsG * ATWATER_KCAL.carbs + fatG * ATWATER_KCAL.fat;

  let originalUnit = declaredUnit === "kj" ? "kJ" : "kcal";
  let convertedFromKj = false;
  let energyKcal = rawEnergy;

  if (declaredUnit === "kj") {
    originalUnit = "kJ";
    convertedFromKj = true;
    energyKcal = rawEnergy / KJ_PER_KCAL;
  } else if (declaredUnit === "auto" && expectedKcal > 10) {
    const kjDiff = Math.abs(rawEnergy - expectedKj) / Math.max(expectedKj, 1);
    const kcalDiff = Math.abs(rawEnergy - expectedKcal) / Math.max(expectedKcal, 1);
    if (kjDiff < kcalDiff && rawEnergy > expectedKcal * 2.5) {
      originalUnit = "kJ";
      convertedFromKj = true;
      energyKcal = rawEnergy / KJ_PER_KCAL;
    }
  }

  const warnings = [];
  let blocked = false;
  let blockReason = null;

  const atwaterCheck = checkAtwaterConsistency({
    kcal: energyKcal,
    proteinG,
    carbsG,
    fatG,
    tolerance: 0.25,
  });

  const scaleTo100g = basis === "per_serving" ? 100 / servingSizeG : 1;
  const per100g = {
    kcal: round1(energyKcal * scaleTo100g),
    proteinG: round1(proteinG * scaleTo100g),
    carbsG: round1(carbsG * scaleTo100g),
    fatG: round1(fatG * scaleTo100g),
    fiberG: round1(fiberG * scaleTo100g),
    sodiumMg: round1(sodiumMg * scaleTo100g),
  };

  const scaleToServing = servingSizeG / 100;
  const perServing = {
    servingSizeG: round1(servingSizeG),
    kcal: round1(per100g.kcal * scaleToServing),
    proteinG: round1(per100g.proteinG * scaleToServing),
    carbsG: round1(per100g.carbsG * scaleToServing),
    fatG: round1(per100g.fatG * scaleToServing),
    fiberG: round1(per100g.fiberG * scaleToServing),
    sodiumMg: round1(per100g.sodiumMg * scaleToServing),
  };

  const macroSumPer100g = per100g.proteinG + per100g.carbsG + per100g.fatG;
  if (macroSumPer100g > 105) {
    blocked = true;
    blockReason = `三大营养素合计 ${round1(macroSumPer100g)}g/100g 超过物理上限，疑似营养表串列或识别有误`;
    warnings.push(blockReason);
  } else if (!atwaterCheck.passed) {
    blocked = true;
    blockReason = `标称热量与三大营养素折算偏差 ${atwaterCheck.deviationPct}%（超过 25% 阈值），已阻断直接入库，请手动核对标签数值`;
    warnings.push(blockReason);
  }

  if (convertedFromKj) {
    warnings.push(`已识别为千焦 (kJ)，按 GB 28050 ÷ ${KJ_PER_KCAL} 自动换算为千卡 (kcal)`);
  }

  return {
    name: String(input.name || input.productName || "未命名包装食品").trim().slice(0, 100),
    brand: String(input.brand || "").trim().slice(0, 80),
    barcode: input.barcode ? String(input.barcode).trim().slice(0, 64) : null,
    basis,
    servingSizeG: round1(servingSizeG),
    originalUnit,
    convertedFromKj,
    per100g,
    perServing,
    atwaterCheck,
    blocked,
    blockReason,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 3. Cold-Start BMR, Daily Targets & Safety Floors
// ---------------------------------------------------------------------------

export function estimateBmrKcal(profile) {
  const sex = profile.sex === "female" ? "female" : "male";
  const weightKg = clamp(Number(profile.weightKg) || 70, 30, 250);
  const heightCm = clamp(Number(profile.heightCm) || 175, 120, 230);
  const age = clamp(Number(profile.age) || 28, 14, 95);
  const bodyFatPct = profile.bodyFatPct != null ? Number(profile.bodyFatPct) : null;
  const formula = normalizeBmrFormula(profile.bmrFormula);

  // Katch-McArdle (McArdle 2010): 370 + 21.6 * FFM
  if (formula === "katch_mcardle" && bodyFatPct != null && bodyFatPct >= 4 && bodyFatPct <= 60) {
    const ffm = weightKg * (1 - bodyFatPct / 100);
    return Math.round(370 + 21.6 * ffm);
  }
  // Tinsley et al. (2019, JISSN) body-weight equation for resistance-trained individuals: 24.8 * BW + 10
  if (formula === "tinsley_bw") {
    return Math.round(24.8 * weightKg + 10);
  }
  // Mifflin-St Jeor (1990, AJCN): 10*W + 6.25*H - 5*A + (male ? 5 : -161)
  return Math.round(10 * weightKg + 6.25 * heightCm - 5 * age + (sex === "male" ? 5 : -161));
}

export function estimateFfmKg(profile) {
  const weightKg = clamp(Number(profile.weightKg) || 70, 30, 250);
  const bodyFatPct = profile.bodyFatPct != null ? Number(profile.bodyFatPct) : null;
  if (bodyFatPct != null && bodyFatPct >= 4 && bodyFatPct <= 60) {
    return weightKg * (1 - bodyFatPct / 100);
  }
  return weightKg * (profile.sex === "female" ? 0.74 : 0.82);
}

/**
 * Hodgdon & Beckett (1984) US Navy body-fat estimation from tape circumferences (cm).
 */
export function estimateBodyFatFromCircumference({ sex, heightCm, waistCm, neckCm, hipCm }) {
  const h = Number(heightCm);
  const w = Number(waistCm);
  const n = Number(neckCm);
  if (!Number.isFinite(h) || h < 120 || !Number.isFinite(w) || !Number.isFinite(n)) return null;
  const isFemale = sex === "female";
  if (isFemale) {
    const hip = Number(hipCm);
    if (!Number.isFinite(hip) || w + hip <= n) return null;
    const raw =
      495 / (1.29579 - 0.35004 * Math.log10(w + hip - n) + 0.221 * Math.log10(h)) - 450;
    if (!Number.isFinite(raw)) return null;
    return { bodyFatPct: round1(clamp(raw, 4, 60)), method: "us_navy_1984" };
  }
  if (w <= n) return null;
  const raw =
    495 / (1.0324 - 0.19077 * Math.log10(w - n) + 0.15456 * Math.log10(h)) - 450;
  if (!Number.isFinite(raw)) return null;
  return { bodyFatPct: round1(clamp(raw, 4, 60)), method: "us_navy_1984" };
}

export function resolveStepBandFromSteps(dailySteps) {
  const steps = Number(dailySteps);
  if (!Number.isFinite(steps) || steps < 5000) return "sedentary";
  if (steps < 7500) return "light";
  if (steps < 10000) return "moderate";
  if (steps < 12500) return "active";
  return "very_active";
}

export function estimateDecomposedTdee({
  profile,
  dailySteps,
  neatBand,
  trainingSessionsPerWeek,
  sessionDurationMin = 55,
  waistCm,
  neckCm,
  hipCm,
  bodyFatPct,
  physiqueHint,
  selfReportedMaintenanceKcal,
}) {
  const sex = profile?.sex === "female" ? "female" : "male";
  const weightKg = clamp(Number(profile?.weightKg) || 70, 30, 250);
  const heightCm = clamp(Number(profile?.heightCm) || 175, 120, 230);

  let resolvedBodyFatPct = null;
  let bodyFatSource = "none";
  const explicitBf = bodyFatPct !== undefined && bodyFatPct !== null ? Number(bodyFatPct) : NaN;
  if (Number.isFinite(explicitBf) && explicitBf >= 4 && explicitBf <= 60) {
    resolvedBodyFatPct = round1(explicitBf);
    bodyFatSource = "explicit";
  } else {
    const navy = estimateBodyFatFromCircumference({ sex, heightCm, waistCm, neckCm, hipCm });
    if (navy) {
      resolvedBodyFatPct = navy.bodyFatPct;
      bodyFatSource = navy.method;
    } else if (profile?.bodyFatPct != null && Number.isFinite(Number(profile.bodyFatPct)) && Number(profile.bodyFatPct) >= 4 && Number(profile.bodyFatPct) <= 60) {
      resolvedBodyFatPct = round1(Number(profile.bodyFatPct));
      bodyFatSource = "profile";
    } else if (physiqueHint && ACE_PHYSIQUE_BF_MIDPOINTS[sex]?.[physiqueHint] != null) {
      resolvedBodyFatPct = ACE_PHYSIQUE_BF_MIDPOINTS[sex][physiqueHint];
      bodyFatSource = "ace_physique_estimate";
    }
  }

  const bmrFormulaUsed = resolvedBodyFatPct != null ? "katch_mcardle" : normalizeBmrFormula(profile?.bmrFormula);
  const bmrKcal = estimateBmrKcal({ ...profile, bodyFatPct: resolvedBodyFatPct, bmrFormula: bmrFormulaUsed });

  const resolvedNeatBand = NEAT_STEP_BAND_PAL[neatBand]
    ? neatBand
    : Number.isFinite(Number(dailySteps)) && Number(dailySteps) > 0
      ? resolveStepBandFromSteps(Number(dailySteps))
      : NEAT_STEP_BAND_PAL[profile?.activityLevel]
        ? profile.activityLevel
        : "light";
  const neatPal = NEAT_STEP_BAND_PAL[resolvedNeatBand];

  const sessions = clamp(Number(trainingSessionsPerWeek ?? 3), 0, 14);
  const durationH = clamp(Number(sessionDurationMin ?? 55), 15, 180) / 60;
  const netSessionKcal = RESISTANCE_TRAINING_NET_MET * weightKg * durationH;
  const exerciseDailyKcal = Math.round((sessions * netSessionKcal * PONTZER_NET_RETENTION) / 7);
  const formulaTdeeKcal = Math.round(bmrKcal * neatPal + exerciseDailyKcal);

  const selfReportNum = Number(selfReportedMaintenanceKcal);
  const hasSelfReport = Number.isFinite(selfReportNum) && selfReportNum >= 1100 && selfReportNum <= 5000;
  const recommendedTdeeKcal = hasSelfReport ? Math.round(selfReportNum) : formulaTdeeKcal;

  return {
    bmrKcal,
    bmrFormulaUsed,
    bodyFatPct: resolvedBodyFatPct,
    bodyFatSource,
    resolvedNeatBand,
    neatPal,
    trainingSessionsPerWeek: sessions,
    exerciseDailyKcal,
    formulaTdeeKcal,
    recommendedTdeeKcal,
    source: hasSelfReport ? "self_reported" : "decomposed_formula",
  };
}

export function calculateSafetyFloors(profile, baseTargetKcal = null) {
  const sex = profile.sex === "female" ? "female" : "male";
  const weightKg = clamp(Number(profile.weightKg) || 70, 30, 250);
  const goal = normalizeGoal(profile.goal);
  const bmr = estimateBmrKcal(profile);
  const ffm = estimateFfmKg(profile);

  // IOC 2023 REDs Consensus Statement minimum safe energy availability floor
  const minKcal = Math.round(Math.max(bmr, ffm * (sex === "male" ? 25 : 30), sex === "male" ? 1500 : 1200));
  // ISSN (2017) / Helms et al. (2014) lean mass retention protein floor
  const minProteinG = Math.round(weightKg * (goal === "cut" ? 1.8 : 1.6));
  const referenceKcal = baseTargetKcal || Math.max(minKcal, Math.round(bmr * (ACTIVITY_MULTIPLIERS[profile.activityLevel] || 1.55)));
  // Hormonal health fat floors: regular max(0.6 g/kg, 20% kcal), emergency single-day >= 0.5 g/kg
  const minFatRegularG = Math.round(Math.max(weightKg * 0.6, (referenceKcal * 0.2) / ATWATER_KCAL.fat));
  const minFatEmergencyG = Math.round(weightKg * 0.5);
  // Maximum daily remediation deduction: min(15% target, 300 kcal), never breaching minKcal
  const maxDailyDeductionKcal = Math.max(
    0,
    Math.round(Math.min(referenceKcal * 0.15, 300, Math.max(0, referenceKcal - minKcal))),
  );

  return {
    bmrKcal: bmr,
    ffmKg: round1(ffm),
    minKcal,
    minProteinG,
    minFatRegularG,
    minFatEmergencyG,
    maxDailyDeductionKcal,
  };
}

export function calculateDailyTargets(profile, { dayType = "rest", remediationDeltaKcal = 0, trainingDaysPerWeek = null } = {}) {
  const weightKg = clamp(Number(profile.weightKg) || 70, 30, 250);
  const bmr = estimateBmrKcal(profile);
  const activityMult = ACTIVITY_MULTIPLIERS[profile.activityLevel] || ACTIVITY_MULTIPLIERS.moderate;
  const coldStartTdee = Math.round(bmr * activityMult);
  const tdee = profile.currentTdeeKcal && profile.currentTdeeKcal > 800
    ? Math.round(profile.currentTdeeKcal)
    : coldStartTdee;

  const goal = normalizeGoal(profile.goal);
  let ratePct = Number(profile.goalRatePct);
  if (!Number.isFinite(ratePct)) {
    ratePct = goal === "cut" ? -18 : goal === "gain" ? 10 : 0;
  }
  // Barakat et al. (2020): allow mild recomposition deficit (-5%..-15%) in cut mode
  if (goal === "cut") ratePct = clamp(ratePct, -25, -5);
  else if (goal === "gain") ratePct = clamp(ratePct, 5, 15);
  else ratePct = 0;

  const rawBaseTarget = Math.round(tdee * (1 + ratePct / 100));
  const floors = calculateSafetyFloors(profile, rawBaseTarget);
  let baseKcal = Math.max(rawBaseTarget, floors.minKcal);

  // Weekly-conserved training-day vs rest-day carb tilt (never restricts pre-workout protein)
  let dayTiltKcal = 0;
  const nTrain = clamp(Math.round(Number(trainingDaysPerWeek ?? profile.trainingDaysPerWeek ?? 3)), 0, 7);
  const nRest = 7 - nTrain;
  if (profile.trainingDayCarbSplit && nTrain >= 1 && nRest >= 1) {
    const desiredTrainBonus = Math.round(baseKcal * 0.08);
    const maxRestDrop = Math.max(0, baseKcal - floors.minKcal);
    const actualRestDrop = Math.min(maxRestDrop, Math.round((desiredTrainBonus * nTrain) / nRest));
    const actualTrainBonus = Math.round((actualRestDrop * nRest) / nTrain);
    dayTiltKcal = dayType === "training" ? actualTrainBonus : -actualRestDrop;
  }
  baseKcal = Math.max(floors.minKcal, baseKcal + dayTiltKcal);

  const delta = Number(remediationDeltaKcal) || 0;
  const kcal = Math.max(floors.minKcal, Math.round(baseKcal + delta));

  const targetProteinPerKg = clamp(Number(profile.proteinGPerKg) || 2.0, goal === "cut" ? 1.8 : 1.6, 3.0);
  const proteinG = Math.max(floors.minProteinG, Math.round(weightKg * targetProteinPerKg));

  const targetFatPerKg = clamp(Number(profile.fatGPerKg) || 0.75, 0.5, 1.5);
  const fatFloor = delta < 0 ? floors.minFatEmergencyG : floors.minFatRegularG;
  const fatG = Math.max(fatFloor, Math.round(weightKg * targetFatPerKg));

  const remainingForCarbsKcal = Math.max(0, kcal - proteinG * ATWATER_KCAL.protein - fatG * ATWATER_KCAL.fat);
  const carbsG = Math.round(remainingForCarbsKcal / ATWATER_KCAL.carbs);

  return {
    kcal,
    proteinG,
    carbsG,
    fatG,
    baseKcal,
    tdeeKcal: tdee,
    goalRatePct: ratePct,
    remediationDeltaKcal: Math.round(kcal - baseKcal),
    source: profile.currentTdeeKcal ? "calibrated" : "cold_start",
  };
}

// ---------------------------------------------------------------------------
// 4. Deterministic Post-Feast Remediation Engine (IOC 2023 + ACSM + Pontzer 2021)
// ---------------------------------------------------------------------------

export function calculateRemediationPreview({
  profile,
  triggerDate,
  excessKcal,
  proteinDeficitG = 0,
  spreadDays = 3,
  baseTargetKcal = null,
}) {
  const safeExcess = Math.max(0, Math.round(Number(excessKcal) || 0));
  const weightKg = clamp(Number(profile.weightKg) || 70, 30, 250);
  const baseTargets = calculateDailyTargets(profile, { dayType: "rest" });
  const refKcal = baseTargetKcal || baseTargets.baseKcal;
  const floors = calculateSafetyFloors(profile, refKcal);
  const weeklyTarget = Math.max(refKcal * 7, 1);
  const weeklyImpactPct = round1((safeExcess / weeklyTarget) * 100);
  const safeSpreadDays = clamp(Math.round(Number(spreadDays) || 3), 2, 4);

  const buildAdjustments = (kcalToSpread, daysCount, exercise = null) => {
    if (kcalToSpread <= 0 || daysCount <= 0 || floors.maxDailyDeductionKcal <= 0) {
      return { dailyAdjustments: [], totalDeductedKcal: 0, writtenOffKcal: kcalToSpread };
    }
    const perDayRaw = Math.ceil(kcalToSpread / daysCount);
    const perDayCapped = Math.min(perDayRaw, floors.maxDailyDeductionKcal);
    const dailyAdjustments = [];
    let remaining = kcalToSpread;

    for (let i = 1; i <= daysCount && remaining > 0; i += 1) {
      const date = addDays(triggerDate, i);
      const deduction = Math.min(perDayCapped, remaining);
      remaining -= deduction;
      const targetKcal = Math.max(floors.minKcal, refKcal - deduction);
      const actualDelta = -(refKcal - targetKcal);
      const targetProteinG = Math.max(floors.minProteinG, baseTargets.proteinG);
      const targetFatG = Math.max(
        floors.minFatRegularG,
        Math.min(baseTargets.fatG, Math.round((targetKcal * 0.25) / ATWATER_KCAL.fat)),
      );
      const targetCarbsG = Math.max(
        0,
        Math.round((targetKcal - targetProteinG * ATWATER_KCAL.protein - targetFatG * ATWATER_KCAL.fat) / ATWATER_KCAL.carbs),
      );

      dailyAdjustments.push({
        date,
        deltaKcal: actualDelta,
        targetKcal,
        targetProteinG,
        targetCarbsG,
        targetFatG,
        exerciseKcalNet: i === 1 && exercise ? exercise.effectiveNetKcal : 0,
        exerciseSuggestion: i === 1 && exercise ? `${exercise.activity} ${exercise.durationMin} 分钟` : null,
      });
    }

    const totalDeductedKcal = dailyAdjustments.reduce((sum, item) => sum + Math.abs(item.deltaKcal), 0);
    const writtenOffKcal = Math.max(0, kcalToSpread - totalDeductedKcal);
    return { dailyAdjustments, totalDeductedKcal, writtenOffKcal };
  };

  const optionA = {
    code: "A",
    key: REMEDIATION_OPTIONS.A,
    title: "一键翻篇",
    description: safeExcess > 0
      ? `本周预算仅浮动 ${weeklyImpactPct}%，明天照常吃就能自然消化`
      : "今日未超标，保持正常节奏即可",
    recommended: true,
    spreadDays: 0,
    dailyDeltaKcal: 0,
    totalDeductedKcal: 0,
    exerciseNetKcal: 0,
    exerciseSuggestion: null,
    writtenOffKcal: safeExcess,
    dailyAdjustments: [],
  };

  const planB = buildAdjustments(safeExcess, safeSpreadDays);
  const perDayDeltaB = planB.dailyAdjustments[0]?.deltaKcal ?? 0;
  const optionB = {
    code: "B",
    key: REMEDIATION_OPTIONS.B,
    title: `未来 ${safeSpreadDays} 天温和微调`,
    description: planB.dailyAdjustments.length > 0
      ? `每天微调约 ${Math.abs(perDayDeltaB)} kcal，严守蛋白与代谢底线${planB.writtenOffKcal > 0 ? `，余下 ${planB.writtenOffKcal} kcal 直接核销` : ""}`
      : "已接近代谢保护底线，建议直接翻篇不扣减",
    recommended: false,
    spreadDays: planB.dailyAdjustments.length,
    dailyDeltaKcal: perDayDeltaB,
    totalDeductedKcal: planB.totalDeductedKcal,
    exerciseNetKcal: 0,
    exerciseSuggestion: null,
    writtenOffKcal: planB.writtenOffKcal,
    dailyAdjustments: planB.dailyAdjustments,
  };

  // ACSM net MET excluding 1 MET resting * 0.72 Pontzer (2021) compensation retention, capped <= 300 kcal
  const durationMin = safeExcess >= 450 ? 45 : safeExcess >= 250 ? 35 : 25;
  const durationHours = durationMin / 60;
  const grossKcal = Math.round(BRISK_WALK_MET * weightKg * durationHours);
  const netKcalBeforeComp = Math.round((BRISK_WALK_MET - 1) * weightKg * durationHours);
  const effectiveNetKcal = safeExcess > 0
    ? Math.min(EXERCISE_NET_CAP_KCAL, Math.round(netKcalBeforeComp * PONTZER_NET_RETENTION), safeExcess)
    : 0;
  const exerciseSuggestion = effectiveNetKcal > 0
    ? {
        activity: "快走",
        met: BRISK_WALK_MET,
        durationMin,
        grossKcal,
        netKcalBeforeComp,
        effectiveNetKcal,
      }
    : null;
  const remainingAfterExercise = Math.max(0, safeExcess - effectiveNetKcal);
  const spreadDaysC = Math.min(safeSpreadDays, remainingAfterExercise > 0 ? Math.max(2, safeSpreadDays - 1) : 0);
  const planC = buildAdjustments(remainingAfterExercise, spreadDaysC, exerciseSuggestion);
  const perDayDeltaC = planC.dailyAdjustments[0]?.deltaKcal ?? 0;
  const optionC = {
    code: "C",
    key: REMEDIATION_OPTIONS.C,
    title: "吃动轻组合",
    description: exerciseSuggestion
      ? `快走 ${durationMin} 分钟（扣代偿净耗 ${effectiveNetKcal} kcal）${planC.dailyAdjustments.length > 0 ? ` + 未来 ${planC.dailyAdjustments.length} 天温和微调` : ""}`
      : "今日无需额外运动补救",
    recommended: false,
    spreadDays: planC.dailyAdjustments.length,
    dailyDeltaKcal: perDayDeltaC,
    totalDeductedKcal: planC.totalDeductedKcal,
    exerciseNetKcal: effectiveNetKcal,
    exerciseSuggestion,
    writtenOffKcal: planC.writtenOffKcal,
    dailyAdjustments: planC.dailyAdjustments,
  };

  const safeProteinDeficit = Math.max(0, round1(Number(proteinDeficitG) || 0));
  const proteinRescue = safeProteinDeficit > 15
    ? {
        triggered: true,
        proteinDeficitG: safeProteinDeficit,
        suggestion: safeProteinDeficit >= 25
          ? "蛋白缺口较大，可补 1 勺分离乳清蛋白（约 120 kcal / 24g 蛋白）"
          : "可补 1 杯无糖脱脂希腊酸奶或 2 个蛋白（约 90 kcal / 16g 蛋白）",
      }
    : null;

  return {
    triggerDate,
    excessKcal: safeExcess,
    spreadDays: safeSpreadDays,
    weeklyImpactPct,
    safetyFloors: floors,
    proteinRescue,
    options: [optionA, optionB, optionC],
  };
}

// ---------------------------------------------------------------------------
// 5. 20-Day EMA Weight Trend & Dynamic TDEE Calibration with 4 Guardrails
// ---------------------------------------------------------------------------

export function calculateTrendAndCalibration({
  profile,
  weightLogs = [],
  dailyCaloriesByDate = new Map(),
  dailyLowConfCaloriesByDate = new Map(),
  dayStatusesByDate = new Map(),
  days = 20,
  todayDate,
}) {
  const safeDays = clamp(Math.round(Number(days) || 20), 7, 90);
  const endDate = isValidIsoDate(todayDate) ? todayDate : formatDateInTimeZone(new Date(), profile.timezone);
  const sortedWeights = [...weightLogs]
    .filter((w) => isValidIsoDate(w.logDate) && Number.isFinite(Number(w.weightKg)))
    .sort((a, b) => a.logDate.localeCompare(b.logDate));

  const weightByDate = new Map(sortedWeights.map((w) => [w.logDate, w]));
  const earliestWeightDate = sortedWeights[0]?.logDate || addDays(endDate, -(safeDays - 1));
  const calcStartDate = earliestWeightDate < addDays(endDate, -(safeDays - 1))
    ? earliestWeightDate
    : addDays(endDate, -(safeDays - 1));

  const totalSpan = Math.max(0, diffDays(calcStartDate, endDate));
  const fullSeries = [];
  let prevEma = null;

  for (let i = 0; i <= totalSpan; i += 1) {
    const date = addDays(calcStartDate, i);
    const actual = weightByDate.get(date) || null;
    let effectiveWeight = actual ? Number(actual.weightKg) : null;
    let interpolated = false;
    let winsorized = false;

    if (effectiveWeight == null && sortedWeights.length > 0) {
      let prevPoint = null;
      let nextPoint = null;
      for (const item of sortedWeights) {
        if (item.logDate < date) prevPoint = item;
        else if (item.logDate > date) {
          nextPoint = item;
          break;
        }
      }
      if (prevPoint && nextPoint) {
        const span = Math.max(1, diffDays(prevPoint.logDate, nextPoint.logDate));
        const offset = diffDays(prevPoint.logDate, date);
        const ratio = offset / span;
        effectiveWeight = Number(prevPoint.weightKg) + (Number(nextPoint.weightKg) - Number(prevPoint.weightKg)) * ratio;
        interpolated = true;
      } else if (prevPoint) {
        effectiveWeight = Number(prevPoint.weightKg);
        interpolated = true;
      }
    }

    if (effectiveWeight != null) {
      let emaInput = effectiveWeight;
      if (prevEma != null && actual && Math.abs(effectiveWeight - prevEma) > EMA_WINSORIZE_KG) {
        winsorized = true;
        emaInput = prevEma + Math.sign(effectiveWeight - prevEma) * EMA_WINSORIZE_KG;
      }
      prevEma = prevEma == null ? emaInput : EMA_ALPHA * emaInput + (1 - EMA_ALPHA) * prevEma;
    }

    fullSeries.push({
      date,
      rawWeightKg: actual ? round2(actual.weightKg) : null,
      emaWeightKg: prevEma != null ? round2(prevEma) : null,
      winsorized,
      interpolated: actual ? false : interpolated,
      bodyFatPct: actual?.bodyFatPct != null ? round1(actual.bodyFatPct) : null,
      source: actual?.source || null,
    });
  }

  const windowStart = addDays(endDate, -(safeDays - 1));
  const series = fullSeries.filter((point) => point.date >= windowStart);

  const latestActual = sortedWeights[sortedWeights.length - 1] || null;
  const prevActual = sortedWeights.length >= 2 ? sortedWeights[sortedWeights.length - 2] : null;
  const latestEmaPoint = [...fullSeries].reverse().find((p) => p.emaWeightKg != null) || null;
  const emaByDate = new Map(fullSeries.map((p) => [p.date, p.emaWeightKg]));
  const ema7dAgo = emaByDate.get(addDays(endDate, -7));
  const weeklyDeltaKg = latestEmaPoint?.emaWeightKg != null && ema7dAgo != null
    ? round2(latestEmaPoint.emaWeightKg - ema7dAgo)
    : null;
  const syncedToday = weightByDate.has(endDate);

  let fluctuation = null;
  if (latestActual && latestEmaPoint) {
    const deltaKg = prevActual ? round2(latestActual.weightKg - prevActual.weightKg) : 0;
    const emaDeltaKg = round2(latestActual.weightKg - latestEmaPoint.emaWeightKg);
    let status = "normal";
    let likelyWaterRetention = false;
    let label = "平稳波动";
    let explanation = "称重在正常生理波动范围内，继续参考平滑趋势线即可。";
    if (emaDeltaKg >= 0.7 || deltaKg >= 0.8) {
      status = "water_spike";
      likelyWaterRetention = true;
      label = "短期储水波动";
      explanation = `昨日体重较趋势线高 ${emaDeltaKg > 0 ? `+${emaDeltaKg}` : emaDeltaKg} kg，大概率来自高碳水、偏咸外食或力训后肌糖原储水，非真实涨脂。`;
    } else if (emaDeltaKg <= -0.7 || deltaKg <= -0.8) {
      status = "water_drop";
      likelyWaterRetention = false;
      label = "短期水分回落";
      explanation = `体重较趋势线低 ${emaDeltaKg} kg，可能受前日低碳水或水分排出影响，以 20 日平滑趋势为准。`;
    }
    fluctuation = {
      date: latestActual.logDate,
      deltaKg,
      emaDeltaKg,
      status,
      likelyWaterRetention,
      label,
      explanation,
    };
  }

  const bmr = estimateBmrKcal(profile);
  const coldStartTdee = Math.round(bmr * (ACTIVITY_MULTIPLIERS[profile.activityLevel] || 1.55));
  const previousTdeeKcal = profile.currentTdeeKcal ? Math.round(profile.currentTdeeKcal) : coldStartTdee;

  const allDates = [
    ...sortedWeights.map((w) => w.logDate),
    ...dailyCaloriesByDate.keys(),
  ].filter(isValidIsoDate).sort();
  const daysTracked = allDates.length > 0 ? diffDays(allDates[0], endDate) + 1 : 0;

  const last7Dates = Array.from({ length: 7 }, (_, idx) => addDays(endDate, -idx));
  const weighInsLast7d = last7Dates.filter((d) => weightByDate.has(d)).length;
  let completeMealDaysLast7d = 0;
  let totalKcal7d = 0;
  let lowConfKcal7d = 0;

  for (const d of last7Dates) {
    const status = dayStatusesByDate.get(d)?.dayStatus || "complete";
    const kcal = Number(dailyCaloriesByDate.get(d) || 0);
    if (status === "complete" && kcal > 0) {
      completeMealDaysLast7d += 1;
      totalKcal7d += kcal;
      lowConfKcal7d += Number(dailyLowConfCaloriesByDate.get(d) || 0);
    }
  }

  const last14Dates = Array.from({ length: 14 }, (_, idx) => addDays(endDate, -idx));
  let validIntakeSum14d = 0;
  let validIntakeDays14d = 0;
  let excludedDaysLast14d = 0;
  let recentFeastWithin7d = false;

  for (const d of last14Dates) {
    const status = dayStatusesByDate.get(d)?.dayStatus || "complete";
    if (status === "feast" && diffDays(d, endDate) <= 7) recentFeastWithin7d = true;
    if (status !== "complete") {
      excludedDaysLast14d += 1;
      continue;
    }
    const kcal = Number(dailyCaloriesByDate.get(d) || 0);
    if (kcal > 0) {
      validIntakeSum14d += kcal;
      validIntakeDays14d += 1;
    }
  }

  const lowConfidenceKcalShare = totalKcal7d > 0 ? round2(lowConfKcal7d / totalKcal7d) : 0;
  const recentGoalChange = profile.goalChangedAt
    ? (Date.now() - new Date(profile.goalChangedAt).getTime()) / 86_400_000 <= 14
    : false;
  const dampingLambda = recentGoalChange || recentFeastWithin7d || lowConfidenceKcalShare > TDEE_LOW_CONFIDENCE_SHARE_LIMIT
    ? TDEE_BASE_DAMPING_LAMBDA / 2
    : TDEE_BASE_DAMPING_LAMBDA;

  const emaEnd = emaByDate.get(endDate);
  const emaStart = emaByDate.get(addDays(endDate, -13));

  let status = "calibrated";
  let skipReason = null;
  let statusNote = "已根据近 14 天真实趋势平滑校准每日消耗";
  let nextAdjustLabel = "下周日自动复核";
  let observedTdeeKcal = null;
  let recommendedTdeeKcal = previousTdeeKcal;
  let weeklyDeltaKcal = 0;
  let clamped = false;

  if (daysTracked < TDEE_COLD_START_DAYS) {
    let earlyMatched = false;
    if (
      daysTracked >= 7 &&
      weighInsLast7d >= 4 &&
      completeMealDaysLast7d >= 5 &&
      !recentFeastWithin7d &&
      emaEnd != null &&
      ema7dAgo != null &&
      lowConfidenceKcalShare <= TDEE_LOW_CONFIDENCE_SHARE_LIMIT
    ) {
      const avgIntake7d = totalKcal7d / completeMealDaysLast7d;
      const observed7d = Math.round(avgIntake7d - ((emaEnd - ema7dAgo) * KCAL_PER_KG_BODY_MASS) / 7);
      if (Math.abs(observed7d - previousTdeeKcal) >= 200) {
        status = "early_check";
        observedTdeeKcal = observed7d;
        const rawDelta = Math.round(0.15 * (observed7d - previousTdeeKcal));
        const maxStep = Math.round(Math.min(120, previousTdeeKcal * 0.05));
        weeklyDeltaKcal = clamp(rawDelta, -maxStep, maxStep);
        clamped = Math.abs(rawDelta) > maxStep;
        recommendedTdeeKcal = previousTdeeKcal + weeklyDeltaKcal;
        statusNote = `前 7 天趋势显示初始估算偏差较大，建议先微调 ${weeklyDeltaKcal > 0 ? `+${weeklyDeltaKcal}` : weeklyDeltaKcal} kcal/日`;
        nextAdjustLabel = "可提前纠偏";
        skipReason = null;
        earlyMatched = true;
      }
    }
    if (!earlyMatched) {
      status = "cold_start_locked";
      const remain = Math.max(1, TDEE_COLD_START_DAYS - daysTracked);
      skipReason = `前 ${TDEE_COLD_START_DAYS} 天为冷启动观察期（当前第 ${daysTracked} 天），暂不自动调整热量基准`;
      statusNote = "冷启动观察中，先稳定记录称重与餐次";
      nextAdjustLabel = `还需 ${remain} 天解锁动态校准`;
    }
  } else if (weighInsLast7d < TDEE_MIN_WEIGH_INS_7D) {
    status = "insufficient_data";
    skipReason = `近 7 天称重仅 ${weighInsLast7d} 天（需至少 ${TDEE_MIN_WEIGH_INS_7D} 天），本周跳过动态校准`;
    statusNote = "本周称重天数不足，维持当前热量基准";
    nextAdjustLabel = `再记 ${TDEE_MIN_WEIGH_INS_7D - weighInsLast7d} 次称重解锁`;
  } else if (completeMealDaysLast7d < TDEE_MIN_COMPLETE_DAYS_7D) {
    status = "insufficient_data";
    skipReason = `近 7 天完整记餐仅 ${completeMealDaysLast7d} 天（需至少 ${TDEE_MIN_COMPLETE_DAYS_7D} 天，已剔除聚餐与残缺日），本周跳过动态校准`;
    statusNote = "本周完整记餐不足，暂维持当前热量基准";
    nextAdjustLabel = `再记 ${TDEE_MIN_COMPLETE_DAYS_7D - completeMealDaysLast7d} 天完整饮食解锁`;
  } else if (emaEnd == null || emaStart == null || validIntakeDays14d < 7) {
    status = "insufficient_data";
    skipReason = "14 天连续趋势样本不足，暂维持当前热量基准";
    statusNote = "14 天趋势样本积累中，暂维持当前热量基准";
    nextAdjustLabel = "连续记录满 14 天自动更新";
  } else {
    const avgIntake14d = validIntakeSum14d / validIntakeDays14d;
    const weightChangeKg = emaEnd - emaStart;
    observedTdeeKcal = Math.round(avgIntake14d - (weightChangeKg * KCAL_PER_KG_BODY_MASS) / 14);
    const rawDelta = Math.round(dampingLambda * (observedTdeeKcal - previousTdeeKcal));
    const maxStep = Math.round(Math.min(TDEE_MAX_WEEKLY_DELTA_KCAL, previousTdeeKcal * TDEE_MAX_WEEKLY_DELTA_PCT));
    weeklyDeltaKcal = clamp(rawDelta, -maxStep, maxStep);
    clamped = Math.abs(rawDelta) > maxStep;
    recommendedTdeeKcal = previousTdeeKcal + weeklyDeltaKcal;
    statusNote = weeklyDeltaKcal === 0
      ? "实际体重变化与预期一致，热量基准维持稳定"
      : `已按平滑趋势微调 ${weeklyDeltaKcal > 0 ? `+${weeklyDeltaKcal}` : weeklyDeltaKcal} kcal/日`;
  }

  return {
    days: safeDays,
    series,
    latestWeightKg: latestActual ? round2(latestActual.weightKg) : null,
    latestEmaKg: latestEmaPoint?.emaWeightKg ?? null,
    weeklyDeltaKg,
    syncedToday,
    fluctuation,
    calibration: {
      status,
      statusNote,
      nextAdjustLabel,
      daysTracked,
      minColdStartDays: TDEE_COLD_START_DAYS,
      weighInsLast7d,
      minWeighIns7d: TDEE_MIN_WEIGH_INS_7D,
      completeMealDaysLast7d,
      minCompleteDays7d: TDEE_MIN_COMPLETE_DAYS_7D,
      excludedDaysLast14d,
      lowConfidenceKcalShare,
      dampingLambda,
      estimatedTdeeKcal: recommendedTdeeKcal,
      previousTdeeKcal,
      observedTdeeKcal,
      recommendedTdeeKcal,
      weeklyDeltaKcal,
      clamped,
      skipReason,
      canApplyCalibration: (status === "calibrated" || status === "early_check") && Math.abs(weeklyDeltaKcal) >= 25,
      tdeeSource: profile.currentTdeeKcal ? "calibrated" : "cold_start",
    },
  };
}

// ---------------------------------------------------------------------------
// 6. Contextual Daily Suggestion & Meal Aggregation
// ---------------------------------------------------------------------------

export function appendDayStatusTag(existingNote = "", tag = "") {
  const base = String(existingNote || "").trim();
  if (!tag) return base.slice(0, 200);
  const tokens = tag.match(/\[[^\]]+\]/g) || [tag];
  let next = base;
  for (const tk of tokens) {
    if (!next.includes(tk)) {
      next = next ? `${next} ${tk}` : tk;
    }
  }
  return next.slice(-200);
}

export function buildYesterdayHandoff({
  profile,
  yesterdayDate,
  todayDayType,
  yesterdayDayType,
  yesterdayStatus,
  yesterdayConsumedKcal,
  yesterdayTargets,
  activeRemediation = null,
}) {
  const note = String(yesterdayStatus?.note || "");
  if (note.includes("[handoff:ack]")) return null;

  const consumed = Math.max(0, Number(yesterdayConsumedKcal) || 0);
  const targetKcal = Math.max(1, Number(yesterdayTargets?.kcal) || 2000);
  const status = yesterdayStatus?.dayStatus || "complete";

  // Priority 1: Suspected incomplete / under-reported log (protects 7d/14d dynamic TDEE calibration)
  const bmrKcal = estimateBmrKcal(profile);
  const incompleteCutoffKcal = Math.round(
    Math.min(targetKcal * INCOMPLETE_LOG_TARGET_SHARE_CAP, bmrKcal * GOLDBERG_SINGLE_DAY_EI_BMR_LOWER_CL),
  );
  if (status === "complete" && consumed > 0 && consumed < incompleteCutoffKcal) {
    const roundedConsumed = Math.round(consumed);
    return {
      kind: "incomplete_log",
      yesterdayDate,
      consumedKcal: roundedConsumed,
      targetKcal: Math.round(targetKcal),
      headline: `昨天仅记录 ${roundedConsumed} kcal`,
      description: "若漏记了餐次，标为漏记可避免拉偏 14 天代谢定标；也可去助手补记。",
    };
  }

  // Priority 2: Unresolved yesterday calorie excess (gentle next-morning handoff)
  const excessKcal = Math.round(consumed - targetKcal);
  if (status !== "feast" && !activeRemediation && excessKcal >= MORNING_HANDOFF_MIN_EXCESS_KCAL) {
    const remPreview = calculateRemediationPreview({
      profile,
      triggerDate: yesterdayDate,
      excessKcal,
      spreadDays: 3,
      baseTargetKcal: yesterdayTargets?.baseKcal || targetKcal,
    });
    const optB = remPreview.options.find((o) => o.code === "B");
    const perDayAbs = Math.abs(optB?.dailyDeltaKcal ?? 0);
    return {
      kind: "excess_budget",
      yesterdayDate,
      excessKcal,
      weeklyImpactPct: remPreview.weeklyImpactPct,
      spreadDays: optB?.spreadDays ?? 3,
      dailyDeltaKcal: optB?.dailyDeltaKcal ?? 0,
      headline: `昨天多摄入 ${excessKcal} kcal（仅占全周 ${remPreview.weeklyImpactPct}%）`,
      description:
        perDayAbs > 0
          ? `可直接翻篇，或未来 ${optB.spreadDays} 天每天温和微调 ${perDayAbs} kcal。`
          : "已接近生理安全底线，建议直接翻篇保持今日节奏。",
    };
  }

  // Priority 3: Scheduled strength training check / deferral to today
  if (
    yesterdayDayType === "training" &&
    todayDayType === "rest" &&
    !note.includes("[workout:done]") &&
    !note.includes("[workout:moved]")
  ) {
    return {
      kind: "training_check",
      yesterdayDate,
      headline: "昨天按计划完成力训了吗？",
      description: "若昨日临时未练，可一键顺延到今天并同步上调今日碳水额度。",
    };
  }

  return null;
}

export function buildDailySuggestion({ targets, remaining, meals, activeRemediation }) {
  if (remaining.kcal < -150) {
    return {
      headline: `今日已超出预算 ${Math.abs(Math.round(remaining.kcal))} kcal`,
      text: "放轻松，一周总预算影响很小。点进「聚餐恢复」一键翻篇或温和微调。",
      actionLabel: "去恢复",
      targetMode: "recovery",
    };
  }
  if (meals.length === 0) {
    return {
      headline: `今日预算 ${Math.round(targets.kcal)} kcal，蛋白目标 ${Math.round(targets.proteinG)}g`,
      text: "第一餐优先安排足量优质蛋白，点「+」即可拍照或说一句快记。",
      actionLabel: "此刻吃什么",
      targetMode: "fridge",
    };
  }
  if (remaining.proteinG >= 35 && remaining.kcal >= 220) {
    return {
      headline: `还剩 ${Math.round(remaining.kcal)} kcal，蛋白缺口 ${Math.round(remaining.proteinG)}g`,
      text: "下一餐建议优先鸡胸、鱼虾或瘦牛肉配适量主食，点进「此刻吃什么」快速挑菜。",
      actionLabel: "此刻吃什么",
      targetMode: "fridge",
    };
  }
  if (activeRemediation && activeRemediation.dailyDeltaKcal < 0) {
    return {
      headline: `今日处于温和恢复日（微调 ${activeRemediation.dailyDeltaKcal} kcal）`,
      text: `剩余 ${Math.round(remaining.kcal)} kcal、脂肪余量 ${Math.round(remaining.fatG)}g，选清蒸或少油菜更轻松。`,
      actionLabel: "拍菜单挑菜",
      targetMode: "menu",
    };
  }
  return {
    headline: `今日还剩 ${Math.round(remaining.kcal)} kcal`,
    text: `蛋白剩余 ${Math.round(remaining.proteinG)}g、碳水 ${Math.round(remaining.carbsG)}g，节奏很稳。`,
    actionLabel: "此刻吃什么",
    targetMode: "fridge",
  };
}

function quantizeFoodPortion(food, targetGrams, maxKcal) {
  const unitSize = Number(food.servingSizeG) > 0 ? Number(food.servingSizeG) : 100;
  const unit = String(food.servingUnit || "份");
  const kcalPer100g = Math.max(0, Number(food.kcalPer100g) || 0);
  const counts = [];

  if (unitSize <= MINI_SCOOP_UNIT_MAX_G) {
    const maxScoops = Math.max(1, Math.floor(MAX_SINGLE_SITTING_POWDER_G / unitSize));
    for (let c = 1; c <= maxScoops; c += 1) counts.push(c);
  } else {
    const maxUnits = unitSize >= 50 ? 2 : 3;
    for (let c = 1; c <= maxUnits; c += 1) counts.push(c);
    if ((kcalPer100g * unitSize) / 100 > maxKcal) {
      counts.unshift(0.5);
    }
  }

  const calcKcal = (count) => (kcalPer100g * count * unitSize) / 100;
  let eligible = counts.filter((c) => calcKcal(c) <= maxKcal);
  if (eligible.length === 0) {
    const smallest = counts[0];
    if (smallest !== undefined && calcKcal(smallest) <= maxKcal + 40) {
      eligible = [smallest];
    } else {
      return null;
    }
  }

  let bestCount = eligible[0];
  let bestDiff = Math.abs(bestCount * unitSize - targetGrams);
  for (const c of eligible) {
    const diff = Math.abs(c * unitSize - targetGrams);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestCount = c;
    }
  }

  const grams = round1(bestCount * unitSize);
  const factor = grams / 100;
  const kcal = round1(kcalPer100g * factor);
  const proteinG = round1((Number(food.proteinPer100g) || 0) * factor);
  const carbsG = round1((Number(food.carbsPer100g) || 0) * factor);
  const fatG = round1((Number(food.fatPer100g) || 0) * factor);
  const unitLabel = `${bestCount} ${unit} (${grams}g)`;

  return {
    unitLabel,
    fromTeamFoods: Boolean(food.fromTeamFoods),
    item: {
      id: randomUUID(),
      name: food.name,
      foodId: food.id || null,
      foodTier: Number.isInteger(food.foodTier) ? food.foodTier : food.fromTeamFoods ? 0 : 1,
      state: FOOD_STATES.includes(food.state) ? food.state : "ready_to_eat",
      weightBasis: "edible",
      grams,
      rawEquivGrams: grams,
      yieldFactor: 1,
      ediblePct: 100,
      porosityClass: "none",
      oilTier: "light",
      rinsed: false,
      absorbedOilG: 0,
      kcal,
      proteinG,
      carbsG,
      fatG,
      source: food.source || (food.fromTeamFoods ? "扫码食物库" : "cfct"),
      needsConfirmation: false,
      verificationNotes: [
        `按${food.fromTeamFoods ? "扫码食物库" : "标准食物库"}「${food.name}」${unitLabel} 精确折算`,
      ],
    },
  };
}

export function planRemainingBudgetOptions({
  profile,
  remaining,
  teamFoods = [],
  mealSlot = "snack",
  preference = "balanced",
  date,
}) {
  const weightKg = clamp(Number(profile?.weightKg) || 70, 35, 160);
  const remKcal = round1(Number(remaining?.kcal) || 0);
  const remProteinG = round1(Number(remaining?.proteinG) || 0);
  const remCarbsG = round1(Number(remaining?.carbsG) || 0);
  const remFatG = round1(Number(remaining?.fatG) || 0);
  const targetDate = isValidIsoDate(date)
    ? date
    : formatDateInTimeZone(new Date(), profile?.timezone || "Asia/Shanghai");
  const slot = MEAL_SLOTS.includes(mealSlot) ? mealSlot : "snack";
  const maxMealProteinG = Math.round(clamp(weightKg * PER_MEAL_MPS_PROTEIN_G_PER_KG, 25, 50));
  const lightProteinG = Math.round(clamp(weightKg * LIGHT_SNACK_PROTEIN_G_PER_KG, 20, 40));
  const singleMealKcalCap =
    slot === "snack"
      ? Math.min(Math.max(remKcal, 0), 500)
      : Math.min(Math.max(remKcal, 0), 750);
  const fatTight = remFatG <= FAT_TIGHT_REMAINING_G_THRESHOLD;

  if ((remKcal <= 80 && remProteinG <= 10) || (remKcal <= 0 && remProteinG <= 15)) {
    return {
      date: targetDate,
      mealSlot: slot,
      remaining: { kcal: remKcal, proteinG: remProteinG, carbsG: remCarbsG, fatG: remFatG },
      maxMealProteinG,
      fatTight,
      options: [],
      excludedItems: [],
      note: "今日热量与蛋白余量已基本达标，不必额外加餐；如有明显饥饿感，可喝无糖茶或黑咖啡过渡。",
    };
  }

  const excludedItems = [];
  const candidates = [];

  for (const f of Array.isArray(teamFoods) ? teamFoods : []) {
    if (!f || !f.name) continue;
    const servingSizeG = Number(f.servingSizeG) > 0 ? Number(f.servingSizeG) : 100;
    const servingUnit = String(f.servingUnit || "份");
    const kcalPer100g = Math.max(0, Number(f.kcalPer100g) || 0);
    const proteinPer100g = Math.max(0, Number(f.proteinPer100g) || 0);
    const carbsPer100g = Math.max(0, Number(f.carbsPer100g) || 0);
    const fatPer100g = Math.max(0, Number(f.fatPer100g) || 0);
    const perServingFatG = round1((fatPer100g * servingSizeG) / 100);

    if (fatTight && perServingFatG > HIGH_FAT_SERVING_G_THRESHOLD) {
      excludedItems.push({
        name: f.name,
        brand: f.brand || "",
        reason: `今日脂肪已用满，每${servingUnit}含 ${perServingFatG}g 脂肪，暂不推荐`,
      });
      continue;
    }

    candidates.push({
      id: f.id || null,
      name: f.name,
      brand: f.brand || "",
      state: FOOD_STATES.includes(f.state) ? f.state : "ready_to_eat",
      servingSizeG,
      servingUnit,
      kcalPer100g,
      proteinPer100g,
      carbsPer100g,
      fatPer100g,
      foodTier: 0,
      source: "扫码食物库",
      fromTeamFoods: true,
    });
  }

  const proteinDense = candidates
    .filter((f) => {
      const pShare = (f.proteinPer100g * ATWATER_KCAL.protein) / Math.max(f.kcalPer100g, 1);
      const isDense =
        f.proteinPer100g >= PROTEIN_DENSE_MIN_G_PER_100G || pShare >= PROTEIN_DENSE_MIN_KCAL_SHARE;
      return isDense && (!fatTight || f.fatPer100g <= 6.0);
    })
    .sort((a, b) => {
      const ratioA = a.proteinPer100g / Math.max(a.kcalPer100g, 1);
      const ratioB = b.proteinPer100g / Math.max(b.kcalPer100g, 1);
      return ratioB - ratioA || b.proteinPer100g - a.proteinPer100g;
    });

  if (proteinDense.length === 0) {
    const chickenFallback =
      SEED_CANONICAL_FOODS.find((f) => f.id === "20000000-0000-4000-8000-000000000013") ||
      SEED_CANONICAL_FOODS[0];
    proteinDense.push({
      id: chickenFallback.id,
      name: chickenFallback.name,
      brand: "",
      state: chickenFallback.state,
      servingSizeG: 100,
      servingUnit: "份",
      kcalPer100g: chickenFallback.kcalPer100g,
      proteinPer100g: chickenFallback.proteinPer100g,
      carbsPer100g: chickenFallback.carbsPer100g,
      fatPer100g: chickenFallback.fatPer100g,
      foodTier: 1,
      source: "cfct",
      fromTeamFoods: false,
    });
  }

  const bestProtein = proteinDense[0];

  const leanCarbSources = candidates
    .filter(
      (f) =>
        f.carbsPer100g >= CARB_SOURCE_MIN_G_PER_100G &&
        (!fatTight || f.fatPer100g <= LOW_FAT_PER_100G_THRESHOLD) &&
        !(f.id && bestProtein.id && f.id === bestProtein.id) &&
        f.name !== bestProtein.name,
    )
    .sort(
      (a, b) => b.proteinPer100g * 2 + b.carbsPer100g - (a.proteinPer100g * 2 + a.carbsPer100g),
    );

  if (leanCarbSources.length === 0) {
    const toastFallback =
      SEED_CANONICAL_FOODS.find((f) => f.id === "20000000-0000-4000-8000-000000000007") ||
      SEED_CANONICAL_FOODS[6];
    leanCarbSources.push({
      id: toastFallback.id,
      name: toastFallback.name,
      brand: "",
      state: toastFallback.state,
      servingSizeG: 45,
      servingUnit: "片",
      kcalPer100g: toastFallback.kcalPer100g,
      proteinPer100g: toastFallback.proteinPer100g,
      carbsPer100g: toastFallback.carbsPer100g,
      fatPer100g: toastFallback.fatPer100g,
      foodTier: 1,
      source: "cfct",
      fromTeamFoods: false,
    });
  }

  const bestCarb = leanCarbSources[0];

  const buildOption = ({ id, label, title, rationale, portions, recommended = false }) => {
    const items = portions.map((p) => p.item);
    const totals = sumMealItems(items);
    return {
      id,
      label,
      title,
      recommended,
      rationale,
      totals: {
        kcal: totals.kcal,
        proteinG: totals.proteinG,
        carbsG: totals.carbsG,
        fatG: totals.fatG,
      },
      displayItems: portions.map((p) => ({
        name: p.item.name,
        grams: p.item.grams,
        unitLabel: p.unitLabel,
        kcal: p.item.kcal,
        proteinG: p.item.proteinG,
        carbsG: p.item.carbsG,
        fatG: p.item.fatG,
        source: p.item.source,
      })),
      mealPayload: {
        date: targetDate,
        mealSlot: slot,
        title: items
          .map((i) => i.name)
          .join(" + ")
          .slice(0, 100),
        oilTier: "light",
        rinsed: false,
        items,
      },
    };
  };

  const options = [];

  // Option A: light pure protein
  const targetProteinA = Math.min(Math.max(remProteinG, 15), lightProteinG);
  const targetGramsA = (targetProteinA / Math.max(bestProtein.proteinPer100g, 1)) * 100;
  const portionA = quantizeFoodPortion(
    bestProtein,
    targetGramsA,
    Math.max(singleMealKcalCap, 160) + 30,
  );
  if (portionA) {
    options.push(
      buildOption({
        id: "light_protein",
        label: "方案 A",
        title: "轻量纯补蛋白",
        rationale: `低脂高效补足 ${portionA.item.proteinG}g 蛋白，单餐控制在 ${maxMealProteinG}g 吸收甜区以内，适合晚间轻量收尾。`,
        portions: [portionA],
      }),
    );
  }

  // Option B: balanced protein + carb combo
  const allowCombo =
    preference !== "protein_only" &&
    preference !== "low_cal" &&
    remKcal >= 220 &&
    remCarbsG >= 20 &&
    bestCarb &&
    bestCarb.name !== bestProtein.name;

  if (allowCombo) {
    const carbTargetKcal = Math.min(singleMealKcalCap * 0.55, 320);
    const carbTargetGramsByKcal = (carbTargetKcal / Math.max(bestCarb.kcalPer100g, 1)) * 100;
    const carbTargetGramsByCarb =
      ((remCarbsG * 0.65) / Math.max(bestCarb.carbsPer100g, 1)) * 100;
    const carbTargetGrams = Math.min(carbTargetGramsByKcal, carbTargetGramsByCarb);
    const carbPortion = quantizeFoodPortion(
      bestCarb,
      carbTargetGrams,
      Math.min(singleMealKcalCap * 0.65, 340),
    );

    if (carbPortion) {
      const remKcalForP = Math.max(0, singleMealKcalCap + 40 - carbPortion.item.kcal);
      const remProtTarget = Math.max(
        10,
        Math.min(remProteinG, maxMealProteinG) - carbPortion.item.proteinG,
      );
      const protTargetGrams = (remProtTarget / Math.max(bestProtein.proteinPer100g, 1)) * 100;
      const protPortion = quantizeFoodPortion(bestProtein, protTargetGrams, remKcalForP);

      if (protPortion) {
        const comboKcal = round1(carbPortion.item.kcal + protPortion.item.kcal);
        const comboProt = round1(carbPortion.item.proteinG + protPortion.item.proteinG);
        if (comboKcal <= Math.max(remKcal, singleMealKcalCap) + 45) {
          options.push(
            buildOption({
              id: "balanced_combo",
              label: "方案 B",
              title: "蛋白 + 碳水均衡",
              rationale: `先垫碳水增加饱腹感，再用高蛋白补至 ${comboProt}g（贴合单餐 ${maxMealProteinG}g 上限），全程低脂不爆预算。`,
              portions: [carbPortion, protPortion],
            }),
          );
        }
      }
    }
  }

  if (options.length === 2) {
    const preferCombo = preference !== "low_cal" && remKcal >= 300 && remCarbsG >= 35;
    options[0].recommended = !preferCombo;
    options[1].recommended = preferCombo;
  } else if (options.length === 1) {
    options[0].recommended = true;
  }

  return {
    date: targetDate,
    mealSlot: slot,
    remaining: { kcal: remKcal, proteinG: remProteinG, carbsG: remCarbsG, fatG: remFatG },
    maxMealProteinG,
    fatTight,
    options,
    excludedItems,
    note:
      options.length === 0
        ? "当前剩余热量较小，暂不建议额外加餐；可优先喝水或无糖饮品。"
        : null,
  };
}

export function sumMealItems(items = []) {
  return items.reduce(
    (acc, item) => ({
      totalGrams: round1(acc.totalGrams + (Number(item.grams) || 0)),
      kcal: round1(acc.kcal + (Number(item.kcal) || 0)),
      proteinG: round1(acc.proteinG + (Number(item.proteinG ?? item.protein) || 0)),
      carbsG: round1(acc.carbsG + (Number(item.carbsG ?? item.carbs) || 0)),
      fatG: round1(acc.fatG + (Number(item.fatG ?? item.fat) || 0)),
      absorbedOilG: round1(
        acc.absorbedOilG + (isCookingOilItem(item) ? Number(item.grams) || 0 : Number(item.absorbedOilG) || 0),
      ),
    }),
    { totalGrams: 0, kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, absorbedOilG: 0 },
  );
}

export function newId() {
  return randomUUID();
}
