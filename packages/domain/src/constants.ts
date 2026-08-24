import type { Food, Goal, MealPreset, Profile, Timing } from "./types.ts";

// 主宏量优先套表 19《日常食物营养率》。与套表不一致时用权威成分表：苹果 USDA 13.81g/52kcal；牛奶保留市售/USDA 而非套表口诀；熟鱼虾蛋白质改回套表熟肉 25%；一般熟瘦肉脂肪按套表「不超过 5%」。
export const FOODS: Food[] = [
  { id: "rice", name: "熟米饭", category: "主食", carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 },
  { id: "mantou", name: "馒头 / 花卷", category: "主食", carbs: 50, protein: 7, fat: 1, kcal: 237 },
  { id: "oats", name: "速食燕麦片", category: "主食", carbs: 60, protein: 13.5, fat: 7, kcal: 367 },
  { id: "sweet-potato", name: "蒸煮红薯", category: "主食", carbs: 18, protein: 1.6, fat: 0.2, kcal: 80 },
  { id: "potato", name: "蒸煮土豆", category: "主食", carbs: 18, protein: 2, fat: 0.1, kcal: 81 },
  { id: "bread", name: "切片面包", category: "主食", carbs: 50, protein: 9, fat: 4, kcal: 272 },
  { id: "banana", name: "香蕉（可食部）", category: "水果", carbs: 22, protein: 1.1, fat: 0.3, kcal: 89 },
  { id: "apple", name: "苹果（可食部）", category: "水果", carbs: 13.8, protein: 0.3, fat: 0.2, kcal: 52 },
  { id: "chicken", name: "熟鸡胸肉", category: "蛋白质", carbs: 0, protein: 25, fat: 4, kcal: 136 },
  { id: "lean-meat", name: "一般熟瘦肉", category: "蛋白质", carbs: 0, protein: 25, fat: 5, kcal: 145 },
  { id: "fish", name: "熟鱼虾", category: "蛋白质", carbs: 0, protein: 25, fat: 3, kcal: 127 },
  { id: "egg", name: "全蛋", category: "蛋白质", carbs: 1.1, protein: 12.6, fat: 10.6, kcal: 143 },
  { id: "milk", name: "全脂牛奶", category: "蛋白质", carbs: 4.8, protein: 3.2, fat: 3.3, kcal: 61 },
  { id: "whey", name: "蛋白粉", category: "蛋白质", carbs: 8, protein: 75, fat: 6, kcal: 386 },
  { id: "tofu", name: "豆腐", category: "蛋白质", carbs: 3, protein: 7, fat: 5, kcal: 85 },
  { id: "jerky", name: "低糖瘦肉干", category: "蛋白质", carbs: 8, protein: 40, fat: 5, kcal: 237 },
  { id: "nuts", name: "混合坚果", category: "脂肪", carbs: 18, protein: 20, fat: 50, kcal: 602 },
  { id: "oil", name: "烹调油（实际摄入）", category: "脂肪", carbs: 0, protein: 0, fat: 100, kcal: 900 },
  { id: "broccoli", name: "西兰花", category: "蔬菜", carbs: 7, protein: 2.8, fat: 0.4, kcal: 34 },
];

export const PLAN_OPTIONS: Array<{ goal: Goal; timing: Timing; label: string }> = [
  { goal: "cut", timing: "breakfastEarly", label: "1 减脂 · 早饭后练（早起）" },
  { goal: "cut", timing: "breakfastLate", label: "2 减脂 · 早饭后练（晚起）" },
  { goal: "cut", timing: "beforeLunch", label: "3 减脂 · 午饭前练" },
  { goal: "cut", timing: "afterLunch", label: "4 减脂 · 午饭后练" },
  { goal: "cut", timing: "beforeDinner", label: "5 减脂 · 晚饭前练" },
  { goal: "cut", timing: "afterDinner", label: "6 减脂 · 晚饭后练" },
  { goal: "cut", timing: "lateNight", label: "7 减脂 · 夜里练" },
  { goal: "cut", timing: "none", label: "8 减脂 · 无力训者" },
  { goal: "gain", timing: "breakfastEarly", label: "9 增肌 · 早饭后练（早起）" },
  { goal: "gain", timing: "breakfastLate", label: "10 增肌 · 早饭后练（晚起）" },
  { goal: "gain", timing: "beforeLunch", label: "11 增肌 · 午饭前练" },
  { goal: "gain", timing: "afterLunch", label: "12 增肌 · 午饭后练" },
  { goal: "gain", timing: "beforeDinner", label: "13 增肌 · 晚饭前练" },
  { goal: "gain", timing: "afterDinner", label: "14 增肌 · 晚饭后练" },
  { goal: "gain", timing: "lateNight", label: "15 增肌 · 夜里练" },
];

export const REST_MEALS: MealPreset[] = [
  { id: "breakfast", name: "早饭", note: "稳定开启一天", carbShare: 0.2, proteinShare: 0.2 },
  { id: "lunch", name: "午饭", note: "常规正餐", carbShare: 0.35, proteinShare: 0.3 },
  { id: "dinner", name: "晚饭", note: "常规正餐", carbShare: 0.35, proteinShare: 0.3 },
  { id: "snack", name: "零食 / 夜宵", note: "碳水主要作漏算预留", carbShare: 0.1, proteinShare: 0.2 },
];

export const EARLY_REST_MEALS: MealPreset[] = [
  { id: "breakfast", name: "早饭", note: "与训练日早饭一致", carbShare: 0.15, proteinShare: 0.2 },
  { id: "lunch", name: "午饭", note: "常规正餐", carbShare: 0.375, proteinShare: 0.3 },
  { id: "dinner", name: "晚饭", note: "常规正餐", carbShare: 0.375, proteinShare: 0.3 },
  { id: "snack", name: "零食 / 夜宵", note: "碳水主要作漏算预留", carbShare: 0.1, proteinShare: 0.2 },
];

export const DEFAULT_PROFILE: Profile = {
  sex: "male",
  age: 27,
  height: 180,
  weight: 73,
  goal: "cut",
  timing: "beforeDinner",
  level: "beginner",
  cardioDaily: 100,
};

// F0-07：真实餐次与加餐槽的 ID 白名单（plans.ts trainingMeals 各 timing 的 id 并集，见 constants.test.ts）。
// 记录一致性护栏：非法 mealID 会产出幽灵条目（不在任何餐次卡），UI 与 store 一律用它净化。
export const MEAL_IDS = ["breakfast", "lunch", "dinner", "snack", "pre", "post"] as const;
export type MealID = (typeof MEAL_IDS)[number];

export function isValidMealID(id: string): id is MealID {
  return (MEAL_IDS as readonly string[]).includes(id);
}

// F0-07 评审 MEDIUM：白名单校验仅保「合法 id」，还需校验「当前方案含此餐次」。
// 全局合法的 pre/post 在缺少该餐次的方案（如 beforeDinner 无 post）上仍是幽灵餐——
// 深链 ?mealID=post 会展示早饭、却写入 post。effectiveMealId 用本函数统一判定：
// 既在全局白名单、又在当前方案餐次集合里才算有效；否则回退当前方案第一餐。
export function effectiveMealIdFor(mealId: string, planMealIds: readonly string[]): string {
  return isValidMealID(mealId) && planMealIds.includes(mealId) ? mealId : (planMealIds[0] ?? "lunch");
}
