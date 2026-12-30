import type { FoodState, WeightBasis } from "./contracts.ts";
import { round } from "./numbers.ts";

/**
 * 生熟得率折算表（Cooking Yield Factors）与可食部折算模块
 *
 * 权威依据：
 * 1. Bognár, A. (2002). "Tables on Weight Yield of Food and Retention Factors of Food
 *    Constituents for the Calculation of Nutrient Composition of Cooked Foods (Dishes)."
 *    Berichte der Bundesforschungsanstalt für Ernährung (BFE-R-02-03), Karlsruhe.
 * 2. USDA Agricultural Research Service (2012). "USDA Table of Cooking Yields for Meat and Poultry", Release 2.
 * 3. 中国疾病预防控制中心营养与健康所《中国食物成分表（标准版 第6版）》(CFCT 6th, 杨月欣主编, 2018/2019) 可食部比例与中式烹调实测。
 *
 * 核心公式：
 * - 可食部折算（毛重 -> 可食部净重）：W_edible = W_gross * (ediblePct / 100)
 * - 熟重反推生重（熟食可食重 -> 等价生重）：W_raw_equiv = W_cooked / YF
 * - 生重预估熟重（生食可食重 -> 熟后重量）：W_cooked = W_raw * YF
 */

export interface YieldFactorEntry {
  readonly id: string;
  readonly yieldCategory: string;
  readonly labelZh: string;
  readonly baseState: "raw" | "dried";
  readonly cookingStates: readonly FoodState[];
  readonly yieldFactor: number;
  readonly minYield: number;
  readonly maxYield: number;
  readonly source: string;
}

