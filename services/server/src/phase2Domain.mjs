import { createHash } from "node:crypto";
import {
  ATWATER_KCAL,
  DAY_TYPES,
  SEED_CANONICAL_FOODS,
  TDEE_LOW_CONFIDENCE_SHARE_LIMIT,
  addDays,
  calculateDailyTargets,
  calculateSafetyFloors,
  calculateTrendAndCalibration,
  clamp,
  diffDays,
  isValidIsoDate,
  round1,
  round2,
} from "./nutritionDomain.mjs";

// ---------------------------------------------------------------------------
// Phase 2 Enums & Authoritative Constants
// ---------------------------------------------------------------------------

export const EVENT_TYPES = Object.freeze(["normal", "feast", "travel"]);
export const COOKING_MODES = Object.freeze(["self_cook", "mixed", "takeout_friendly"]);
export const GROCERY_CATEGORIES = Object.freeze([
  "protein",
  "vegetable",
  "staple",
  "dairy_soy",
  "seasoning_nut",
]);

export const GROCERY_CATEGORY_LABELS = Object.freeze({
  protein: "肉蛋水产",
  vegetable: "蔬菜菌菇",
  staple: "主食谷薯",
  dairy_soy: "乳品豆制品",
  seasoning_nut: "调味坚果",
});

// Pre-feast single-day safe buffer ceiling (IOC 2023 REDs aligned):
// Max single-day pre-feast holdback <= min(18% daily target, 350 kcal), never breaching safety floors.
export const PRE_FEAST_MAX_RATIO = 0.18;
export const PRE_FEAST_MAX_KCAL = 350;

// Weekly flexible adherence defaults (evidence-based flexible restraint; avoids all-or-nothing streak guilt)
export const WEEKLY_ADHERENCE_DEFAULT_TARGET_DAYS = 5;
export const WEEKLY_ADHERENCE_KCAL_TOLERANCE = 0.12;
export const WEEKLY_ADHERENCE_PROTEIN_MIN_RATIO = 0.85;

// Cross-week hidden pattern statistical gates
export const PATTERN_MIN_TRACKED_DAYS = 14;
export const LOW_PROTEIN_LUNCH_THRESHOLD_G = 25;
export const PATTERN_MIN_GROUP_SAMPLES = 3;
// Helms et al. (2014) JISSN lean mass preservation ceiling during energy restriction: <= 1.0% BW/week
export const MAX_SAFE_WEEKLY_LOSS_PCT_BW = 0.01;

// IUGG WGS-84 mean Earth radius in meters for Haversine spherical distance
export const EARTH_RADIUS_M = 6_371_008.8;

// Standard Gustavo Niemeyer Geohash base32 alphabet
const GEOHASH_BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";

// ---------------------------------------------------------------------------
// Date & ISO Week Helpers (strictly ISO weekday 1=Mon .. 7=Sun)
// ---------------------------------------------------------------------------

/** Returns ISO weekday: 1 (Monday) .. 7 (Sunday). */
export function getIsoWeekday(isoDate) {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  const day = dt.getUTCDay();
  return day === 0 ? 7 : day;
}

/** Returns Monday YYYY-MM-DD of the ISO week containing isoDate. */
export function getMondayOfWeek(isoDate) {
  const weekday = getIsoWeekday(isoDate);
  return addDays(isoDate, -(weekday - 1));
}

/** Returns ISO 8601 week key "YYYY-Www" (e.g. "2026-W52"). */
export function getIsoWeekKey(isoDate) {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((dt.getTime() - yearStart.getTime()) / 86_400_000) + 1) / 7);
  return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// 1. Pre-Feast Safe Buffer Engine (IOC 2023 REDs Guardrails, aligned with #46)
// ---------------------------------------------------------------------------

/**
 * Computes a physiologically safe pre-feast buffer split for a planned feast day.
 * Whole-day budget invariant:
 * - effectiveTargetKcal = baseTargetKcal (whole day unchanged; daytime shifts calories to dinner)
 * - breakfastTargetKcal + lunchTargetKcal === adjustedDaytimeKcal
 * - adjustedDaytimeKcal + dinnerBudgetKcal === effectiveTargetKcal
 * Strictly enforces calculateSafetyFloors():
 * - cappedBufferKcal <= min(effectiveTargetKcal * 18%, 350 kcal, availableHeadroom, maxDaytimeCut)
 * - fatFloorG uses single-day emergency fat floor minFatEmergencyG (>= 0.5 g/kg).
 */
export function computePreFeastBuffer({
  profile,
  baseTargetKcal,
  requestedBufferKcal,
  dayType = "rest",
}) {
  const req = Math.max(0, Math.round(Number(requestedBufferKcal) || 0));
  const dayTargets = calculateDailyTargets(profile, { dayType });
  const effectiveTargetKcal = Math.round(Number(baseTargetKcal) > 0 ? Number(baseTargetKcal) : dayTargets.kcal);
  const floors = calculateSafetyFloors(profile, effectiveTargetKcal);

  const macroFloorKcal = Math.round(
    floors.minProteinG * ATWATER_KCAL.protein + floors.minFatEmergencyG * ATWATER_KCAL.fat,
  );
  const effectiveMinKcal = Math.max(floors.minKcal, macroFloorKcal);
  const availableHeadroom = Math.max(0, effectiveTargetKcal - effectiveMinKcal);

  const baseBreakfast = Math.round(effectiveTargetKcal * 0.25);
  const baseLunch = Math.round(effectiveTargetKcal * 0.35);
  const minBreakfast = Math.min(baseBreakfast, 240);
  const minLunch = Math.min(baseLunch, 340);
  const maxDaytimeCut = Math.max(0, (baseBreakfast - minBreakfast) + (baseLunch - minLunch));

  const maxSafeBufferKcal = Math.max(
    0,
    Math.round(Math.min(effectiveTargetKcal * PRE_FEAST_MAX_RATIO, PRE_FEAST_MAX_KCAL, availableHeadroom, maxDaytimeCut)),
  );

  const cappedBufferKcal = Math.min(req, maxSafeBufferKcal);
  const wasCapped = req > cappedBufferKcal;

  // Allocate holdback ~40% from breakfast, ~60% from lunch, respecting per-meal floors and exact sum invariant
  let breakfastCut = Math.min(Math.round(cappedBufferKcal * 0.4), baseBreakfast - minBreakfast);
  let lunchCut = cappedBufferKcal - breakfastCut;
  if (lunchCut > baseLunch - minLunch) {
    lunchCut = baseLunch - minLunch;
    breakfastCut = Math.min(cappedBufferKcal - lunchCut, baseBreakfast - minBreakfast);
  }

  const breakfastTargetKcal = baseBreakfast - breakfastCut;
  const lunchTargetKcal = baseLunch - lunchCut;
  const adjustedDaytimeKcal = breakfastTargetKcal + lunchTargetKcal;
  const dinnerBudgetKcal = effectiveTargetKcal - adjustedDaytimeKcal;

  let notice;
  if (cappedBufferKcal === 0 && req > 0) {
    notice = `当日目标已接近 IOC 生理安全底线（≥ ${effectiveMinKcal} kcal），暂不建议提前蓄水；请守住全天蛋白 ≥ ${floors.minProteinG}g 与单日脂肪底线 ≥ ${floors.minFatEmergencyG}g。`;
  } else if (wasCapped) {
    notice = `为守住 IOC 安全底线（单日蓄水 ≤ 18% 且 ≤ 350 kcal），已将蓄水从 ${req} kcal 温和调整为 ${cappedBufferKcal} kcal；全天守住蛋白 ≥ ${floors.minProteinG}g、单日紧急脂肪底线 ≥ ${floors.minFatEmergencyG}g（≥0.5g/kg）。`;
  } else if (cappedBufferKcal > 0) {
    notice = `白天早午饭温和蓄水 ${cappedBufferKcal} kcal（早餐 ${breakfastTargetKcal} kcal、午餐 ${lunchTargetKcal} kcal），为晚间聚餐留出 ${dinnerBudgetKcal} kcal；全天守住蛋白 ≥ ${floors.minProteinG}g、单日紧急脂肪底线 ≥ ${floors.minFatEmergencyG}g（≥0.5g/kg）。`;
  } else {
    notice = "按正常早中晚餐节奏进食即可。";
  }

  return {
    requestedBufferKcal: req,
    cappedBufferKcal,
    maxSafeBufferKcal,
    wasCapped,
    adjustedDaytimeKcal,
    breakfastTargetKcal,
    lunchTargetKcal,
    dinnerBudgetKcal,
    proteinFloorG: floors.minProteinG,
    fatFloorG: floors.minFatEmergencyG,
    notice,
  };
}

