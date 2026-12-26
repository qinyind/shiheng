import type { DayTargetSnapshot, FoodEntry, Level, Macro, MealPreset, Profile, Sex, DayType, Timing } from "./types.ts";

// 方案编号顺序与标题（从 mealStore 移来，planLabelFor 依赖）。
export const TIMING_ORDER: Timing[] = ["breakfastEarly", "breakfastLate", "beforeLunch", "afterLunch", "beforeDinner", "afterDinner", "lateNight", "none"];
export const TIMING_TITLES: Record<Timing, string> = {
  breakfastEarly: "晨间训练",
  breakfastLate: "上午训练",
  beforeLunch: "午前训练",
  afterLunch: "午后训练",
  beforeDinner: "晚饭前训练",
  afterDinner: "晚饭后训练",
  lateNight: "夜间训练",
  none: "无训练安排",
};

// 当前方案 label（"5 减脂 · 晚饭前训练"），只依赖 profile.goal + timing。
export function planLabelFor(profile: Profile): string {
  const index = TIMING_ORDER.indexOf(profile.timing);
  const number = profile.goal === "cut" ? index + 1 : index + 9;
  const goalTitle = profile.goal === "cut" ? "减脂" : "增肌";
  return `${number} ${goalTitle} · ${TIMING_TITLES[profile.timing]}`;
}

// F0-05：按 profile + dayType 生成当日目标快照。产出必须与 store 当时实时展示的值语义相等
// （isSameState 的 no-op 判定依赖此），故 target 直接用 targetsFor，planLabel 用 planLabelFor。
export function freezeDayTarget(profile: Profile, dayType: DayType): DayTargetSnapshot {
  return {
    dayType,
    target: targetsFor(profile, dayType),
    planLabel: planLabelFor(profile),
    weight: profile.weight,
    timing: profile.timing,
    goal: profile.goal,
  };
}

export function strengthCalories(sex: Sex, level: Level) {
  const table = sex === "male" ? [150, 200, 250] : [100, 150, 200];
  return table[level === "beginner" ? 0 : level === "intermediate" ? 1 : 2];
}

// 套表：减脂有力训 64/36，减脂无力训者（表 8）68/32，增肌 70/30。
function carbRatioFor(profile: Profile): number {
  if (profile.goal === "gain") return 0.7;
  if (profile.timing === "none") return 0.68;
  return 0.64;
}

export function calculate(profile: Profile) {
  const { sex, age, height, weight, goal, cardioDaily, level, timing } = profile;
  const bmr = weight * 9.99 + height * 6.25 - age * 4.92 + (sex === "male" ? 5 : -161);
  const base = bmr / 0.7;
  const strength = timing === "none" ? 0 : strengthCalories(sex, level);
  const trainMaintenance = base + strength + cardioDaily;
  const restMaintenance = base + cardioDaily;
  const factor = goal === "cut" ? 0.64 : 0.84;
  const fat = goal === "cut" ? (weight >= 120 ? 70 : sex === "male" ? 60 : 50) : sex === "male" ? 80 : 70;
  const trainingKcal = trainMaintenance * factor;
  const restKcal = restMaintenance * factor;
  const remaining = Math.max(0, trainingKcal - fat * 9);
  const carbRatio = carbRatioFor(profile);
  const proteinRatio = 1 - carbRatio;
  const protein = (remaining * proteinRatio) / 4;
  const trainingCarbs = (remaining * carbRatio) / 4;
  const restCarbs = Math.max(0, (restKcal - fat * 9 - protein * 4) / 4);
  return { bmr, base, strength, trainMaintenance, restMaintenance, trainingKcal, restKcal, fat, protein, trainingCarbs, restCarbs };
}

// 当日目标：训练/休息都从 calculate 取值。休息日脂肪和蛋白质与训练日相同，剩余热量给碳水（套表原文）。
export function targetsFor(profile: Profile, type: DayType): Macro {
  const calc = calculate(profile);
  if (type === "training") {
    return { carbs: calc.trainingCarbs, protein: calc.protein, fat: calc.fat, kcal: calc.trainingKcal };
  }
  return { carbs: calc.restCarbs, protein: calc.protein, fat: calc.fat, kcal: calc.restKcal };
}

// F0-07：每 100g 宏量按克数缩放（营养预览、macroForFood 等共用，避免公式漂移）。
export function scaleMacro(per100: Macro, grams: number): Macro {
  const scale = grams / 100;
  return {
    carbs: per100.carbs * scale,
    protein: per100.protein * scale,
    fat: per100.fat * scale,
    kcal: per100.kcal * scale,
  };
}

// kcal 为 0 但碳水/蛋白/脂肪有值时，按 Atwater 4/4/9 补热量。已有正数热量不改（标签常和公式不一致）。
export function fillKcal(macro: Macro): Macro {
  if (macro.kcal > 0) return macro;
  const kcal = macro.carbs * 4 + macro.protein * 4 + macro.fat * 9;
  if (!(kcal > 0)) return macro;
  return { ...macro, kcal };
}

// 份量宏量 → 每 100g（AI 估计、自定义食材入库共用，避免和 mealStore.per100For 漂移）。
export function per100FromPortion(grams: number, macros: Macro): Macro {
  const scale = 100 / Math.max(grams, 0.1);
  return fillKcal({
    carbs: macros.carbs * scale,
    protein: macros.protein * scale,
    fat: macros.fat * scale,
    kcal: macros.kcal * scale,
  });
}

export function macroForFood(entry: FoodEntry): Macro {
  return scaleMacro(entry.per100, entry.grams);
}

export function sumMacros(entries: FoodEntry[]): Macro {
  return entries.reduce(
    (sum, entry) => {
      const m = macroForFood(entry);
      return { carbs: sum.carbs + m.carbs, protein: sum.protein + m.protein, fat: sum.fat + m.fat, kcal: sum.kcal + m.kcal };
    },
    { carbs: 0, protein: 0, fat: 0, kcal: 0 },
  );
}

// 每餐目标：与 Web 版 MealCard 内联公式、SwiftUI MealStore.target(for:) 一致。
export function targetForMeal(dailyTarget: Macro, meal: MealPreset): Macro {
  return {
    carbs: dailyTarget.carbs * meal.carbShare,
    protein: dailyTarget.protein * meal.proteinShare,
    fat: dailyTarget.fat * meal.proteinShare,
    kcal: dailyTarget.kcal * ((meal.carbShare + meal.proteinShare) / 2),
  };
}
