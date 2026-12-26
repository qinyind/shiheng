export type Sex = "male" | "female";
export type Goal = "cut" | "gain";
export type Level = "beginner" | "intermediate" | "advanced";
export type Timing =
  | "breakfastEarly"
  | "breakfastLate"
  | "beforeLunch"
  | "afterLunch"
  | "beforeDinner"
  | "afterDinner"
  | "lateNight"
  | "none";
export type DayType = "training" | "rest";

export type Profile = {
  sex: Sex;
  age: number;
  height: number;
  weight: number;
  goal: Goal;
  timing: Timing;
  level: Level;
  cardioDaily: number;
};

export type Macro = { carbs: number; protein: number; fat: number; kcal: number };
export type MealPreset = {
  id: string;
  name: string;
  note: string;
  carbShare: number;
  proteinShare: number;
};
export type Food = Macro & { id: string; name: string; category: string; unit?: string };
export type AiIngredient = Macro & { name: string; grams: number };
export type AiEstimate = Macro & {
  name: string;
  grams: number;
  confidence: "low" | "medium" | "high";
  note: string;
  ingredients: AiIngredient[];
};
// Web 端逐条记录的条目形状（page.tsx 当前数据模型；native/SavedState 用 sync.ts 的 SavedEntry）
export type FoodEntry = {
  id: string;
  foodId: string;
  name: string;
  grams: number;
  per100: Macro;
};
export type DayLog = Record<string, FoodEntry[]>;
export type DayMeta = {
  dayType: DayType;
  target: Macro;
  planLabel: string;
  weight: number;
  meals: MealPreset[];
};
// F0-05 每日目标快照：首次记录餐食当天冻结，改体重/方案后历史目标与方案不再漂移。
// 复用旧 Web DayMeta 的前 4 个字段（不含 meals），作为 SavedState.dayTargets 的一等公民。
export type DayTargetSnapshot = {
  dayType: DayType;
  target: Macro; // 冻结的当日目标
  planLabel: string; // 冻结时的方案 label（如 "5 减脂 · 晚饭前训练"）
  weight: number; // 冻结时体重（历史展示）
  timing?: Timing; // F2-02：冻当时训练时段，日终总结重建餐槽；旧快照缺字段
  goal?: Goal; // 冻当时目标（减脂/增肌），历史摘要与指南不再随当前资料漂移；旧快照缺字段
};
export type SyncStatus = "connecting" | "saving" | "synced" | "local";
export type MealRole = "breakfast" | "regular" | "pre" | "post" | "snack";
export type MealGuide = { summary: string; choices: string[]; cautions: string[] };