// ---------------------------------------------------------------------------
// 2. Grocery List Deterministic Aggregation (with ediblePct Gross-Weight Factor)
// ---------------------------------------------------------------------------

// Default edible portion (%) fallback from CFCT 6th Ed / USDA Refuse Tables for common fresh ingredients
const COMMON_EDIBLE_PCT_TABLE = Object.freeze([
  { pattern: /香蕉/, pct: 64 },
  { pattern: /玉米/, pct: 55 },
  { pattern: /牛油果|鳄梨/, pct: 74 },
  { pattern: /鲈鱼|鱼|海鱼|带鱼/, pct: 72 },
  { pattern: /大虾|基围虾|明虾/, pct: 58 },
  { pattern: /虾仁/, pct: 100 },
  { pattern: /鸡腿(?!肉)|带骨鸡/, pct: 70 },
  { pattern: /西兰花|花椰菜/, pct: 81 },
  { pattern: /茄子/, pct: 86 },
  { pattern: /苹果/, pct: 86 },
  { pattern: /鸡蛋|全蛋|白煮蛋/, pct: 88 },
  { pattern: /红薯|地瓜/, pct: 90 },
  { pattern: /上海青|小白菜|菠菜|油麦菜|青菜/, pct: 90 },
  { pattern: /生菜/, pct: 92 },
  { pattern: /土豆|马铃薯|黄瓜/, pct: 94 },
  { pattern: /番茄|西红柿/, pct: 97 },
]);

export function inferEdiblePct(name, explicitPct) {
  const parsed = Number(explicitPct);
  if (Number.isFinite(parsed) && parsed >= 10 && parsed <= 100) return round1(parsed);
  const clean = String(name || "").trim();
  const seedMatch = SEED_CANONICAL_FOODS.find((f) =>
    f.name === clean || f.name.replace(/\(.*?\)/g, "") === clean || f.aliases.includes(clean),
  );
  if (seedMatch && seedMatch.ediblePct) return seedMatch.ediblePct;
  for (const row of COMMON_EDIBLE_PCT_TABLE) {
    if (row.pattern.test(clean)) return row.pct;
  }
  return 100;
}

export function inferGroceryCategory(name, explicitCategory) {
  if (GROCERY_CATEGORIES.includes(explicitCategory)) return explicitCategory;
  const text = String(name || "");
  if (/(鸡|牛|猪|羊|鱼|虾|蛋|蟹|贝|三文鱼|金枪鱼|鸭|瘦肉|里脊|蛋白粉)/.test(text)) return "protein";
  if (/(菜|西兰花|番茄|西红柿|黄瓜|茄子|菇|蘑菇|金针菇|菌|菠菜|生菜|芦笋|秋葵|冬瓜|胡萝卜|洋葱|芹菜|木耳|果|香蕉|苹果|蓝莓|草莓)/.test(text)) {
    return "vegetable";
  }
  if (/(米|面|燕麦|红薯|土豆|玉米|吐司|面包|馒头|藜麦|意面|荞麦|紫薯|山药|芋头|杂粮)/.test(text)) return "staple";
  if (/(奶|酸奶|豆腐|豆浆|豆干|毛豆|腐竹|千张|芝士|乳酪)/.test(text)) return "dairy_soy";
  return "seasoning_nut";
}

function normalizeIngredientKey(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/^(熟|生|水煮|清蒸|香煎|焯水|切块|去皮|去骨)/, "")
    .replace(/[(（].*?[)）]/g, "")
    .replace(/\s+/g, "");
}

/**
 * Deterministically merges multi-day recipe ingredients, deduplicates by normalized name,
 * and converts net edible grams to gross purchasable grams via `ceil(edibleGrams / (ediblePct / 100))`.
 */
export function aggregateGroceryList(days = [], existingCheckedById = new Map()) {
  const buckets = new Map();

  for (const day of Array.isArray(days) ? days : []) {
    const planDate = String(day?.planDate ?? day?.date ?? "");
    for (const meal of Array.isArray(day?.meals) ? day.meals : []) {
      for (const ing of Array.isArray(meal?.ingredients) ? meal.ingredients : []) {
        const rawName = String(ing?.name || "").trim();
        if (!rawName) continue;
        const edibleGrams = Math.max(0, Number(ing?.edibleGrams ?? ing?.grams) || 0);
        if (edibleGrams <= 0) continue;

        const normKey = normalizeIngredientKey(rawName) || rawName.toLowerCase();
        const category = inferGroceryCategory(rawName, ing?.category);
        const ediblePct = inferEdiblePct(rawName, ing?.ediblePct);

        if (!buckets.has(normKey)) {
          const id = `groc_${createHash("sha1").update(`${category}:${normKey}`).digest("hex").slice(0, 12)}`;
          buckets.set(normKey, {
            id,
            name: rawName.replace(/^(水煮|清蒸|香煎|焯水)/, "") || rawName,
            category,
            categoryLabel: GROCERY_CATEGORY_LABELS[category],
            edibleGrams: 0,
            ediblePct,
            usedInDays: new Set(),
            checked: Boolean(existingCheckedById.get(id)),
          });
        }

        const entry = buckets.get(normKey);
        entry.edibleGrams = round1(entry.edibleGrams + edibleGrams);
        if (ediblePct < entry.ediblePct) entry.ediblePct = ediblePct;
        if (planDate) entry.usedInDays.add(planDate);
      }
    }
  }

  const categoryOrder = new Map(GROCERY_CATEGORIES.map((c, idx) => [c, idx]));

  return [...buckets.values()]
    .map((entry) => {
      const purchaseGrams = Math.ceil(entry.edibleGrams / (entry.ediblePct / 100));
      return {
        id: entry.id,
        name: entry.name,
        category: entry.category,
        categoryLabel: entry.categoryLabel,
        edibleGrams: round1(entry.edibleGrams),
        ediblePct: entry.ediblePct,
        purchaseGrams,
        checked: entry.checked,
        usedInDays: [...entry.usedInDays].sort(),
      };
    })
    .sort((a, b) => {
      const catDiff = (categoryOrder.get(a.category) ?? 99) - (categoryOrder.get(b.category) ?? 99);
      if (catDiff !== 0) return catDiff;
      return b.purchaseGrams - a.purchaseGrams || a.name.localeCompare(b.name, "zh-CN");
    });
}

