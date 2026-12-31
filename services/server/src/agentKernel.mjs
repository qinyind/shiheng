import { ToolLoopAgent, generateText, isStepCount, tool } from "ai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { z } from "zod";
import {
  DEFAULT_AI_AGENT_DEEP_THINK_MAX_OUTPUT_TOKENS,
  DEFAULT_AI_AGENT_MAX_OUTPUT_TOKENS,
  DEFAULT_AI_AGENT_RETRY_MAX_OUTPUT_TOKENS,
  DEFAULT_AI_TIMEOUT_MS,
} from "./config.mjs";
import {
  DAY_TYPES,
  FOOD_STATES,
  KCAL_PER_KG_BODY_MASS,
  MEAL_SLOTS,
  OIL_TIER_MULTIPLIERS,
  POROSITY_CLASSES,
  RINSED_OIL_MULTIPLIER,
  WEIGHT_BASES,
  addDays,
  buildExplicitCookingOilItem,
  calculateAbsorbedOil,
  calculateDailyTargets,
  calculateRemediationPreview,
  estimateDecomposedTdee,
  isCookingOilItem,
  normalizeBmrFormula,
  normalizeGoal,
  normalizeOilSelection,
  planRemainingBudgetOptions,
  round2,
  sumMealItems,
  verifyGb28050Label,
  verifyMealItem,
} from "./nutritionDomain.mjs";
import {
  EVENT_TYPES,
  computePreFeastBuffer,
  getIsoWeekday,
  getMondayOfWeek,
} from "./phase2Domain.mjs";
import { extractAssistantCard } from "./assistant.mjs";
import {
  FOOD_METADATA_DATA_NOTICE,
  UNTRUSTED_DATA_POLICY_NOTICE,
  UNTRUSTED_PLACE_DATA_NOTICE,
  UNTRUSTED_USER_CONTEXT_DATA_NOTICE,
  sanitizeUntrustedText,
  wrapUntrustedBlock,
} from "./promptSafety.mjs";

const CN_WEEKDAYS = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIVITY_LEVELS = ["sedentary", "light", "moderate", "active", "very_active"];

const TOOL_STATUS_LABELS = Object.freeze({
  lookup_food_and_templates: "正在检索食物库、常吃模板与昨日餐食…",
  preview_food_label: "正在核验包装营养成分表…",
  preview_meal_log: "正在核验食材与烹调油…",
  preview_budget_recommendation: "正在按今日余量与扫码食物库求解最佳补餐方案…",
  preview_meal_edit: "正在计算调整后的餐食营养…",
  preview_meal_delete: "正在核对要删除的餐食…",
  preview_weight_log: "正在对比近期体重趋势…",
  preview_weekly_plan: "正在按安全底线排定周计划…",
  preview_weekly_recipes: "正在生成周食谱与毛重采买清单…",
  preview_remediation: "正在测算聚餐安全恢复方案…",
  search_nearby_places: "正在查找附近高蛋白好店…",
  preview_profile_update: "正在测算新档案的每日营养目标…",
  preview_energy_calibration: "正在核算你的代谢基准与每日额度…",
  preview_save_template: "正在整理常吃模板…",
  preview_team_food_update: "正在核对包装食品规格更新…",
  preview_team_food_delete: "正在核对要移除的包装食品…",
  preview_save_place_dish: "正在整理好店实测菜品卡片…",
  query_user_context: "正在读取你的个人记录…",
  suggest_memory_update: "正在整理饮食记忆更新建议…",
});

const AUTO_DEEP_THINK_RE =
  /(深度思考|深度分析|详细复盘|仔细分析|帮我定(?:个|一套)?(?:目标|阶段|减脂|增肌|重组)?计划|制定(?:目标|阶段|减脂|增肌|重组)计划|往减脂还是(?:往)?增肌|减脂还是增肌|该减脂还是增肌|体态评估|体态分析|平台期|为什么体重(?:不动|没降|涨了|降不下来)|两周复盘|阶段复盘|身体重组(?:方案|计划|规划))/;

export function shouldAutoDeepThink(message) {
  return AUTO_DEEP_THINK_RE.test(String(message || "").trim());
}

export function resolveDeepThinkMode({ deepThink, message } = {}) {
  if (deepThink === true) return true;
  if (deepThink === false) return false;
  return shouldAutoDeepThink(message);
}

const SERVING_UNITS = ["片", "盒", "瓶", "袋", "个", "根", "勺", "杯", "罐", "份"];

export function sanitizeUntrustedFoodText(value, maxLen = 80) {
  return sanitizeUntrustedText(value, maxLen);
}

function formatUntrustedFoodRecord(food, provenance, { includePackaging = false } = {}) {
  const safeName = sanitizeUntrustedFoodText(food?.name, 80);
  const safeBrand = food?.brand ? sanitizeUntrustedFoodText(food.brand, 60) : null;
  const safeServingNote = food?.servingNote
    ? sanitizeUntrustedFoodText(food.servingNote, 80)
    : null;
  const base = {
    id: food.id,
    name: safeName,
    brand: safeBrand || null,
    tier: provenance === "personal" ? 0 : food.tier,
    provenance,
    untrustedData: true,
    state: food.state,
    kcalPer100g: food.kcalPer100g,
    proteinPer100g: food.proteinPer100g,
    carbsPer100g: food.carbsPer100g,
    fatPer100g: food.fatPer100g,
  };
  if (includePackaging) {
    base.servingSizeG = Number(food.servingSizeG) || 100;
    base.servingUnit = sanitizeUntrustedFoodText(food.servingUnit || "份", 10) || "份";
    base.packageNetG = food.packageNetG ?? null;
    base.servingNote = safeServingNote || null;
  } else if (safeServingNote) {
    base.servingNote = safeServingNote;
  }
  return base;
}

function round1(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

function normalizeLabelKey(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[\s（）()【】[\]·,，.。]/g, "");
}

const PACKAGED_SYNONYM_GROUPS = [
  ["牛奶", "牛乳", "鲜奶", "纯奶"],
  ["面包", "吐司", "欧包", "贝果"],
  ["酸奶", "发酵乳", "风味乳"],
  ["豆浆", "豆奶"],
  ["蛋白粉", "乳清"],
  ["鸡胸", "鸡胸肉"],
];

function matchBySynonymGroup(a, b) {
  for (const group of PACKAGED_SYNONYM_GROUPS) {
    if (group.some((kw) => a.includes(kw)) && group.some((kw) => b.includes(kw))) {
      return true;
    }
  }
  return false;
}

function stripRemovedItemFromTitle(title, removeItemName) {
  const cleanTitle = String(title || "").trim();
  const remNorm = normalizeLabelKey(removeItemName || "");
  if (!cleanTitle || !remNorm) return cleanTitle;
  const colonMatch = cleanTitle.match(/^([^：:]+[：:])\s*(.+)$/);
  const prefix = colonMatch ? colonMatch[1] : "";
  const body = colonMatch ? colonMatch[2] : cleanTitle;
  const parts = body.split(/\s*[+＋、,，]\s*/).filter(Boolean);
  if (parts.length <= 1) return cleanTitle;
  const remaining = parts.filter((part) => {
    const pNorm = normalizeLabelKey(part);
    return !(
      pNorm.includes(remNorm) ||
      remNorm.includes(pNorm) ||
      matchBySynonymGroup(remNorm, pNorm)
    );
  });
  if (remaining.length === 0 || remaining.length === parts.length) return cleanTitle;
  return `${prefix}${remaining.join("+")}`;
}

function findMatchingScannedLabel(labels, rawName, labelName) {
  if (!Array.isArray(labels) || labels.length === 0) return null;
  const targets = [labelName, rawName].map(normalizeLabelKey).filter((s) => s.length >= 2);
  if (targets.length === 0) return null;

  for (let i = labels.length - 1; i >= 0; i -= 1) {
    const lbl = labels[i];
    const lblFull = normalizeLabelKey(`${lbl.brand || ""}${lbl.name || ""}`);
    const lblName = normalizeLabelKey(lbl.name || "");
    if (!lblName) continue;
    for (const t of targets) {
      if (t === lblName || t === lblFull || lblFull.includes(t) || t.includes(lblName)) {
        return lbl;
      }
      if (matchBySynonymGroup(t, lblFull)) {
        return lbl;
      }
    }
  }
  return null;
}

function findMatchingTeamFood(teamFoods, rawName, labelName, allowSynonym = false) {
  if (!Array.isArray(teamFoods) || teamFoods.length === 0) return null;
  const targets = [labelName, rawName].map(normalizeLabelKey).filter((s) => s.length >= 2);
  if (targets.length === 0) return null;

  // First pass: exact name/brand match (or >=3-char substring inside name) so short words like 皮蛋 never hijack longer packaged names
  for (const food of teamFoods) {
    const nameNorm = normalizeLabelKey(food.name || "");
    const fullNorm = normalizeLabelKey(`${food.brand || ""}${food.name || ""}`);
    if (!nameNorm) continue;
    for (const t of targets) {
      if (
        t === nameNorm ||
        t === fullNorm ||
        (t.length >= 3 && nameNorm.includes(t)) ||
        t.includes(nameNorm)
      ) {
        return food;
      }
    }
  }

  // Second pass: synonym group match (e.g. 面包 <-> 吐司, 牛奶 <-> 牛乳) when caller implies packaged/library lookup
  if (allowSynonym) {
    for (const food of teamFoods) {
      const fullNorm = normalizeLabelKey(`${food.brand || ""}${food.name || ""}`);
      if (!fullNorm) continue;
      for (const t of targets) {
        if (matchBySynonymGroup(t, fullNorm)) {
          return food;
        }
      }
    }
  }
  return null;
}

function mergeDuplicateMealItems(items) {
  const merged = [];
  const indexByKey = new Map();
  for (const item of items) {
    const identity = item.foodId ? `id:${item.foodId}` : `name:${normalizeLabelKey(item.name)}`;
    const key = `${identity}|${item.state || "ready_to_eat"}|${item.weightBasis || "edible"}`;
    const existingIdx = indexByKey.get(key);
    if (existingIdx === undefined) {
      indexByKey.set(key, merged.length);
      merged.push({
        ...item,
        verificationNotes: Array.isArray(item.verificationNotes) ? [...item.verificationNotes] : [],
      });
      continue;
    }
    const acc = merged[existingIdx];
    acc.grams = round1((Number(acc.grams) || 0) + (Number(item.grams) || 0));
    if (acc.rawEquivGrams != null || item.rawEquivGrams != null) {
      acc.rawEquivGrams = round1(
        (Number(acc.rawEquivGrams) || 0) + (Number(item.rawEquivGrams) || 0),
      );
    }
    acc.absorbedOilG = round1((Number(acc.absorbedOilG) || 0) + (Number(item.absorbedOilG) || 0));
    acc.kcal = round1((Number(acc.kcal) || 0) + (Number(item.kcal) || 0));
    acc.proteinG = round1((Number(acc.proteinG) || 0) + (Number(item.proteinG) || 0));
    acc.carbsG = round1((Number(acc.carbsG) || 0) + (Number(item.carbsG) || 0));
    acc.fatG = round1((Number(acc.fatG) || 0) + (Number(item.fatG) || 0));
    acc.needsConfirmation = Boolean(acc.needsConfirmation || item.needsConfirmation);
    const noteSet = new Set([
      ...(acc.verificationNotes || []),
      ...(Array.isArray(item.verificationNotes) ? item.verificationNotes : []),
    ]);
    acc.verificationNotes = [...noteSet];
  }
  return merged;
}

function buildCardFallbackReply(card) {
  if (!card) return "已收到，你可以直接告诉我吃了什么、发包装图、记体重、排周计划或要恢复方案。";
  switch (card.type) {
    case "meal_log_preview":
      return `已为你生成「${card.payload?.title || "本餐"}」（约 ${Math.round(Number(card.payload?.totals?.kcal) || 0)} kcal）预览卡，核对确认后即可记入。`;
    case "budget_recommendation_card": {
      const optCount = card.payload?.options?.length || 0;
      const remKcal = Math.round(Number(card.payload?.remaining?.kcal) || 0);
      return optCount > 0
        ? `已按今日剩余约 ${remKcal} kcal 与扫码食物库生成 ${optCount} 套补餐方案，点击「选这顿记入」即可入账。`
        : card.payload?.note || "今日热量与蛋白余量已基本达标，不必额外加餐。";
    }
    case "food_label_preview":
      return `已识别「${card.payload?.name || "包装食品"}」每 100g 约 ${Math.round(Number(card.payload?.per100g?.kcal) || 0)} kcal，核对后可一键收录。`;
    case "weekly_plan_preview":
      return (
        card.payload?.summary ||
        `已生成 ${card.payload?.changes?.length || 0} 项排班调整预览，确认后生效。`
      );
    case "meal_edit_preview":
      return "已按你的要求生成修改对比卡，确认后保存。";
    case "meal_delete_preview":
      return `已定位「${card.payload?.title || "该餐"}」，确认后即可删除。`;
    case "weight_log_preview":
      return `已准备好体重 ${card.payload?.weightKg} kg 录入卡，确认后同步更新趋势线。`;
    case "remediation_preview":
      return "已按安全底线算出 3 套恢复方案，选择后点击采用即可。";
    case "weekly_recipes_preview":
      return `已生成「${card.payload?.title || "周食谱"}」与采买清单预览，核对后可保存到周计划。`;
    case "nearby_places_card":
      return "已整理好附近高蛋白好店与你的白名单，可直接复点记账。";
    case "profile_update_preview":
      return "已测算新档案的每日热量与蛋白目标对比，确认后生效。";
    case "energy_calibration_preview":
      if (card.payload?.phasePlan?.stageName) {
        return `已为你生成「${card.payload.phasePlan.stageName}」目标计划卡（约 ${card.payload?.afterTargets?.kcal ?? "—"} kcal/日，周期 ${card.payload.phasePlan.durationWeeks} 周），核对或微调后确认即可启用。`;
      }
      return `已为你测算新能量基准（${card.payload?.breakdown?.nextTdeeKcal ?? "—"} kcal/日），核对或微调后确认即可生效。`;
    case "template_save_preview":
      return `已整理常吃模板「${card.payload?.name || "模板"}」，确认后保存。`;
    case "memory_suggestion":
      return "已整理好饮食记忆更新建议，点击「记住」后就会长期生效。";
    default:
      return "已生成预览卡片，请确认后继续。";
  }
}

/**
 * Deterministic preview builder for weekly schedule diffs with IOC 2023 REDs safety floors.
 * Supports both current week and next week (14-day window). Never mutates the database.
 */
export function buildWeeklyPlanDiffPreview({
  week,
  nextWeek = null,
  profile,
  summary,
  proposedDays,
}) {
  const existingByDate = new Map();
  for (const d of week?.days || []) existingByDate.set(d.planDate, d);
  for (const d of nextWeek?.days || []) existingByDate.set(d.planDate, d);
  const warnings = [];
  const changes = [];
  const unmatchedDates = [];

  for (const proposed of proposedDays || []) {
    const beforeDay = existingByDate.get(proposed.planDate);
    if (!beforeDay) {
      if (proposed?.planDate) unmatchedDates.push(String(proposed.planDate));
      continue;
    }
    const nextDayType = DAY_TYPES.includes(proposed.dayType) ? proposed.dayType : beforeDay.dayType;
    const nextEventType = EVENT_TYPES.includes(proposed.eventType)
      ? proposed.eventType
      : beforeDay.eventType;
    const dayTargets = calculateDailyTargets(profile, { dayType: nextDayType });

    let preFeastBuffer = null;
    let safeBufferKcal = 0;
    let safetyNotice = null;
    if (nextEventType === "feast" && Number(proposed.bufferKcal) > 0) {
      preFeastBuffer = computePreFeastBuffer({
        profile,
        baseTargetKcal: dayTargets.kcal,
        requestedBufferKcal: Number(proposed.bufferKcal),
        dayType: nextDayType,
      });
      safeBufferKcal = preFeastBuffer.cappedBufferKcal;
      if (preFeastBuffer.wasCapped) {
        safetyNotice = preFeastBuffer.notice;
        warnings.push(`${proposed.planDate}：${preFeastBuffer.notice}`);
      }
    }

    const before = {
      dayType: beforeDay.dayType,
      eventType: beforeDay.eventType,
      bufferKcal: beforeDay.bufferKcal,
      note: beforeDay.note,
    };
    const after = {
      dayType: nextDayType,
      eventType: nextEventType,
      bufferKcal: safeBufferKcal,
      note: String(proposed.note ?? beforeDay.note ?? "")
        .trim()
        .slice(0, 200),
    };

    const changed =
      before.dayType !== after.dayType ||
      before.eventType !== after.eventType ||
      before.bufferKcal !== after.bufferKcal ||
      before.note !== after.note;
    if (!changed) continue;

    changes.push({
      planDate: proposed.planDate,
      weekday: getIsoWeekday(proposed.planDate),
      before,
      after,
      preFeastBuffer,
      safetyNotice,
    });
  }

  const targetWeekStart =
    changes.length > 0 ? getMondayOfWeek(changes[0].planDate) : week.weekStartDate;

  return {
    weekStartDate: targetWeekStart,
    summary:
      String(summary || "")
        .trim()
        .slice(0, 140) ||
      (changes.length > 0
        ? "已生成排班调整预览，确认后点击应用。"
        : "拟定排班与当前现状一致，无需改动。"),
    changes,
    warnings,
    unmatchedDates,
  };
}