export const YIELD_FACTOR_TABLE: readonly YieldFactorEntry[] = [
  // ---- 谷物、米面与干豆类（吸水增重，YF > 1.0）----
  {
    id: "rice_white:boiled_steamed",
    yieldCategory: "rice_white",
    labelZh: "大米/白米饭（蒸/煮）",
    baseState: "raw",
    cookingStates: ["cooked_steamed", "cooked_boiled"],
    yieldFactor: 2.35,
    minYield: 2.2,
    maxYield: 2.55,
    source: "Bognár (2002) White rice boiled/steamed; CFCT 6th 蒸白米饭水分折算",
  },
  {
    id: "rice_brown:boiled_steamed",
    yieldCategory: "rice_brown",
    labelZh: "糙米/杂粮饭（蒸/煮）",
    baseState: "raw",
    cookingStates: ["cooked_steamed", "cooked_boiled"],
    yieldFactor: 2.25,
    minYield: 2.1,
    maxYield: 2.4,
    source: "Bognár (2002) Brown/whole-grain rice steamed",
  },
  {
    id: "rice_porridge:boiled",
    yieldCategory: "rice_porridge",
    labelZh: "大米粥/小米粥（熬煮）",
    baseState: "raw",
    cookingStates: ["cooked_boiled"],
    yieldFactor: 6.5,
    minYield: 5.5,
    maxYield: 7.5,
    source: "CFCT 6th 稻米粥固形物水分比实测 (~1:6.5)",
  },
  {
    id: "oats_rolled:boiled",
    yieldCategory: "oats_rolled",
    labelZh: "燕麦片（水煮燕麦粥）",
    baseState: "raw",
    cookingStates: ["cooked_boiled"],
    yieldFactor: 3.0,
    minYield: 2.6,
    maxYield: 3.4,
    source: "Bognár (2002) Rolled oats porridge",
  },
  {
    id: "quinoa:boiled",
    yieldCategory: "quinoa",
    labelZh: "藜麦（水煮/蒸）",
    baseState: "raw",
    cookingStates: ["cooked_boiled", "cooked_steamed"],
    yieldFactor: 2.8,
    minYield: 2.6,
    maxYield: 3.0,
    source: "USDA SR Legacy Quinoa raw vs cooked moisture yield",
  },
  {
    id: "noodles_dry:boiled",
    yieldCategory: "noodles_dry",
    labelZh: "干面条/挂面/意面（水煮）",
    baseState: "dried",
    cookingStates: ["cooked_boiled"],
    yieldFactor: 2.6,
    minYield: 2.4,
    maxYield: 2.8,
    source: "Bognár (2002) Dried wheat noodles/pasta boiled",
  },
  {
    id: "noodles_fresh:boiled",
    yieldCategory: "noodles_fresh",
    labelZh: "鲜湿面条/碱水面（水煮）",
    baseState: "raw",
    cookingStates: ["cooked_boiled"],
    yieldFactor: 1.6,
    minYield: 1.45,
    maxYield: 1.75,
    source: "Bognár (2002) Fresh wheat/egg noodles boiled",
  },
  {
    id: "vermicelli_dry:boiled",
    yieldCategory: "vermicelli_dry",
    labelZh: "干粉丝/干米粉/米线（水煮）",
    baseState: "dried",
    cookingStates: ["cooked_boiled"],
    yieldFactor: 2.8,
    minYield: 2.5,
    maxYield: 3.1,
    source: "CFCT 6th 干米粉/粉丝复水煮制得率",
  },
  {
    id: "wheat_flour:steamed",
    yieldCategory: "wheat_flour_steamed",
    labelZh: "小麦面粉（蒸馒头/花卷）",
    baseState: "raw",
    cookingStates: ["cooked_steamed"],
    yieldFactor: 1.45,
    minYield: 1.38,
    maxYield: 1.52,
    source: "CFCT 6th 标粉蒸制馒头面水折算",
  },
  {
    id: "dumpling_raw:boiled",
    yieldCategory: "dumpling",
    labelZh: "生饺子/馄饨（水煮）",
    baseState: "raw",
    cookingStates: ["cooked_boiled"],
    yieldFactor: 1.25,
    minYield: 1.18,
    maxYield: 1.35,
    source: "CFCT 6th 水饺煮制吸水率 (~1.25)",
  },
  {
    id: "legumes_dry:boiled",
    yieldCategory: "legumes_dry",
    labelZh: "干豆类（黄豆/红豆/绿豆/鹰嘴豆水煮）",
    baseState: "dried",
    cookingStates: ["cooked_boiled", "cooked_steamed"],
    yieldFactor: 2.3,
    minYield: 2.1,
    maxYield: 2.5,
    source: "Bognár (2002) Dried legumes soaked and boiled",
  },

  // ---- 禽畜肉类（失水减重，YF < 1.0）----
  {
    id: "poultry_breast_skinless:cooked",
    yieldCategory: "poultry_breast_skinless",
    labelZh: "去皮鸡胸肉/鸭胸肉（煮/蒸/煎烤/炒）",
    baseState: "raw",
    cookingStates: ["cooked_boiled", "cooked_steamed", "cooked_baked", "cooked_stirfried"],
    yieldFactor: 0.75,
    minYield: 0.72,
    maxYield: 0.79,
    source:
      "USDA Cooking Yields (2012) Skinless boneless chicken breast roasted/poached (0.74-0.76)",
  },
  {
    id: "poultry_thigh_skinless:cooked",
    yieldCategory: "poultry_thigh_skinless",
    labelZh: "去皮鸡腿肉（炒/烤/煮）",
    baseState: "raw",
    cookingStates: ["cooked_boiled", "cooked_steamed", "cooked_baked", "cooked_stirfried"],
    yieldFactor: 0.72,
    minYield: 0.68,
    maxYield: 0.76,
    source: "USDA Cooking Yields (2012) Boneless skinless chicken thigh cooked",
  },
  {
    id: "poultry_wing:baked_boiled",
    yieldCategory: "poultry_wing",
    labelZh: "鸡翅中（烤/卤/煎）",
    baseState: "raw",
    cookingStates: ["cooked_baked", "cooked_boiled", "cooked_stirfried"],
    yieldFactor: 0.74,
    minYield: 0.7,
    maxYield: 0.78,
    source: "USDA Cooking Yields (2012) Chicken wings roasted/braised",
  },
  {
    id: "duck_breast:baked_boiled",
    yieldCategory: "duck_breast",
    labelZh: "鸭胸/瘦鸭肉（煮/烤/卤）",
    baseState: "raw",
    cookingStates: ["cooked_boiled", "cooked_baked", "cooked_stirfried"],
    yieldFactor: 0.7,
    minYield: 0.65,
    maxYield: 0.74,
    source: "Bognár (2002) Duck meat lean roasted/braised",
  },
  {
    id: "beef_lean:stirfried_baked",
    yieldCategory: "beef_lean",
    labelZh: "瘦牛肉/牛里脊/牛霖（炒/煎/烤）",
    baseState: "raw",
    cookingStates: ["cooked_stirfried", "cooked_baked"],
    yieldFactor: 0.7,
    minYield: 0.66,
    maxYield: 0.74,
    source: "Bognár (2002) Beef lean sautéed/pan-fried; USDA Cooking Yields",
  },
  {
    id: "beef_lean:boiled_stewed",
    yieldCategory: "beef_lean",
    labelZh: "瘦牛肉/牛腱（炖/卤/水煮）",
    baseState: "raw",
    cookingStates: ["cooked_boiled", "cooked_steamed"],
    yieldFactor: 0.62,
    minYield: 0.58,
    maxYield: 0.66,
    source: "Bognár (2002) Beef lean braised/stewed/boiled",
  },
  {
    id: "beef_brisket:boiled",
    yieldCategory: "beef_brisket",
    labelZh: "牛腩/肥牛（炖/涮煮）",
    baseState: "raw",
    cookingStates: ["cooked_boiled"],
    yieldFactor: 0.6,
    minYield: 0.55,
    maxYield: 0.65,
    source: "USDA Cooking Yields (2012) Beef brisket braised",
  },
  {
    id: "pork_lean:stirfried_baked",
    yieldCategory: "pork_lean",
    labelZh: "瘦猪肉/猪里脊（炒/煎/烤）",
    baseState: "raw",
    cookingStates: ["cooked_stirfried", "cooked_baked"],
    yieldFactor: 0.7,
    minYield: 0.66,
    maxYield: 0.74,
    source: "Bognár (2002) Pork lean pan-fried/stir-fried",
  },
  {
    id: "pork_lean:boiled_stewed",
    yieldCategory: "pork_lean",
    labelZh: "瘦猪肉/猪后腿肉（炖/卤/煮）",
    baseState: "raw",
    cookingStates: ["cooked_boiled", "cooked_steamed"],
    yieldFactor: 0.62,
    minYield: 0.58,
    maxYield: 0.66,
    source: "Bognár (2002) Pork lean braised/boiled",
  },
  {
    id: "pork_fatty:boiled_stirfried",
    yieldCategory: "pork_fatty",
    labelZh: "五花肉/猪排骨（红烧/炖/炒）",
    baseState: "raw",
    cookingStates: ["cooked_boiled", "cooked_stirfried", "cooked_baked"],
    yieldFactor: 0.65,
    minYield: 0.6,
    maxYield: 0.7,
    source: "USDA Cooking Yields (2012) Pork belly/spareribs braised",
  },
  {
    id: "lamb_lean:stirfried_baked",
    yieldCategory: "lamb_lean",
    labelZh: "瘦羊肉（炒/烤）",
    baseState: "raw",
    cookingStates: ["cooked_stirfried", "cooked_baked"],
    yieldFactor: 0.7,
    minYield: 0.66,
    maxYield: 0.74,
    source: "Bognár (2002) Lamb lean roasted/sautéed",
  },
  {
    id: "lamb_lean:boiled",
    yieldCategory: "lamb_lean",
    labelZh: "瘦羊肉/羊肉卷（涮/炖煮）",
    baseState: "raw",
    cookingStates: ["cooked_boiled"],
    yieldFactor: 0.64,
    minYield: 0.6,
    maxYield: 0.68,
    source: "Bognár (2002) Lamb boiled/stewed",
  },
  {
    id: "meat_minced:boiled_steamed",
    yieldCategory: "meat_minced",
    labelZh: "肉丸/肉饼（煮/蒸）",
    baseState: "raw",
    cookingStates: ["cooked_boiled", "cooked_steamed"],
    yieldFactor: 0.78,
    minYield: 0.73,
    maxYield: 0.83,
    source: "Bognár (2002) Minced meat balls poached/steamed",
  },
  {
    id: "meat_fried_battered:fried",
    yieldCategory: "meat_fried_battered",
    labelZh: "挂糊炸肉/炸鸡排（油炸）",
    baseState: "raw",
    cookingStates: ["cooked_fried"],
    yieldFactor: 0.85,
    minYield: 0.78,
    maxYield: 0.92,
    source: "Bognár (2002) Breaded/battered meat deep-fried",
  },
  {
    id: "offal:cooked",
    yieldCategory: "offal",
    labelZh: "动物内脏（猪肝/鸡胗/牛肚 炒/卤）",
    baseState: "raw",
    cookingStates: ["cooked_boiled", "cooked_stirfried"],
    yieldFactor: 0.72,
    minYield: 0.68,
    maxYield: 0.76,
    source: "Bognár (2002) Liver/gizzard braised & sautéed",
  },

  // ---- 水产海鲜类 ----
  {
    id: "fish:steamed_boiled",
    yieldCategory: "fish",
    labelZh: "鱼类（鲈鱼/鳕鱼/巴沙鱼/三文鱼 蒸/煮）",
    baseState: "raw",
    cookingStates: ["cooked_steamed", "cooked_boiled"],
    yieldFactor: 0.8,
    minYield: 0.76,
    maxYield: 0.84,
    source: "Bognár (2002) Fish steamed/poached (0.78-0.82)",
  },
  {
    id: "fish:stirfried_baked",
    yieldCategory: "fish",
    labelZh: "鱼类（煎/烤）",
    baseState: "raw",
    cookingStates: ["cooked_stirfried", "cooked_baked"],
    yieldFactor: 0.76,
    minYield: 0.72,
    maxYield: 0.8,
    source: "Bognár (2002) Fish pan-fried/baked",
  },
  {
    id: "shrimp:steamed_boiled",
    yieldCategory: "shrimp",
    labelZh: "虾仁/基围虾/青虾（水煮/清蒸）",
    baseState: "raw",
    cookingStates: ["cooked_boiled", "cooked_steamed"],
    yieldFactor: 0.8,
    minYield: 0.76,
    maxYield: 0.84,
    source: "USDA Cooking Yields / Bognár (2002) Shrimp boiled/steamed",
  },
  {
    id: "shrimp:stirfried",
    yieldCategory: "shrimp",
    labelZh: "虾仁（清炒/滑炒）",
    baseState: "raw",
    cookingStates: ["cooked_stirfried", "cooked_baked"],
    yieldFactor: 0.76,
    minYield: 0.72,
    maxYield: 0.8,
    source: "Bognár (2002) Crustaceans sautéed",
  },
  {
    id: "shellfish_squid:cooked",
    yieldCategory: "shellfish_squid",
    labelZh: "贝类/鱿鱼/墨鱼（白灼/炒）",
    baseState: "raw",
    cookingStates: ["cooked_boiled", "cooked_steamed", "cooked_stirfried"],
    yieldFactor: 0.65,
    minYield: 0.6,
    maxYield: 0.7,
    source: "Bognár (2002) Mollusks & squid boiled/sautéed",
  },

  // ---- 蛋类与豆制品 ----
  {
    id: "egg:boiled_steamed",
    yieldCategory: "egg",
    labelZh: "鸡蛋/鸭蛋（水煮/蒸）",
    baseState: "raw",
    cookingStates: ["cooked_boiled", "cooked_steamed"],
    yieldFactor: 0.98,
    minYield: 0.95,
    maxYield: 1.0,
    source: "Bognár (2002) Whole egg boiled/steamed",
  },
  {
    id: "egg:stirfried",
    yieldCategory: "egg",
    labelZh: "鸡蛋（炒蛋/煎蛋）",
    baseState: "raw",
    cookingStates: ["cooked_stirfried", "cooked_baked"],
    yieldFactor: 0.9,
    minYield: 0.86,
    maxYield: 0.94,
    source: "Bognár (2002) Scrambled/pan-fried egg",
  },
  {
    id: "tofu_firm:stirfried_baked",
    yieldCategory: "tofu_firm",
    labelZh: "北豆腐/老豆腐/豆干（煎/炒/烤）",
    baseState: "raw",
    cookingStates: ["cooked_stirfried", "cooked_baked"],
    yieldFactor: 0.85,
    minYield: 0.8,
    maxYield: 0.9,
    source: "Bognár (2002) Firm tofu pan-fried",
  },
  {
    id: "tofu_soft:steamed_boiled",
    yieldCategory: "tofu_soft",
    labelZh: "嫩豆腐/内酯豆腐（蒸/煮）",
    baseState: "raw",
    cookingStates: ["cooked_steamed", "cooked_boiled"],
    yieldFactor: 0.95,
    minYield: 0.92,
    maxYield: 0.98,
    source: "CFCT 6th 嫩豆腐蒸煮水分保留实测",
  },
  {
    id: "dried_tofu_skin:boiled_stirfried",
    yieldCategory: "dried_tofu_skin",
    labelZh: "干腐竹/干豆皮（泡发煮/炒）",
    baseState: "dried",
    cookingStates: ["cooked_boiled", "cooked_stirfried"],
    yieldFactor: 2.4,
    minYield: 2.1,
    maxYield: 2.7,
    source: "CFCT 6th 干腐竹泡发复水得率",
  },

  // ---- 蔬菜、菌菇与薯类 ----
  {
    id: "vegetable_general:cooked",
    yieldCategory: "vegetable_general",
    labelZh: "常规蔬菜（西兰花/青椒/花菜/四季豆 炒/焯/蒸）",
    baseState: "raw",
    cookingStates: ["cooked_stirfried", "cooked_boiled", "cooked_steamed"],
    yieldFactor: 0.85,
    minYield: 0.8,
    maxYield: 0.9,
    source: "Bognár (2002) General vegetables boiled/stir-fried",
  },
  {
    id: "vegetable_leafy:cooked",
    yieldCategory: "vegetable_leafy",
    labelZh: "叶菜类（菠菜/油麦菜/生菜/空心菜 焯/炒）",
    baseState: "raw",
    cookingStates: ["cooked_boiled", "cooked_stirfried", "cooked_steamed"],
    yieldFactor: 0.8,
    minYield: 0.74,
    maxYield: 0.86,
    source: "Bognár (2002) Leafy greens spinach/cabbage cooked",
  },
  {
    id: "vegetable_watery:cooked",
    yieldCategory: "vegetable_watery",
    labelZh: "瓜茄类（茄子/番茄/西葫芦/冬瓜 炒/炖）",
    baseState: "raw",
    cookingStates: ["cooked_stirfried", "cooked_boiled", "cooked_steamed"],
    yieldFactor: 0.82,
    minYield: 0.76,
    maxYield: 0.88,
    source: "Bognár (2002) Fruiting/gourd vegetables cooked",
  },
  {
    id: "root_vegetable:cooked",
    yieldCategory: "root_vegetable",
    labelZh: "根茎蔬菜（胡萝卜/白萝卜/莲藕 煮/炒）",
    baseState: "raw",
    cookingStates: ["cooked_boiled", "cooked_stirfried", "cooked_steamed"],
    yieldFactor: 0.88,
    minYield: 0.84,
    maxYield: 0.92,
    source: "Bognár (2002) Root vegetables boiled/sautéed",
  },
  {
    id: "sprouts:cooked",
    yieldCategory: "sprouts",
    labelZh: "豆芽类（绿豆芽/黄豆芽 焯/炒）",
    baseState: "raw",
    cookingStates: ["cooked_boiled", "cooked_stirfried"],
    yieldFactor: 0.82,
    minYield: 0.78,
    maxYield: 0.86,
    source: "Bognár (2002) Bean sprouts blanched/stir-fried",
  },
  {
    id: "mushroom:cooked",
    yieldCategory: "mushroom",
    labelZh: "鲜菌菇（香菇/金针菇/杏鲍菇/平菇 炒/煮）",
    baseState: "raw",
    cookingStates: ["cooked_stirfried", "cooked_boiled", "cooked_steamed"],
    yieldFactor: 0.75,
    minYield: 0.7,
    maxYield: 0.8,
    source: "Bognár (2002) Fresh mushrooms sautéed/boiled",
  },
  {
    id: "dried_fungus:boiled",
    yieldCategory: "dried_fungus",
    labelZh: "干木耳/干香菇（泡发煮）",
    baseState: "dried",
    cookingStates: ["cooked_boiled", "cooked_steamed", "cooked_stirfried"],
    yieldFactor: 4.5,
    minYield: 3.8,
    maxYield: 5.2,
    source: "CFCT 6th 干黑木耳/干香菇泡发复水比",
  },
  {
    id: "dried_kelp:boiled",
    yieldCategory: "dried_kelp",
    labelZh: "干海带/干裙带菜（泡发煮）",
    baseState: "dried",
    cookingStates: ["cooked_boiled", "cooked_steamed"],
    yieldFactor: 3.5,
    minYield: 3.0,
    maxYield: 4.0,
    source: "CFCT 6th 干海带泡发复水比",
  },
  {
    id: "tuber:steamed_boiled",
    yieldCategory: "tuber",
    labelZh: "薯类（红薯/土豆/山药/紫薯/芋头 蒸/煮）",
    baseState: "raw",
    cookingStates: ["cooked_steamed", "cooked_boiled"],
    yieldFactor: 0.95,
    minYield: 0.92,
    maxYield: 0.98,
    source: "Bognár (2002) Potatoes & sweet potatoes steamed/boiled",
  },
  {
    id: "tuber:baked",
    yieldCategory: "tuber",
    labelZh: "薯类（烤红薯/烤土豆）",
    baseState: "raw",
    cookingStates: ["cooked_baked"],
    yieldFactor: 0.8,
    minYield: 0.76,
    maxYield: 0.84,
    source: "Bognár (2002) Baked potato/sweet potato moisture loss",
  },
  {
    id: "corn:steamed_boiled",
    yieldCategory: "corn",
    labelZh: "甜玉米/糯玉米（蒸/煮）",
    baseState: "raw",
    cookingStates: ["cooked_steamed", "cooked_boiled"],
    yieldFactor: 0.96,
    minYield: 0.93,
    maxYield: 0.99,
    source: "Bognár (2002) Sweet corn boiled/steamed",
  },
  {
    id: "nuts_seeds:baked",
    yieldCategory: "nuts_seeds",
    labelZh: "坚果/种子（烘烤）",
    baseState: "raw",
    cookingStates: ["cooked_baked"],
    yieldFactor: 0.94,
    minYield: 0.9,
    maxYield: 0.97,
    source: "Bognár (2002) Roasted nuts/seeds moisture loss",
  },
] as const;