// ---------------------------------------------------------------------------
// 3. Natural-Language Weekly Plan Command Deterministic Parser Fallback
// ---------------------------------------------------------------------------

const CN_WEEKDAY_MAP = Object.freeze({
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  日: 7,
  天: 7,
});

function parseWeekdayToken(ch) {
  return CN_WEEKDAY_MAP[ch] ?? null;
}

/**
 * Deterministic Chinese schedule parser for common weekly schedule commands
 * (e.g. "周三出差挪到周四，周五晚聚餐留 600 大卡", "周二周四力训").
 */
export function parsePlanCommandDeterministically({ command, weekStartDate, existingDaysMap = new Map() }) {
  const text = String(command || "").trim();
  const monday = getMondayOfWeek(weekStartDate);
  const byDate = new Map();

  const ensureDay = (weekday) => {
    const planDate = addDays(monday, weekday - 1);
    if (!byDate.has(planDate)) {
      const prev = existingDaysMap.get(planDate) || {
        planDate,
        dayType: "rest",
        eventType: "normal",
        bufferKcal: 0,
        note: "",
      };
      byDate.set(planDate, { ...prev });
    }
    return byDate.get(planDate);
  };

  // Pattern 1: "周X(出差|聚餐|力训|训练)挪到/改到周Y"
  const moveRegex = /(?:周|星期)([一二三四五六日天])[^，。,.;；\n]{0,8}?(出差|聚餐|力训|训练)[^，。,.;；\n]{0,6}?(?:挪到|改到|调到|换到)(?:周|星期)([一二三四五六日天])/g;
  for (const m of text.matchAll(moveRegex)) {
    const fromWd = parseWeekdayToken(m[1]);
    const kind = m[2];
    const toWd = parseWeekdayToken(m[3]);
    if (!fromWd || !toWd) continue;
    const fromDay = ensureDay(fromWd);
    const toDay = ensureDay(toWd);
    if (kind === "出差") {
      fromDay.eventType = "normal";
      if (fromDay.note.includes("出差")) fromDay.note = "";
      toDay.eventType = "travel";
      toDay.note = toDay.note || "出差安排";
    } else if (kind === "聚餐") {
      const carryBuffer = fromDay.bufferKcal;
      fromDay.eventType = "normal";
      fromDay.bufferKcal = 0;
      toDay.eventType = "feast";
      toDay.bufferKcal = Math.max(toDay.bufferKcal, carryBuffer || 300);
    } else {
      fromDay.dayType = "rest";
      toDay.dayType = "training";
    }
  }

  // Split remaining clauses by Chinese/English punctuation
  const clauses = text.split(/[，。,.;；\n]+/).map((c) => c.trim()).filter(Boolean);
  for (const clause of clauses) {
    if (/(?:挪到|改到|调到|换到)/.test(clause)) continue;
    const weekdays = [...clause.matchAll(/(?:周|星期)([一二三四五六日天])/g)]
      .map((m) => parseWeekdayToken(m[1]))
      .filter(Boolean);
    if (weekdays.length === 0) continue;

    const kcalMatch = clause.match(/(\d{2,4})\s*(?:大卡|千卡|kcal|卡)/i);
    const parsedBuffer = kcalMatch ? Number(kcalMatch[1]) : null;

    for (const wd of weekdays) {
      const target = ensureDay(wd);
      if (/聚餐|应酬|饭局|约饭|火锅|烧烤|大餐/.test(clause)) {
        target.eventType = "feast";
        target.bufferKcal = parsedBuffer != null ? parsedBuffer : Math.max(target.bufferKcal, 300);
        if (!target.note) target.note = clause.slice(0, 60);
      } else if (/出差|差旅|航班|高铁/.test(clause)) {
        target.eventType = "travel";
        if (!target.note) target.note = "出差安排";
      } else if (/取消聚餐|正常吃|恢复正常/.test(clause)) {
        target.eventType = "normal";
        target.bufferKcal = 0;
      }

      if (/力训|训练|举铁|练腿|练胸|练背|健身/.test(clause)) {
        target.dayType = "training";
      } else if (/休息日|休息|不练|停训/.test(clause)) {
        target.dayType = "rest";
      }
    }
  }

  return [...byDate.values()].sort((a, b) => a.planDate.localeCompare(b.planDate));
}

// ---------------------------------------------------------------------------
// 4. Geo Math & Evergreen Chain Items (AMap POI Flywheel, aligned with #46)
// ---------------------------------------------------------------------------

/**
 * Conservative Mainland China coordinate check (WGS-84).
 * Only Mainland China coordinates require WGS-84 -> GCJ-02 conversion for AMap;
 * Hong Kong, Macau, Taiwan, and overseas coordinates must stay WGS-84.
 */
export function isInMainlandChina(lat, lng) {
  const la = Number(lat);
  const lo = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return false;
  if (la < 18.0 || la > 53.6 || lo < 73.5 || lo > 135.1) return false;
  // Exclude Taiwan
  if (la >= 21.8 && la <= 25.4 && lo >= 119.3 && lo <= 122.2) return false;
  // Exclude Hong Kong SAR (south of Shenzhen River ~22.48N)
  if (la >= 22.13 && la <= 22.48 && lo >= 113.82 && lo <= 114.45) return false;
  // Exclude Macau SAR
  if (la >= 22.10 && la <= 22.22 && lo >= 113.52 && lo <= 113.60) return false;
  // Exclude Korean Peninsula, Jeju, Okinawa & Kyushu/Japan
  if (la < 39.8 && lo > 123.5) return false;
  // Exclude northern Indochina (Vietnam/Laos/Myanmar) while preserving Hainan (lng >= 108.6)
  if (la < 21.2 && lo < 108.5) return false;
  return true;
}