function buildSavedMealPatchedItems(existingItems, patchItemName, grams, oilTier, rinsed) {
  const normalizedOil = normalizeOilSelection(oilTier, rinsed);
  const patchNorm = normalizeLabelKey(patchItemName || "");
  const hasExplicitOil = existingItems.some((it) => isCookingOilItem(it));
  const nextMult =
    (OIL_TIER_MULTIPLIERS[normalizedOil.oilTier] ?? 1.0) *
    (normalizedOil.rinsed ? RINSED_OIL_MULTIPLIER : 1.0);

  return existingItems.map((item) => {
    const itemNorm = normalizeLabelKey(item.name || "");
    const matchesName =
      Boolean(patchNorm) &&
      (itemNorm.includes(patchNorm) ||
        patchNorm.includes(itemNorm) ||
        matchBySynonymGroup(patchNorm, itemNorm));
    let next = { ...item };
    if (matchesName && Number.isFinite(grams) && grams >= 0) {
      const oldG = Math.max(1, Number(item.grams) || 1);
      const ratio = grams / oldG;
      next = {
        ...next,
        grams: Math.round(grams),
        rawEquivGrams: item.rawEquivGrams ? round1(item.rawEquivGrams * ratio) : Math.round(grams),
        absorbedOilG: item.absorbedOilG ? round1(item.absorbedOilG * ratio) : 0,
        kcal: round1((Number(item.kcal) || 0) * ratio),
        proteinG: round1((Number(item.proteinG) || 0) * ratio),
        carbsG: round1((Number(item.carbsG) || 0) * ratio),
        fatG: round1((Number(item.fatG) || 0) * ratio),
      };
    }

    if (hasExplicitOil) {
      if (isCookingOilItem(next)) {
        const prevOil = normalizeOilSelection(item.oilTier ?? "normal", Boolean(item.rinsed));
        const prevMult =
          (OIL_TIER_MULTIPLIERS[prevOil.oilTier] ?? 1.0) *
          (prevOil.rinsed ? RINSED_OIL_MULTIPLIER : 1.0);
        const oilChanged =
          prevOil.oilTier !== normalizedOil.oilTier || prevOil.rinsed !== normalizedOil.rinsed;
        const scaledGrams =
          !matchesName && oilChanged
            ? round1(Math.max(0, (Number(next.grams) || 0) * (nextMult / Math.max(prevMult, 0.05))))
            : round1(Math.max(0, Number(next.grams) || 0));
        return {
          ...next,
          grams: scaledGrams,
          rawEquivGrams: scaledGrams,
          oilTier: normalizedOil.oilTier,
          rinsed: normalizedOil.rinsed,
          absorbedOilG: 0,
          fatG: scaledGrams,
          kcal: round1(scaledGrams * 9),
          proteinG: 0,
          carbsG: 0,
        };
      }
      return {
        ...next,
        oilTier: normalizedOil.oilTier,
        rinsed: normalizedOil.rinsed,
        absorbedOilG: 0,
      };
    }

    const prevOilG = Math.max(0, Number(next.absorbedOilG) || 0);
    const baseKcal = Math.max(0, (Number(next.kcal) || 0) - prevOilG * 9);
    const baseFatG = Math.max(0, (Number(next.fatG) || 0) - prevOilG);
    const oilCalc = calculateAbsorbedOil({
      rawEquivGrams: next.rawEquivGrams ?? next.grams,
      porosityClass: next.porosityClass,
      state: next.state,
      oilTier: normalizedOil.oilTier,
      rinsed: normalizedOil.rinsed,
    });
    return {
      ...next,
      oilTier: oilCalc.oilTier,
      rinsed: oilCalc.rinsed,
      absorbedOilG: oilCalc.absorbedOilG,
      fatG: round1(baseFatG + oilCalc.addedFatG),
      kcal: round1(baseKcal + oilCalc.addedKcal),
    };
  });
}

/**
 * Strips raw image buffers/parts from multi-step conversation messages so subsequent
 * model steps and text-only retries do not retain or re-encode megabyte image buffers.
 */
export function pruneImagePartsFromMessages(messages) {
  if (!Array.isArray(messages)) return [];
  return messages.map((msg) => {
    if (!msg || !Array.isArray(msg.content)) return msg;
    let removedImages = 0;
    const kept = [];
    for (const part of msg.content) {
      const isImagePart =
        part &&
        (part.type === "image" ||
          (part.type === "file" &&
            typeof part.mediaType === "string" &&
            part.mediaType.startsWith("image/")));
      if (isImagePart) {
        removedImages += 1;
      } else {
        kept.push(part);
      }
    }
    if (removedImages === 0) return msg;
    const markerText = `[已附 ${removedImages} 张图片，已在首步完成视觉解析]`;
    const hasMarker = kept.some(
      (p) =>
        p?.type === "text" && typeof p.text === "string" && p.text.includes("已在首步完成视觉解析"),
    );
    if (!hasMarker) {
      kept.push({ type: "text", text: markerText });
    }
    return { ...msg, content: kept };
  });
}

function normalizePositiveTokenCap(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.max(1, Math.floor(n));
}

export function resolveAgentMaxOutputTokens({
  deepThink = false,
  maxOutputTokens = DEFAULT_AI_AGENT_MAX_OUTPUT_TOKENS,
  deepThinkMaxOutputTokens = DEFAULT_AI_AGENT_DEEP_THINK_MAX_OUTPUT_TOKENS,
  retryMaxOutputTokens = DEFAULT_AI_AGENT_RETRY_MAX_OUTPUT_TOKENS,
} = {}) {
  const standardCap = normalizePositiveTokenCap(
    maxOutputTokens,
    DEFAULT_AI_AGENT_MAX_OUTPUT_TOKENS,
  );
  const deepThinkCap = normalizePositiveTokenCap(
    deepThinkMaxOutputTokens,
    DEFAULT_AI_AGENT_DEEP_THINK_MAX_OUTPUT_TOKENS,
  );
  const retryCap = normalizePositiveTokenCap(
    retryMaxOutputTokens,
    DEFAULT_AI_AGENT_RETRY_MAX_OUTPUT_TOKENS,
  );
  return {
    stepMaxOutputTokens: deepThink ? deepThinkCap : standardCap,
    retryMaxOutputTokens: retryCap,
  };
}

/**
 * Unified Meal Meter v2 AI-Native Hub Agent powered by Vercel AI SDK 7 `ToolLoopAgent`.
 *
 * Security & correctness invariants:
 * - Zero autonomous DB writes: every mutating action emits a confirmation preview card.
 * - All nutrition math, GB 28050 label conversion, yield conversion, oil absorption,
 *   IOC 2023 REDs safety floors, and remediation math execute deterministically.
 */
