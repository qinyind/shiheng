import { fillKcal } from "./calcs.ts";
import { round } from "./numbers.ts";
import type { AiEstimate, AiIngredient } from "./types.ts";

export type AiIngredientKey = "name" | "grams" | "carbs" | "protein" | "fat" | "kcal";
export type AiResultMode = "parts" | "whole";

export function wholeIngredientFromEstimate(estimate: AiEstimate): AiIngredient {
  return {
    name: estimate.name,
    grams: estimate.grams,
    carbs: estimate.carbs,
    protein: estimate.protein,
    fat: estimate.fat,
    kcal: estimate.kcal,
  };
}

export function estimateFromWholeIngredient(estimate: AiEstimate, whole: AiIngredient): AiEstimate {
  return {
    ...estimate,
    name: whole.name,
    grams: whole.grams,
    carbs: whole.carbs,
    protein: whole.protein,
    fat: whole.fat,
    kcal: whole.kcal,
  };
}

/** Collapse totals into a single ingredient so addEstimate writes one entry. */
export function asWholeEstimate(estimate: AiEstimate): AiEstimate {
  return { ...estimate, ingredients: [wholeIngredientFromEstimate(estimate)] };
}

export function formatAiResultModeCopy() {
  return {
    parts: "按食材",
    whole: "整项",
    partsA11y: "按食材拆开加入",
    wholeA11y: "作为一整项加入",
    partsTip: "可直接修改下方结果：调整重量会按比例换算营养；修改碳水、蛋白质或脂肪会自动重算热量。",
    wholeTip: "按整餐一条加入，不拆成基础食材。改重量会按比例换算营养。",
    addWhole: "整项加入记录",
    addWholeAndSave: "保存并整项加入记录",
  };
}

// 编辑 AI 识别结果：改重量按比例换算营养；改宏量自动重算热量。
export function applyIngredientEdit(ingredient: AiIngredient, key: AiIngredientKey, value: string | number): AiIngredient {
  if (key === "name") return { ...ingredient, name: String(value) };
  const numericValue = Math.max(0, Number(value) || 0);
  if (key === "grams") {
    const ratio = ingredient.grams > 0 ? numericValue / ingredient.grams : 1;
    const scaled = {
      ...ingredient,
      grams: numericValue,
      carbs: round(ingredient.carbs * ratio, 2),
      protein: round(ingredient.protein * ratio, 2),
      fat: round(ingredient.fat * ratio, 2),
      kcal: round(ingredient.kcal * ratio, 1),
    };
    return { ...scaled, kcal: fillKcal(scaled).kcal };
  }
  const updated = { ...ingredient, [key]: numericValue };
  if (key === "carbs" || key === "protein" || key === "fat") {
    updated.kcal = round(updated.carbs * 4 + updated.protein * 4 + updated.fat * 9, 1);
  }
  return { ...updated, kcal: fillKcal(updated).kcal };
}