/**
 * Encodes (lat, lng) into a base32 geohash string.
 * Precision 6 covers ~1.2 km x 0.6 km, suitable for 24h nearby POI caching.
 */
export function encodeGeohash(lat, lng, precision = 6) {
  let minLat = -90.0;
  let maxLat = 90.0;
  let minLng = -180.0;
  let maxLng = 180.0;
  let isEven = true;
  let bit = 0;
  let ch = 0;
  let hash = "";

  while (hash.length < precision) {
    if (isEven) {
      const mid = (minLng + maxLng) / 2;
      if (lng >= mid) {
        ch = (ch << 1) + 1;
        minLng = mid;
      } else {
        ch = ch << 1;
        maxLng = mid;
      }
    } else {
      const mid = (minLat + maxLat) / 2;
      if (lat >= mid) {
        ch = (ch << 1) + 1;
        minLat = mid;
      } else {
        ch = ch << 1;
        maxLat = mid;
      }
    }
    isEven = !isEven;
    bit += 1;
    if (bit === 5) {
      hash += GEOHASH_BASE32[ch];
      bit = 0;
      ch = 0;
    }
  }
  return hash;
}

/** Spherical Haversine distance in meters (WGS-84 mean radius 6,371,008.8 m). */
export function haversineDistanceM(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return Math.round(EARTH_RADIUS_M * c);
}