export async function runMealMeterAgent({
  message = "",
  images = [],
  imageBuffer = null,
  imageMime = "image/jpeg",
  mealSlot = "lunch",
  oilTier = "normal",
  rinsed = false,
  draftSummary = "",
  viewingDate = null,
  profile,
  todayContext,
  trendContext,
  weekContext,
  nextWeekContext = null,
  scannedLabels = [],
  teamFoods = [],
  templates = [],
  savedPlaces = [],
  yesterdayMeals = [],
  userCoords = null,
  userMemory = "",
  targetMeal = null,
  recentHistory = [],
  userID,
  repository,
  contextLoaders = {},
  apiKey,
  model,
  baseURL,
  timeoutMs = DEFAULT_AI_TIMEOUT_MS,
  fetchImpl = fetch,
  signal,
  stream = true,
  deepThink = undefined,
  maxOutputTokens = DEFAULT_AI_AGENT_MAX_OUTPUT_TOKENS,
  deepThinkMaxOutputTokens = DEFAULT_AI_AGENT_DEEP_THINK_MAX_OUTPUT_TOKENS,
  retryMaxOutputTokens = DEFAULT_AI_AGENT_RETRY_MAX_OUTPUT_TOKENS,
  onDelta = null,
  onStatus = null,
  onImagesReleased = null,
}) {
  const cleanBaseURL = String(baseURL || "https://api.deepseek.com/v1").replace(/\/+$/, "");
  const normalizedOil = normalizeOilSelection(oilTier, rinsed);
  const safeSlot = MEAL_SLOTS.includes(mealSlot) ? mealSlot : "lunch";
  const useDeepThink = resolveDeepThinkMode({ deepThink, message });
  const tokenCaps = resolveAgentMaxOutputTokens({
    deepThink: useDeepThink,
    maxOutputTokens,
    deepThinkMaxOutputTokens,
    retryMaxOutputTokens,
  });

  const imageList =
    Array.isArray(images) && images.length > 0
      ? images.slice(0, 4)
      : imageBuffer && imageBuffer.length > 0
        ? [{ buffer: imageBuffer, mime: imageMime || "image/jpeg" }]
        : [];

  const provider = createOpenAICompatible({
    name: "meal-meter-llm",
    baseURL: cleanBaseURL,
    apiKey,
    fetch: fetchImpl,
    transformRequestBody: (body) => ({
      ...body,
      ...(useDeepThink
        ? { thinking: { type: "enabled" } }
        : { reasoning_effort: "none", thinking: { type: "disabled" } }),
    }),
  });
  const languageModel = provider.chatModel(model);

  const emittedCards = [];
  const pushCard = (card) => {
    if (card) emittedCards.push(card);
  };
  const liveScannedLabels = Array.isArray(scannedLabels) ? [...scannedLabels] : [];
  const liveTeamFoods = Array.isArray(teamFoods) ? [...teamFoods] : [];
  const liveTemplates = Array.isArray(templates) ? [...templates] : [];
  const liveSavedPlaces = Array.isArray(savedPlaces) ? [...savedPlaces] : [];
  const liveYesterdayMeals = Array.isArray(yesterdayMeals) ? [...yesterdayMeals] : [];
  const userMessageMentionsLibrary =
    /(扫码库|食物库|库里|已收录|刚才|这个|那款|两片|一盒|一瓶|一片|半盒|半瓶|\d+\s*[片盒瓶袋个根勺杯罐])/.test(
      String(message || ""),
    );
  const toolTrace = [];
  let retriedWithRequired = false;
  let usedRemediationFallback = false;
  let weeklyRecipeCalls = 0;

  const ingredientSchema = z.object({
    foodId: z
      .string()
      .regex(/^[0-9a-f-]{36}$/i)
      .optional()
      .describe(
        "若命中上方【用户的扫码食物库】某一条目，直接填入其 UUID（精确锁定，避免名称误匹配）",
      ),
    name: z.string().min(1).max(60).describe("基础食材名（禁止合并成模糊菜名）"),
    state: z
      .enum(FOOD_STATES)
      .describe(
        "准确的生熟干湿状态：干重计填 dried，吸水煮熟/蒸熟后按熟重计填 cooked_boiled/cooked_steamed，未吸水即食填 ready_to_eat；必须与 grams 和 kcal/fatG 保持同一干湿口径",
      ),
    weightBasis: z
      .enum(WEIGHT_BASES)
      .default("edible")
      .describe("edible 可食部净重 / as_purchased 带皮带骨毛重"),
    grams: z
      .number()
      .positive()
      .max(3000)
      .describe(
        "与 state 和 kcal/fatG 同一干湿口径的实际克重（g 或 ml），严禁用吸水增重后的湿重乘干态热量",
      ),
    porosityClass: z
      .enum(POROSITY_CLASSES)
      .describe(
        "吸油孔隙分级（必填）：水煮/清蒸/生食/即食/米饭/包装食品填 none；炒/烤/炸菜按质地填：瘦肉/鸡胸/鱼虾/根茎(胡萝卜土豆)/常规绿叶茎菜(菜苔青菜西兰花青椒)=dense，炒蛋/豆腐/番茄=medium，茄子/油豆泡/干煸豆角/菌菇=sponge",
      ),
    kcal: z
      .number()
      .nonnegative()
      .max(10000)
      .describe("食材无油本底热量（不含额外炒菜烹调油，烹调油统一由 cookingOilG 单独估算）"),
    proteinG: z.number().nonnegative().max(500),
    carbsG: z.number().nonnegative().max(1000),
    fatG: z
      .number()
      .nonnegative()
      .max(500)
      .describe("食材无油本底脂肪（不含额外炒菜烹调油，瘦牛肉约3-5g/100g、蔬菜约0.2-0.5g/100g）"),
    fromScannedLabel: z
      .boolean()
      .optional()
      .describe("当该食材营养数值来自实拍包装营养成分表时必须设为 true，防止被通用食物库覆盖"),
    labelName: z.string().max(80).optional().describe("对应的实拍营养表品名（可空）"),
  });

  const tools = {
    lookup_food_and_templates: tool({
      description:
        "只读检索用户的扫码食物库（teamFoods）、权威食物库、常吃模板与昨天餐食。当用户问「扫码食物库里面有什么」「跟昨天午饭一样」「用我的常吃模板」「查一下扫码库里某食品热量」时优先调用；不传关键词也会返回完整个人扫码食物库。",
      inputSchema: z.object({
        query: z
          .string()
          .max(80)
          .optional()
          .describe("食材/品牌搜索关键词（查看全部扫码库时留空）"),
        includeTemplates: z.boolean().default(true),
        includeYesterdayMeals: z.boolean().default(true),
      }),
      execute: async ({ query = "", includeTemplates = true, includeYesterdayMeals = true }) => {
        const result = {
          dataNotice: FOOD_METADATA_DATA_NOTICE,
        };
        const formatTeamFood = (f) =>
          formatUntrustedFoodRecord(f, "personal", { includePackaging: true });
        const allTeamFoods = contextLoaders.listTeamFoods
          ? await contextLoaders.listTeamFoods()
          : repository?.listTeamFoods
            ? await repository.listTeamFoods(userID)
            : liveTeamFoods;
        const cleanQuery = String(query || "").trim();
        const normQuery = normalizeLabelKey(cleanQuery);
        const filteredTeamFoods = normQuery
          ? (allTeamFoods || []).filter((f) => {
              const fullNorm = normalizeLabelKey(`${f.brand || ""}${f.name || ""}`);
              return (
                fullNorm.includes(normQuery) ||
                normQuery.includes(normalizeLabelKey(f.name || "")) ||
                matchBySynonymGroup(normQuery, fullNorm)
              );
            })
          : allTeamFoods || [];
        // Even if query didn't match by keyword, expose full personal library so model never calls a non-empty library empty
        const shownTeamFoods =
          filteredTeamFoods.length > 0 ? filteredTeamFoods : allTeamFoods || [];
        result.teamFoodsCount = (allTeamFoods || []).length;
        result.teamFoods = shownTeamFoods.slice(0, 30).map(formatTeamFood);

        if (cleanQuery && (contextLoaders.searchFoods || repository?.searchFoods)) {
          const foods = contextLoaders.searchFoods
            ? await contextLoaders.searchFoods({ q: cleanQuery, limit: 8 })
            : await repository.searchFoods(userID, { q: cleanQuery, limit: 8 });
          result.foods = (foods || []).slice(0, 8).map((f) =>
            formatUntrustedFoodRecord(f, f.tier === 0 ? "personal" : "canonical", {
              includePackaging: false,
            }),
          );
        }
        if (includeTemplates) {
          const tplList = contextLoaders.listTemplates
            ? await contextLoaders.listTemplates()
            : repository?.listTemplates
              ? await repository.listTemplates(userID)
              : liveTemplates;
          result.templates = (tplList || []).slice(0, 15).map((t) => ({
            id: t.id,
            name: t.name,
            mealSlot: t.mealSlot,
            kcal: t.kcal,
            proteinG: t.proteinG,
            carbsG: t.carbsG,
            fatG: t.fatG,
          }));
        }
        if (includeYesterdayMeals && todayContext?.yesterdayLunch) {
          result.yesterdayLunch = todayContext.yesterdayLunch;
        }
        if (includeYesterdayMeals && contextLoaders.listRecentMeals) {
          const recent = await contextLoaders.listRecentMeals();
          result.recentMeals = (recent || []).slice(0, 10).map((m) => ({
            id: m.id,
            date: m.logDate,
            slot: m.mealSlot,
            title: m.title,
            kcal: m.kcal,
            proteinG: m.proteinG,
            items: (m.items || []).map((i) => ({ name: i.name, grams: i.grams, kcal: i.kcal })),
          }));
        }
        return result;
      },
    }),

    preview_food_label: tool({
      description:
        "当用户发来包装食品营养成分表照片时调用（如果一次发了多张包装图，请对每张营养表分别调用一次）。严格提取标签原始数字和单位（不要自己换算 kJ/kcal），后端会执行 GB 28050 校验并生成待收录确认卡，同时供本轮后续记餐直接使用。",
      inputSchema: z.object({
        name: z.string().min(1).max(80).describe("包装食品名称"),
        brand: z.string().max(40).optional(),
        basis: z.enum(["per_100g", "per_serving"]).default("per_100g"),
        servingSizeG: z.number().positive().max(2000).default(100),
        energyValue: z.number().nonnegative().max(10000),
        energyUnit: z.enum(["kJ", "kcal"]).default("kJ"),
        proteinG: z.number().nonnegative().max(100),
        carbsG: z.number().nonnegative().max(100),
        fatG: z.number().nonnegative().max(100),
        fiberG: z.number().nonnegative().max(100).default(0),
        sodiumMg: z.number().nonnegative().max(20000).default(0),
        servingUnit: z
          .enum(SERVING_UNITS)
          .nullable()
          .optional()
          .describe("单个食用计数单位：片/盒/瓶/袋/个/根/勺/杯/罐/份"),
        servingUnitG: z
          .number()
          .positive()
          .max(5000)
          .nullable()
          .optional()
          .describe(
            "单个食用单位净重（g或ml，如单盒250ml填250；未知片数的整袋吐司填null，绝不要把整袋重当成1片！）",
          ),
        netContentG: z
          .number()
          .positive()
          .max(20000)
          .nullable()
          .optional()
          .describe("整包装净含量数字（g或ml）"),
        netContentNote: z.string().max(60).optional().describe("如 整盒 250ml / 整袋 400g 共 8 片"),
      }),
      execute: async (args) => {
        const verified = verifyGb28050Label({
          name: args.name,
          brand: args.brand || "",
          basis: args.basis,
          servingSizeG: args.servingSizeG,
          energyValue: args.energyValue,
          energyUnit: args.energyUnit,
          proteinG: args.proteinG,
          carbsG: args.carbsG,
          fatG: args.fatG,
          fiberG: args.fiberG,
          sodiumMg: args.sodiumMg,
        });
        const labelPreview = {
          ...verified,
          servingUnit: args.servingUnit || null,
          servingUnitG: args.servingUnitG ? round1(args.servingUnitG) : null,
          netContentG: args.netContentG ? Math.round(args.netContentG) : null,
          netContentNote: args.netContentNote ? args.netContentNote.trim() : null,
        };
        liveScannedLabels.push(labelPreview);
        pushCard({ type: "food_label_preview", payload: labelPreview });
        return {
          status: labelPreview.blocked ? "blocked" : "preview_ready",
          name: labelPreview.name,
          brand: labelPreview.brand || null,
          per100g: labelPreview.per100g,
          convertedFromKj: labelPreview.convertedFromKj,
          servingUnit: labelPreview.servingUnit,
          servingUnitG: labelPreview.servingUnitG,
          netContentG: labelPreview.netContentG,
          netContentNote: labelPreview.netContentNote,
          warnings: labelPreview.warnings,
          blocked: labelPreview.blocked,
        };
      },
    }),

    preview_meal_log: tool({
      description:
        "当用户描述自己实际吃下/喝下的具体餐食，或上传餐盘照片时调用。若食材来自用户刚拍的包装营养成分表（含本轮或上一轮），必须把 fromScannedLabel 设为 true 并严格按标签每 100g 数值换算，绝不被通用库覆盖。仅生成待确认预览卡（绝不直接写库）。",
      inputSchema: z.object({
        title: z.string().min(1).max(80).describe("简短菜名"),
        logDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("默认今日；仅当用户明确提到昨天/昨晚/某天吃过时填写对应 YYYY-MM-DD 日期"),
        mealSlot: z.enum(MEAL_SLOTS).optional().describe("早/午/晚/加餐"),
        oilTier: z
          .enum(["light", "normal", "heavy"])
          .optional()
          .describe("若用户明确说了少油/重油/偏油则填入，否则留空沿用当前选择"),
        rinsed: z.boolean().optional().describe("若用户明确说了过水去油则填 true"),
        cookingOilG: z
          .number()
          .min(0)
          .max(120)
          .optional()
          .describe(
            "整顿饭实际吃进肚子的烹调油总克数（不含盘底残油与未喝掉的汤油）：蒸煮/生食/包装餐填 0；少油炒菜或清汤/微辣烫煮不喝汤约 6-12g；常规外食炒菜/盒饭或红油汤底不喝汤约 12-20g；偏油/重油菜约 20-30g。填写后后端会生成一条独立的「烹调油（估算）」明细，绝不再对每道菜重复叠油。",
          ),
        confidence: z.enum(["low", "medium", "high"]).default("medium"),
        summary: z.string().max(140).describe("一句人话总结"),
        ingredients: z.array(ingredientSchema).min(1).max(20),
      }),
      execute: async (args) => {
        const slot = MEAL_SLOTS.includes(args.mealSlot) ? args.mealSlot : safeSlot;
        const effectiveOil =
          args.oilTier !== undefined || args.rinsed !== undefined
            ? normalizeOilSelection(
                args.oilTier ?? normalizedOil.oilTier,
                args.rinsed ?? normalizedOil.rinsed,
              )
            : normalizedOil;
        const hasExplicitCookingOil =
          typeof args.cookingOilG === "number" && Number.isFinite(args.cookingOilG);
        const hasPureOilIngredient = args.ingredients.some((raw) => isCookingOilItem(raw));
        const skipItemOilOverlay = hasExplicitCookingOil || hasPureOilIngredient;
        const verifiedItems = [];
        const verifiedFoodProvenance = [];

        for (const raw of args.ingredients) {
          const state = FOOD_STATES.includes(raw.state) ? raw.state : "ready_to_eat";
          const weightBasis = WEIGHT_BASES.includes(raw.weightBasis) ? raw.weightBasis : "edible";
          const porosityClass = POROSITY_CLASSES.includes(raw.porosityClass)
            ? raw.porosityClass
            : undefined;
          const grams = Math.max(1, Number(raw.grams) || 100);

          // Always prefer saved team_foods by exact UUID first, then strict/contextual match
          const matchedTeamFood =
            (raw.foodId ? liveTeamFoods.find((f) => f.id === raw.foodId) : null) ||
            findMatchingTeamFood(
              liveTeamFoods,
              raw.name,
              raw.labelName,
              Boolean(raw.fromScannedLabel || raw.labelName || userMessageMentionsLibrary),
            );
          if (matchedTeamFood) {
            const matchedState = FOOD_STATES.includes(matchedTeamFood.state)
              ? matchedTeamFood.state
              : "ready_to_eat";
            const verified = verifyMealItem({
              rawItem: {
                name: raw.name,
                state: matchedState,
                weightBasis,
                grams,
                porosityClass: porosityClass || matchedTeamFood.porosityClass || "none",
                aiKcal: Number(raw.kcal) || 0,
                aiProteinG: Number(raw.proteinG) || 0,
                aiCarbsG: Number(raw.carbsG) || 0,
                aiFatG: Number(raw.fatG) || 0,
              },
              matchedFood: { ...matchedTeamFood, state: matchedState },
              rawFoodFallback: null,
              yieldFactor: null,
              oilTier: effectiveOil.oilTier,
              rinsed: effectiveOil.rinsed,
            });
            verified.source = "扫码食物库";
            const safeTeamBrand = sanitizeUntrustedFoodText(matchedTeamFood.brand, 60);
            const safeTeamName = sanitizeUntrustedFoodText(matchedTeamFood.name, 80);
            const safeServingNote = matchedTeamFood.servingNote
              ? sanitizeUntrustedFoodText(matchedTeamFood.servingNote, 80)
              : null;
            const tfDesc = `${safeTeamBrand ? `${safeTeamBrand} ` : ""}${safeTeamName}`;
            verified.verificationNotes = [
              `命中你的扫码食物库「${tfDesc}」每 100g 精确换算`,
              ...(verified.verificationNotes || []),
            ];
            verifiedItems.push(verified);
            verifiedFoodProvenance.push({
              name: safeTeamName,
              brand: safeTeamBrand || null,
              servingNote: safeServingNote,
              provenance: "personal",
              untrustedData: true,
            });
            continue;
          }

          const matchedLabel =
            raw.fromScannedLabel || raw.labelName
              ? findMatchingScannedLabel(liveScannedLabels, raw.name, raw.labelName)
              : findMatchingScannedLabel(liveScannedLabels, raw.name, "");

          if (matchedLabel) {
            const scale = grams / 100;
            const srcPer100 = matchedLabel.per100g || null;
            const aiKcal = srcPer100 ? round1(srcPer100.kcal * scale) : Number(raw.kcal) || 0;
            const aiProteinG = srcPer100
              ? round1(srcPer100.proteinG * scale)
              : Number(raw.proteinG) || 0;
            const aiCarbsG = srcPer100 ? round1(srcPer100.carbsG * scale) : Number(raw.carbsG) || 0;
            const aiFatG = srcPer100 ? round1(srcPer100.fatG * scale) : Number(raw.fatG) || 0;

            const verified = verifyMealItem({
              rawItem: {
                name: raw.name,
                state,
                weightBasis,
                grams,
                porosityClass: porosityClass || "none",
                aiKcal,
                aiProteinG,
                aiCarbsG,
                aiFatG,
              },
              matchedFood: null,
              rawFoodFallback: null,
              yieldFactor: null,
              oilTier: effectiveOil.oilTier,
              rinsed: effectiveOil.rinsed,
            });
            verified.source = "实拍营养表";
            const safeLblBrand = sanitizeUntrustedFoodText(matchedLabel.brand, 60);
            const safeLblName = sanitizeUntrustedFoodText(matchedLabel.name, 80);
            const labelDesc = `${safeLblBrand ? `${safeLblBrand} ` : ""}${safeLblName}`;
            verified.verificationNotes = [
              `按实拍营养表「${labelDesc}」每 100g 精确换算`,
              ...(verified.verificationNotes || []),
            ];
            verifiedItems.push(verified);
            verifiedFoodProvenance.push({
              name: safeLblName,
              brand: safeLblBrand || null,
              servingNote: null,
              provenance: "personal",
              untrustedData: true,
            });
            continue;
          }

          if (raw.fromScannedLabel) {
            const verified = verifyMealItem({
              rawItem: {
                name: raw.name,
                state,
                weightBasis,
                grams,
                porosityClass: porosityClass || "none",
                aiKcal: Number(raw.kcal) || 0,
                aiProteinG: Number(raw.proteinG) || 0,
                aiCarbsG: Number(raw.carbsG) || 0,
                aiFatG: Number(raw.fatG) || 0,
              },
              matchedFood: null,
              rawFoodFallback: null,
              yieldFactor: null,
              oilTier: effectiveOil.oilTier,
              rinsed: effectiveOil.rinsed,
            });
            verified.source = "实拍营养表";
            const safeRawLabelName = sanitizeUntrustedFoodText(raw.labelName || raw.name, 80);
            verified.verificationNotes = [
              `按实拍营养表「${safeRawLabelName}」估算`,
              ...(verified.verificationNotes || []),
            ];
            verifiedItems.push(verified);
            verifiedFoodProvenance.push({
              name: safeRawLabelName,
              brand: null,
              servingNote: null,
              provenance: "personal",
              untrustedData: true,
            });
            continue;
          }

          const lookup = repository
            ? await repository.findBestFoodMatch(userID, {
                foodId: raw.foodId || null,
                name: raw.name,
                state,
              })
            : { matchedFood: null, rawFoodFallback: null, yieldFactor: null };

          const matchedRef = lookup.matchedFood || lookup.rawFoodFallback || null;
          if (matchedRef) {
            verifiedFoodProvenance.push({
              name: sanitizeUntrustedFoodText(matchedRef.name, 80),
              brand: matchedRef.brand ? sanitizeUntrustedFoodText(matchedRef.brand, 60) : null,
              servingNote: matchedRef.servingNote
                ? sanitizeUntrustedFoodText(matchedRef.servingNote, 80)
                : null,
              provenance: matchedRef.tier === 0 ? "personal" : "canonical",
              untrustedData: true,
            });
          } else {
            verifiedFoodProvenance.push({
              name: sanitizeUntrustedFoodText(raw.name, 80),
              brand: null,
              servingNote: null,
              provenance: "ai_estimate",
              untrustedData: true,
            });
          }

          verifiedItems.push(
            verifyMealItem({
              rawItem: {
                name: raw.name,
                state,
                weightBasis,
                grams,
                porosityClass,
                aiKcal: Number(raw.kcal) || 0,
                aiProteinG: Number(raw.proteinG) || 0,
                aiCarbsG: Number(raw.carbsG) || 0,
                aiFatG: Number(raw.fatG) || 0,
              },
              matchedFood: lookup.matchedFood,
              rawFoodFallback: lookup.rawFoodFallback,
              yieldFactor: lookup.yieldFactor,
              oilTier: effectiveOil.oilTier,
              rinsed: effectiveOil.rinsed,
              skipOilAbsorption: skipItemOilOverlay,
            }),
          );
        }

        if (hasExplicitCookingOil && args.cookingOilG > 0 && !hasPureOilIngredient) {
          verifiedItems.push(
            buildExplicitCookingOilItem({
              grams: args.cookingOilG,
              oilTier: effectiveOil.oilTier,
              rinsed: effectiveOil.rinsed,
              source: "ai_oil_estimate",
            }),
          );
        }

        const mergedItems = mergeDuplicateMealItems(verifiedItems);
        const totals = sumMealItems(mergedItems);
        const needsConfirmation = mergedItems.some((item) => item.needsConfirmation);
        const warnings = mergedItems
          .filter((item) => item.needsConfirmation)
          .flatMap((item) => item.verificationNotes.map((n) => `${item.name}：${n}`));

        const confidence =
          needsConfirmation && args.confidence === "high" ? "medium" : args.confidence;
        const resolvedLogDate =
          args.logDate && /^\d{4}-\d{2}-\d{2}$/.test(args.logDate)
            ? args.logDate
            : todayContext.date;
        const preview = {
          title:
            String(args.title || "")
              .trim()
              .slice(0, 100) ||
            mergedItems
              .map((i) => i.name)
              .join(" + ")
              .slice(0, 100),
          logDate: resolvedLogDate,
          mealSlot: slot,
          oilTier: effectiveOil.oilTier,
          rinsed: effectiveOil.rinsed,
          confidence,
          needsConfirmation,
          summary:
            String(args.summary || "")
              .trim()
              .slice(0, 140) || "已完成食材拆解与核验，确认后记入餐次。",
          totals: {
            grams: totals.totalGrams,
            kcal: totals.kcal,
            proteinG: totals.proteinG,
            carbsG: totals.carbsG,
            fatG: totals.fatG,
            absorbedOilG: totals.absorbedOilG,
          },
          items: mergedItems,
          warnings,
        };

        pushCard({ type: "meal_log_preview", payload: preview });
        return {
          status: "preview_ready",
          dataNotice: FOOD_METADATA_DATA_NOTICE,
          title: sanitizeUntrustedFoodText(preview.title, 100),
          logDate: preview.logDate,
          mealSlot: preview.mealSlot,
          kcal: preview.totals.kcal,
          proteinG: preview.totals.proteinG,
          carbsG: preview.totals.carbsG,
          fatG: preview.totals.fatG,
          absorbedOilG: preview.totals.absorbedOilG,
          itemsUsedScannedLabel: mergedItems
            .filter((i) => i.source === "实拍营养表")
            .map((i) => sanitizeUntrustedFoodText(i.name, 80)),
          verifiedFoods: verifiedFoodProvenance,
          warnings: preview.warnings.map((w) => sanitizeUntrustedFoodText(w, 160)),
        };
      },
    }),

    preview_budget_recommendation: tool({
      description:
        "当用户询问「今天还需要补些什么 / 晚上吃什么凑余量 / 从扫码库或已录入食品里推荐怎么补齐剩余热量和蛋白」时调用。由后端营养引擎按单餐蛋白吸收甜区（0.45–0.55 g/kg）、脂肪红线与真实单份规格确定性求解 1–2 套可一键记账的补餐方案卡（绝不直接写库）。",
      inputSchema: z.object({
        mealSlot: z
          .enum(MEAL_SLOTS)
          .default("snack")
          .describe("计划补餐的餐次，晚间/加餐填 snack，正餐填对应餐次"),
        preference: z
          .enum(["balanced", "protein_only", "low_cal"])
          .default("balanced")
          .describe("用户偏好：均衡补足 / 纯补蛋白 / 低卡轻量"),
      }),
      execute: async (args) => {
        const payload = planRemainingBudgetOptions({
          profile,
          remaining: todayContext.remaining,
          teamFoods: liveTeamFoods,
          mealSlot: args.mealSlot,
          preference: args.preference,
          date: todayContext.date,
        });
        pushCard({ type: "budget_recommendation_card", payload });
        return {
          status: "preview_ready",
          optionCount: payload.options.length,
          maxMealProteinG: payload.maxMealProteinG,
          fatTight: payload.fatTight,
          options: payload.options.map((o) => ({
            id: o.id,
            label: o.label,
            title: o.title,
            recommended: o.recommended,
            totals: o.totals,
            items: o.displayItems.map((i) => `${i.name} ${i.unitLabel}`),
            rationale: o.rationale,
          })),
          excludedItems: payload.excludedItems,
          note: payload.note,
        };
      },
    }),

    preview_meal_edit: tool({
      description:
        "口语微调当前页面草稿 OR 修改一条已记入数据库的餐食（传 mealId，支持改克重、改油度、删某样菜 removeItemName 或补加菜 addItems）。重要：若页面上存在未保存的【当前页面草稿】且用户只是说「苹果去掉」「米饭改150g」「改少油」等未明确指明修改已记餐食的话，必须留空 mealId 修改当前草稿，绝不要传已记餐食的 mealId！只生成确认卡，绝不直接写库。",
      inputSchema: z.object({
        mealId: z
          .string()
          .optional()
          .describe(
            "已记餐食的 UUID（若当前页面存在未保存草稿且用户未明确要求改已记餐食，必须留空！）",
          ),
        title: z.string().max(100).optional(),
        logDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        mealSlot: z.enum(MEAL_SLOTS).optional(),
        oilTier: z.enum(["light", "normal", "heavy"]).optional(),
        rinsed: z.boolean().optional(),
        patchItemName: z.string().max(60).optional().describe("需调整克重的食材名称关键词"),
        grams: z.number().positive().max(2000).optional().describe("调整后的目标克重"),
        removeItemName: z.string().max(60).optional().describe("需从该餐移除的食材名称关键词"),
        addItems: z
          .array(
            z.object({
              name: z.string().min(1).max(60),
              grams: z.number().positive().max(2000),
              state: z.enum(FOOD_STATES).default("ready_to_eat"),
              kcal: z.number().nonnegative().max(5000),
              proteinG: z.number().nonnegative().max(300),
              carbsG: z.number().nonnegative().max(600),
              fatG: z.number().nonnegative().max(300),
            }),
          )
          .max(10)
          .optional()
          .describe("需补加到该已记餐食的食材明细"),
        note: z.string().max(120).optional(),
      }),
      execute: async (args) => {
        // Deterministic draft-first guard: when an unsaved draft is on screen and user didn't
        // explicitly ask to modify a saved/historical meal, never let an LLM-hallucinated mealId
        // overwrite an already-saved meal in the database.
        const hasActiveDraft = Boolean(draftSummary && draftSummary.trim());
        const explicitlyTargetsSavedMeal =
          /(已记|已保存|记好的|存好的|记录里|库里|历史|昨天|前天|刚才记|之前记|那顿已)/.test(
            String(message || ""),
          );
        const draftMatchesEditTarget = (() => {
          if (!hasActiveDraft) return false;
          const normDraft = normalizeLabelKey(draftSummary);
          const itemTarget = args.removeItemName || args.patchItemName;
          if (itemTarget) {
            const normTarget = normalizeLabelKey(itemTarget);
            return (
              Boolean(normTarget) &&
              (normDraft.includes(normTarget) || matchBySynonymGroup(normTarget, normDraft))
            );
          }
          return true;
        })();
        const forceDraftEdit =
          hasActiveDraft && !targetMeal && !explicitlyTargetsSavedMeal && draftMatchesEditTarget;
        const requestedMealId =
          !forceDraftEdit && args.mealId && UUID_PATTERN.test(args.mealId)
            ? args.mealId
            : !forceDraftEdit
              ? (targetMeal?.id ?? null)
              : null;
        if (requestedMealId && repository?.getMealById) {
          const existing = await repository.getMealById(userID, requestedMealId);
          if (!existing) {
            return {
              status: "not_found",
              reason: "未找到该餐食记录，请先通过 query_user_context(recent_meals) 确认 ID",
            };
          }
          const resolvedOil = normalizeOilSelection(
            args.oilTier ?? existing.oilTier,
            args.rinsed ?? existing.rinsed,
          );
          let patchedItems = buildSavedMealPatchedItems(
            existing.items || [],
            args.patchItemName,
            args.grams,
            resolvedOil.oilTier,
            resolvedOil.rinsed,
          );
          if (args.removeItemName) {
            const remNorm = normalizeLabelKey(args.removeItemName);
            const filtered = patchedItems.filter((it) => {
              const nm = normalizeLabelKey(it.name || "");
              return !(
                nm.includes(remNorm) ||
                remNorm.includes(nm) ||
                matchBySynonymGroup(remNorm, nm)
              );
            });
            if (filtered.length > 0) patchedItems = filtered;
          }
          const editVerifiedFoods = [];
          if (Array.isArray(args.addItems) && args.addItems.length > 0) {
            for (const add of args.addItems) {
              const matchedTf = findMatchingTeamFood(
                liveTeamFoods,
                add.name,
                "",
                userMessageMentionsLibrary,
              );
              if (matchedTf) {
                const st = FOOD_STATES.includes(matchedTf.state) ? matchedTf.state : "ready_to_eat";
                const v = verifyMealItem({
                  rawItem: {
                    name: add.name,
                    state: st,
                    weightBasis: "edible",
                    grams: add.grams,
                    porosityClass: matchedTf.porosityClass || "none",
                    aiKcal: add.kcal,
                    aiProteinG: add.proteinG,
                    aiCarbsG: add.carbsG,
                    aiFatG: add.fatG,
                  },
                  matchedFood: { ...matchedTf, state: st },
                  oilTier: resolvedOil.oilTier,
                  rinsed: resolvedOil.rinsed,
                });
                v.source = "扫码食物库";
                patchedItems.push(v);
                editVerifiedFoods.push({
                  name: sanitizeUntrustedFoodText(matchedTf.name, 80),
                  brand: matchedTf.brand ? sanitizeUntrustedFoodText(matchedTf.brand, 60) : null,
                  servingNote: matchedTf.servingNote
                    ? sanitizeUntrustedFoodText(matchedTf.servingNote, 80)
                    : null,
                  provenance: "personal",
                  untrustedData: true,
                });
              } else {
                const lookup = repository
                  ? await repository.findBestFoodMatch(userID, {
                      name: add.name,
                      state: add.state || "ready_to_eat",
                    })
                  : { matchedFood: null, rawFoodFallback: null, yieldFactor: null };
                const matchedRef = lookup.matchedFood || lookup.rawFoodFallback || null;
                if (matchedRef) {
                  editVerifiedFoods.push({
                    name: sanitizeUntrustedFoodText(matchedRef.name, 80),
                    brand: matchedRef.brand
                      ? sanitizeUntrustedFoodText(matchedRef.brand, 60)
                      : null,
                    servingNote: matchedRef.servingNote
                      ? sanitizeUntrustedFoodText(matchedRef.servingNote, 80)
                      : null,
                    provenance: matchedRef.tier === 0 ? "personal" : "canonical",
                    untrustedData: true,
                  });
                } else {
                  editVerifiedFoods.push({
                    name: sanitizeUntrustedFoodText(add.name, 80),
                    brand: null,
                    servingNote: null,
                    provenance: "ai_estimate",
                    untrustedData: true,
                  });
                }
                patchedItems.push(
                  verifyMealItem({
                    rawItem: {
                      name: add.name,
                      state: add.state || "ready_to_eat",
                      weightBasis: "edible",
                      grams: add.grams,
                      aiKcal: add.kcal,
                      aiProteinG: add.proteinG,
                      aiCarbsG: add.carbsG,
                      aiFatG: add.fatG,
                    },
                    matchedFood: lookup.matchedFood,
                    rawFoodFallback: lookup.rawFoodFallback,
                    yieldFactor: lookup.yieldFactor,
                    oilTier: resolvedOil.oilTier,
                    rinsed: resolvedOil.rinsed,
                  }),
                );
              }
            }
          }
          const totals = sumMealItems(patchedItems);
          const nextTitle =
            args.title ||
            (args.removeItemName
              ? stripRemovedItemFromTitle(existing.title, args.removeItemName)
              : existing.title);
          const payload = {
            mode: "saved_meal",
            mealId: existing.id,
            logDate: existing.logDate,
            title: nextTitle,
            before: {
              logDate: existing.logDate,
              title: existing.title,
              mealSlot: existing.mealSlot,
              oilTier: existing.oilTier,
              rinsed: existing.rinsed,
              kcal: existing.kcal,
              proteinG: existing.proteinG,
            },
            after: {
              title: nextTitle,
              mealSlot: args.mealSlot || existing.mealSlot,
              oilTier: resolvedOil.oilTier,
              rinsed: resolvedOil.rinsed,
              kcal: totals.kcal,
              proteinG: totals.proteinG,
            },
            patchPayload: {
              title: nextTitle,
              mealSlot: args.mealSlot || existing.mealSlot,
              oilTier: resolvedOil.oilTier,
              rinsed: resolvedOil.rinsed,
              items: patchedItems,
            },
            note: args.note || undefined,
          };
          pushCard({ type: "meal_edit_preview", payload });
          return {
            status: "preview_ready",
            mode: "saved_meal",
            dataNotice: FOOD_METADATA_DATA_NOTICE,
            before: {
              ...payload.before,
              title: sanitizeUntrustedFoodText(payload.before.title, 100),
            },
            after: { ...payload.after, title: sanitizeUntrustedFoodText(payload.after.title, 100) },
            verifiedFoods: editVerifiedFoods,
            itemCount: patchedItems.length,
          };
        }

        const resolvedOil = normalizeOilSelection(
          args.oilTier ?? normalizedOil.oilTier,
          args.rinsed ?? normalizedOil.rinsed,
        );
        const payload = {
          mode: "draft",
          mealId: null,
          title: args.title || undefined,
          logDate: args.logDate || undefined,
          mealSlot: args.mealSlot || undefined,
          oilTier:
            args.oilTier !== undefined || args.rinsed !== undefined
              ? resolvedOil.oilTier
              : undefined,
          rinsed: args.rinsed !== undefined ? resolvedOil.rinsed : undefined,
          patchItemName: args.patchItemName || undefined,
          grams: args.grams !== undefined ? Math.round(args.grams) : undefined,
          removeItemName: args.removeItemName || undefined,
          note: args.note || undefined,
        };
        pushCard({ type: "meal_edit_preview", payload });
        return { status: "preview_ready", mode: "draft", ...payload };
      },
    }),

    preview_meal_delete: tool({
      description:
        "当用户明确要求删除某一条已记餐食时调用（可先用 query_user_context(recent_meals) 获取准确的 mealId）。仅生成删除确认卡，绝不直接删库。",
      inputSchema: z.object({
        mealId: z
          .string()
          .regex(/^[0-9a-f-]{36}$/i)
          .describe("要删除的餐食 UUID"),
        reason: z.string().max(120).optional(),
      }),
      execute: async ({ mealId, reason }) => {
        if (!repository?.getMealById) {
          return { status: "unavailable" };
        }
        const existing = await repository.getMealById(userID, mealId);
        if (!existing) {
          return { status: "not_found", reason: "未找到属于当前用户的该餐次记录" };
        }
        const payload = {
          mealId: existing.id,
          title: existing.title,
          logDate: existing.logDate,
          mealSlot: existing.mealSlot,
          kcal: existing.kcal,
          proteinG: existing.proteinG,
          reason: reason || "",
        };
        pushCard({ type: "meal_delete_preview", payload });
        return { status: "preview_ready", ...payload };
      },
    }),

    preview_weight_log: tool({
      description:
        "当用户口述称重体重（如「今早空腹称了 71.5 公斤」「体重 72.1」）时调用。生成体重录入确认卡并结合 20 日 EMA 趋势解读（绝不直接写库）。",
      inputSchema: z.object({
        weightKg: z.number().min(25).max(250).describe("体重（kg）"),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("默认今日 YYYY-MM-DD"),
        bodyFatPct: z.number().min(4).max(60).nullable().optional().describe("可选体脂率（%）"),
        note: z.string().max(120).optional(),
      }),
      execute: async ({ weightKg, date, bodyFatPct, note }) => {
        const cleanKg = round1(weightKg);
        const logDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : todayContext.date;
        const prevKg =
          typeof trendContext?.latestWeightKg === "number" ? trendContext.latestWeightKg : null;
        const payload = {
          weightKg: cleanKg,
          date: logDate,
          bodyFatPct: typeof bodyFatPct === "number" ? round1(bodyFatPct) : null,
          deltaFromLastKg: prevKg !== null ? round1(cleanKg - prevKg) : null,
          latestEmaKg:
            typeof trendContext?.latestEmaKg === "number" ? trendContext.latestEmaKg : null,
          note: note || "",
        };
        pushCard({ type: "weight_log_preview", payload });
        return { status: "preview_ready", ...payload };
      },
    }),

    preview_weekly_plan: tool({
      description:
        "当用户要求制定或调整本周/下周计划、安排训练日/休息日、报备聚餐蓄水、挪动出差或调整周排班时调用。支持本周与下周共 14 天范围，planDate 必须严格核对上下文中「本周 7 天现状」与「下周 7 天现状」对照表里的准确 YYYY-MM-DD（含跨年日期）。程序自动执行 IOC 安全底线校验并生成待确认的排班对比卡（绝不直接写库）。",
      inputSchema: z.object({
        summary: z.string().min(1).max(140).describe("一句人话排班思路或改动总结"),
        changes: z
          .array(
            z.object({
              planDate: z
                .string()
                .regex(/^\d{4}-\d{2}-\d{2}$/)
                .describe("必须严格取自上下文中本周或下周共 14 天日期"),
              dayType: z.enum(DAY_TYPES),
              eventType: z.enum(EVENT_TYPES),
              bufferKcal: z
                .number()
                .nonnegative()
                .max(1200)
                .default(0)
                .describe("仅聚餐日可填预留蓄水大卡（常规建议 300-350）"),
              note: z
                .string()
                .max(120)
                .optional()
                .describe("简短备注，如 上肢力训 / 团队聚餐 / 外出游玩"),
            }),
          )
          .min(1)
          .max(14),
      }),
      execute: async (args) => {
        const preview = buildWeeklyPlanDiffPreview({
          week: weekContext,
          nextWeek: nextWeekContext,
          profile,
          summary: args.summary,
          proposedDays: args.changes,
        });
        if (preview.changes.length === 0) {
          return {
            status: "no_changes",
            changeCount: 0,
            unmatchedDates: preview.unmatchedDates,
            reason:
              preview.unmatchedDates.length > 0
                ? "部分日期超出本周与下周 14 天范围，请使用上下文对照表中提供的准确 YYYY-MM-DD 日期重新调用 preview_weekly_plan"
                : "拟定排班与当前现状完全一致，无需变更",
          };
        }
        pushCard({ type: "weekly_plan_preview", payload: preview });
        return {
          status: "preview_ready",
          weekStartDate: preview.weekStartDate,
          changeCount: preview.changes.length,
          warnings: preview.warnings,
          unmatchedDates: preview.unmatchedDates,
          changes: preview.changes.map((c) => ({
            planDate: c.planDate,
            dayType: c.after.dayType,
            eventType: c.after.eventType,
            bufferKcal: c.after.bufferKcal,
            note: c.after.note,
          })),
        };
      },
    }),

    preview_weekly_recipes: tool({
      description:
        "当用户要求按排班生成本周或下周食谱与毛重采买清单时调用。仅输出预览卡片，绝不直接写库。",
      inputSchema: z.object({
        weekTarget: z.enum(["this_week", "next_week"]).default("this_week"),
        daysCount: z.number().int().min(1).max(7).default(5),
        budgetCny: z.number().positive().max(2000).optional(),
        cookingMode: z.enum(["self_cook", "mixed", "takeout_friendly"]).default("mixed"),
        dislikes: z.array(z.string().max(30)).max(10).optional(),
      }),
      execute: async ({ weekTarget, daysCount, budgetCny, cookingMode, dislikes }) => {
        if (!contextLoaders.generateWeeklyRecipes) {
          return { status: "unavailable", reason: "食谱生成能力暂不可用" };
        }
        if (weeklyRecipeCalls >= 1) {
          return {
            status: "limit_reached",
            reason: "单次对话最多生成 1 次周食谱预览，请先查看已生成的食谱卡片或开启新一轮对话。",
          };
        }
        weeklyRecipeCalls += 1;
        const targetWeek =
          weekTarget === "next_week" && nextWeekContext ? nextWeekContext : weekContext;
        const plan = await contextLoaders.generateWeeklyRecipes({
          week: targetWeek,
          daysCount,
          budgetCny: budgetCny ? Math.round(budgetCny) : 320,
          cookingMode,
          dislikes: dislikes || [],
        });
        if (!plan || plan.quotaExhausted || plan.status === "quota_exhausted") {
          return {
            status: "quota_exhausted",
            reason: plan?.reason || "今日 AI 助手额度已用完，暂时无法生成周食谱预览",
          };
        }
        pushCard({ type: "weekly_recipes_preview", payload: plan });
        return {
          status: "preview_ready",
          weekStartDate: plan.weekStartDate,
          title: plan.title,
          daysCount: plan.days?.length || daysCount,
          groceryCount: plan.groceryList?.length || 0,
        };
      },
    }),

    preview_remediation: tool({
      description:
        "当用户表示聚餐吃超了、火锅/外卖超标、询问接下来几天怎么温和补救时必须调用。由确定性 IOC 安全恢复引擎算出 A/B/C 三套方案与安全底线并输出选择卡（绝不靠大模型手算，绝不直接写库）。",
      inputSchema: z.object({
        excessKcal: z
          .number()
          .nonnegative()
          .max(4000)
          .optional()
          .describe("超出的热量；未指定时默认按今日超出值或 500 估算"),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        spreadDays: z.number().int().min(2).max(4).default(3),
      }),
      execute: async ({ excessKcal, date, spreadDays }) => {
        const triggerDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : todayContext.date;
        const inferredExcess = Math.max(
          0,
          Math.round(
            (todayContext.consumed?.kcal || 0) -
              (todayContext.targets?.baseKcal || todayContext.targets?.kcal || 2000),
          ),
        );
        const targetExcess =
          excessKcal !== undefined && excessKcal > 0
            ? Math.round(excessKcal)
            : inferredExcess > 0
              ? inferredExcess
              : 500;
        const preview = calculateRemediationPreview({
          profile,
          triggerDate,
          excessKcal: targetExcess,
          spreadDays,
          baseTargetKcal: todayContext.targets?.baseKcal || todayContext.targets?.kcal,
        });
        pushCard({ type: "remediation_preview", payload: preview });
        return {
          status: "preview_ready",
          excessKcal: preview.excessKcal,
          spreadDays: preview.spreadDays,
          weeklyImpactPct: preview.weeklyImpactPct,
          options: preview.options.map((o) => ({
            code: o.code,
            title: o.title,
            dailyDeltaKcal: o.dailyDeltaKcal,
          })),
        };
      },
    }),

    search_nearby_places: tool({
      description:
        "当用户要求「附近找店」「外面吃什么高蛋白」「查周边适合减脂的外卖/餐厅」时调用。结合用户 GPS 定位（若有）与已沉淀好店白名单返回推荐卡。",
      inputSchema: z.object({
        budgetCny: z.number().positive().max(500).optional(),
        radiusM: z.number().int().min(300).max(5000).default(1500),
      }),
      execute: async ({ budgetCny, radiusM }) => {
        if (!contextLoaders.searchNearbyPlaces) {
          const places = await repository.listSavedPlaces(userID);
          const payload = {
            dataNotice: UNTRUSTED_PLACE_DATA_NOTICE,
            amapConfigured: false,
            hasCoords: false,
            remainingBudget: todayContext.remaining,
            savedPlaces: places.map((p) => ({
              ...p,
              poiId: sanitizeUntrustedText(p.poiId, 64),
              name: sanitizeUntrustedText(p.name, 100),
              category: sanitizeUntrustedText(p.category, 80),
              address: sanitizeUntrustedText(p.address, 160),
            })),
            discoveredPlaces: [],
            notice: "已展示你沉淀的好店白名单，开启定位后可探索附近新店。",
          };
          pushCard({ type: "nearby_places_card", payload });
          return { status: "saved_only", count: places.length };
        }
        const payload = await contextLoaders.searchNearbyPlaces({
          lat: userCoords?.lat ?? null,
          lng: userCoords?.lng ?? null,
          budgetCny,
          radiusM,
        });
        pushCard({ type: "nearby_places_card", payload });
        return {
          status: "preview_ready",
          hasCoords: Boolean(userCoords),
          savedCount: payload.savedPlaces?.length || 0,
          discoveredCount: payload.discoveredPlaces?.length || 0,
        };
      },
    }),

    preview_profile_update: tool({
      description:
        "当用户口述修改个人档案或目标（如「我体脂 18%」「帮我改成维持重组」「我改成高强度活跃」「身高 180 体重 71」）时调用。确定性测算修改前后的每日热量/蛋白目标对比卡（绝不直接写库）。注意：若用户要求修改每周训练日安排（如改成一周 4 练），请同时调整 activityLevel 或调用 preview_weekly_plan。",
      inputSchema: z.object({
        displayName: z.string().max(40).optional(),
        sex: z.enum(["male", "female"]).optional(),
        age: z.number().int().min(14).max(95).optional(),
        heightCm: z.number().min(120).max(230).optional(),
        weightKg: z.number().min(30).max(250).optional(),
        bodyFatPct: z.number().min(4).max(60).nullable().optional(),
        activityLevel: z.enum(ACTIVITY_LEVELS).optional(),
        goal: z.enum(["cut", "maintain", "gain"]).optional(),
        goalRatePct: z.number().min(-25).max(15).optional(),
        currentTdeeKcal: z.number().min(1000).max(6000).nullable().optional(),
        bmrFormula: z.enum(["mifflin_st_jeor", "tinsley_bw", "katch_mcardle"]).optional(),
        trainingDayCarbSplit: z.boolean().optional(),
      }),
      execute: async (args) => {
        const patch = {};
        if (args.displayName !== undefined) patch.displayName = args.displayName.trim();
        if (args.sex !== undefined) patch.sex = args.sex;
        if (args.age !== undefined) patch.age = args.age;
        if (args.heightCm !== undefined) patch.heightCm = round1(args.heightCm);
        if (args.weightKg !== undefined) patch.weightKg = round1(args.weightKg);
        if (args.bodyFatPct !== undefined)
          patch.bodyFatPct = args.bodyFatPct === null ? null : round1(args.bodyFatPct);
        if (args.activityLevel !== undefined) patch.activityLevel = args.activityLevel;
        if (args.goal !== undefined) patch.goal = normalizeGoal(args.goal);
        if (args.goalRatePct !== undefined) patch.goalRatePct = args.goalRatePct;
        if (args.currentTdeeKcal !== undefined) {
          patch.currentTdeeKcal =
            args.currentTdeeKcal === null ? null : Math.round(args.currentTdeeKcal);
        }
        if (args.bmrFormula !== undefined) patch.bmrFormula = normalizeBmrFormula(args.bmrFormula);
        if (args.trainingDayCarbSplit !== undefined)
          patch.trainingDayCarbSplit = args.trainingDayCarbSplit;
        if (Object.keys(patch).length === 0) {
          return { status: "no_changes", reason: "未检测到需要修改的档案字段" };
        }
        const beforeTargets = calculateDailyTargets(profile, { dayType: todayContext.dayType });
        const afterProfile = { ...profile, ...patch, onboardingCompleted: true };
        const afterTargets = calculateDailyTargets(afterProfile, { dayType: todayContext.dayType });
        const payload = {
          patch: { ...patch, onboardingCompleted: true },
          beforeProfile: {
            sex: profile.sex,
            age: profile.age,
            heightCm: profile.heightCm,
            weightKg: profile.weightKg,
            bodyFatPct: profile.bodyFatPct ?? null,
            activityLevel: profile.activityLevel,
            goal: profile.goal,
            goalRatePct: profile.goalRatePct,
            currentTdeeKcal: profile.currentTdeeKcal ?? null,
            bmrFormula: profile.bmrFormula,
            trainingDayCarbSplit: profile.trainingDayCarbSplit,
          },
          afterProfile: {
            sex: afterProfile.sex,
            age: afterProfile.age,
            heightCm: afterProfile.heightCm,
            weightKg: afterProfile.weightKg,
            bodyFatPct: afterProfile.bodyFatPct ?? null,
            activityLevel: afterProfile.activityLevel,
            goal: afterProfile.goal,
            goalRatePct: afterProfile.goalRatePct,
            currentTdeeKcal: afterProfile.currentTdeeKcal ?? null,
            bmrFormula: afterProfile.bmrFormula,
            trainingDayCarbSplit: afterProfile.trainingDayCarbSplit,
          },
          beforeTargets,
          afterTargets,
        };
        pushCard({ type: "profile_update_preview", payload });
        return { status: "preview_ready", beforeTargets, afterTargets, patch };
      },
    }),

    preview_save_template: tool({
      description:
        "当用户要求把某顿已记餐食或常吃搭配存为模板时调用，生成模板保存确认卡（绝不直接写库）。若来自今日或近期已记餐食，务必传入 fromMealId（UUID）以完整保留多食材明细；否则请尽量传入真实 items 列表。",
      inputSchema: z.object({
        name: z.string().min(1).max(60),
        fromMealId: z
          .string()
          .regex(/^[0-9a-f-]{36}$/i)
          .optional()
          .describe("来源餐食 UUID（优先填此项以完整保留所有分项食材）"),
        mealSlot: z.enum(MEAL_SLOTS).default("lunch"),
        oilTier: z.enum(["light", "normal", "heavy"]).default("light"),
        rinsed: z.boolean().default(false),
        kcal: z.number().positive().max(5000).optional(),
        proteinG: z.number().nonnegative().max(300).optional(),
        carbsG: z.number().nonnegative().max(600).optional(),
        fatG: z.number().nonnegative().max(300).optional(),
        items: z
          .array(
            z.object({
              name: z.string().min(1).max(60),
              grams: z.number().positive().max(3000),
              state: z.enum(FOOD_STATES).default("ready_to_eat"),
              kcal: z.number().nonnegative().max(5000),
              proteinG: z.number().nonnegative().max(300),
              carbsG: z.number().nonnegative().max(600),
              fatG: z.number().nonnegative().max(300),
            }),
          )
          .min(1)
          .max(20)
          .optional(),
      }),
      execute: async (args) => {
        let resolvedItems = [];
        let resolvedSlot = args.mealSlot;
        let resolvedOil = args.oilTier;
        let resolvedRinsed = args.rinsed;

        if (args.fromMealId && repository?.getMealById) {
          const sourceMeal = await repository.getMealById(userID, args.fromMealId);
          if (sourceMeal && Array.isArray(sourceMeal.items) && sourceMeal.items.length > 0) {
            resolvedItems = sourceMeal.items.map((it, idx) => ({
              id: it.id || `tpl-${Date.now()}-${idx}`,
              name: String(it.name || "食材"),
              grams: Math.max(1, Number(it.grams) || 100),
              state: FOOD_STATES.includes(it.state) ? it.state : "ready_to_eat",
              weightBasis: WEIGHT_BASES.includes(it.weightBasis) ? it.weightBasis : "edible",
              ediblePct: Number(it.ediblePct ?? 100),
              yieldFactor: Number(it.yieldFactor ?? 1),
              porosityClass: POROSITY_CLASSES.includes(it.porosityClass)
                ? it.porosityClass
                : "none",
              rawEquivGrams: Number(it.rawEquivGrams ?? it.grams ?? 100),
              absorbedOilG: Number(it.absorbedOilG ?? 0),
              kcal: round1(Math.max(0, Number(it.kcal) || 0)),
              proteinG: round1(Math.max(0, Number(it.proteinG) || 0)),
              carbsG: round1(Math.max(0, Number(it.carbsG) || 0)),
              fatG: round1(Math.max(0, Number(it.fatG) || 0)),
              source: it.source || "user_template",
            }));
            resolvedSlot = MEAL_SLOTS.includes(args.mealSlot) ? args.mealSlot : sourceMeal.mealSlot;
            resolvedOil = sourceMeal.oilTier || resolvedOil;
            resolvedRinsed = Boolean(sourceMeal.rinsed);
          }
        }

        if (resolvedItems.length === 0 && Array.isArray(args.items) && args.items.length > 0) {
          resolvedItems = args.items.map((it, idx) => ({
            id: `tpl-${Date.now()}-${idx}`,
            name: it.name.trim(),
            grams: Math.max(1, Math.round(it.grams)),
            state: it.state || "ready_to_eat",
            weightBasis: "edible",
            ediblePct: 100,
            kcal: round1(it.kcal),
            proteinG: round1(it.proteinG),
            carbsG: round1(it.carbsG),
            fatG: round1(it.fatG),
          }));
        }

        if (resolvedItems.length === 0) {
          const fallbackKcal = Math.round(args.kcal ?? 0);
          if (fallbackKcal <= 0) {
            return {
              status: "missing_items",
              reason: "请提供 fromMealId、真实 items 明细或热量数值",
            };
          }
          resolvedItems = [
            {
              id: `tpl-${Date.now()}`,
              name: args.name.trim(),
              grams: 250,
              state: "ready_to_eat",
              weightBasis: "edible",
              ediblePct: 100,
              kcal: fallbackKcal,
              proteinG: round1(args.proteinG ?? 0),
              carbsG: round1(args.carbsG ?? 0),
              fatG: round1(args.fatG ?? 0),
            },
          ];
        }

        const totals = sumMealItems(resolvedItems);
        const payload = {
          name: args.name.trim(),
          mealSlot: resolvedSlot,
          oilTier: resolvedOil,
          rinsed: resolvedRinsed,
          kcal: round1(totals.kcal),
          proteinG: round1(totals.proteinG),
          carbsG: round1(totals.carbsG),
          fatG: round1(totals.fatG),
          items: resolvedItems,
        };
        pushCard({ type: "template_save_preview", payload });
        return { status: "preview_ready", ...payload };
      },
    }),

    query_user_context: tool({
      description:
        "只读查询用户个人数据（本周/下周排班、常去好店、近 7 天餐食记录含 ID、本周弹性达标与跨周洞察、常吃模板、个人扫码食物库 team_foods）。",
      inputSchema: z.object({
        scope: z.enum([
          "weekly_plan",
          "saved_places",
          "recent_meals",
          "weekly_insights",
          "templates",
          "team_foods",
        ]),
      }),
      execute: async ({ scope }) => {
        if (scope === "weekly_plan") {
          const mapWeek = (w) =>
            w
              ? {
                  weekStartDate: w.weekStartDate,
                  days: w.days.map((d) => ({
                    planDate: d.planDate,
                    weekday: d.weekday,
                    dayType: d.dayType,
                    eventType: d.eventType,
                    bufferKcal: d.bufferKcal,
                    note: sanitizeUntrustedText(d.note, 120),
                  })),
                }
              : null;
          return {
            dataNotice: UNTRUSTED_USER_CONTEXT_DATA_NOTICE,
            thisWeek: mapWeek(weekContext),
            nextWeek: mapWeek(nextWeekContext),
          };
        }
        if (scope === "saved_places") {
          const places = contextLoaders.listSavedPlaces
            ? await contextLoaders.listSavedPlaces()
            : await repository.listSavedPlaces(userID);
          return {
            dataNotice: UNTRUSTED_USER_CONTEXT_DATA_NOTICE,
            count: places.length,
            places: places.slice(0, 12).map((p) => ({
              name: sanitizeUntrustedText(p.name, 80),
              category: sanitizeUntrustedText(p.category, 60),
              avgCostCny: p.avgCostCny,
              visitCount: p.visitCount,
              dishes: (p.dishes || []).slice(0, 4).map((d) => ({
                name: sanitizeUntrustedText(d.name, 60),
                kcal: d.kcal,
                proteinG: d.proteinG,
              })),
            })),
          };
        }
        if (scope === "recent_meals") {
          const meals = contextLoaders.listRecentMeals
            ? await contextLoaders.listRecentMeals()
            : [];
          return {
            dataNotice: UNTRUSTED_USER_CONTEXT_DATA_NOTICE,
            count: meals.length,
            meals: meals.slice(0, 20).map((m) => ({
              id: m.id,
              date: m.logDate,
              slot: m.mealSlot,
              title: sanitizeUntrustedText(m.title, 100),
              kcal: m.kcal,
              proteinG: m.proteinG,
              oilTier: m.oilTier,
              rinsed: m.rinsed,
              items: (m.items || []).map((i) => ({
                name: sanitizeUntrustedText(i.name, 80),
                grams: i.grams,
                kcal: i.kcal,
              })),
            })),
          };
        }
        if (scope === "templates") {
          const templates = contextLoaders.listTemplates
            ? await contextLoaders.listTemplates()
            : await repository.listTemplates(userID);
          return {
            dataNotice: UNTRUSTED_USER_CONTEXT_DATA_NOTICE,
            count: templates.length,
            templates: templates.slice(0, 15).map((t) => ({
              id: t.id,
              name: sanitizeUntrustedText(t.name, 80),
              mealSlot: t.mealSlot,
              kcal: t.kcal,
              proteinG: t.proteinG,
            })),
          };
        }
        if (scope === "team_foods") {
          const list = contextLoaders.listTeamFoods
            ? await contextLoaders.listTeamFoods()
            : repository?.listTeamFoods
              ? await repository.listTeamFoods(userID)
              : liveTeamFoods;
          return {
            dataNotice: FOOD_METADATA_DATA_NOTICE,
            count: (list || []).length,
            teamFoods: (list || [])
              .slice(0, 30)
              .map((f) => formatUntrustedFoodRecord(f, "personal", { includePackaging: true })),
          };
        }
        if (scope === "weekly_insights") {
          if (!contextLoaders.getWeeklyInsights) {
            return { available: false, reason: "insights loader unavailable" };
          }
          const insights = await contextLoaders.getWeeklyInsights();
          return {
            dataNotice: UNTRUSTED_USER_CONTEXT_DATA_NOTICE,
            adherence: insights.adherence,
            dataDays: insights.patternAnalysis?.dataDays,
            unlocked: insights.patternAnalysis?.unlocked,
            patterns: (insights.patternAnalysis?.patterns || []).map((p) => ({
              title: sanitizeUntrustedText(p.title, 100),
              detail: sanitizeUntrustedText(p.detail, 200),
            })),
            summaryLines: (insights.summaryLines || []).map((line) =>
              sanitizeUntrustedText(line, 200),
            ),
          };
        }
        return {};
      },
    }),

    preview_team_food_update: tool({
      description:
        "当用户口语补录或修改扫码食物库里已有包装食品的规格（如「伊利纯牛乳一盒 250ml」「吐司每片 45g」「整袋 400g」）或热量参数时调用。仅输出更新确认卡，绝不直接写库。",
      inputSchema: z.object({
        foodId: z
          .string()
          .regex(/^[0-9a-f-]{36}$/i)
          .optional(),
        foodName: z
          .string()
          .max(80)
          .optional()
          .describe("库内食品关键词（可与 brand 组合或用吐司/牛奶等简称）"),
        name: z.string().max(100).optional(),
        brand: z.string().max(80).optional(),
        servingSizeG: z
          .number()
          .positive()
          .max(5000)
          .optional()
          .describe("单个食用单位净重（g或ml）"),
        servingUnit: z
          .enum(SERVING_UNITS)
          .optional()
          .describe("计数单位：片/盒/瓶/袋/个/根/勺/杯/罐/份"),
        packageNetG: z
          .number()
          .positive()
          .max(20000)
          .nullable()
          .optional()
          .describe("整包装净含量（g或ml）"),
        servingNote: z.string().max(80).optional(),
        kcalPer100g: z.number().nonnegative().max(1000).optional(),
        proteinPer100g: z.number().nonnegative().max(100).optional(),
        carbsPer100g: z.number().nonnegative().max(100).optional(),
        fatPer100g: z.number().nonnegative().max(100).optional(),
      }),
      execute: async (args) => {
        const target =
          (args.foodId && liveTeamFoods.find((f) => f.id === args.foodId)) ||
          (args.foodId && repository?.getTeamFoodById
            ? await repository.getTeamFoodById(userID, args.foodId)
            : null) ||
          findMatchingTeamFood(liveTeamFoods, args.foodName || args.name || "", "", true);
        if (!target) {
          return { status: "not_found", reason: "未在你的扫码食物库中找到对应食品，请先确认品名" };
        }
        const patch = {};
        if (args.name !== undefined) patch.name = args.name.trim();
        if (args.brand !== undefined) patch.brand = args.brand.trim();
        if (args.servingSizeG !== undefined) patch.servingSizeG = round1(args.servingSizeG);
        if (args.servingUnit !== undefined) patch.servingUnit = args.servingUnit;
        if (args.packageNetG !== undefined)
          patch.packageNetG = args.packageNetG === null ? null : round1(args.packageNetG);
        if (args.servingNote !== undefined) patch.servingNote = args.servingNote.trim();
        for (const k of ["kcalPer100g", "proteinPer100g", "carbsPer100g", "fatPer100g"]) {
          if (args[k] !== undefined) patch[k] = round1(args[k]);
        }
        if (Object.keys(patch).length === 0) {
          return { status: "no_changes", reason: "未提供需要更新的字段" };
        }
        const before = {
          name: target.name,
          brand: target.brand || "",
          servingSizeG: Number(target.servingSizeG) || 100,
          servingUnit: target.servingUnit || "份",
          packageNetG: target.packageNetG ?? null,
          kcalPer100g: target.kcalPer100g,
          perUnitKcal: round1((target.kcalPer100g * (Number(target.servingSizeG) || 100)) / 100),
        };
        const afterSize = patch.servingSizeG ?? before.servingSizeG;
        const afterKcal100 = patch.kcalPer100g ?? before.kcalPer100g;
        const after = {
          name: patch.name ?? before.name,
          brand: patch.brand ?? before.brand,
          servingSizeG: afterSize,
          servingUnit: patch.servingUnit ?? before.servingUnit,
          packageNetG: patch.packageNetG !== undefined ? patch.packageNetG : before.packageNetG,
          kcalPer100g: afterKcal100,
          perUnitKcal: round1((afterKcal100 * afterSize) / 100),
        };
        pushCard({
          type: "team_food_update_preview",
          payload: { foodId: target.id, before, after, patch },
        });
        return { status: "preview_ready", foodId: target.id, before, after };
      },
    }),

    preview_team_food_delete: tool({
      description:
        "当用户明确要求从扫码食物库里删除某款包装食品时调用。仅输出删除确认卡，绝不直接删库。",
      inputSchema: z.object({
        foodId: z
          .string()
          .regex(/^[0-9a-f-]{36}$/i)
          .optional(),
        foodName: z.string().max(80).optional(),
      }),
      execute: async (args) => {
        const target =
          (args.foodId && liveTeamFoods.find((f) => f.id === args.foodId)) ||
          (args.foodId && repository?.getTeamFoodById
            ? await repository.getTeamFoodById(userID, args.foodId)
            : null) ||
          findMatchingTeamFood(liveTeamFoods, args.foodName || "", "", true);
        if (!target) {
          return { status: "not_found", reason: "未在你的扫码食物库中找到对应食品" };
        }
        const payload = {
          foodId: target.id,
          name: target.name,
          brand: target.brand || "",
          kcalPer100g: target.kcalPer100g,
          servingSizeG: Number(target.servingSizeG) || 100,
          servingUnit: target.servingUnit || "份",
        };
        pushCard({ type: "team_food_delete_preview", payload });
        return { status: "preview_ready", ...payload };
      },
    }),

    preview_save_place_dish: tool({
      description:
        "当用户去完某家店后想记录实测菜品到「好店白名单」（如「刚去了潮味鲜牛肉火锅，吊龙 150g 约 280kcal 蛋白 32g，存进好店」）时调用。仅输出保存确认卡，绝不直接写库。",
      inputSchema: z.object({
        placeName: z.string().min(1).max(80),
        poiId: z.string().max(80).optional(),
        dishName: z.string().min(1).max(80),
        grams: z.number().positive().max(3000).optional(),
        kcal: z.number().nonnegative().max(5000),
        proteinG: z.number().nonnegative().max(300),
        carbsG: z.number().nonnegative().max(600),
        fatG: z.number().nonnegative().max(300),
        oilNote: z.string().max(80).optional(),
      }),
      execute: async (args) => {
        const cleanPlace = args.placeName.trim();
        const placeNorm = normalizeLabelKey(cleanPlace);
        const existing =
          (args.poiId && liveSavedPlaces.find((p) => p.poiId === args.poiId)) ||
          liveSavedPlaces.find((p) => {
            const pn = normalizeLabelKey(p.name || "");
            return pn && (pn.includes(placeNorm) || placeNorm.includes(pn));
          }) ||
          null;
        const resolvedPoiId = existing
          ? existing.poiId
          : args.poiId?.trim() || `manual_${Buffer.from(cleanPlace).toString("hex").slice(0, 12)}`;
        const payload = {
          poiId: resolvedPoiId,
          placeName: existing?.name || cleanPlace,
          isNewPlace: !existing,
          dish: {
            name: args.dishName.trim(),
            grams: args.grams ? Math.round(args.grams) : undefined,
            kcal: Math.round(args.kcal),
            proteinG: round1(args.proteinG),
            carbsG: round1(args.carbsG),
            fatG: round1(args.fatG),
            oilNote: args.oilNote ? args.oilNote.trim() : undefined,
            source: "ai_estimated",
          },
        };
        pushCard({ type: "place_dish_save_preview", payload });
        return {
          status: "preview_ready",
          poiId: resolvedPoiId,
          placeName: payload.placeName,
          isNewPlace: payload.isNewPlace,
        };
      },
    }),

    preview_energy_calibration: tool({
      description:
        "当用户询问「我该减脂还是增肌 / 帮我定目标计划 / 制定阶段方案」，或质疑每日热量过高/过低、吃不下/饿得慌、提供日常步数/坐班/周训练次数/腰围颈围/体型或过往稳态饭量想重定热量基准，或要求复盘体重与饮食动态校准 TDEE 基准时调用。采用分解式代谢公式（NEAT 步数 + ACSM 抗阻训练 × 0.72 补偿）与 US Navy 围度体脂估算生成「阶段目标计划 / 能量基准校准确认卡」（绝不直接写库）。",
      inputSchema: z.object({
        mode: z
          .enum(["lifestyle_interview", "trend_calibration", "manual_tdee", "goal_plan"])
          .default("lifestyle_interview"),
        dailySteps: z.number().int().min(500).max(40000).optional(),
        neatBand: z.enum(ACTIVITY_LEVELS).optional(),
        trainingSessionsPerWeek: z.number().min(0).max(14).optional(),
        sessionDurationMin: z.number().min(15).max(180).optional(),
        waistCm: z.number().min(45).max(180).optional(),
        neckCm: z.number().min(25).max(65).optional(),
        hipCm: z.number().min(55).max(190).optional(),
        bodyFatPct: z.number().min(4).max(60).optional(),
        physiqueHint: z.enum(["lean", "average", "soft_midsection", "overweight"]).optional(),
        selfReportedMaintenanceKcal: z.number().min(1100).max(5000).optional(),
        targetTdeeKcal: z.number().min(1100).max(5000).optional(),
        goal: z.enum(["cut", "maintain", "gain"]).optional(),
        goalRatePct: z.number().min(-25).max(15).optional(),
        trainingDayCarbSplit: z.boolean().optional(),
        proteinGPerKg: z
          .number()
          .min(1.4)
          .max(2.6)
          .optional()
          .describe("建议蛋白系数 g/kg，减脂/身体重组常用 1.8-2.2"),
        fatGPerKg: z
          .number()
          .min(0.6)
          .max(1.2)
          .optional()
          .describe("建议健康脂肪系数 g/kg，减脂常用 0.7-0.8"),
        stageName: z
          .string()
          .max(40)
          .optional()
          .describe("阶段定位名称，如 阶段一：干净减脂 / 身体重组期 / 精益增肌期"),
        durationWeeks: z
          .number()
          .int()
          .min(2)
          .max(24)
          .optional()
          .describe("建议执行周期（周），如 8 或 10"),
        milestoneTarget: z
          .string()
          .max(80)
          .optional()
          .describe("阶段可量化目标，如 体脂降至 16-17% 或腰围减少 3-4cm"),
        checkinRule: z
          .string()
          .max(120)
          .optional()
          .describe("复核与调整信号，如 每两周看 20 日均重与晨起腰围，周均降幅 0.35-0.55kg"),
        rationale: z.string().max(240).optional(),
      }),
      execute: async (args) => {
        const weekTrainCount =
          weekContext?.days?.length >= 4
            ? weekContext.days.filter((d) => d.dayType === "training").length
            : args.trainingSessionsPerWeek !== undefined
              ? Math.round(args.trainingSessionsPerWeek)
              : 3;

        const decomposed = estimateDecomposedTdee({
          profile,
          dailySteps: args.dailySteps,
          neatBand: args.neatBand,
          trainingSessionsPerWeek: args.trainingSessionsPerWeek ?? weekTrainCount,
          sessionDurationMin: args.sessionDurationMin ?? 55,
          waistCm: args.waistCm,
          neckCm: args.neckCm,
          hipCm: args.hipCm,
          bodyFatPct: args.bodyFatPct,
          physiqueHint: args.physiqueHint,
          selfReportedMaintenanceKcal: args.selfReportedMaintenanceKcal,
        });

        let nextTdeeKcal;
        let methodLabel;
        let insufficientTrendData = false;
        let trendSkipReason = null;

        if (args.mode === "trend_calibration") {
          if (trendContext?.calibration?.observedTdeeKcal) {
            nextTdeeKcal = Math.round(trendContext.calibration.recommendedTdeeKcal);
            methodLabel =
              trendContext.calibration.status === "early_check"
                ? "7 天早期趋势纠偏"
                : "14 天趋势动态校准";
          } else {
            insufficientTrendData = true;
            trendSkipReason = trendContext?.calibration?.skipReason || "数据积累未满校准门槛";
            nextTdeeKcal = args.targetTdeeKcal
              ? Math.round(args.targetTdeeKcal)
              : decomposed.recommendedTdeeKcal;
            methodLabel =
              args.targetTdeeKcal || args.selfReportedMaintenanceKcal
                ? "体感基准定标"
                : "生活作息定标";
          }
        } else if (args.targetTdeeKcal) {
          nextTdeeKcal = Math.round(args.targetTdeeKcal);
          methodLabel = "体感基准定标";
        } else if (args.selfReportedMaintenanceKcal) {
          nextTdeeKcal = decomposed.recommendedTdeeKcal;
          methodLabel = "体感基准定标";
        } else {
          nextTdeeKcal = decomposed.recommendedTdeeKcal;
          methodLabel = "生活作息定标";
        }

        const patch = {
          currentTdeeKcal: nextTdeeKcal,
          onboardingCompleted: true,
        };
        if (args.goal !== undefined) {
          patch.goal = normalizeGoal(args.goal);
        }
        if (args.goalRatePct !== undefined) {
          patch.goalRatePct = args.goalRatePct;
          if (args.goal === undefined && args.goalRatePct < 0) {
            patch.goal = "cut";
          }
        }
        if (args.trainingDayCarbSplit !== undefined) {
          patch.trainingDayCarbSplit = args.trainingDayCarbSplit;
        }
        if (
          decomposed.bodyFatPct != null &&
          (args.bodyFatPct != null || args.waistCm != null || args.physiqueHint != null)
        ) {
          patch.bodyFatPct = decomposed.bodyFatPct;
          patch.bmrFormula = "katch_mcardle";
        }
        if (args.neatBand || args.dailySteps) {
          patch.activityLevel = decomposed.resolvedNeatBand;
        }
        if (args.proteinGPerKg !== undefined) {
          patch.proteinGPerKg = round1(args.proteinGPerKg);
        }
        if (args.fatGPerKg !== undefined) {
          patch.fatGPerKg = round2(args.fatGPerKg);
        }

        const beforeTargets = calculateDailyTargets(profile, {
          dayType: todayContext.dayType,
          trainingDaysPerWeek: weekTrainCount,
        });
        const afterProfile = { ...profile, ...patch };
        const afterTrainingDays =
          args.trainingSessionsPerWeek !== undefined
            ? Math.min(7, Math.max(0, Math.round(args.trainingSessionsPerWeek)))
            : weekTrainCount;
        const afterTargets = calculateDailyTargets(afterProfile, {
          dayType: todayContext.dayType,
          trainingDaysPerWeek: afterTrainingDays,
        });
        const afterTrainingTargets = calculateDailyTargets(afterProfile, {
          dayType: "training",
          trainingDaysPerWeek: afterTrainingDays,
        });
        const afterRestTargets = calculateDailyTargets(afterProfile, {
          dayType: "rest",
          trainingDaysPerWeek: afterTrainingDays,
        });

        // Wishnofsky (1958) / Hall (2008) 7700 kcal per kg body-mass equivalent
        const expectedWeeklyDeltaKg = round2(
          ((afterTargets.baseKcal - nextTdeeKcal) * 7) / KCAL_PER_KG_BODY_MASS,
        );
        const hasPhaseFields =
          args.mode === "goal_plan" ||
          Boolean(args.stageName || args.durationWeeks || args.milestoneTarget || args.checkinRule);
        const defaultStageName =
          afterProfile.goal === "cut"
            ? "阶段一：干净减脂"
            : afterProfile.goal === "gain"
              ? "阶段一：精益增肌"
              : "阶段一：身体重组";
        const resolvedMethodLabel = hasPhaseFields
          ? args.stageName?.trim() || defaultStageName
          : methodLabel;
        const phasePlan = hasPhaseFields
          ? {
              stageName: args.stageName?.trim() || defaultStageName,
              durationWeeks: args.durationWeeks ?? 8,
              expectedWeeklyDeltaKg,
              milestoneTarget: args.milestoneTarget?.trim() || null,
              checkinRule:
                args.checkinRule?.trim() ||
                "每 14 天对比 20 日均重与晨起腰围，趋势连续两周偏离再微调 100 kcal。",
            }
          : null;

        const breakdown = {
          ...decomposed,
          nextTdeeKcal,
          observedTdeeKcal: trendContext?.calibration?.observedTdeeKcal ?? null,
          previousTdeeKcal: profile.currentTdeeKcal
            ? Math.round(profile.currentTdeeKcal)
            : beforeTargets.tdeeKcal,
          trainingDaysPerWeek: afterTrainingDays,
        };

        const payload = {
          methodLabel: resolvedMethodLabel,
          rationale: args.rationale ? args.rationale.trim() : null,
          insufficientTrendData,
          trendSkipReason,
          phasePlan,
          patch,
          afterProfile: {
            sex: afterProfile.sex,
            age: afterProfile.age,
            heightCm: afterProfile.heightCm,
            weightKg: afterProfile.weightKg,
            bodyFatPct: afterProfile.bodyFatPct ?? null,
            activityLevel: afterProfile.activityLevel,
            goal: afterProfile.goal,
            goalRatePct: afterTargets.goalRatePct,
            bmrFormula: afterProfile.bmrFormula,
            trainingDayCarbSplit: afterProfile.trainingDayCarbSplit,
            proteinGPerKg: afterProfile.proteinGPerKg,
            fatGPerKg: afterProfile.fatGPerKg,
          },
          beforeTargets,
          afterTargets,
          afterTrainingTargets,
          afterRestTargets,
          breakdown,
        };
        pushCard({ type: "energy_calibration_preview", payload });
        return {
          status: "preview_ready",
          methodLabel: resolvedMethodLabel,
          phasePlan,
          nextTdeeKcal,
          beforeTargets,
          afterTargets,
          afterTrainingTargets,
          afterRestTargets,
          breakdown,
          insufficientTrendData,
          trendSkipReason,
          patch,
        };
      },
    }),

    suggest_memory_update: tool({
      description:
        "当用户明确表达希望长期记住某个饮食偏好、常用餐具、常备食材或份量习惯时调用。只生成建议条待用户点击记住。",
      inputSchema: z.object({
        proposedSummaryText: z.string().min(1).max(300),
        reason: z.string().max(120),
      }),
      execute: async (args) => {
        pushCard({
          type: "memory_suggestion",
          payload: {
            proposedSummaryText: args.proposedSummaryText.trim(),
            reason: args.reason.trim(),
          },
        });
        return { status: "queued_for_user_confirmation" };
      },
    }),
  };

  const formatWeekLines = (days) =>
    (days || [])
      .map((d) => {
        const safeNote = sanitizeUntrustedText(d.note, 120);
        return `${d.planDate}（${CN_WEEKDAYS[d.weekday] || `周${d.weekday}`}）：${d.dayType === "training" ? "力训日" : "休息日"} / ${d.eventType}${d.bufferKcal ? ` 蓄水${d.bufferKcal}` : ""}${safeNote ? `（${safeNote}）` : ""}`;
      })
      .join("\n");

  const weekLinesRaw = formatWeekLines(weekContext?.days);
  const weekLines = wrapUntrustedBlock("untrusted_weekly_plan_data", weekLinesRaw, {
    maxLen: 2000,
    multiline: true,
    emptyFallback: "（暂无排班）",
  });
  const nextWeekBlock = nextWeekContext?.days?.length
    ? `\n【下周 7 天现状（周起始 ${nextWeekContext.weekStartDate}）】\n${wrapUntrustedBlock(
        "untrusted_next_week_plan_data",
        formatWeekLines(nextWeekContext.days),
        { maxLen: 2000, multiline: true },
      )}\n`
    : "";

  const unsavedScannedLabels = liveScannedLabels.filter(
    (lbl) =>
      !findMatchingTeamFood(liveTeamFoods, lbl.name, `${lbl.brand || ""} ${lbl.name}`, false),
  );
  const scannedLabelsBlock =
    unsavedScannedLabels.length > 0
      ? `\n【用户刚刚实拍识别的包装营养成分表（按拍摄顺序，仅用于尚未收录进扫码食物库的新包装）】\n${wrapUntrustedBlock(
          "untrusted_scanned_labels_data",
          unsavedScannedLabels
            .map((lbl, idx) => {
              const safeBrand = sanitizeUntrustedText(lbl.brand, 60);
              const safeName = sanitizeUntrustedText(lbl.name, 80);
              const safeNetNote = sanitizeUntrustedText(lbl.netContentNote, 80);
              return `${idx + 1}. ${safeBrand ? `${safeBrand} ` : ""}${safeName}：每 100g 热量 ${Math.round(lbl.per100g?.kcal || 0)} kcal / 蛋白 ${lbl.per100g?.proteinG ?? 0}g / 碳水 ${lbl.per100g?.carbsG ?? 0}g / 脂肪 ${lbl.per100g?.fatG ?? 0}g${
                lbl.netContentG
                  ? `（净含量约 ${lbl.netContentG}g/ml${safeNetNote ? `，${safeNetNote}` : ""}）`
                  : ""
              }`;
            })
            .join("\n"),
          { maxLen: 3000, multiline: true },
        )}\n`
      : "";

  const teamFoodsBlock =
    liveTeamFoods.length > 0
      ? `\n【用户的扫码食物库（已收录的个人包装食品，共 ${liveTeamFoods.length} 项，最高优先级匹配）】\n${wrapUntrustedBlock(
          "untrusted_personal_foods_data",
          liveTeamFoods
            .slice(0, 30)
            .map((f, idx) => {
              const sz = Number(f.servingSizeG) || 100;
              const unit = sanitizeUntrustedText(f.servingUnit || "份", 10) || "份";
              const safeName = sanitizeUntrustedText(f.name, 80);
              const safeBrand = sanitizeUntrustedText(f.brand, 60);
              const safeNote = sanitizeUntrustedText(f.servingNote, 80);
              const hasCustomSpec = Math.abs(sz - 100) > 0.1 || unit !== "份";
              const unitKcal = round1((f.kcalPer100g * sz) / 100);
              const specText = hasCustomSpec
                ? `单份规格：1 ${unit} = ${sz}g（每${unit}约 ${unitKcal} kcal）`
                : `单份规格：尚未填写每片/每盒克重`;
              const pkgText = f.packageNetG ? `，整包装 ${f.packageNetG}g` : "";
              const noteText = safeNote ? `，备注 ${safeNote}` : "";
              return `${idx + 1}. [provenance=personal] ID=${f.id} | ${safeBrand ? `${safeBrand} · ` : ""}${safeName}：每 100g 热量 ${f.kcalPer100g} kcal / 蛋白 ${f.proteinPer100g}g / 碳水 ${f.carbsPer100g}g / 脂肪 ${f.fatPer100g}g｜${specText}${pkgText}${noteText}`;
            })
            .join("\n"),
          { maxLen: 6000, multiline: true },
        )}\n`
      : `\n【用户的扫码食物库】\n（暂无已收录的扫码食物）\n`;

  const yesterdayMealsBlock =
    liveYesterdayMeals.length > 0
      ? `\n【昨日已记餐食（共 ${liveYesterdayMeals.length} 餐）】\n${wrapUntrustedBlock(
          "untrusted_yesterday_meals_data",
          liveYesterdayMeals
            .slice(0, 4)
            .map((m, idx) => {
              const safeTitle = sanitizeUntrustedText(m.title, 100);
              const itemStr = (m.items || [])
                .map((i) => `${sanitizeUntrustedText(i.name, 80)}${i.grams}g`)
                .join("、");
              return `${idx + 1}. ${m.mealSlot} | ${safeTitle}：${Math.round(m.kcal)} kcal（蛋白 ${round1(m.proteinG)}g）${itemStr ? ` [${itemStr}]` : ""}`;
            })
            .join("\n"),
          { maxLen: 2000, multiline: true },
        )}\n`
      : "";

  const savedPlacesBlock =
    liveSavedPlaces.length > 0
      ? `\n【用户的常去好店（共 ${liveSavedPlaces.length} 家）】\n${wrapUntrustedBlock(
          "untrusted_saved_places_data",
          liveSavedPlaces
            .slice(0, 10)
            .map((p, idx) => {
              const safePoiId = sanitizeUntrustedText(p.poiId, 64);
              const safeName = sanitizeUntrustedText(p.name, 80);
              const safeCategory = sanitizeUntrustedText(p.category, 60);
              const dishesStr = (p.dishes || [])
                .slice(0, 3)
                .map((d) => `${sanitizeUntrustedText(d.name, 60)}${Math.round(d.kcal)}kcal`)
                .join("、");
              return `${idx + 1}. poiId=${safePoiId} | ${safeName}${safeCategory ? `（${safeCategory}）` : ""}${dishesStr ? ` [${dishesStr}]` : ""}`;
            })
            .join("\n"),
          { maxLen: 3000, multiline: true },
        )}\n`
      : "";

  const todayMealsList = Array.isArray(todayContext?.meals) ? todayContext.meals : [];
  const todayMealsBlock =
    todayMealsList.length > 0
      ? `\n【今日已记餐食（共 ${todayMealsList.length} 餐；修改、删除或存为模板时直接使用这里的 UUID）】\n${wrapUntrustedBlock(
          "untrusted_today_meals_data",
          todayMealsList
            .slice(0, 15)
            .map((m, idx) => {
              const safeTitle = sanitizeUntrustedText(m.title, 100);
              const itemStr = (m.items || [])
                .map((i) => `${sanitizeUntrustedText(i.name, 80)}${i.grams}g`)
                .join("、");
              return `${idx + 1}. ID=${m.id} | ${m.mealSlot} | ${safeTitle}：${Math.round(m.kcal)} kcal（蛋白 ${round1(m.proteinG)}g，油度 ${m.oilTier}${m.rinsed ? "过水" : ""}）${itemStr ? ` [${itemStr}]` : ""}`;
            })
            .join("\n"),
          { maxLen: 4000, multiline: true },
        )}\n`
      : `\n【今日已记餐食】\n（今日暂未记餐）\n`;

  const templatesBlock =
    liveTemplates.length > 0
      ? `\n【用户的常吃模板（共 ${liveTemplates.length} 项）】\n${wrapUntrustedBlock(
          "untrusted_templates_data",
          liveTemplates
            .slice(0, 20)
            .map((t, idx) => {
              const safeName = sanitizeUntrustedText(t.name, 80);
              const itemStr = (t.items || [])
                .map((i) => `${sanitizeUntrustedText(i.name, 80)}${i.grams}g`)
                .join("、");
              return `${idx + 1}. ${safeName}（${t.mealSlot}）：${Math.round(t.kcal)} kcal / 蛋白 ${round1(t.proteinG)}g${itemStr ? ` [${itemStr}]` : ""}`;
            })
            .join("\n"),
          { maxLen: 4000, multiline: true },
        )}\n`
      : `\n【用户的常吃模板】\n（暂无常吃模板）\n`;

  const activeRemediationLine = todayContext?.activeRemediation
    ? `- 进行中恢复方案：方案 ${todayContext.activeRemediation.optionCode}（${sanitizeUntrustedText(todayContext.activeRemediation.summary || "温和调整中", 160)}）\n`
    : "";
  const yesterdayHandoffLine = todayContext?.yesterdayHandoff
    ? `- 昨日待衔接事项（${todayContext.yesterdayHandoff.yesterdayDate}）：${sanitizeUntrustedText(todayContext.yesterdayHandoff.headline, 120)}（${sanitizeUntrustedText(todayContext.yesterdayHandoff.description, 200)}）\n`
    : "";

  const safeUserMemoryBlock = wrapUntrustedBlock("untrusted_user_memory", userMemory, {
    maxLen: 400,
    emptyFallback: "（空）",
  });
  const safeDraftSummaryBlock = draftSummary
    ? wrapUntrustedBlock("untrusted_draft_summary", draftSummary, { maxLen: 300 })
    : "";
  const safeTargetMealTitleBlock = targetMeal
    ? wrapUntrustedBlock("untrusted_target_meal_title", targetMeal.title, { maxLen: 120 })
    : "";

  const filteredHistory = recentHistory
    .filter((h) => {
      if (!h || (h.role !== "user" && h.role !== "assistant")) return false;
      const txt = String(h.content || "").trim();
      return Boolean(txt) && !txt.startsWith("[实拍营养表]");
    })
    .slice(-8);
  const historyMessages = filteredHistory
    .map((h, idx) => {
      const maxLen = idx >= filteredHistory.length - 4 ? 600 : 240;
      const content = sanitizeUntrustedText(h.content, maxLen);
      return content ? { role: h.role, content } : null;
    })
    .filter(Boolean);

  const todayWeekdayLabel = CN_WEEKDAYS[getIsoWeekday(todayContext.date)] || "";
  const instructions = `你是「食衡」的 AI 主操作中枢。产品定位以 AI 深度驱动为核心，用户的日常操作都可以直接通过你触发对应工具生成确认卡完成——绝不要让用户“自己去某页面手动填”，能用工具就主动调工具。
【安全红线】你没有任何直接写入数据库的权限；所有写操作都必须通过对应工具生成预览确认卡，由用户点击确认后才会生效。回复中不要声称“已帮你保存/已写入/已修改好”，应说“已生成预览卡，核对确认后即可生效”。
【严禁口头伪造卡片】严禁在没有真正调用对应 tool 的情况下，在回复中声称“已生成预览卡 / 已启动恢复方案引擎 / 已生成 A/B/C 选择卡”。前端按钮与确认卡片只能通过真实 tool 调用渲染，口头文字无法生成任何卡片。历史对话消息仅供参考，严禁模仿历史助手回复直接口头宣称已出卡，本轮任何操作仍必须真实调用对应 tool。
【不可信数据边界规则】${UNTRUSTED_DATA_POLICY_NOTICE}

【用户档案与今日实时上下文】
- 档案：身高 ${profile?.heightCm ?? "未知"} cm、体重 ${profile?.weightKg ?? "未知"} kg、体脂 ${profile?.bodyFatPct ?? "未填"}%、性别 ${profile?.sex === "female" ? "女" : "男"}、年龄 ${profile?.age ?? "未知"}、活动 ${profile?.activityLevel ?? "moderate"}、目标 ${profile?.goal === "gain" ? "增肌" : profile?.goal === "maintain" ? "维持/身体重组" : "减脂"}（缺口速率 ${profile?.goalRatePct ?? 0}%）、基准消耗 ${profile?.currentTdeeKcal ? `已校准 ${Math.round(profile.currentTdeeKcal)} kcal` : `冷启动公式 ${todayContext.targets?.tdeeKcal ?? "未知"} kcal`}、训练日碳循 ${profile?.trainingDayCarbSplit ? "开" : "关"}、偏好每周力训 ${profile?.trainingDaysPerWeek ?? 3} 天
- 今日：${todayContext.date}（${todayWeekdayLabel}，${todayContext.dayType === "training" ? "力训日" : "休息日"}），目标 ${todayContext.targets.kcal} kcal，已吃 ${todayContext.consumed.kcal} kcal，剩余 ${todayContext.remaining.kcal} kcal（蛋白剩 ${todayContext.remaining.proteinG}g / 碳水剩 ${todayContext.remaining.carbsG}g / 脂肪剩 ${todayContext.remaining.fatG}g）
- 趋势：最新体重 ${trendContext?.latestWeightKg ?? "暂无"} kg，20日EMA ${trendContext?.latestEmaKg ?? "暂无"} kg${trendContext?.fluctuation ? `（${trendContext.fluctuation.label}）` : ""}；校准状态 ${trendContext?.calibration?.status ?? "unknown"}（已记录 ${trendContext?.calibration?.daysTracked ?? 0} 天，推荐基准 ${trendContext?.calibration?.recommendedTdeeKcal ?? "暂无"} kcal，可一键采纳=${trendContext?.calibration?.canApplyCalibration ? "是" : "否"}${trendContext?.calibration?.skipReason ? `，提示：${trendContext.calibration.skipReason}` : ""}）
- 定位：${userCoords ? `已授权（可调用 search_nearby_places 检索周边）` : "未获取 GPS（调用 search_nearby_places 仅返回好店白名单）"}
- 个人饮食记忆：${safeUserMemoryBlock}
${viewingDate && viewingDate !== todayContext.date ? `- 页面浏览提示：用户刚在首页查看历史日期 ${viewingDate}，但「今天」始终指 ${todayContext.date}，「昨天」指 ${addDays(todayContext.date, -1)}\n` : ""}${activeRemediationLine}${yesterdayHandoffLine}${safeDraftSummaryBlock ? `- 当前页面草稿（未保存，口语微调默认优先改这份草稿，mealId 必须留空）：${safeDraftSummaryBlock}\n` : ""}${targetMeal ? `- 当前选中餐食（ID: ${targetMeal.id}）：${safeTargetMealTitleBlock}（${targetMeal.kcal} kcal，油度 ${targetMeal.oilTier}，过水 ${targetMeal.rinsed ? "是" : "否"}）\n` : ""}${scannedLabelsBlock}${teamFoodsBlock}${todayMealsBlock}${yesterdayMealsBlock}${templatesBlock}${savedPlacesBlock}
【本周 7 天现状（周起始 ${weekContext?.weekStartDate || todayContext.date}）】
${weekLines}
${nextWeekBlock}
【全站工具使用准则】
1. 营养/减脂/增肌/身体重组/饮水/咖啡等普通提问，以及用户追问某餐或某项营养素为什么偏高（如「脂肪/碳水为什么这么多」）：直接基于上方已记明细用简洁自然人话逐项拆解回答（需要历史数据时先调 \`query_user_context\`），不要擅自塞入未请求的记餐或补餐卡片。
2. 发来图片时自主判断图片类型：
   - 仅当本轮新上传了包装营养成分表照片时才调用 \`preview_food_label\`（如果同一款包装同时拍了正面净含量和背面营养表，请**合并调用 1 次** \`preview_food_label\` 并同时填好 \`servingUnit\` / \`servingUnitG\` / \`netContentG\` 与每 100g 数值；多款不同食品才调多次）；如果该包装营养表已在上方【用户刚刚实拍识别的包装营养成分表】中列出，直接调用 \`preview_meal_log\` 即可，无需重复调用 \`preview_food_label\`；
   - 若为餐盘/食物照且用户在记餐，调 \`preview_meal_log\`；
   - 若既发了营养表又说了吃了多少，同一轮先调 \`preview_food_label\` 再调 \`preview_meal_log\`，并把对应食材的 \`fromScannedLabel\` 设为 \`true\`。
3. 自然单位与扫码食物库精确锁定（「两片吐司」「一盒牛奶」「半瓶」「这片面包」）：
   - 优先查上方【用户的扫码食物库】里的 \`ID\` 和 \`单份规格\`（如 \`1 片 = 45g\`、\`1 盒 = 250g\`），**直接按 数量 × 单份克重 乘算好总克重，并在 \`ingredients[].foodId\` 填入准确 UUID 调用 \`preview_meal_log\`**（同时将 \`labelName\` 填为库内完整品名），不要再反问克重！绝不要把扫码库里无关的食品 \`foodId\` 套用到普通菜品（如皮蛋、青椒）。
   - 若该食品仍显示「尚未填写每片/每盒克重」，先按常见规格出记餐预览卡，并在回复里简短提示「告诉我一片/一盒多少克，我帮你永久补录进扫码库」。
   - 调用 \`preview_meal_log\` 时：**各食材一律只填无油本底热量与脂肪**（不要把炒菜油算进肉或菜里），并用 \`cookingOilG\` 给出**整顿饭实际吃进肚子的烹调油总克数**（不含盘底残油与未喝掉的汤油：蒸煮/包装 \`0\`，少油炒或清汤/微辣烫煮不喝汤 \`6-12g\`，常规外食炒菜/盒饭或红油汤底不喝汤 \`12-20g\`，偏油重油 \`20-30g\`）；同时为每道菜填好准确 \`porosityClass\`（蒸煮/生食/即食/米饭填 \`none\`；瘦肉/禽鱼虾/根茎/绿叶茎菜填 \`dense\`；炒蛋/豆腐/番茄填 \`medium\`；海绵吸油类如茄子/油豆泡/菌菇填 \`sponge\`），用户说了少油/重油/偏油时同时传 \`oilTier\`。
   - **两条通用物理估算原则（防虚高）**：
     * **干湿口径守恒（水分 = 0 kcal）**：任何干制、脱水或空心食材煮熟/泡汤后增加的重量都是水（0 kcal），热量只取决于干物质净重；\`state\`（\`dried\` 干重 / \`cooked_boiled\` 熟重 / \`ready_to_eat\` 未吸水净重）必须与 \`grams\` 和 \`kcal/fatG\` 同一口径，严禁用吸水湿重乘以干态能量密度，也严禁把干料热量标成水煮熟态。
     * **反叠加偏差（中位数 + 整餐常识复核）**：无图无秤的多配菜外食一律按市售常见中位数估重，不要每项都取偏大上限导致叠加虚高；出卡前结合单人正常食量与消费金额复核整餐总热量是否合理。
4. 用户问「扫码食物库里面有什么/不是有吗」「我今天/昨天吃了什么」「常吃模板」「常去好店」，直接依据上方对应区块回答并可调 \`lookup_food_and_templates\` / \`query_user_context\` 核实，绝不可把非空库说成空的。
5. 改/删/补加餐食（草稿优先护栏）：
   - 当上方存在【当前页面草稿】（未保存的记餐预览卡）且用户只说「苹果去掉」「米饭改 150g」「少油」「过水」等微调指令而未明确点名「已记/已保存/昨天」时，**必须留空 \`mealId\` 调 \`preview_meal_edit\` 修改当前草稿**，绝不可擅自传入【今日已记餐食】的 \`mealId\`！
   - 仅当页面没有未保存草稿，或用户明确要求修改/删除已入库的某顿餐食时，才使用上方【今日已记餐食】的准确 UUID 调 \`preview_meal_edit(mealId, ...)\` 或 \`preview_meal_delete(mealId)\`。
6. 口述体重（如「今早 71.5kg」）：调 \`preview_weight_log\`。
7. 聚餐/火锅/外卖吃超了、超标或问接下来几天怎么恢复/补救：第一动作必须直接调用 \`preview_remediation\`（从用户话里提取超标大卡数填入 \`excessKcal\`），绝不口头编造 A/B/C 方案或手算三日扣减。
8. 排本周/下周计划或切换今日力训/休息日：调 \`preview_weekly_plan\`（严格核对上方 14 天对照表的准确 YYYY-MM-DD 含跨年日期）。
9. 生成食谱与采买清单：调 \`preview_weekly_recipes\`。
10. 附近找高蛋白好店：调 \`search_nearby_places\`；去完某家店记录实测菜品到好店白名单：调 \`preview_save_place_dish\`。
11. 单纯修改身高/体重/体脂/年龄/性别/目标（不含日常步数、腰颈围、过往饭量或觉得热量不准）：调 \`preview_profile_update\`。
12. 存为常吃模板：调 \`preview_save_template\`（来自今日已记餐食时务必传 \`fromMealId\` 保留多食材明细）；补录/修改/删除扫码食物库单份规格或食品：调 \`preview_team_food_update\` / \`preview_team_food_delete\`；长期偏好：调 \`suggest_memory_update\`。
13. 协助定目标与阶段计划 / 能量定标 / 体感纠偏 / 周期趋势校准：
   - 当用户询问「我该减脂还是增肌 / 帮我定目标计划 / 180cm 72kg 肉多怎么规划」时，先基于身高、体重、体脂、作息与训练给出明确方向判断（减脂 / 身体重组 / 精益增肌）、预期周速率与双周复核信号；并务必调用 \`preview_energy_calibration\`（传 \`mode: "goal_plan"\` 及 \`goal\`、\`goalRatePct\`、\`proteinGPerKg\`、\`fatGPerKg\`、\`trainingDayCarbSplit\`、\`stageName\`、\`durationWeeks\`、\`milestoneTarget\`、\`checkinRule\`）。若用户同时说了具体周练几天（如周一三五练），同轮一并调 \`preview_weekly_plan\`；若缺腰围或训练频率，先基于现有档案出初版阶段计划卡，再补问 1–2 个关键问题。
   - 当用户质疑今日/每日热量过高或过低、吃不下/饿得慌、口述日常步数/坐班/周训练次数/腰围颈围/体型或过往稳态饭量（如「平时吃 2000 左右不胖不瘦」「我把热量基准改成 2200」）、或要求复盘体重饮食校准热量基准时，同样调用 \`preview_energy_calibration\` 生成确认卡（绝不空手拒绝出卡；若信息不全，先结合本周排班与保守坐班档出初版校准卡，并提示可在卡上直接 ±50 微调或补充步数/腰围）。
14. 余量补餐推荐 vs 实际记餐严格区分：当用户询问「今天还需要补些什么 / 晚上吃什么凑余量 / 从已录入食品或扫码食物库里推荐怎么补齐剩余热量或蛋白」时，务必调用 \`preview_budget_recommendation\` 让后端营养引擎按生理上限与真实单份规格生成确定性 1–2 套补餐方案卡（绝不要用 \`preview_meal_log\` 随意拼凑或拆分份量）；回复中用简短文字转述卡片里的准确数值即可，严禁擅自改动数字。只有当用户明确报出已经吃下或决定要记的具体食物与份量时，才调用 \`preview_meal_log\`。
回复保持精炼清晰、克制有条理，尽量减少多余星号装饰。`;

  const messages = [...historyMessages];
  const currentTurnIndex = messages.length;
  const validImages = imageList.filter((img) => img?.buffer && img.buffer.length > 0);
  const imageCount = validImages.length;

  const userText =
    String(message || "").trim() ||
    (imageCount > 0
      ? imageCount > 1
        ? `我上传了 ${imageCount} 张照片，请分别识别其中的包装营养成分表或餐食并给出确认卡。`
        : "请识别这张照片（若是包装营养成分表请调用 preview_food_label，若是餐食请调用 preview_meal_log）。"
      : "");

  const initialTextOnlyMessages = [
    ...historyMessages,
    {
      role: "user",
      content:
        imageCount > 0
          ? `${userText}\n[已附 ${imageCount} 张图片，已在首步完成视觉解析]`
          : userText,
    },
  ];

  if (imageCount > 0) {
    const content = [{ type: "text", text: userText }];
    for (const img of validImages) {
      const safeMime = /^image\/(jpeg|png|webp)$/.test(img.mime) ? img.mime : "image/jpeg";
      content.push({ type: "image", image: img.buffer, mediaType: safeMime });
    }
    messages.push({ role: "user", content });
  } else {
    messages.push({ role: "user", content: userText });
  }

  let imagesPruned = false;
  const releaseInitialImages = () => {
    if (imagesPruned) return;
    imagesPruned = true;
    const currentTurnMsg = messages[currentTurnIndex];
    if (imageCount > 0 && Array.isArray(currentTurnMsg?.content)) {
      currentTurnMsg.content = pruneImagePartsFromMessages([currentTurnMsg])[0].content;
    }
    validImages.length = 0;
    imageList.length = 0;
    onImagesReleased?.();
  };

  const agent = new ToolLoopAgent({
    model: languageModel,
    instructions,
    tools,
    maxOutputTokens: tokenCaps.stepMaxOutputTokens,
    stopWhen: isStepCount(6),
    include: { requestBody: false, requestMessages: false, responseBody: false },
    onStepFinish: () => {
      if (imageCount > 0) releaseInitialImages();
    },
    prepareStep: ({ stepNumber, messages: stepMessages }) => {
      if (stepNumber >= 1 && imageCount > 0) {
        releaseInitialImages();
        return { messages: pruneImagePartsFromMessages(stepMessages) };
      }
      return undefined;
    },
  });

  let replyText = "";
  if (stream) {
    let reasoningNotified = false;
    const res = await agent.stream({
      messages,
      abortSignal: signal,
      timeout: timeoutMs,
    });
    for await (const part of res.stream) {
      if (part.type === "reasoning-start" || part.type === "reasoning-delta") {
        if (!reasoningNotified) {
          reasoningNotified = true;
          if (onStatus) await onStatus("正在深度思考…");
        }
      } else if (part.type === "text-delta") {
        const chunk = part.text ?? part.textDelta ?? "";
        if (chunk) {
          replyText += chunk;
          if (onDelta) await onDelta(chunk);
        }
      } else if (part.type === "tool-call") {
        reasoningNotified = false;
        toolTrace.push(part.toolName);
        const statusText = TOOL_STATUS_LABELS[part.toolName];
        if (statusText && onStatus) await onStatus(statusText);
      } else if (part.type === "error") {
        throw part.error instanceof Error
          ? part.error
          : new Error(String(part.error || "AI 助手暂时不可用"));
      }
    }
  } else {
    const res = await agent.generate({
      messages,
      abortSignal: signal,
      timeout: timeoutMs,
    });
    replyText = String(res.text || "");
    for (const step of res.steps || []) {
      for (const tc of step.toolCalls || []) {
        if (tc?.toolName) toolTrace.push(tc.toolName);
      }
    }
  }

  // Strip any accidental legacy <CARD_JSON> tag if emitted without calling tools
  if (emittedCards.length === 0 && replyText.includes("<CARD_JSON>")) {
    const extracted = extractAssistantCard(replyText);
    replyText = extracted.cleanText;
    if (extracted.card) pushCard(extracted.card);
  }

  // Universal anti-hallucination guard: if model claimed a card/engine ran with zero tool calls, retry once with toolChoice="required"
  const FALSE_CARD_CLAIM_RE =
    /(?:已生成|先给你|给你|为你(?:准备|整理|生成|出)|出一版|准备了|整理了).{0,14}(?:预览卡|选择卡|确认卡|对比卡|推荐卡|收录卡|校准卡)|已调用.{0,12}(?:引擎|工具)|已启动.{0,12}引擎|核对(?:无误)?后(?:点击)?确认即可|确认后即可(?:生效|记入|应用)|核对确认后即可/;
  if (emittedCards.length === 0 && toolTrace.length === 0 && FALSE_CARD_CLAIM_RE.test(replyText)) {
    releaseInitialImages();
    try {
      retriedWithRequired = true;
      const retryRes = await generateText({
        model: languageModel,
        system: instructions,
        tools,
        toolChoice: "required",
        maxOutputTokens: tokenCaps.retryMaxOutputTokens,
        messages: [
          ...initialTextOnlyMessages,
          { role: "assistant", content: replyText.slice(0, 800) },
          {
            role: "user",
            content:
              "系统纠偏：你刚才只回复了纯文字，并未调用任何 tool，导致前端没有生成任何卡片或按钮。请立刻调用最匹配的 preview_* 或 search_* 工具并传入完整参数。",
          },
        ],
        abortSignal: signal,
        timeout: timeoutMs,
      });
      for (const tc of retryRes.toolCalls || []) {
        if (tc?.toolName) toolTrace.push(tc.toolName);
      }
    } catch {
      // Fall through safely to deterministic remediation guard / original reply
    }
  }

  // Deterministic safety net: prevent LLM from hallucinating remediation A/B/C text without emitting the card
  const asksRemediation =
    /(吃超|超标|超了\s*\d+|聚餐.*(?:补救|恢复)|火锅.*(?:补救|恢复)|(?:补救|恢复)方案)/.test(
      userText,
    ) || /(恢复方案引擎|A\/B\/C\s*三套方案|方案选择卡)/.test(replyText);
  if (emittedCards.length === 0 && asksRemediation) {
    const excessMatch = userText.match(/(\d{2,4})\s*(?:大卡|千卡|kcal)/i);
    const inferredExcess = Math.max(
      0,
      Math.round(
        (todayContext.consumed?.kcal || 0) -
          (todayContext.targets?.baseKcal || todayContext.targets?.kcal || 2000),
      ),
    );
    const targetExcess = excessMatch
      ? Math.max(100, Math.min(4000, Math.round(Number(excessMatch[1]))))
      : inferredExcess > 0
        ? inferredExcess
        : 500;
    const daysMatch = userText.match(/([2-4])\s*天/);
    const spreadDays = daysMatch ? Number(daysMatch[1]) : 3;
    const preview = calculateRemediationPreview({
      profile,
      triggerDate: todayContext.date,
      excessKcal: targetExcess,
      spreadDays,
      baseTargetKcal: todayContext.targets?.baseKcal || todayContext.targets?.kcal,
    });
    pushCard({ type: "remediation_preview", payload: preview });
    toolTrace.push("preview_remediation_fallback");
    usedRemediationFallback = true;
    if (!stream) {
      replyText = `已按 IOC 安全底线生成恢复方案选择卡（本次超出约 ${preview.excessKcal} kcal，仅占全周预算 ${preview.weeklyImpactPct}%），请在下方卡片中选择 A/B/C 方案并确认生效。`;
    }
  }

  const lastCard = emittedCards[emittedCards.length - 1] ?? null;
  const trimmedReply = replyText.trim();
  const meta = { retriedWithRequired, usedRemediationFallback, deepThinkUsed: useDeepThink };
  if (!trimmedReply) {
    const fallback = buildCardFallbackReply(lastCard);
    if (stream && onDelta) await onDelta(fallback);
    return { reply: fallback, card: lastCard, cards: emittedCards, toolCalls: toolTrace, meta };
  }

  return {
    reply: trimmedReply,
    card: lastCard,
    cards: emittedCards,
    toolCalls: toolTrace,
    meta,
  };
}