/**
 * 常见毛重（as_purchased）食材默认可食部比例（%），来源：CFCT 第6版标准版
 */
export const CFCT_EDIBLE_PCT_REFERENCE: Readonly<Record<string, number>> = {
  egg_in_shell: 88,
  chicken_thigh_bonein: 69,
  chicken_wing_bonein: 68,
  pork_ribs_bonein: 68,
  shrimp_whole_shell: 55,
  fish_whole_fresh: 65,
  crawfish_whole: 25,
  corn_on_cob: 46,
  edamame_in_pod: 53,
  banana_with_peel: 59,
  apple_whole: 85,
  orange_with_peel: 74,
  avocado_whole: 74,
  sweet_potato_unpeeled: 90,
  broccoli_whole: 85,
};

/**
 * 毛重 -> 可食部净重折算：W_edible = W_gross * ediblePct / 100
 */
export function toEdibleGrams(grams: number, weightBasis: WeightBasis, ediblePct = 100): number {
  if (!Number.isFinite(grams) || grams < 0) {
    throw new RangeError("grams must be a finite non-negative number");
  }
  if (!Number.isFinite(ediblePct) || ediblePct <= 0 || ediblePct > 100) {
    throw new RangeError("ediblePct must be in (0, 100]");
  }
  if (weightBasis === "edible") {
    return round(grams, 2);
  }
  return round((grams * ediblePct) / 100, 2);
}