// 28 Evergreen Chinese Chain Reference Items (official nutrition disclosures / CFCT equivalents)
// Schema per #46: { id, brand, name, category, grams, kcal, proteinG, carbsG, fatG, tip }
export const EVERGREEN_CHAIN_ITEMS = Object.freeze([
  { id: "chain_mcd_01", brand: "麦当劳", category: "西式快餐", keywords: ["麦当劳", "mcdonald"], name: "板烧鸡腿堡（去酱）", grams: 165, kcal: 335, proteinG: 24.5, carbsG: 36.0, fatG: 10.2, tip: "点单备注去酱可省约 100 kcal 脂肪" },
  { id: "chain_mcd_02", brand: "麦当劳", category: "西式快餐", keywords: ["麦当劳", "mcdonald"], name: "麦辣鸡腿堡（去酱）", grams: 175, kcal: 440, proteinG: 22.0, carbsG: 42.0, fatG: 20.5, tip: "裹粉油炸脂肪偏高，建议配黑咖啡或无糖可乐" },
  { id: "chain_mcd_03", brand: "麦当劳", category: "西式快餐", keywords: ["麦当劳", "mcdonald"], name: "玉米杯（小份）", grams: 110, kcal: 95, proteinG: 3.2, carbsG: 18.5, fatG: 1.0, tip: "比薯条低脂且补膳食纤维" },
  { id: "chain_mcd_04", brand: "麦当劳", category: "西式快餐", keywords: ["麦当劳", "mcdonald"], name: "双层吉士汉堡（去酱）", grams: 165, kcal: 420, proteinG: 26.0, carbsG: 32.0, fatG: 21.0, tip: "蛋白较高，注意当天脂肪余量" },
  { id: "chain_sub_01", brand: "赛百味", category: "轻食三明治", keywords: ["赛百味", "subway"], name: "6寸烤鸡胸全麦三明治（无酱）", grams: 220, kcal: 310, proteinG: 26.0, carbsG: 42.0, fatG: 4.5, tip: "多加生菜番茄青椒，只选黑胡椒/黄芥末酱" },
  { id: "chain_sub_02", brand: "赛百味", category: "轻食三明治", keywords: ["赛百味", "subway"], name: "6寸香烤牛肉全麦三明治（无酱）", grams: 220, kcal: 330, proteinG: 24.0, carbsG: 43.0, fatG: 6.5, tip: "选全麦或蜂蜜燕麦面包，避开千岛酱与蛋黄酱" },
  { id: "chain_kfc_01", brand: "肯德基", category: "西式快餐", keywords: ["肯德基", "kfc"], name: "新奥尔良烤鸡腿堡（去酱）", grams: 170, kcal: 375, proteinG: 23.5, carbsG: 38.0, fatG: 14.0, tip: "非油炸烤制，去酱更稳" },
  { id: "chain_kfc_02", brand: "肯德基", category: "西式快餐", keywords: ["肯德基", "kfc"], name: "嫩牛五方（去酱）", grams: 185, kcal: 425, proteinG: 20.5, carbsG: 45.0, fatG: 18.0, tip: "去酱可少约 70 kcal，建议搭无糖茶" },
  { id: "chain_kfc_03", brand: "肯德基", category: "西式快餐", keywords: ["肯德基", "kfc"], name: "香辣鸡腿肉烤翅（2只）", grams: 85, kcal: 195, proteinG: 17.0, carbsG: 3.5, fatG: 12.5, tip: "去皮吃可显著降脂" },
  { id: "chain_cvs_01", brand: "便利店", category: "便利店", keywords: ["全家", "familymart", "罗森", "lawson", "7-11", "711", "便利蜂", "美宜佳"], name: "即食低脂鸡胸肉（100g袋装）", grams: 100, kcal: 128, proteinG: 25.0, carbsG: 2.5, fatG: 2.0, tip: "看配料表钠含量，配温水更解渴" },
  { id: "chain_cvs_02", brand: "便利店", category: "便利店", keywords: ["全家", "familymart", "罗森", "lawson", "7-11", "711", "便利蜂"], name: "茶叶蛋（2个去壳）", grams: 100, kcal: 148, proteinG: 13.0, carbsG: 1.5, fatG: 10.0, tip: "最稳的随手优质蛋白加餐" },
  { id: "chain_cvs_03", brand: "便利店", category: "便利店", keywords: ["全家", "familymart", "罗森", "lawson", "7-11", "711", "便利蜂"], name: "金枪鱼/照烧鸡肉三角饭团", grams: 115, kcal: 215, proteinG: 6.5, carbsG: 39.0, fatG: 3.5, tip: "碳水干净，建议配 1 袋鸡胸肉或 2 个蛋补蛋白" },
  { id: "chain_cvs_04", brand: "便利店", category: "便利店", keywords: ["全家", "familymart", "罗森", "lawson", "7-11", "711", "便利蜂"], name: "关东煮白萝卜+魔芋丝+海带结", grams: 220, kcal: 68, proteinG: 2.5, carbsG: 12.0, fatG: 0.8, tip: "极低卡高饱腹，少喝汤控钠" },
  { id: "chain_cvs_05", brand: "便利店", category: "便利店", keywords: ["全家", "familymart", "罗森", "lawson", "7-11", "711", "便利蜂"], name: "即食卤牛肉/牛腱切片（80g）", grams: 80, kcal: 152, proteinG: 24.8, carbsG: 2.0, fatG: 4.8, tip: "高蛋白低脂，出差加班极友好" },
  { id: "chain_lkn_01", brand: "瑞幸咖啡", category: "咖啡饮品", keywords: ["瑞幸", "luckin", "星巴克", "starbucks", "库迪", "manner"], name: "标准冰/热美式（不加糖）", grams: 350, kcal: 10, proteinG: 0.3, carbsG: 1.5, fatG: 0, tip: "几乎零热量，练前或午后提神首选" },
  { id: "chain_lkn_02", brand: "瑞幸咖啡", category: "咖啡饮品", keywords: ["瑞幸", "luckin"], name: "生椰拿铁（不额外加糖/去奶油）", grams: 380, kcal: 225, proteinG: 3.2, carbsG: 24.0, fatG: 12.8, tip: "椰浆本身含脂含糖，记入预算即可无压力" },
  { id: "chain_lkn_03", brand: "瑞幸咖啡", category: "咖啡饮品", keywords: ["瑞幸", "luckin", "星巴克", "starbucks", "manner"], name: "脱脂/纯牛奶拿铁（无糖）", grams: 380, kcal: 125, proteinG: 8.5, carbsG: 12.0, fatG: 4.5, tip: "无糖拿铁可顺带补 8g 左右乳蛋白" },
  { id: "chain_shx_01", brand: "沙县小吃", category: "中式快餐", keywords: ["沙县"], name: "卤鸡腿饭（去鸡皮、米饭半碗、加青菜）", grams: 380, kcal: 540, proteinG: 34.0, carbsG: 68.0, fatG: 13.5, tip: "去皮可少 ~110 kcal 脂肪，不浇卤汁更控油" },
  { id: "chain_shx_02", brand: "沙县小吃", category: "中式快餐", keywords: ["沙县"], name: "蒸饺（8只）+ 卤蛋1个", grams: 230, kcal: 465, proteinG: 21.0, carbsG: 58.0, fatG: 16.0, tip: "避开拌面花生酱，选清汤或蒸制" },
  { id: "chain_csb_01", brand: "潮汕牛肉火锅", category: "清汤火锅", keywords: ["潮汕", "牛肉火锅", "八合里", "左庭右院", "陈记顺和"], name: "吊龙 / 嫩肉 / 匙仁（生重 200g 涮清汤）", grams: 200, kcal: 256, proteinG: 41.0, carbsG: 1.0, fatG: 9.2, tip: "清汤锅底+小米辣蒜泥生抽蘸料，避开沙茶酱与胸口油" },
  { id: "chain_csb_02", brand: "潮汕牛肉火锅", category: "清汤火锅", keywords: ["潮汕", "牛肉火锅", "八合里", "左庭右院"], name: "手打牛肉丸（4颗约 100g）", grams: 100, kcal: 165, proteinG: 16.5, carbsG: 8.0, fatG: 7.5, tip: "搭配大量生菜西洋菜，饱腹感极佳" },
  { id: "chain_sld_01", brand: "轻食沙拉", category: "轻食沙拉", keywords: ["轻食", "沙拉", "wagas", "gaga", "大开沙界", "超能鹿战队", "沙野", "foooood"], name: "香煎鸡胸藜麦能量碗（油醋汁单放）", grams: 360, kcal: 430, proteinG: 38.0, carbsG: 44.0, fatG: 11.0, tip: "酱汁减半或换油醋汁，避免芝麻酱与凯撒酱翻倍热量" },
  { id: "chain_sld_02", brand: "轻食沙拉", category: "轻食沙拉", keywords: ["轻食", "沙拉", "wagas", "gaga", "超能鹿战队"], name: "嫩煎牛肉荞麦面沙拉（油醋汁单放）", grams: 380, kcal: 470, proteinG: 34.0, carbsG: 52.0, fatG: 13.0, tip: "力训日极佳的高蛋白优质碳水组合" },
  { id: "chain_mlt_01", brand: "麻辣烫", category: "烫菜简餐", keywords: ["麻辣烫", "杨国福", "张亮", "老街称盘"], name: "清汤/番茄汤底：虾滑+鸡胸+豆腐+大量绿叶菜+魔芋", grams: 520, kcal: 420, proteinG: 35.0, carbsG: 36.0, fatG: 14.0, tip: "避开芝麻酱/红油/油豆泡/油条/方便面，只涮清汤控油" },
  { id: "chain_cf_01", brand: "中式快餐", category: "中式快餐", keywords: ["老乡鸡", "真功夫", "乡村基", "大米先生", "吉野家", "南城香", "永和大王"], name: "清蒸鸡/蒸蛋/冬瓜排骨 + 白灼青菜 + 150g 熟米饭", grams: 430, kcal: 495, proteinG: 32.0, carbsG: 58.0, fatG: 14.5, tip: "优先蒸菜、白灼菜和瘦肉，油菜可先涮汤去浮油" },
  { id: "chain_cf_02", brand: "中式快餐", category: "中式快餐", keywords: ["吉野家", "食其家", "sukiya"], name: "照烧鸡排饭（去皮、少酱汁、米饭三分之二）", grams: 360, kcal: 510, proteinG: 31.0, carbsG: 66.0, fatG: 12.0, tip: "点单备注少汁，配一份白灼西兰花更均衡" },
  { id: "chain_jp_01", brand: "日料/寿司", category: "日式料理", keywords: ["日料", "寿司", "刺身", "争鲜", "寿司郎", "滨寿司"], name: "三文鱼/金枪鱼刺身 + 味增汤 + 毛豆", grams: 280, kcal: 360, proteinG: 34.0, carbsG: 14.0, fatG: 18.0, tip: "避开天妇罗与蛋黄酱炙烤寿司" },
  { id: "chain_gd_01", brand: "粤菜/烧腊", category: "粤菜烧腊", keywords: ["烧腊", "茶餐厅", "粤菜", "白切鸡", "隆江猪脚"], name: "白切鸡/去皮烧鸭（150g）+ 灼生菜 + 少饭", grams: 380, kcal: 490, proteinG: 35.0, carbsG: 50.0, fatG: 16.0, tip: "去皮去姜葱厚油，比叉烧和猪脚饭省约 300 kcal 脂肪" },
]);

export function matchChainItems(poiName = "", category = "") {
  const haystack = `${poiName} ${category}`.toLowerCase();
  return EVERGREEN_CHAIN_ITEMS.filter((item) => item.keywords.some((kw) => haystack.includes(kw)))
    .slice(0, 4)
    .map(({ keywords: _kw, ...rest }) => rest);
}

/**
 * Computes macro fit score (0..100) comparing a meal/dish against today's remaining budget.
 */
export function computeMacroFitScore({ kcal, proteinG, fatG, remainingBudget }) {
  const remKcal = Math.max(150, Number(remainingBudget?.kcal) || 600);
  const remProtein = Math.max(15, Number(remainingBudget?.proteinG) || 40);
  const remFat = Math.max(10, Number(remainingBudget?.fatG) || 20);

  let score = 70;
  if (kcal <= remKcal * 1.05 && kcal >= Math.min(200, remKcal * 0.35)) {
    score += 15;
  } else if (kcal > remKcal * 1.25) {
    score -= Math.min(35, Math.round(((kcal - remKcal) / remKcal) * 40));
  }
  const proteinDensity = kcal > 0 ? (proteinG / kcal) * 100 : 0;
  if (proteinDensity >= 7) score += 15;
  else if (proteinDensity >= 5) score += 8;
  else if (proteinG < remProtein * 0.25) score -= 10;

  if (fatG > remFat * 1.2) {
    score -= Math.min(20, Math.round(((fatG - remFat) / remFat) * 20));
  }

  return clamp(Math.round(score), 15, 100);
}

/**
 * Rule-based fitness score & dining recommendation fallback (used when AI_API_KEY is absent or AI fails).
 */
export function buildRuleFallbackPlaceAdvice({ poiName, category, avgCostCny, chainMatches, remainingBudget }) {
  const hay = `${poiName} ${category}`.toLowerCase();
  if (chainMatches.length > 0) {
    const best = [...chainMatches].sort(
      (a, b) =>
        computeMacroFitScore({ ...b, remainingBudget }) - computeMacroFitScore({ ...a, remainingBudget }),
    )[0];
    const score = computeMacroFitScore({ ...best, remainingBudget });
    return {
      fitnessScore: clamp(Math.max(score, 72), 40, 96),
      aiSuggestion: {
        summary: `命中连锁基准库：优先点「${best.name}」（约 ${best.kcal} kcal / 蛋白 ${best.proteinG}g）。`,
        recommendedDishes: chainMatches.slice(0, 3).map((c) => `${c.name}（${c.kcal} kcal / 蛋白 ${c.proteinG}g）`),
        avoidTips: [best.tip],
        source: "chain_db",
      },
    };
  }

  let fitnessScore = 70;
  let recommendedDishes = ["清蒸/白灼瘦肉或鱼虾配米饭", "少油炒时蔬（可备注少油）"];
  let avoidTips = ["点单备注少油少酱，避开油炸挂糊菜与浓稠勾芡"];

  if (/轻食|沙拉|poke|波奇|健身餐/.test(hay)) {
    fitnessScore = 90;
    recommendedDishes = ["鸡胸肉/牛肉藜麦能量碗（油醋汁单放）", "三文鱼牛油果沙拉（半酱）"];
    avoidTips = ["避开千岛酱、凯撒酱与培根碎，酱汁减半"];
  } else if (/潮汕|牛肉火锅|海鲜|白切|粤菜|蒸菜|蒸汽/.test(hay)) {
    fitnessScore = 86;
    recommendedDishes = ["清汤涮瘦牛肉/海鲜配大量绿叶菜", "清蒸鱼/去皮白切鸡配半碗米饭"];
    avoidTips = ["少蘸沙茶酱和姜葱厚油，改用生抽小米辣蒜泥"];
  } else if (/便利店|全家|罗森|7-11|711|赛百味/.test(hay)) {
    fitnessScore = 84;
    recommendedDishes = ["即食低脂鸡胸肉 + 2 个茶叶蛋 + 饭团或玉米", "关东煮白萝卜魔芋配卤牛肉"];
    avoidTips = ["留意包装钠含量，避开蛋黄酱三明治与油炸烤肠"];
  } else if (/日料|寿司|刺身/.test(hay)) {
    fitnessScore = 80;
    recommendedDishes = ["三文鱼/金枪鱼刺身 + 味增汤 + 毛豆", "照烧鸡排饭（去皮少汁）"];
    avoidTips = ["避开天妇罗、炸猪排和蛋黄酱炙烤寿司"];
  } else if (/川菜|湘菜|烧烤|烤鱼|炸鸡|麻辣香锅|水煮鱼|干锅/.test(hay)) {
    fitnessScore = 52;
    recommendedDishes = ["清炒瘦肉/蒜蓉虾/白灼青菜（入口前涮水去浮油）", "烤瘦牛肉串/鸡胸串（少刷油）"];
    avoidTips = ["这类餐厅隐形烹调油高，避开干锅、水煮红油、烤茄子与油豆泡"];
  } else if (/奶茶|甜品|蛋糕|面包|炸物/.test(hay)) {
    fitnessScore = 40;
    recommendedDishes = ["纯茶/美式咖啡（无糖）", "低脂希腊酸奶或纯牛奶"];
    avoidTips = ["避开奶盖、糖浆与起酥类烘焙甜点"];
  }

  const budgetNote = remainingBudget
    ? `结合今日剩余 ${Math.round(remainingBudget.kcal)} kcal / 蛋白 ${Math.round(remainingBudget.proteinG)}g`
    : "结合控油高蛋白原则";
  const costNote = avgCostCny ? `，人均约 ¥${Math.round(avgCostCny)}` : "";

  return {
    fitnessScore,
    aiSuggestion: {
      summary: `${budgetNote}${costNote}，建议优先清蒸/白灼瘦肉并主动控油。`,
      recommendedDishes,
      avoidTips,
      source: "rule_fallback",
    },
  };
}

// ---------------------------------------------------------------------------
// 5. Cross-Week Hidden Pattern Attribution & Flexible Weekly Adherence
// ---------------------------------------------------------------------------

/**
 * Flexible weekly adherence (default 5/7 green days; zero streak-punishment).
 * Green day = calorie error within ±12% AND protein >= 85% of target.
 * Feast day = neutral amber dot (never penalized).
 */