/**
 * 熟重 -> 等价生重折算：W_raw_equiv = W_cooked / YF
 */
export function toRawEquivalentGrams(cookedEdibleGrams: number, yieldFactor: number): number {
  if (!Number.isFinite(cookedEdibleGrams) || cookedEdibleGrams < 0) {
    throw new RangeError("cookedEdibleGrams must be a finite non-negative number");
  }
  if (!Number.isFinite(yieldFactor) || yieldFactor <= 0) {
    throw new RangeError("yieldFactor must be a finite positive number");
  }
  return round(cookedEdibleGrams / yieldFactor, 2);
}

/**
 * 生重 -> 熟重预估折算：W_cooked = W_raw * YF
 */
export function toCookedEquivalentGrams(rawEdibleGrams: number, yieldFactor: number): number {
  if (!Number.isFinite(rawEdibleGrams) || rawEdibleGrams < 0) {
    throw new RangeError("rawEdibleGrams must be a finite non-negative number");
  }
  if (!Number.isFinite(yieldFactor) || yieldFactor <= 0) {
    throw new RangeError("yieldFactor must be a finite positive number");
  }
  return round(rawEdibleGrams * yieldFactor, 2);
}

/**
 * 严格按 (yieldCategory, cookingState, baseState?) 查询生熟得率条目。
 * 找不到匹配烹调态返回 null，绝不跨态猜测。
 */
export function lookupYieldFactor(
  yieldCategory: string,
  cookingState: FoodState,
  baseState?: "raw" | "dried",
): YieldFactorEntry | null {
  for (const entry of YIELD_FACTOR_TABLE) {
    if (entry.yieldCategory !== yieldCategory) continue;
    if (baseState && entry.baseState !== baseState) continue;
    if (entry.cookingStates.includes(cookingState)) {
      return entry;
    }
  }
  return null;
}

export function listYieldCategories(): string[] {
  return [...new Set(YIELD_FACTOR_TABLE.map((entry) => entry.yieldCategory))];
}