export function computeWeeklyAdherence({
  weekStartDate,
  todayDate,
  profile,
  mealsInWeek = [],
  dayStatusesByDate = new Map(),
  schedulesByDate = new Map(),
  targetDays = WEEKLY_ADHERENCE_DEFAULT_TARGET_DAYS,
}) {
  const mealsByDate = new Map();
  for (const m of mealsInWeek) {
    if (!mealsByDate.has(m.logDate)) mealsByDate.set(m.logDate, []);
    mealsByDate.get(m.logDate).push(m);
  }

  const days = [];
  let greenDays = 0;
  let feastDays = 0;
  let loggedDays = 0;

  for (let i = 0; i < 7; i += 1) {
    const date = addDays(weekStartDate, i);
    const weekday = i + 1; // ISO 1=Mon .. 7=Sun
    const dayStatusRec = dayStatusesByDate.get(date);
    const scheduleRec = schedulesByDate.get(date);
    const dayType = DAY_TYPES.includes(scheduleRec?.dayType)
      ? scheduleRec.dayType
      : (dayStatusRec?.dayType || "rest");
    const targets = calculateDailyTargets(profile, { dayType });
    const dayMeals = mealsByDate.get(date) || [];

    const consumedKcal = round1(dayMeals.reduce((s, m) => s + (Number(m.kcal) || 0), 0));
    const proteinG = round1(dayMeals.reduce((s, m) => s + (Number(m.proteinG) || 0), 0));
    const isFeast = dayStatusRec?.dayStatus === "feast" || scheduleRec?.eventType === "feast";

    let status;
    if (date > todayDate && dayMeals.length === 0 && dayStatusRec?.dayStatus !== "feast") {
      status = "upcoming";
    } else if (isFeast) {
      status = "feast";
      feastDays += 1;
      if (dayMeals.length > 0) loggedDays += 1;
    } else if (dayMeals.length === 0 || consumedKcal <= 0) {
      status = "unlogged";
    } else {
      loggedDays += 1;
      const kcalDiffRatio = targets.kcal > 0 ? Math.abs(consumedKcal - targets.kcal) / targets.kcal : 1;
      const proteinRatio = targets.proteinG > 0 ? proteinG / targets.proteinG : 1;
      if (kcalDiffRatio <= WEEKLY_ADHERENCE_KCAL_TOLERANCE && proteinRatio >= WEEKLY_ADHERENCE_PROTEIN_MIN_RATIO) {
        status = "green";
        greenDays += 1;
      } else {
        status = "missed";
      }
    }

    days.push({
      date,
      weekday,
      status,
      consumedKcal,
      targetKcal: targets.kcal,
      proteinG,
      targetProteinG: targets.proteinG,
    });
  }

  const achieved = greenDays >= targetDays;
  const headline = achieved
    ? `本周达标 ${greenDays}/7 天 · 达标即全绿`
    : `本周已达标 ${greenDays}/${targetDays} 天（弹性目标 ${targetDays}/7 天）`;

  return {
    targetDays,
    totalDays: 7,
    greenDays,
    feastDays,
    loggedDays,
    achieved,
    headline,
    days,
  };
}

/**
 * Deterministic cross-week hidden bottleneck detector.
 * Strictly gated at >= 14 tracked days so it never hallucinates patterns on sparse data.
 */
export function detectHiddenPatterns({
  todayDate,
  profile,
  mealsLast28d = [],
  weightLogs = [],
  dayStatusesByDate = new Map(),
  schedulesByDate = new Map(),
}) {
  const mealsByDate = new Map();
  const dailyCaloriesByDate = new Map();
  const dailyLowConfByDate = new Map();

  for (const meal of mealsLast28d) {
    if (!isValidIsoDate(meal.logDate) || meal.logDate > todayDate) continue;
    if (!mealsByDate.has(meal.logDate)) mealsByDate.set(meal.logDate, []);
    mealsByDate.get(meal.logDate).push(meal);
    dailyCaloriesByDate.set(meal.logDate, (dailyCaloriesByDate.get(meal.logDate) || 0) + (Number(meal.kcal) || 0));
    if (meal.confidence === "low") {
      dailyLowConfByDate.set(meal.logDate, (dailyLowConfByDate.get(meal.logDate) || 0) + (Number(meal.kcal) || 0));
    }
  }

  const eligibleWeightLogs = weightLogs.filter(
    (w) => isValidIsoDate(w.logDate) && w.logDate <= todayDate,
  );
  const allTrackedDates = new Set([
    ...mealsByDate.keys(),
    ...eligibleWeightLogs.map((w) => w.logDate),
  ]);
  const sortedDates = [...allTrackedDates].sort();
  const spanDays = sortedDates.length > 0 ? Math.max(sortedDates.length, diffDays(sortedDates[0], todayDate) + 1) : 0;
  const daysTracked = Math.min(spanDays, allTrackedDates.size);

  if (daysTracked < PATTERN_MIN_TRACKED_DAYS) {
    return {
      status: "insufficient_data",
      daysTracked,
      minRequiredDays: PATTERN_MIN_TRACKED_DAYS,
      daysRemaining: Math.max(0, PATTERN_MIN_TRACKED_DAYS - daysTracked),
      patterns: [],
    };
  }

  const patterns = [];
  const last14Dates = Array.from({ length: 14 }, (_, idx) => addDays(todayDate, -idx));
  const last21Dates = Array.from({ length: 21 }, (_, idx) => addDays(todayDate, -idx));

  const targetForDate = (date) => {
    const dayType = schedulesByDate.get(date)?.dayType || dayStatusesByDate.get(date)?.dayType || "rest";
    return calculateDailyTargets(profile, { dayType });
  };

  // --- Pattern 1: Weekend spillover offsetting weekday deficit ---
  let weekdayDeficitSum = 0;
  let weekdayCount = 0;
  let weekendSpilloverSum = 0;
  let weekendCount = 0;

  for (const d of last21Dates) {
    const kcal = dailyCaloriesByDate.get(d);
    if (!kcal || kcal <= 0) continue;
    const wd = getIsoWeekday(d);
    const target = targetForDate(d).kcal;
    const delta = kcal - target;
    if (wd >= 1 && wd <= 4) {
      weekdayCount += 1;
      if (delta < 0) weekdayDeficitSum += Math.abs(delta);
    } else {
      weekendCount += 1;
      if (delta > 0) weekendSpilloverSum += delta;
    }
  }

  if (weekdayCount >= 4 && weekendCount >= 2 && weekdayDeficitSum > 0) {
    const offsetRatio = weekendSpilloverSum / weekdayDeficitSum;
    if (weekendSpilloverSum >= 450 && offsetRatio >= 0.5) {
      const pct = Math.min(300, Math.round(offsetRatio * 100));
      patterns.push({
        code: "weekend_spillover",
        severity: "warning",
        title: "周末溢出抵消了工作日缺口",
        detail: `近三周周一至周四累计攒下约 ${Math.round(weekdayDeficitSum)} kcal 缺口，但周五晚至周日多吃约 ${Math.round(weekendSpilloverSum)} kcal（抵消约 ${pct}%）。`,
        suggestion: "下次周末聚餐前可在「周计划」提前报备温和蓄水，或聚餐后直接一键翻篇不焦虑。",
        metrics: {
          weekdayDeficitKcal: Math.round(weekdayDeficitSum),
          weekendSpilloverKcal: Math.round(weekendSpilloverSum),
          offsetPct: pct,
        },
      });
    }
  }

  // --- Pattern 2: Low-protein lunch (<25g) triggering evening/snack overage ---
  let lowProtDays = 0;
  let lowProtEveningOverDays = 0;
  let highProtDays = 0;
  let highProtEveningOverDays = 0;

  for (const d of last21Dates) {
    const dayMeals = mealsByDate.get(d);
    if (!dayMeals || dayMeals.length === 0) continue;
    const lunchMeals = dayMeals.filter((m) => m.mealSlot === "lunch");
    if (lunchMeals.length === 0) continue;

    const lunchProteinG = lunchMeals.reduce((s, m) => s + (Number(m.proteinG) || 0), 0);
    const target = targetForDate(d).kcal;
    const dayTotalKcal = dailyCaloriesByDate.get(d) || 0;
    const eveningKcal = dayMeals
      .filter((m) => m.mealSlot === "dinner" || m.mealSlot === "snack")
      .reduce((s, m) => s + (Number(m.kcal) || 0), 0);
    const isEveningOverage = dayTotalKcal > target * 1.08 && eveningKcal > target * 0.42;

    if (lunchProteinG < LOW_PROTEIN_LUNCH_THRESHOLD_G) {
      lowProtDays += 1;
      if (isEveningOverage) lowProtEveningOverDays += 1;
    } else {
      highProtDays += 1;
      if (isEveningOverage) highProtEveningOverDays += 1;
    }
  }

  if (lowProtDays >= PATTERN_MIN_GROUP_SAMPLES && highProtDays >= PATTERN_MIN_GROUP_SAMPLES) {
    const lowRate = lowProtEveningOverDays / lowProtDays;
    const highRate = highProtEveningOverDays / highProtDays;
    const diff = lowRate - highRate;
    if (lowRate >= 0.5 && diff >= 0.25) {
      patterns.push({
        code: "low_protein_lunch_evening_overage",
        severity: "warning",
        title: "午饭蛋白偏低时，晚间更容易超标",
        detail: `午餐蛋白不足 ${LOW_PROTEIN_LUNCH_THRESHOLD_G}g 的日子里，晚间超标率达 ${Math.round(lowRate * 100)}%（${lowProtEveningOverDays}/${lowProtDays} 天），明显高于午饭蛋白充足日（${Math.round(highRate * 100)}%）。`,
        suggestion: "午餐加 1 份掌心大小瘦肉/鱼虾或 2 个蛋，能明显稳住傍晚食欲。",
        metrics: {
          lowProtDays,
          lowProtOveragePct: Math.round(lowRate * 100),
          highProtDays,
          highProtOveragePct: Math.round(highRate * 100),
        },
      });
    }
  }

  // --- Pattern 3: High share of low-confidence blind eating-out estimates (>40% in last 14d) ---
  let total14dKcal = 0;
  let lowConf14dKcal = 0;
  for (const d of last14Dates) {
    total14dKcal += dailyCaloriesByDate.get(d) || 0;
    lowConf14dKcal += dailyLowConfByDate.get(d) || 0;
  }
  const lowConfShare = total14dKcal > 0 ? lowConf14dKcal / total14dKcal : 0;
  if (total14dKcal > 0 && lowConfShare > TDEE_LOW_CONFIDENCE_SHARE_LIMIT) {
    const pct = Math.round(lowConfShare * 100);
    patterns.push({
      code: "high_low_confidence_share",
      severity: "info",
      title: "近期低置信度外食盲估偏高",
      detail: `近 14 天有 ${pct}% 的热量来自低置信度估算（超过 40% 阈值），可能存在隐形烹调油偏差。`,
      suggestion: "常去的店可在「附近找店」里记录实测菜品，下次一键复点更准更省心。",
      metrics: {
        lowConfidencePct: pct,
        lowConfidenceKcal: Math.round(lowConf14dKcal),
        total14dKcal: Math.round(total14dKcal),
      },
    });
  }

  // --- Pattern 4: Weight loss rate too fast (>1.0% BW/week) or 14-day plateau ---
  if (eligibleWeightLogs.length >= 6) {
    const trend = calculateTrendAndCalibration({
      profile,
      weightLogs: eligibleWeightLogs,
      dailyCaloriesByDate,
      dailyLowConfCaloriesByDate: dailyLowConfByDate,
      dayStatusesByDate,
      days: 20,
      todayDate,
    });
    const emaByDate = new Map(trend.series.map((p) => [p.date, p.emaWeightKg]));
    const latestEma = trend.latestEmaKg;
    const ema14dAgo = emaByDate.get(addDays(todayDate, -13));
    const refWeight = latestEma || Number(profile.weightKg) || 70;

    if (profile.goal === "cut" && trend.weeklyDeltaKg != null && trend.weeklyDeltaKg < -(refWeight * MAX_SAFE_WEEKLY_LOSS_PCT_BW)) {
      const lossPct = round2((Math.abs(trend.weeklyDeltaKg) / refWeight) * 100);
      patterns.push({
        code: "fast_loss_rate",
        severity: "warning",
        title: "减脂速度略快，注意保护肌肉",
        detail: `20 日趋势体重近 7 天下降 ${Math.abs(trend.weeklyDeltaKg)} kg（约体重的 ${lossPct}%/周，高于 1.0%/周建议上限）。`,
        suggestion: "建议守住每日蛋白质目标，必要时适度放缓缺口幅度，避免代谢与力训表现下滑。",
        metrics: {
          weeklyDeltaKg: trend.weeklyDeltaKg,
          weeklyLossPctBw: lossPct,
        },
      });
    } else if (
      profile.goal === "cut" &&
      latestEma != null &&
      ema14dAgo != null &&
      Math.abs(latestEma - ema14dAgo) <= 0.15
    ) {
      patterns.push({
        code: "weight_plateau",
        severity: "info",
        title: "近两周趋势体重基本持平",
        detail: `近 14 天 20 日平滑体重变化仅 ${round2(latestEma - ema14dAgo)} kg，进入常见平台期。`,
        suggestion: "先核查炒菜用油、饮品和零食是否漏记；若记录已很稳，等待动态 TDEE 温和微调即可。",
        metrics: {
          emaDelta14dKg: round2(latestEma - ema14dAgo),
          latestEmaKg: latestEma,
        },
      });
    }
  }

  return {
    status: "ready",
    daysTracked,
    minRequiredDays: PATTERN_MIN_TRACKED_DAYS,
    daysRemaining: 0,
    patterns,
  };
}

export function buildWeeklySummaryLines({ adherence, patternAnalysis }) {
  const lines = [];
  if (adherence.achieved) {
    lines.push(`本周已轻松完成 ${adherence.greenDays}/7 天弹性达标，整体节奏非常稳。`);
  } else if (adherence.loggedDays === 0) {
    lines.push("本周刚开始记录，记满 5 个稳妥日就算本周全绿，无需追求每天满分。");
  } else {
    lines.push(`本周已完成 ${adherence.greenDays}/${adherence.targetDays} 个达标日${adherence.feastDays > 0 ? `（含 ${adherence.feastDays} 天聚餐翻篇，不扣分）` : ""}，保持从容节奏就好。`);
  }

  if (patternAnalysis.status === "insufficient_data") {
    lines.push(`跨周隐形漏洞分析已累计 ${patternAnalysis.daysTracked}/${patternAnalysis.minRequiredDays} 天，满两周自动解锁。`);
  } else if (patternAnalysis.patterns.length === 0) {
    lines.push("近两周饮食分布与体重趋势都很平稳，暂未发现明显隐形热量漏洞。");
  } else {
    lines.push(`本周重点发现：${patternAnalysis.patterns[0].title}。${patternAnalysis.patterns[0].suggestion}`);
  }

  return lines.slice(0, 3);
}
