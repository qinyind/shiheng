import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, asc, desc, eq, gt, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import {
  aiConversations,
  aiUserDailyUsage,
  amapPoiCache,
  amapUserDailyUsage,
  canonicalFoods,
  cookingYieldFactors,
  dayStatuses,
  deviceTokens,
  foodAnalyses,
  insightDismissals,
  loginLockouts,
  mealItems,
  mealLogs,
  mealPlans,
  mealTemplates,
  placeDishes,
  profiles,
  pushSubscriptions,
  remediationPlans,
  reminderRules,
  savedPlaces,
  schema,
  teamFoods,
  userMemories,
  users,
  weeklySchedules,
  weightLogs,
} from "./schema.mjs";
import { hashToken } from "./security.mjs";
import { MAX_PUSH_SUBSCRIPTIONS_PER_USER } from "./pushSecurity.mjs";
import {
  isValidIanaTimeZone,
  normalizeFoodSource,
  resolveCanonicalChainItemId,
} from "@diet/domain";
import {
  DEFAULT_AMAP_CACHE_MAX_ENTRIES,
  DEFAULT_DB_POOL_MAX,
  DEFAULT_LOGIN_LOCKOUT_BASE_SEC,
  DEFAULT_LOGIN_LOCKOUT_MAX_SEC,
  DEFAULT_LOGIN_LOCKOUT_THRESHOLD,
  DEFAULT_LOGIN_LOCKOUT_WINDOW_HOURS,
  DEFAULT_MAX_ACTIVE_DEVICES_PER_USER,
  DEFAULT_TOKEN_IDLE_TTL_DAYS,
  DEFAULT_TOKEN_TTL_DAYS,
} from "./config.mjs";
import {
  FOOD_STATES,
  OIL_TIERS,
  REMEDIATION_OPTIONS,
  SEED_CANONICAL_FOODS,
  SEED_YIELD_FACTORS,
  normalizeBmrFormula,
  normalizeGoal,
  round1,
} from "./nutritionDomain.mjs";

export function getUtcQuotaDate(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export const MAX_MEAL_PLANS_PER_USER = 50;
export const DEFAULT_MEAL_PLANS_LIMIT = 50;
export const MAX_FOOD_SEARCH_QUERY_LEN = 100;
export const TEAM_FOODS_SEARCH_LIMIT = 60;

export function escapeLikePattern(value) {
  return String(value || "").replace(/[\\%_]/g, "\\$&");
}

function createMealPlanLimitError(cap = MAX_MEAL_PLANS_PER_USER) {
  const err = new Error(`已达到食谱方案存储上限（最多 ${cap} 个），请先清理旧方案后再保存`);
  err.statusCode = 422;
  err.code = "MEAL_PLAN_LIMIT_EXCEEDED";
  return err;
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const initialSqlPath = join(__dirname, "../drizzle/0001_v2_initial.sql");
const phase2SqlPath = join(__dirname, "../drizzle/0002_v2_phase2.sql");
const phase3SqlPath = join(__dirname, "../drizzle/0003_v2_packaged_servings.sql");
const phase4SqlPath = join(__dirname, "../drizzle/0004_v2_isolate_team_foods.sql");
const phase5SqlPath = join(__dirname, "../drizzle/0005_v2_amap_daily_usage.sql");
const phase6SqlPath = join(__dirname, "../drizzle/0006_v2_token_expiration_and_push_device.sql");
const phase7SqlPath = join(__dirname, "../drizzle/0007_v2_login_lockouts.sql");
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const DEFAULT_TOKEN_TTL_MS = DEFAULT_TOKEN_TTL_DAYS * DAY_MS;
const DEFAULT_TOKEN_IDLE_TTL_MS = DEFAULT_TOKEN_IDLE_TTL_DAYS * DAY_MS;
const DEFAULT_LOGIN_LOCKOUT_BASE_MS = DEFAULT_LOGIN_LOCKOUT_BASE_SEC * 1_000;
const DEFAULT_LOGIN_LOCKOUT_MAX_MS = DEFAULT_LOGIN_LOCKOUT_MAX_SEC * 1_000;
const DEFAULT_LOGIN_LOCKOUT_WINDOW_MS = DEFAULT_LOGIN_LOCKOUT_WINDOW_HOURS * HOUR_MS;

function normalizeLockoutUsername(username) {
  return String(username || "")
    .trim()
    .toLowerCase();
}

function mapLoginLockoutRow(row) {
  if (!row) return null;
  return {
    username: row.username,
    failedAttempts: Number(row.failedAttempts ?? row.failed_attempts ?? 0),
    lockoutCount: Number(row.lockoutCount ?? row.lockout_count ?? 0),
    lockedUntil: toIsoString(row.lockedUntil ?? row.locked_until),
    lastFailedAt: toIsoString(row.lastFailedAt ?? row.last_failed_at),
    expiresAt: toIsoString(row.expiresAt ?? row.expires_at),
  };
}

function parseSafeDate(value, fallback = new Date(), fieldName = "timestamp") {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    const err = new Error(`${fieldName} 时间戳格式无效`);
    err.statusCode = 400;
    throw err;
  }
  return parsed;
}

function parseSafeMaxPerDay(value, fallback) {
  if (value === undefined) return fallback;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(num) || num < 0 || num > 2) {
    const err = new Error("maxPerDay 需为 0-2 的整数");
    err.statusCode = 400;
    throw err;
  }
  return num;
}

function parseSafeTimezone(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !isValidIanaTimeZone(value)) {
    const err = new Error("timezone 需为合法的 IANA 时区名称");
    err.statusCode = 400;
    throw err;
  }
  return value.trim();
}

function defaultProfile(userId, timezone = "Asia/Shanghai", displayName = "") {
  const now = new Date().toISOString();
  return {
    userId,
    displayName,
    sex: "male",
    age: 28,
    heightCm: 175,
    weightKg: 72,
    bodyFatPct: null,
    activityLevel: "moderate",
    goal: "cut",
    goalRatePct: -18,
    bmrFormula: "mifflin_st_jeor",
    trainingDayCarbSplit: true,
    proteinGPerKg: 2.0,
    fatGPerKg: 0.75,
    currentTdeeKcal: null,
    goalChangedAt: null,
    timezone,
    onboardingCompleted: false,
    createdAt: now,
    updatedAt: now,
  };
}

function defaultReminderRule(userId, timezone = "Asia/Shanghai") {
  return {
    userId,
    enabled: false,
    maxPerDay: 2,
    lunchTime: "12:30",
    dinnerTime: "19:00",
    quietStart: "22:00",
    quietEnd: "08:00",
    skipIfLogged: true,
    timezone,
    lastSentDate: null,
    sentCountToday: 0,
    sentSlotsToday: [],
    updatedAt: new Date().toISOString(),
  };
}

function toIsoString(value) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeFoodMatchText(text) {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[\s()（）\-_,.，。]/g, "");
}

function normalizeStrictFoodCore(text) {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[(（][^()（）]{0,16}[)）]/g, "")
    .replace(/[\s\-_,.，。·]/g, "");
}

// Common single-ingredient cooking prefixes that can be stripped ONLY when matching
// a cooked request against a raw/dried canonical base for yield conversion.
const COOKING_PREFIX_RE = /^(小炒|清炒|爆炒|干煸|白灼|水煮|清蒸|红烧|香煎|蒜蓉|炒|煎|蒸|煮|烤|卤)/;
// Safe exact generic-meat aliases -> canonical lean raw base (never triggers substring matches like 肥牛/五花肉)
const GENERIC_RAW_EQUIVALENTS = Object.freeze({
  牛肉: "瘦牛肉",
  猪肉: "瘦猪肉",
  猪瘦肉: "瘦猪肉",
  鸡肉: "鸡胸肉",
});

function expandStrictSegments(field) {
  const raw = String(field || "").trim();
  if (!raw) return [];
  const noParens = raw.replace(/[(（][^()（）]{0,16}[)）]/g, "");
  const parts = noParens
    .split(/[/、]/)
    .map((seg) => normalizeStrictFoodCore(seg))
    .filter((seg) => seg.length >= 2);
  const whole = normalizeStrictFoodCore(raw);
  if (whole.length >= 2 && !parts.includes(whole)) parts.push(whole);
  return parts;
}

function isStrictCanonicalMatch(candidate, rawQuery, { allowRawCookingStrip = false } = {}) {
  const normQuery = normalizeFoodMatchText(rawQuery);
  const coreQuery = normalizeStrictFoodCore(rawQuery);
  if (!normQuery) return false;
  const queryVariants = new Set([coreQuery]);
  if (allowRawCookingStrip && coreQuery.length >= 2) {
    const stripped = coreQuery.replace(COOKING_PREFIX_RE, "");
    if (stripped.length >= 2) queryVariants.add(stripped);
    for (const q of [...queryVariants]) {
      if (GENERIC_RAW_EQUIVALENTS[q]) queryVariants.add(GENERIC_RAW_EQUIVALENTS[q]);
    }
  }
  const fields = [
    candidate.name,
    candidate.brand ? `${candidate.brand}${candidate.name}` : "",
    ...(Array.isArray(candidate.aliases) ? candidate.aliases : []),
  ].filter(Boolean);
  for (const field of fields) {
    if (normalizeFoodMatchText(field) === normQuery) return true;
    const segments = expandStrictSegments(field);
    for (const seg of segments) {
      if (queryVariants.has(seg)) return true;
    }
  }
  return false;
}

const PACKAGED_SYNONYM_GROUPS = [
  ["牛奶", "牛乳", "鲜奶", "纯奶"],
  ["面包", "吐司", "欧包", "贝果"],
  ["酸奶", "发酵乳", "风味乳"],
  ["豆浆", "豆奶"],
  ["蛋白粉", "乳清"],
  ["鸡胸", "鸡胸肉"],
];

function expandTeamFoodSearchTerms(rawQuery) {
  const trimmed = String(rawQuery || "").trim();
  if (!trimmed) return [];
  const terms = new Set([trimmed]);
  const normQuery = normalizeFoodMatchText(trimmed);
  if (normQuery && !/[\\%_]/.test(trimmed)) {
    for (const group of PACKAGED_SYNONYM_GROUPS) {
      if (group.some((kw) => normQuery.includes(kw))) {
        for (const kw of group) terms.add(kw);
      }
    }
  }
  return [...terms];
}

function matchesLiteralFoodQuery(candidate, rawQuery) {
  const needle = String(rawQuery || "")
    .trim()
    .toLowerCase();
  if (!needle) return true;
  if (
    String(candidate.name || "")
      .toLowerCase()
      .includes(needle)
  )
    return true;
  if (
    String(candidate.brand || "")
      .toLowerCase()
      .includes(needle)
  )
    return true;
  const aliases = Array.isArray(candidate.aliases) ? candidate.aliases : [];
  return aliases.some((alias) =>
    String(alias || "")
      .toLowerCase()
      .includes(needle),
  );
}

function scoreFoodCandidate(candidate, normalizedQuery) {
  if (!normalizedQuery) return 10;
  const nameNorm = normalizeFoodMatchText(candidate.name);
  const brandNorm = normalizeFoodMatchText(candidate.brand || "");
  const fullNorm = `${brandNorm}${nameNorm}`;
  const aliases = Array.isArray(candidate.aliases) ? candidate.aliases : [];
  if (nameNorm === normalizedQuery || fullNorm === normalizedQuery) return 100;
  if (aliases.some((alias) => normalizeFoodMatchText(alias) === normalizedQuery)) return 95;
  if (
    nameNorm.startsWith(normalizedQuery) ||
    normalizedQuery.startsWith(nameNorm) ||
    (brandNorm && (brandNorm === normalizedQuery || fullNorm.startsWith(normalizedQuery)))
  ) {
    return 80;
  }
  if (
    nameNorm.includes(normalizedQuery) ||
    normalizedQuery.includes(nameNorm) ||
    fullNorm.includes(normalizedQuery)
  ) {
    return 65;
  }
  if (
    aliases.some((alias) => {
      const a = normalizeFoodMatchText(alias);
      return a.includes(normalizedQuery) || normalizedQuery.includes(a);
    })
  )
    return 55;
  for (const group of PACKAGED_SYNONYM_GROUPS) {
    if (
      group.some((kw) => normalizedQuery.includes(kw)) &&
      group.some((kw) => fullNorm.includes(kw))
    ) {
      return 50;
    }
  }
  const uniqueChars = new Set(normalizedQuery);
  let hits = 0;
  for (const ch of uniqueChars) {
    if (fullNorm.includes(ch)) hits += 1;
  }
  const ratio = hits / Math.max(uniqueChars.size, 1);
  return hits >= 2 && ratio >= 0.67 ? Math.round(ratio * 45) : 0;
}

function resolveYieldFactor(yieldFactors, yieldCategory, state) {
  if (!yieldCategory) return null;
  const exact = yieldFactors.find((y) => y.category === yieldCategory && y.toState === state);
  if (exact) return Number(exact.yieldFactor);
  const fallback = yieldFactors.find((y) => y.category === yieldCategory);
  return fallback ? Number(fallback.yieldFactor) : null;
}

function mapCanonicalFoodRow(row, yieldFactors = []) {
  const yieldCategory = row.yieldCategory ?? row.yield_category ?? null;
  const state = row.state;
  return {
    id: row.id,
    name: row.name,
    aliases: Array.isArray(row.aliases) ? row.aliases : [],
    brand: "",
    barcode: null,
    category: row.category,
    state,
    ediblePct: Number(row.ediblePct ?? row.edible_pct ?? 100),
    porosityClass: row.porosityClass ?? row.porosity_class ?? "medium",
    servingSizeG: 100,
    kcalPer100g: Number(row.kcalPer100g ?? row.kcal_per_100g),
    proteinPer100g: Number(row.proteinPer100g ?? row.protein_per_100g),
    carbsPer100g: Number(row.carbsPer100g ?? row.carbs_per_100g),
    fatPer100g: Number(row.fatPer100g ?? row.fat_per_100g),
    fiberPer100g: Number(row.fiberPer100g ?? row.fiber_per_100g ?? 0),
    sodiumMgPer100g: Number(row.sodiumMgPer100g ?? row.sodium_mg_per_100g ?? 0),
    source: row.source,
    canonicalSource: normalizeFoodSource(row.source),
    tier: Number(row.tier ?? 1),
    sourceCode: row.sourceCode ?? row.source_code ?? null,
    yieldCategory,
    yieldFactor: resolveYieldFactor(yieldFactors, yieldCategory, state),
  };
}

function mapTeamFoodRow(row) {
  return {
    id: row.id,
    userId: row.userId ?? row.user_id,
    name: row.name,
    aliases: [],
    brand: row.brand || "",
    barcode: row.barcode || null,
    category: "other",
    state: row.state,
    ediblePct: Number(row.ediblePct ?? row.edible_pct ?? 100),
    porosityClass: row.porosityClass ?? row.porosity_class ?? "none",
    servingSizeG: Number(row.servingSizeG ?? row.serving_size_g ?? 100),
    servingUnit: String(row.servingUnit ?? row.serving_unit ?? "份").trim() || "份",
    packageNetG:
      row.packageNetG !== undefined && row.packageNetG !== null
        ? Number(row.packageNetG)
        : row.package_net_g !== undefined && row.package_net_g !== null
          ? Number(row.package_net_g)
          : null,
    servingNote: row.servingNote ?? row.serving_note ?? null,
    kcalPer100g: Number(row.kcalPer100g ?? row.kcal_per_100g),
    proteinPer100g: Number(row.proteinPer100g ?? row.protein_per_100g),
    carbsPer100g: Number(row.carbsPer100g ?? row.carbs_per_100g),
    fatPer100g: Number(row.fatPer100g ?? row.fat_per_100g),
    fiberPer100g: Number(row.fiberPer100g ?? row.fiber_per_100g ?? 0),
    sodiumMgPer100g: Number(row.sodiumMgPer100g ?? row.sodium_mg_per_100g ?? 0),
    source: row.source || "user_custom",
    tier: 0,
    sharedWithTeam: Boolean(row.sharedWithTeam ?? row.shared_with_team),
    yieldCategory: null,
    yieldFactor: null,
    createdAt: toIsoString(row.createdAt ?? row.created_at),
  };
}

function mapMealRow(meal, items) {
  return {
    id: meal.id,
    logDate: meal.logDate,
    mealSlot: meal.mealSlot,
    title: meal.title,
    loggedAt: toIsoString(meal.loggedAt),
    source: meal.source,
    confidence: meal.confidence,
    oilTier: meal.oilTier,
    rinsed: Boolean(meal.rinsed),
    totalGrams: round1(meal.totalGrams),
    kcal: round1(meal.totalKcal ?? meal.kcal),
    proteinG: round1(meal.totalProtein ?? meal.proteinG),
    carbsG: round1(meal.totalCarbs ?? meal.carbsG),
    fatG: round1(meal.totalFat ?? meal.fatG),
    note: meal.note || "",
    photoUrl: meal.photoUrl ?? null,
    createdAt: toIsoString(meal.createdAt),
    updatedAt: toIsoString(meal.updatedAt),
    items: (items || []).map((item) => {
      const grams = round1(item.grams);
      const kcal = round1(item.kcal);
      const proteinG = round1(item.protein ?? item.proteinG);
      const carbsG = round1(item.carbs ?? item.carbsG);
      const fatG = round1(item.fat ?? item.fatG);
      return {
        id: item.id,
        name: item.name,
        foodId: item.foodId ? resolveCanonicalChainItemId(item.foodId) : null,
        foodTier: item.foodTier ?? null,
        state: item.state,
        weightBasis: item.weightBasis,
        grams,
        rawEquivGrams: item.rawEquivGrams != null ? round1(item.rawEquivGrams) : null,
        yieldFactor: item.yieldFactor != null ? Number(item.yieldFactor) : null,
        ediblePct: Number(item.ediblePct ?? 100),
        porosityClass: item.porosityClass ?? "none",
        oilTier: item.oilTier ?? "normal",
        rinsed: Boolean(item.rinsed),
        absorbedOilG: round1(item.absorbedOilG ?? 0),
        kcal,
        proteinG,
        carbsG,
        fatG,
        basePer100g:
          item.basePer100g ||
          (grams > 0
            ? {
                kcal: round1((Math.max(0, kcal - (item.absorbedOilG ?? 0) * 9) / grams) * 100),
                proteinG: round1((proteinG / grams) * 100),
                carbsG: round1((carbsG / grams) * 100),
                fatG: round1((Math.max(0, fatG - (item.absorbedOilG ?? 0)) / grams) * 100),
              }
            : { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 }),
        source: item.source ?? "manual",
        canonicalSource: item.source ? normalizeFoodSource(item.source) : "user_custom",
        needsConfirmation: Boolean(item.needsConfirmation),
        verificationNotes: Array.isArray(item.verificationNotes) ? item.verificationNotes : [],
      };
    }),
  };
}

export function mapActiveRemediation(plan, date) {
  if (!plan) return null;
  const adjustments = Array.isArray(plan.dailyAdjustments) ? plan.dailyAdjustments : [];
  if (adjustments.length === 0 && plan.triggerDate !== date) return null;
  const todayAdj = adjustments.find((adj) => adj.date === date) || null;
  const remainingDays = adjustments.filter((adj) => adj.date >= date).length;
  if (adjustments.length > 0 && remainingDays === 0) return null;
  const optionKey = REMEDIATION_OPTIONS[plan.optionCode] || "gentle_spread";
  const titles = {
    A: "一键翻篇",
    B: `未来 ${adjustments.length || 3} 天温和微调`,
    C: "吃动轻组合",
  };
  return {
    id: plan.id,
    triggerDate: plan.triggerDate,
    optionCode: plan.optionCode,
    optionKey,
    title: titles[plan.optionCode] || "温和恢复计划",
    summary: plan.summary || "",
    dailyDeltaKcal: todayAdj ? Number(todayAdj.deltaKcal) : 0,
    remainingDays,
    writtenOffKcal: Number(plan.writtenOffKcal || 0),
    dailyAdjustments: adjustments,
    createdAt: toIsoString(plan.createdAt),
  };
}

function mapTemplateRow(row) {
  return {
    id: row.id,
    name: row.name,
    mealSlot: row.mealSlot,
    items: Array.isArray(row.items) ? row.items : [],
    kcal: round1(row.totalKcal ?? row.kcal),
    proteinG: round1(row.totalProtein ?? row.proteinG),
    carbsG: round1(row.totalCarbs ?? row.carbsG),
    fatG: round1(row.totalFat ?? row.fatG),
    useCount: Number(row.useCount || 0),
    lastUsedAt: toIsoString(row.lastUsedAt),
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
  };
}

function mapWeeklyScheduleRow(row) {
  return {
    id: row.id,
    planDate: row.planDate,
    dayType: row.dayType,
    eventType: row.eventType,
    bufferKcal: Number(row.bufferKcal || 0),
    note: row.note || "",
    updatedAt: toIsoString(row.updatedAt),
  };
}

function mapMealPlanRow(row) {
  return {
    id: row.id,
    weekStartDate: row.weekStartDate,
    title: row.title,
    summary: row.summary ?? null,
    preferences: row.preferencesJson ?? row.preferences ?? {},
    days: Array.isArray(row.daysJson ?? row.days) ? (row.daysJson ?? row.days) : [],
    groceryList: Array.isArray(row.groceryListJson ?? row.groceryList)
      ? (row.groceryListJson ?? row.groceryList)
      : [],
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
  };
}

function mapPlaceDishRow(row) {
  return {
    id: resolveCanonicalChainItemId(row.id),
    placeId: row.placeId,
    poiId: row.poiId,
    name: row.name,
    grams: round1(row.grams ?? 100),
    kcal: round1(row.kcal),
    proteinG: round1(row.proteinG),
    carbsG: round1(row.carbsG),
    fatG: round1(row.fatG),
    oilNote: row.oilNote ? String(row.oilNote) : null,
    source: row.source || "user_logged",
    createdAt: toIsoString(row.createdAt),
  };
}

function mapSavedPlaceRow(row, dishes = []) {
  return {
    id: row.id,
    poiId: row.poiId,
    name: row.name,
    category: row.category || "",
    address: row.address || "",
    lat: Number(row.lat),
    lng: Number(row.lng),
    avgCostCny: row.avgCostCny != null ? Number(row.avgCostCny) : null,
    businessHours: row.businessHours ? String(row.businessHours) : null,
    fitnessScore: Number(row.fitnessScore ?? 75),
    oilRating: OIL_TIERS.includes(row.oilRating) ? row.oilRating : "normal",
    visitCount: Number(row.visitCount ?? 1),
    note: row.note ? String(row.note) : null,
    lastVisitedAt: toIsoString(row.lastVisitedAt),
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
    dishes: dishes.map(mapPlaceDishRow),
  };
}

// ---------------------------------------------------------------------------
// PostgresRepository (Drizzle ORM + pg.Pool + strict user_id isolation)
// ---------------------------------------------------------------------------

export class PostgresRepository {
  constructor(
    databaseURL,
    {
      poolMax = DEFAULT_DB_POOL_MAX,
      tokenTtlMs = DEFAULT_TOKEN_TTL_MS,
      tokenIdleTtlMs = DEFAULT_TOKEN_IDLE_TTL_MS,
      maxActiveDevicesPerUser = DEFAULT_MAX_ACTIVE_DEVICES_PER_USER,
      amapCacheMaxEntries = DEFAULT_AMAP_CACHE_MAX_ENTRIES,
    } = {},
  ) {
    const safePoolMax =
      Number.isInteger(poolMax) && poolMax >= 1 && poolMax <= 100 ? poolMax : DEFAULT_DB_POOL_MAX;
    this.tokenTtlMs =
      Number.isFinite(tokenTtlMs) && tokenTtlMs > 0 ? tokenTtlMs : DEFAULT_TOKEN_TTL_MS;
    this.tokenIdleTtlMs =
      Number.isFinite(tokenIdleTtlMs) && tokenIdleTtlMs > 0
        ? tokenIdleTtlMs
        : DEFAULT_TOKEN_IDLE_TTL_MS;
    this.maxActiveDevicesPerUser =
      Number.isInteger(maxActiveDevicesPerUser) && maxActiveDevicesPerUser >= 1
        ? maxActiveDevicesPerUser
        : DEFAULT_MAX_ACTIVE_DEVICES_PER_USER;
    this.amapCacheMaxEntries =
      Number.isInteger(amapCacheMaxEntries) && amapCacheMaxEntries >= 1
        ? amapCacheMaxEntries
        : DEFAULT_AMAP_CACHE_MAX_ENTRIES;
    this.pool = new pg.Pool({ connectionString: databaseURL, max: safePoolMax });
    this.pool.on("error", (error) => {
      console.error("Postgres pool error:", error);
    });
    this.db = drizzle(this.pool, { schema });
  }

  async initialize() {
    const ddl = await readFile(initialSqlPath, "utf8");
    await this.pool.query(ddl);
    const phase2Ddl = await readFile(phase2SqlPath, "utf8");
    await this.pool.query(phase2Ddl);
    const phase3Ddl = await readFile(phase3SqlPath, "utf8");
    await this.pool.query(phase3Ddl);
    const phase4Ddl = await readFile(phase4SqlPath, "utf8");
    await this.pool.query(phase4Ddl);
    const phase5Ddl = await readFile(phase5SqlPath, "utf8");
    await this.pool.query(phase5Ddl);
    const phase6Ddl = await readFile(phase6SqlPath, "utf8");
    await this.pool.query(phase6Ddl);
    const phase7Ddl = await readFile(phase7SqlPath, "utf8");
    await this.pool.query(phase7Ddl);
    await this.#seedReferenceTables();
  }

  async #seedReferenceTables() {
    for (const yf of SEED_YIELD_FACTORS) {
      await this.db
        .insert(cookingYieldFactors)
        .values({
          id: yf.id,
          category: yf.category,
          label: yf.label,
          fromState: yf.fromState,
          toState: yf.toState,
          yieldFactor: yf.yieldFactor,
          source: yf.source,
        })
        .onConflictDoNothing();
    }

    for (const food of SEED_CANONICAL_FOODS) {
      await this.db
        .insert(canonicalFoods)
        .values({
          id: food.id,
          name: food.name,
          aliases: food.aliases,
          category: food.category,
          state: food.state,
          ediblePct: food.ediblePct,
          porosityClass: food.porosityClass,
          kcalPer100g: food.kcalPer100g,
          proteinPer100g: food.proteinPer100g,
          carbsPer100g: food.carbsPer100g,
          fatPer100g: food.fatPer100g,
          fiberPer100g: food.fiberPer100g,
          sodiumMgPer100g: food.sodiumMgPer100g,
          source: food.source,
          tier: food.tier,
          sourceCode: food.sourceCode,
          yieldCategory: food.yieldCategory,
        })
        .onConflictDoNothing();
    }
  }

  async close() {
    await this.pool.end();
  }

  // --- Users & Auth ---

  async createUser({
    id = randomUUID(),
    username,
    displayName,
    passwordHash,
    timezone = "Asia/Shanghai",
  }) {
    const cleanUsername = String(username).trim().toLowerCase();
    const cleanName = String(displayName || cleanUsername)
      .trim()
      .slice(0, 80);
    // Keep legacy NOT NULL UNIQUE columns populated for existing PostgreSQL schemas.
    const legacyToken = `legacy_${randomUUID()}`;
    const legacyTokenHash = hashToken(legacyToken);

    await this.db.transaction(async (tx) => {
      await tx.insert(users).values({
        id,
        username: cleanUsername,
        displayName: cleanName,
        passwordHash,
        webhookToken: legacyToken,
        webhookTokenHash: legacyTokenHash,
      });
      await tx.insert(profiles).values({ userId: id, timezone }).onConflictDoNothing();
      await tx.insert(userMemories).values({ userId: id, content: "" }).onConflictDoNothing();
      await tx.insert(reminderRules).values({ userId: id, timezone }).onConflictDoNothing();
    });

    return { id, username: cleanUsername, displayName: cleanName };
  }

  async findUserByUsername(username) {
    const clean = String(username || "")
      .trim()
      .toLowerCase();
    const rows = await this.db.select().from(users).where(eq(users.username, clean)).limit(1);
    return rows[0] || null;
  }

  async findUserById(userID) {
    const rows = await this.db.select().from(users).where(eq(users.id, userID)).limit(1);
    return rows[0] || null;
  }

  async createDevice({
    id = randomUUID(),
    userID,
    deviceName,
    token,
    expiresAt,
    maxActiveDevices,
    idleTtlMs,
    now,
  }) {
    const nowDate = now ? parseSafeDate(now, new Date(), "now") : new Date();
    const expiresAtDate = expiresAt
      ? parseSafeDate(expiresAt, new Date(nowDate.getTime() + this.tokenTtlMs), "expiresAt")
      : new Date(nowDate.getTime() + this.tokenTtlMs);
    const effectiveIdleMs =
      Number.isFinite(idleTtlMs) && idleTtlMs > 0 ? idleTtlMs : this.tokenIdleTtlMs;
    const idleCutoff = new Date(nowDate.getTime() - effectiveIdleMs);
    const cap =
      Number.isInteger(maxActiveDevices) && maxActiveDevices >= 1
        ? maxActiveDevices
        : this.maxActiveDevicesPerUser;

    await this.db.transaction(async (tx) => {
      await tx.insert(deviceTokens).values({
        id,
        userId: userID,
        deviceName,
        tokenHash: hashToken(token),
        createdAt: nowDate,
        lastUsedAt: nowDate,
        expiresAt: expiresAtDate,
      });

      const activeRows = await tx
        .select({ id: deviceTokens.id, createdAt: deviceTokens.createdAt })
        .from(deviceTokens)
        .where(
          and(
            eq(deviceTokens.userId, userID),
            isNull(deviceTokens.revokedAt),
            gt(deviceTokens.expiresAt, nowDate),
            gt(deviceTokens.lastUsedAt, idleCutoff),
          ),
        )
        .orderBy(desc(deviceTokens.createdAt), desc(deviceTokens.id));

      if (activeRows.length > cap) {
        const keepIds = new Set([id]);
        for (const row of activeRows) {
          if (keepIds.size >= cap) break;
          keepIds.add(row.id);
        }
        const idsToRevoke = activeRows.filter((row) => !keepIds.has(row.id)).map((row) => row.id);
        if (idsToRevoke.length > 0) {
          await tx
            .update(deviceTokens)
            .set({ revokedAt: nowDate })
            .where(
              and(
                eq(deviceTokens.userId, userID),
                inArray(deviceTokens.id, idsToRevoke),
                isNull(deviceTokens.revokedAt),
              ),
            );
        }
      }
    });

    return { id, userID, deviceName, expiresAt: expiresAtDate.toISOString() };
  }

  async authenticate(token, { idleTtlMs, now } = {}) {
    const nowDate = now ? parseSafeDate(now, new Date(), "now") : new Date();
    const effectiveIdleMs =
      Number.isFinite(idleTtlMs) && idleTtlMs > 0 ? idleTtlMs : this.tokenIdleTtlMs;
    const idleCutoff = new Date(nowDate.getTime() - effectiveIdleMs);
    const result = await this.pool.query(
      `WITH auth AS (
         SELECT id, user_id, device_name, last_used_at, expires_at
         FROM device_tokens
         WHERE token_hash = $1
           AND revoked_at IS NULL
           AND expires_at > $2
           AND last_used_at > $3
       ),
       touch AS (
         UPDATE device_tokens
         SET last_used_at = $2
         WHERE id IN (
           SELECT id FROM auth
           WHERE last_used_at IS NULL OR last_used_at < ($2::timestamptz - interval '5 minutes')
         )
       )
       SELECT user_id AS "userID", id AS "deviceID", device_name AS "deviceName", expires_at AS "expiresAt"
       FROM auth`,
      [hashToken(token), nowDate, idleCutoff],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      userID: row.userID,
      deviceID: row.deviceID,
      deviceName: row.deviceName,
      expiresAt: toIsoString(row.expiresAt),
    };
  }

  async listDevices(userID, { idleTtlMs, now } = {}) {
    const nowDate = now ? parseSafeDate(now, new Date(), "now") : new Date();
    const effectiveIdleMs =
      Number.isFinite(idleTtlMs) && idleTtlMs > 0 ? idleTtlMs : this.tokenIdleTtlMs;
    const idleCutoff = new Date(nowDate.getTime() - effectiveIdleMs);
    const rows = await this.db
      .select({
        deviceID: deviceTokens.id,
        deviceName: deviceTokens.deviceName,
        createdAt: deviceTokens.createdAt,
        lastUsedAt: deviceTokens.lastUsedAt,
        expiresAt: deviceTokens.expiresAt,
      })
      .from(deviceTokens)
      .where(
        and(
          eq(deviceTokens.userId, userID),
          isNull(deviceTokens.revokedAt),
          gt(deviceTokens.expiresAt, nowDate),
          gt(deviceTokens.lastUsedAt, idleCutoff),
        ),
      )
      .orderBy(asc(deviceTokens.createdAt));
    return rows.map((row) => ({
      ...row,
      createdAt: toIsoString(row.createdAt),
      lastUsedAt: toIsoString(row.lastUsedAt),
      expiresAt: toIsoString(row.expiresAt),
    }));
  }

  async revokeDevice(userID, deviceID) {
    const rows = await this.db
      .update(deviceTokens)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(deviceTokens.userId, userID),
          eq(deviceTokens.id, deviceID),
          isNull(deviceTokens.revokedAt),
        ),
      )
      .returning({ id: deviceTokens.id });
    return rows.length > 0;
  }

  async revokeAllDevices(userID) {
    const rows = await this.db
      .update(deviceTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(deviceTokens.userId, userID), isNull(deviceTokens.revokedAt)))
      .returning({ id: deviceTokens.id });
    return rows.length;
  }

  // --- Profile & Memory ---

  async getProfile(userID) {
    const rows = await this.db
      .select({
        profile: profiles,
        displayName: users.displayName,
      })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .where(eq(users.id, userID))
      .limit(1);
    const row = rows[0];
    if (row?.profile?.userId) {
      return {
        ...row.profile,
        displayName: row.displayName || "",
        goal: normalizeGoal(row.profile.goal),
        bmrFormula: normalizeBmrFormula(row.profile.bmrFormula),
        goalChangedAt: toIsoString(row.profile.goalChangedAt),
        createdAt: toIsoString(row.profile.createdAt),
        updatedAt: toIsoString(row.profile.updatedAt),
      };
    }
    const created = defaultProfile(userID, "Asia/Shanghai", row?.displayName || "");
    await this.db.insert(profiles).values({ userId: userID }).onConflictDoNothing();
    return created;
  }

  async updateProfile(userID, patch) {
    const existing = await this.getProfile(userID);
    const updateSet = { updatedAt: new Date() };
    const allowedFields = [
      "sex",
      "age",
      "heightCm",
      "weightKg",
      "bodyFatPct",
      "activityLevel",
      "goal",
      "goalRatePct",
      "bmrFormula",
      "trainingDayCarbSplit",
      "proteinGPerKg",
      "fatGPerKg",
      "currentTdeeKcal",
      "timezone",
      "onboardingCompleted",
    ];
    for (const key of allowedFields) {
      if (patch[key] !== undefined) updateSet[key] = patch[key];
    }
    if (updateSet.goal !== undefined) updateSet.goal = normalizeGoal(updateSet.goal);
    if (updateSet.bmrFormula !== undefined)
      updateSet.bmrFormula = normalizeBmrFormula(updateSet.bmrFormula);
    if (updateSet.goal !== undefined && updateSet.goal !== existing.goal) {
      updateSet.goalChangedAt = new Date();
    }
    if (patch.displayName !== undefined) {
      await this.db
        .update(users)
        .set({ displayName: String(patch.displayName).trim().slice(0, 80), updatedAt: new Date() })
        .where(eq(users.id, userID));
    }
    await this.db
      .insert(profiles)
      .values({ userId: userID, ...updateSet })
      .onConflictDoUpdate({ target: profiles.userId, set: updateSet });
    return this.getProfile(userID);
  }

  async getMemory(userID) {
    const rows = await this.db
      .select()
      .from(userMemories)
      .where(eq(userMemories.userId, userID))
      .limit(1);
    if (!rows[0]) return { summaryText: "", updatedAt: null };
    return { summaryText: rows[0].content, updatedAt: toIsoString(rows[0].updatedAt) };
  }

  async updateMemory(userID, summaryText) {
    const now = new Date();
    const rows = await this.db
      .insert(userMemories)
      .values({ userId: userID, content: summaryText, updatedAt: now })
      .onConflictDoUpdate({
        target: userMemories.userId,
        set: { content: summaryText, updatedAt: now },
      })
      .returning();
    return { summaryText: rows[0].content, updatedAt: toIsoString(rows[0].updatedAt) };
  }

  // --- Day Statuses ---

  async getDayStatus(userID, logDate) {
    const rows = await this.db
      .select()
      .from(dayStatuses)
      .where(and(eq(dayStatuses.userId, userID), eq(dayStatuses.logDate, logDate)))
      .limit(1);
    if (!rows[0]) {
      return { date: logDate, dayType: "rest", dayStatus: "complete", note: "", updatedAt: null };
    }
    return {
      date: rows[0].logDate,
      dayType: rows[0].dayType,
      dayStatus: rows[0].dayStatus,
      note: rows[0].note,
      updatedAt: toIsoString(rows[0].updatedAt),
    };
  }

  async getDayStatusesInRange(userID, startDate, endDate) {
    const rows = await this.db
      .select()
      .from(dayStatuses)
      .where(
        and(
          eq(dayStatuses.userId, userID),
          gte(dayStatuses.logDate, startDate),
          lte(dayStatuses.logDate, endDate),
        ),
      );
    return rows.map((row) => ({
      date: row.logDate,
      dayType: row.dayType,
      dayStatus: row.dayStatus,
      note: row.note,
      updatedAt: toIsoString(row.updatedAt),
    }));
  }

  async upsertDayStatus(userID, logDate, { dayType, dayStatus, note }) {
    const existing = await this.getDayStatus(userID, logDate);
    const nextType = dayType ?? existing.dayType;
    const nextStatus = dayStatus ?? existing.dayStatus;
    const nextNote = note !== undefined ? note : existing.note;
    const now = new Date();
    const rows = await this.db
      .insert(dayStatuses)
      .values({
        userId: userID,
        logDate,
        dayType: nextType,
        dayStatus: nextStatus,
        note: nextNote,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [dayStatuses.userId, dayStatuses.logDate],
        set: { dayType: nextType, dayStatus: nextStatus, note: nextNote, updatedAt: now },
      })
      .returning();
    return {
      date: rows[0].logDate,
      dayType: rows[0].dayType,
      dayStatus: rows[0].dayStatus,
      note: rows[0].note,
      updatedAt: toIsoString(rows[0].updatedAt),
    };
  }

  // --- Meals & Items ---

  async listMealsByDate(userID, logDate) {
    return this.listMealsInRange(userID, logDate, logDate);
  }

  async listMealsInRange(userID, startDate, endDate) {
    const meals = await this.db
      .select()
      .from(mealLogs)
      .where(
        and(
          eq(mealLogs.userId, userID),
          gte(mealLogs.logDate, startDate),
          lte(mealLogs.logDate, endDate),
        ),
      )
      .orderBy(asc(mealLogs.logDate), asc(mealLogs.loggedAt));
    if (meals.length === 0) return [];
    const mealIds = meals.map((m) => m.id);
    const items = await this.db
      .select()
      .from(mealItems)
      .where(and(eq(mealItems.userId, userID), inArray(mealItems.mealLogId, mealIds)))
      .orderBy(asc(mealItems.sortOrder));
    const grouped = new Map();
    for (const item of items) {
      if (!grouped.has(item.mealLogId)) grouped.set(item.mealLogId, []);
      grouped.get(item.mealLogId).push(item);
    }
    return meals.map((meal) => mapMealRow(meal, grouped.get(meal.id) || []));
  }

  async getMealById(userID, mealID) {
    const meals = await this.db
      .select()
      .from(mealLogs)
      .where(and(eq(mealLogs.userId, userID), eq(mealLogs.id, mealID)))
      .limit(1);
    if (!meals[0]) return null;
    const items = await this.db
      .select()
      .from(mealItems)
      .where(and(eq(mealItems.userId, userID), eq(mealItems.mealLogId, mealID)))
      .orderBy(asc(mealItems.sortOrder));
    return mapMealRow(meals[0], items);
  }

  async createMeal(userID, payload) {
    const mealID = payload.id || randomUUID();
    const now = new Date();
    const loggedAt = parseSafeDate(payload.loggedAt, now, "loggedAt");

    await this.db.transaction(async (tx) => {
      await tx.insert(mealLogs).values({
        id: mealID,
        userId: userID,
        logDate: payload.logDate,
        mealSlot: payload.mealSlot,
        title: payload.title,
        loggedAt,
        source: payload.source,
        confidence: payload.confidence,
        oilTier: payload.oilTier,
        rinsed: Boolean(payload.rinsed),
        totalGrams: payload.totalGrams,
        totalKcal: payload.kcal,
        totalProtein: payload.proteinG,
        totalCarbs: payload.carbsG,
        totalFat: payload.fatG,
        note: payload.note || "",
        photoUrl: payload.photoUrl ?? null,
        createdAt: now,
        updatedAt: now,
      });

      if (payload.items?.length) {
        await tx.insert(mealItems).values(
          payload.items.map((item, idx) => ({
            id: item.id || randomUUID(),
            mealLogId: mealID,
            userId: userID,
            sortOrder: idx,
            name: item.name,
            foodId: item.foodId ?? null,
            foodTier: item.foodTier ?? null,
            state: item.state,
            weightBasis: item.weightBasis,
            grams: item.grams,
            rawEquivGrams: item.rawEquivGrams ?? null,
            yieldFactor: item.yieldFactor ?? null,
            ediblePct: item.ediblePct ?? 100,
            porosityClass: item.porosityClass ?? "none",
            oilTier: item.oilTier ?? payload.oilTier ?? "normal",
            rinsed: Boolean(item.rinsed ?? payload.rinsed),
            absorbedOilG: item.absorbedOilG ?? 0,
            kcal: item.kcal,
            protein: item.proteinG,
            carbs: item.carbsG,
            fat: item.fatG,
            source: item.source ?? payload.source ?? "manual",
            needsConfirmation: Boolean(item.needsConfirmation),
            verificationNotes: Array.isArray(item.verificationNotes) ? item.verificationNotes : [],
          })),
        );
      }
    });

    return this.getMealById(userID, mealID);
  }

  async updateMeal(userID, mealID, patch) {
    const existing = await this.getMealById(userID, mealID);
    if (!existing) return null;
    const now = new Date();

    await this.db.transaction(async (tx) => {
      await tx
        .update(mealLogs)
        .set({
          logDate: patch.logDate ?? existing.logDate,
          mealSlot: patch.mealSlot ?? existing.mealSlot,
          title: patch.title ?? existing.title,
          source: patch.source ?? existing.source,
          confidence: patch.confidence ?? existing.confidence,
          oilTier: patch.oilTier ?? existing.oilTier,
          rinsed: patch.rinsed !== undefined ? Boolean(patch.rinsed) : existing.rinsed,
          totalGrams: patch.totalGrams ?? existing.totalGrams,
          totalKcal: patch.kcal ?? existing.kcal,
          totalProtein: patch.proteinG ?? existing.proteinG,
          totalCarbs: patch.carbsG ?? existing.carbsG,
          totalFat: patch.fatG ?? existing.fatG,
          note: patch.note !== undefined ? patch.note : existing.note,
          photoUrl: patch.photoUrl !== undefined ? patch.photoUrl : existing.photoUrl,
          updatedAt: now,
        })
        .where(and(eq(mealLogs.userId, userID), eq(mealLogs.id, mealID)));

      if (Array.isArray(patch.items)) {
        await tx
          .delete(mealItems)
          .where(and(eq(mealItems.userId, userID), eq(mealItems.mealLogId, mealID)));
        if (patch.items.length > 0) {
          await tx.insert(mealItems).values(
            patch.items.map((item, idx) => ({
              id: item.id || randomUUID(),
              mealLogId: mealID,
              userId: userID,
              sortOrder: idx,
              name: item.name,
              foodId: item.foodId ?? null,
              foodTier: item.foodTier ?? null,
              state: item.state,
              weightBasis: item.weightBasis,
              grams: item.grams,
              rawEquivGrams: item.rawEquivGrams ?? null,
              yieldFactor: item.yieldFactor ?? null,
              ediblePct: item.ediblePct ?? 100,
              porosityClass: item.porosityClass ?? "none",
              oilTier: item.oilTier ?? patch.oilTier ?? existing.oilTier,
              rinsed: Boolean(item.rinsed ?? patch.rinsed ?? existing.rinsed),
              absorbedOilG: item.absorbedOilG ?? 0,
              kcal: item.kcal,
              protein: item.proteinG,
              carbs: item.carbsG,
              fat: item.fatG,
              source: item.source ?? existing.source,
              needsConfirmation: Boolean(item.needsConfirmation),
              verificationNotes: Array.isArray(item.verificationNotes)
                ? item.verificationNotes
                : [],
            })),
          );
        }
      }
    });

    return this.getMealById(userID, mealID);
  }

  async deleteMeal(userID, mealID) {
    const rows = await this.db
      .delete(mealLogs)
      .where(and(eq(mealLogs.userId, userID), eq(mealLogs.id, mealID)))
      .returning({ id: mealLogs.id });
    return rows.length > 0;
  }

  async hasMealLoggedForSlot(userID, logDate, mealSlot) {
    const rows = await this.db
      .select({ id: mealLogs.id })
      .from(mealLogs)
      .where(
        and(
          eq(mealLogs.userId, userID),
          eq(mealLogs.logDate, logDate),
          eq(mealLogs.mealSlot, mealSlot),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  // --- Foods & Yield Factors ---

  async searchFoods(userID, { q = "", state = "", limit = 20 } = {}) {
    const query = String(q || "")
      .trim()
      .slice(0, MAX_FOOD_SEARCH_QUERY_LEN);
    const stateFilter = FOOD_STATES.includes(state) ? state : "";
    const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 50);
    const hasLikeMeta = /[\\%_]/.test(query);

    let teamRowsPromise;
    if (query) {
      const terms = expandTeamFoodSearchTerms(query);
      const teamParams = [userID];
      const teamConds = [`user_id = $1`];
      if (stateFilter) {
        teamParams.push(stateFilter);
        teamConds.push(`state = $${teamParams.length}`);
      }
      const termClauses = [];
      for (const term of terms) {
        teamParams.push(`%${escapeLikePattern(term)}%`);
        const idx = teamParams.length;
        termClauses.push(`(name ILIKE $${idx} ESCAPE '\\' OR brand ILIKE $${idx} ESCAPE '\\')`);
      }
      teamConds.push(`(${termClauses.join(" OR ")})`);
      teamParams.push(TEAM_FOODS_SEARCH_LIMIT);
      teamRowsPromise = this.pool
        .query(
          `SELECT *
           FROM team_foods
           WHERE ${teamConds.join(" AND ")}
           ORDER BY updated_at DESC, name ASC
           LIMIT $${teamParams.length}`,
          teamParams,
        )
        .then((res) => res.rows);
    } else {
      teamRowsPromise = this.db
        .select()
        .from(teamFoods)
        .where(
          and(
            eq(teamFoods.userId, userID),
            ...(stateFilter ? [eq(teamFoods.state, stateFilter)] : []),
          ),
        )
        .orderBy(desc(teamFoods.updatedAt), asc(teamFoods.name))
        .limit(TEAM_FOODS_SEARCH_LIMIT);
    }

    const [teamRows, yieldFactors] = await Promise.all([teamRowsPromise, this.listYieldFactors()]);

    let canonicalRows;
    if (query) {
      const escapedLike = `%${escapeLikePattern(query)}%`;
      const params = [query, escapedLike];
      let whereClause = hasLikeMeta
        ? `(name ILIKE $2 ESCAPE '\\' OR aliases::text ILIKE $2 ESCAPE '\\')`
        : `(name % $1 OR name ILIKE $2 ESCAPE '\\' OR aliases::text ILIKE $2 ESCAPE '\\')`;
      if (stateFilter) {
        params.push(stateFilter);
        whereClause += ` AND state = $${params.length}`;
      }
      const res = await this.pool.query(
        `SELECT *, similarity(name, $1) AS sim
         FROM canonical_foods
         WHERE ${whereClause}
         ORDER BY tier ASC, sim DESC, name ASC
         LIMIT 60`,
        params,
      );
      canonicalRows = res.rows;
    } else {
      const conds = stateFilter ? [eq(canonicalFoods.state, stateFilter)] : [];
      canonicalRows = await this.db
        .select()
        .from(canonicalFoods)
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(asc(canonicalFoods.tier), asc(canonicalFoods.name))
        .limit(60);
    }

    const normQuery = normalizeFoodMatchText(query);
    return [
      ...teamRows.map(mapTeamFoodRow),
      ...canonicalRows.map((r) => mapCanonicalFoodRow(r, yieldFactors)),
    ]
      .filter((item) => {
        if (!query) return true;
        if (hasLikeMeta || !normQuery) return matchesLiteralFoodQuery(item, query);
        return true;
      })
      .map((item) => ({ item, score: scoreFoodCandidate(item, normQuery) }))
      .filter(({ score }) => !query || hasLikeMeta || !normQuery || score > 0)
      .sort((a, b) => {
        if (a.item.tier !== b.item.tier) return a.item.tier - b.item.tier;
        if (b.score !== a.score) return b.score - a.score;
        return a.item.name.localeCompare(b.item.name, "zh-CN");
      })
      .slice(0, safeLimit)
      .map(({ item }) => item);
  }

  async findFoodByBarcode(userID, barcode) {
    const clean = String(barcode || "").trim();
    if (!clean) return null;
    const rows = await this.db
      .select()
      .from(teamFoods)
      .where(and(eq(teamFoods.barcode, clean), eq(teamFoods.userId, userID)))
      .orderBy(desc(teamFoods.updatedAt))
      .limit(1);
    if (rows.length === 0) return null;
    return mapTeamFoodRow(rows[0]);
  }

  async createTeamFood(userID, payload) {
    const id = payload.id || randomUUID();
    const now = new Date();
    const rows = await this.db
      .insert(teamFoods)
      .values({
        id,
        userId: userID,
        name: payload.name,
        brand: payload.brand || "",
        barcode: payload.barcode || null,
        state: payload.state || "ready_to_eat",
        ediblePct: payload.ediblePct ?? 100,
        porosityClass: payload.porosityClass || "none",
        servingSizeG: payload.servingSizeG ?? 100,
        servingUnit:
          String(payload.servingUnit || "份")
            .trim()
            .slice(0, 10) || "份",
        packageNetG: payload.packageNetG ?? null,
        servingNote: payload.servingNote ? String(payload.servingNote).trim().slice(0, 80) : null,
        kcalPer100g: payload.kcalPer100g,
        proteinPer100g: payload.proteinPer100g,
        carbsPer100g: payload.carbsPer100g,
        fatPer100g: payload.fatPer100g,
        fiberPer100g: payload.fiberPer100g ?? 0,
        sodiumMgPer100g: payload.sodiumMgPer100g ?? 0,
        source: payload.source || "user_custom",
        sharedWithTeam: false,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return mapTeamFoodRow(rows[0]);
  }

  async listTeamFoods(userID) {
    const rows = await this.db
      .select()
      .from(teamFoods)
      .where(eq(teamFoods.userId, userID))
      .orderBy(desc(teamFoods.updatedAt));
    return rows.map(mapTeamFoodRow);
  }

  async getTeamFoodById(userID, foodID) {
    const rows = await this.db
      .select()
      .from(teamFoods)
      .where(and(eq(teamFoods.id, foodID), eq(teamFoods.userId, userID)))
      .limit(1);
    return rows[0] ? mapTeamFoodRow(rows[0]) : null;
  }

  async updateTeamFood(userID, foodID, patch) {
    const updateSet = { updatedAt: new Date() };
    const allowed = [
      "name",
      "brand",
      "barcode",
      "servingSizeG",
      "servingUnit",
      "packageNetG",
      "servingNote",
      "kcalPer100g",
      "proteinPer100g",
      "carbsPer100g",
      "fatPer100g",
    ];
    for (const key of allowed) {
      if (patch[key] !== undefined) updateSet[key] = patch[key];
    }
    const rows = await this.db
      .update(teamFoods)
      .set(updateSet)
      .where(and(eq(teamFoods.id, foodID), eq(teamFoods.userId, userID)))
      .returning();
    return rows[0] ? mapTeamFoodRow(rows[0]) : null;
  }

  async deleteTeamFood(userID, foodID) {
    const rows = await this.db
      .delete(teamFoods)
      .where(and(eq(teamFoods.id, foodID), eq(teamFoods.userId, userID)))
      .returning({ id: teamFoods.id });
    return rows.length > 0;
  }

  async listYieldFactors() {
    const rows = await this.db.select().from(cookingYieldFactors);
    return rows.map((row) => ({
      id: row.id,
      category: row.category,
      label: row.label,
      fromState: row.fromState,
      toState: row.toState,
      yieldFactor: Number(row.yieldFactor),
      source: row.source,
    }));
  }

  async findBestFoodMatch(userID, { foodId = null, name, state }) {
    if (foodId && UUID_RE.test(String(foodId))) {
      const teamHit = await this.getTeamFoodById(userID, String(foodId));
      if (teamHit) {
        return { matchedFood: teamHit, rawFoodFallback: null, yieldFactor: null };
      }
      const res = await this.pool.query(`SELECT * FROM canonical_foods WHERE id = $1 LIMIT 1`, [
        String(foodId),
      ]);
      if (res.rows[0]) {
        const yieldFactors = await this.listYieldFactors();
        return {
          matchedFood: mapCanonicalFoodRow(res.rows[0], yieldFactors),
          rawFoodFallback: null,
          yieldFactor: null,
        };
      }
    }

    const exactCandidates = (await this.searchFoods(userID, { q: name, state, limit: 15 })).filter(
      (c) => isStrictCanonicalMatch(c, name),
    );
    if (exactCandidates[0]) {
      return { matchedFood: exactCandidates[0], rawFoodFallback: null, yieldFactor: null };
    }
    if (state && state !== "raw" && state !== "dried" && state !== "ready_to_eat") {
      const strippedCore = normalizeStrictFoodCore(name).replace(COOKING_PREFIX_RE, "");
      const mappedQuery = GENERIC_RAW_EQUIVALENTS[strippedCore] || strippedCore || name;
      const rawQueries = [...new Set([name, mappedQuery].filter(Boolean))];
      const rawPool = [];
      for (const q of rawQueries) {
        rawPool.push(...(await this.searchFoods(userID, { q, state: "raw", limit: 10 })));
        rawPool.push(...(await this.searchFoods(userID, { q, state: "dried", limit: 10 })));
      }
      const rawCandidates = rawPool.filter((c) =>
        isStrictCanonicalMatch(c, name, { allowRawCookingStrip: true }),
      );
      const yields = await this.listYieldFactors();
      for (const rawFood of rawCandidates) {
        if (!rawFood?.yieldCategory) continue;
        const yf = yields.find(
          (item) =>
            item.category === rawFood.yieldCategory &&
            item.fromState === rawFood.state &&
            item.toState === state,
        );
        if (yf) {
          return { matchedFood: null, rawFoodFallback: rawFood, yieldFactor: yf.yieldFactor };
        }
      }
    }
    return { matchedFood: null, rawFoodFallback: null, yieldFactor: null };
  }

  // --- Meal Templates ---

  async listTemplates(userID) {
    const rows = await this.db
      .select()
      .from(mealTemplates)
      .where(eq(mealTemplates.userId, userID))
      .orderBy(desc(mealTemplates.useCount), desc(mealTemplates.updatedAt));
    return rows.map(mapTemplateRow);
  }

  async getTemplateById(userID, templateID) {
    const rows = await this.db
      .select()
      .from(mealTemplates)
      .where(and(eq(mealTemplates.userId, userID), eq(mealTemplates.id, templateID)))
      .limit(1);
    return rows[0] ? mapTemplateRow(rows[0]) : null;
  }

  async createTemplate(userID, payload) {
    const id = payload.id || randomUUID();
    const now = new Date();
    const rows = await this.db
      .insert(mealTemplates)
      .values({
        id,
        userId: userID,
        name: payload.name,
        mealSlot: payload.mealSlot || "lunch",
        items: payload.items || [],
        totalKcal: payload.kcal,
        totalProtein: payload.proteinG,
        totalCarbs: payload.carbsG,
        totalFat: payload.fatG,
        useCount: 0,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return mapTemplateRow(rows[0]);
  }

  async markTemplateUsed(userID, templateID) {
    const now = new Date();
    const rows = await this.db
      .update(mealTemplates)
      .set({
        useCount: sql`${mealTemplates.useCount} + 1`,
        lastUsedAt: now,
        updatedAt: now,
      })
      .where(and(eq(mealTemplates.userId, userID), eq(mealTemplates.id, templateID)))
      .returning();
    return rows[0] ? mapTemplateRow(rows[0]) : null;
  }

  // --- Weight Logs ---

  async listWeightLogs(userID, { startDate, endDate } = {}) {
    const conds = [eq(weightLogs.userId, userID)];
    if (startDate) conds.push(gte(weightLogs.logDate, startDate));
    if (endDate) conds.push(lte(weightLogs.logDate, endDate));
    const rows = await this.db
      .select()
      .from(weightLogs)
      .where(and(...conds))
      .orderBy(asc(weightLogs.logDate));
    return rows.map((r) => ({
      id: r.id,
      logDate: r.logDate,
      weightKg: Number(r.weightKg),
      bodyFatPct: r.bodyFatPct != null ? Number(r.bodyFatPct) : null,
      source: r.source,
      note: r.note || "",
      measuredAt: toIsoString(r.measuredAt),
      createdAt: toIsoString(r.createdAt),
    }));
  }

  async upsertWeightLog(
    userID,
    { logDate, weightKg, bodyFatPct = null, source = "manual", note = "", measuredAt },
  ) {
    const id = randomUUID();
    const measured = parseSafeDate(measuredAt, new Date(), "measuredAt");
    const rows = await this.db
      .insert(weightLogs)
      .values({
        id,
        userId: userID,
        logDate,
        weightKg,
        bodyFatPct,
        source,
        note,
        measuredAt: measured,
      })
      .onConflictDoUpdate({
        target: [weightLogs.userId, weightLogs.logDate],
        set: { weightKg, bodyFatPct, source, note, measuredAt: measured },
      })
      .returning();

    const latest = await this.db
      .select({ logDate: weightLogs.logDate })
      .from(weightLogs)
      .where(eq(weightLogs.userId, userID))
      .orderBy(desc(weightLogs.logDate))
      .limit(1);
    if (!latest[0] || latest[0].logDate <= logDate) {
      await this.updateProfile(userID, {
        weightKg,
        ...(bodyFatPct != null ? { bodyFatPct } : {}),
      });
    }

    return {
      id: rows[0].id,
      logDate: rows[0].logDate,
      weightKg: Number(rows[0].weightKg),
      bodyFatPct: rows[0].bodyFatPct != null ? Number(rows[0].bodyFatPct) : null,
      source: rows[0].source,
      note: rows[0].note || "",
      measuredAt: toIsoString(rows[0].measuredAt),
      createdAt: toIsoString(rows[0].createdAt),
    };
  }

  // --- Remediation Plans ---

  async getActiveRemediationPlan(userID, date) {
    const rows = await this.db
      .select()
      .from(remediationPlans)
      .where(and(eq(remediationPlans.userId, userID), eq(remediationPlans.status, "active")))
      .orderBy(desc(remediationPlans.createdAt))
      .limit(1);
    return mapActiveRemediation(rows[0], date);
  }

  async listRemediationPlans(userID) {
    const rows = await this.db
      .select()
      .from(remediationPlans)
      .where(eq(remediationPlans.userId, userID))
      .orderBy(desc(remediationPlans.createdAt));
    return rows.map((plan) => ({
      ...plan,
      createdAt: toIsoString(plan.createdAt),
      updatedAt: toIsoString(plan.updatedAt),
    }));
  }

  async applyRemediationPlan(userID, payload) {
    const id = randomUUID();
    const now = new Date();
    const rows = await this.db.transaction(async (tx) => {
      await tx
        .update(remediationPlans)
        .set({ status: "superseded", updatedAt: now })
        .where(and(eq(remediationPlans.userId, userID), eq(remediationPlans.status, "active")));
      return tx
        .insert(remediationPlans)
        .values({
          id,
          userId: userID,
          triggerDate: payload.triggerDate,
          excessKcal: payload.excessKcal,
          optionCode: payload.optionCode,
          status: "active",
          dailyAdjustments: payload.dailyAdjustments || [],
          writtenOffKcal: payload.writtenOffKcal ?? 0,
          safetyFloors: payload.safetyFloors || {},
          summary: payload.summary || "",
          createdAt: now,
          updatedAt: now,
        })
        .returning();
    });
    const plan = rows[0];
    return {
      id: plan.id,
      triggerDate: plan.triggerDate,
      excessKcal: Number(plan.excessKcal),
      optionCode: plan.optionCode,
      optionKey: REMEDIATION_OPTIONS[plan.optionCode] || "gentle_spread",
      status: plan.status,
      dailyAdjustments: Array.isArray(plan.dailyAdjustments) ? plan.dailyAdjustments : [],
      writtenOffKcal: Number(plan.writtenOffKcal),
      safetyFloors: plan.safetyFloors || {},
      summary: plan.summary,
      createdAt: toIsoString(plan.createdAt),
    };
  }

  // --- Push Subscriptions & Reminder Rules ---

  async upsertPushSubscription(
    userID,
    { endpoint, p256dh, auth, userAgent = "", deviceId = null },
  ) {
    const id = randomUUID();
    const saved = await this.db.transaction(async (tx) => {
      const rows = await tx
        .insert(pushSubscriptions)
        .values({ id, userId: userID, deviceId, endpoint, p256dh, auth, userAgent })
        .onConflictDoUpdate({
          target: [pushSubscriptions.userId, pushSubscriptions.endpoint],
          set: { p256dh, auth, userAgent, deviceId },
        })
        .returning();
      const current = rows[0];
      const userRows = await tx
        .select({ id: pushSubscriptions.id, createdAt: pushSubscriptions.createdAt })
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, userID))
        .orderBy(desc(pushSubscriptions.createdAt), desc(pushSubscriptions.id));
      if (userRows.length > MAX_PUSH_SUBSCRIPTIONS_PER_USER) {
        const keepIds = new Set([current.id]);
        for (const row of userRows) {
          if (keepIds.size >= MAX_PUSH_SUBSCRIPTIONS_PER_USER) break;
          keepIds.add(row.id);
        }
        const idsToDelete = userRows.filter((row) => !keepIds.has(row.id)).map((row) => row.id);
        if (idsToDelete.length > 0) {
          await tx
            .delete(pushSubscriptions)
            .where(
              and(eq(pushSubscriptions.userId, userID), inArray(pushSubscriptions.id, idsToDelete)),
            );
        }
      }
      return current;
    });
    return {
      id: saved.id,
      userId: saved.userId,
      deviceId: saved.deviceId ?? null,
      endpoint: saved.endpoint,
      p256dh: saved.p256dh,
      auth: saved.auth,
      userAgent: saved.userAgent,
      createdAt: toIsoString(saved.createdAt),
      lastSentAt: toIsoString(saved.lastSentAt),
    };
  }

  async listPushSubscriptions(userID) {
    const rows = await this.db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userID));
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      deviceId: r.deviceId ?? null,
      endpoint: r.endpoint,
      p256dh: r.p256dh,
      auth: r.auth,
      userAgent: r.userAgent,
      createdAt: toIsoString(r.createdAt),
      lastSentAt: toIsoString(r.lastSentAt),
    }));
  }

  async deletePushSubscriptionById(userID, subscriptionId) {
    const rows = await this.db
      .delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.userId, userID), eq(pushSubscriptions.id, subscriptionId)))
      .returning({ id: pushSubscriptions.id });
    return rows.length > 0;
  }

  async deletePushSubscriptionsForDevice(userID, { deviceID = null, endpoint = null } = {}) {
    const cleanEndpoint = typeof endpoint === "string" ? endpoint.trim() : "";
    const conditions = [];
    if (deviceID) conditions.push(eq(pushSubscriptions.deviceId, deviceID));
    if (cleanEndpoint) conditions.push(eq(pushSubscriptions.endpoint, cleanEndpoint));
    if (conditions.length === 0) return 0;
    const match = conditions.length === 1 ? conditions[0] : or(...conditions);
    const rows = await this.db
      .delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.userId, userID), match))
      .returning({ id: pushSubscriptions.id });
    return rows.length;
  }

  async deleteAllPushSubscriptions(userID) {
    const rows = await this.db
      .delete(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userID))
      .returning({ id: pushSubscriptions.id });
    return rows.length;
  }

  async touchPushSubscriptionSent(userID, subscriptionId) {
    await this.db
      .update(pushSubscriptions)
      .set({ lastSentAt: new Date() })
      .where(and(eq(pushSubscriptions.userId, userID), eq(pushSubscriptions.id, subscriptionId)));
  }

  async getReminderRule(userID) {
    const rows = await this.db
      .select()
      .from(reminderRules)
      .where(eq(reminderRules.userId, userID))
      .limit(1);
    if (!rows[0]) {
      await this.db.insert(reminderRules).values({ userId: userID }).onConflictDoNothing();
      return defaultReminderRule(userID);
    }
    return {
      ...rows[0],
      sentSlotsToday: Array.isArray(rows[0].sentSlotsToday) ? rows[0].sentSlotsToday : [],
      updatedAt: toIsoString(rows[0].updatedAt),
    };
  }

  async updateReminderRule(userID, patch) {
    const existing = await this.getReminderRule(userID);
    const maxPerDay = parseSafeMaxPerDay(patch.maxPerDay, existing.maxPerDay);
    const timezone = parseSafeTimezone(patch.timezone, existing.timezone);
    const next = {
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : existing.enabled,
      maxPerDay,
      lunchTime: patch.lunchTime ?? existing.lunchTime,
      dinnerTime: patch.dinnerTime ?? existing.dinnerTime,
      quietStart: patch.quietStart ?? existing.quietStart,
      quietEnd: patch.quietEnd ?? existing.quietEnd,
      skipIfLogged:
        patch.skipIfLogged !== undefined ? Boolean(patch.skipIfLogged) : existing.skipIfLogged,
      timezone,
      updatedAt: new Date(),
    };
    const rows = await this.db
      .insert(reminderRules)
      .values({ userId: userID, ...next })
      .onConflictDoUpdate({ target: reminderRules.userId, set: next })
      .returning();
    return {
      ...rows[0],
      sentSlotsToday: Array.isArray(rows[0].sentSlotsToday) ? rows[0].sentSlotsToday : [],
      updatedAt: toIsoString(rows[0].updatedAt),
    };
  }

  async listEnabledReminderRules() {
    const rows = await this.db.select().from(reminderRules).where(eq(reminderRules.enabled, true));
    return rows.map((r) => ({
      ...r,
      sentSlotsToday: Array.isArray(r.sentSlotsToday) ? r.sentSlotsToday : [],
      updatedAt: toIsoString(r.updatedAt),
    }));
  }

  async recordReminderSent(userID, { date, slot }) {
    const rule = await this.getReminderRule(userID);
    const sameDay = rule.lastSentDate === date;
    const prevSlots = sameDay ? rule.sentSlotsToday : [];
    const nextSlots = prevSlots.includes(slot) ? prevSlots : [...prevSlots, slot];
    const nextCount = (sameDay ? rule.sentCountToday : 0) + 1;
    await this.db
      .update(reminderRules)
      .set({
        lastSentDate: date,
        sentCountToday: nextCount,
        sentSlotsToday: nextSlots,
        updatedAt: new Date(),
      })
      .where(eq(reminderRules.userId, userID));
  }

  // --- AI Conversations, Cache & Daily Usage ---

  async saveConversationTurn(userID, { role, mode = "chat", content, cardPayload = null }) {
    const id = randomUUID();
    const rows = await this.db
      .insert(aiConversations)
      .values({ id, userId: userID, role, mode, content, cardPayload })
      .returning();
    return {
      id: rows[0].id,
      role: rows[0].role,
      mode: rows[0].mode,
      content: rows[0].content,
      cardPayload: rows[0].cardPayload ?? null,
      createdAt: toIsoString(rows[0].createdAt),
    };
  }

  async listRecentConversations(userID, limit = 20) {
    const rows = await this.db
      .select()
      .from(aiConversations)
      .where(eq(aiConversations.userId, userID))
      .orderBy(desc(aiConversations.createdAt))
      .limit(limit);
    return rows.reverse().map((r) => ({
      id: r.id,
      role: r.role,
      mode: r.mode,
      content: r.content,
      cardPayload: r.cardPayload ?? null,
      createdAt: toIsoString(r.createdAt),
    }));
  }

  async clearConversations(userID) {
    const rows = await this.db
      .delete(aiConversations)
      .where(eq(aiConversations.userId, userID))
      .returning({ id: aiConversations.id });
    return rows.length;
  }

  async getAnalysis(userID, kind, inputHash) {
    const rows = await this.db
      .select({ result: foodAnalyses.result })
      .from(foodAnalyses)
      .where(
        and(
          eq(foodAnalyses.userId, userID),
          eq(foodAnalyses.kind, kind),
          eq(foodAnalyses.inputHash, inputHash),
        ),
      )
      .limit(1);
    return rows[0]?.result || null;
  }

  async saveAnalysis(userID, kind, inputHash, result) {
    await this.db
      .insert(foodAnalyses)
      .values({ userId: userID, kind, inputHash, result })
      .onConflictDoUpdate({
        target: [foodAnalyses.userId, foodAnalyses.kind, foodAnalyses.inputHash],
        set: { result, createdAt: new Date() },
      });
  }

  async clearAiCache(userID) {
    const rows = await this.db
      .delete(foodAnalyses)
      .where(eq(foodAnalyses.userId, userID))
      .returning({ id: foodAnalyses.id });
    return rows.length;
  }

  async consumeAIQuota(userID, dailyLimit, _timezone = "UTC") {
    const usageDate = getUtcQuotaDate();
    const result = await this.pool.query(
      `INSERT INTO ai_user_daily_usage (user_id, usage_date, request_count)
       VALUES ($1, $2, 1)
       ON CONFLICT (user_id, usage_date) DO UPDATE
       SET request_count = ai_user_daily_usage.request_count + 1, updated_at = now()
       WHERE ai_user_daily_usage.request_count < $3
       RETURNING request_count`,
      [userID, usageDate, dailyLimit],
    );
    const count = result.rows[0]?.request_count;
    if (!count) {
      return { allowed: false, dailyLimit, usedToday: dailyLimit, remaining: 0 };
    }
    const usedToday = Number(count);
    return { allowed: true, dailyLimit, usedToday, remaining: Math.max(0, dailyLimit - usedToday) };
  }

  async peekAIQuota(userID, dailyLimit, _timezone = "UTC") {
    const usageDate = getUtcQuotaDate();
    const rows = await this.db
      .select({ requestCount: aiUserDailyUsage.requestCount })
      .from(aiUserDailyUsage)
      .where(and(eq(aiUserDailyUsage.userId, userID), eq(aiUserDailyUsage.usageDate, usageDate)))
      .limit(1);
    const usedToday = Number(rows[0]?.requestCount || 0);
    return { dailyLimit, usedToday, remaining: Math.max(0, dailyLimit - usedToday) };
  }

  async consumeAmapQuota(userID, dailyLimit, _timezone = "UTC") {
    const usageDate = getUtcQuotaDate();
    const result = await this.pool.query(
      `INSERT INTO amap_user_daily_usage (user_id, usage_date, request_count)
       VALUES ($1, $2, 1)
       ON CONFLICT (user_id, usage_date) DO UPDATE
       SET request_count = amap_user_daily_usage.request_count + 1, updated_at = now()
       WHERE amap_user_daily_usage.request_count < $3
       RETURNING request_count`,
      [userID, usageDate, dailyLimit],
    );
    const count = result.rows[0]?.request_count;
    if (!count) {
      return { allowed: false, dailyLimit, usedToday: dailyLimit, remaining: 0 };
    }
    const usedToday = Number(count);
    return { allowed: true, dailyLimit, usedToday, remaining: Math.max(0, dailyLimit - usedToday) };
  }

  async peekAmapQuota(userID, dailyLimit, _timezone = "UTC") {
    const usageDate = getUtcQuotaDate();
    const rows = await this.db
      .select({ requestCount: amapUserDailyUsage.requestCount })
      .from(amapUserDailyUsage)
      .where(
        and(eq(amapUserDailyUsage.userId, userID), eq(amapUserDailyUsage.usageDate, usageDate)),
      )
      .limit(1);
    const usedToday = Number(rows[0]?.requestCount || 0);
    return { dailyLimit, usedToday, remaining: Math.max(0, dailyLimit - usedToday) };
  }

  // --- Phase 2: Weekly Schedules, Meal Plans, Saved Places, AMap Cache, Insight Dismissals ---

  async listWeeklySchedules(userID, startDate, endDate) {
    const conds = [eq(weeklySchedules.userId, userID)];
    if (startDate) conds.push(gte(weeklySchedules.planDate, startDate));
    if (endDate) conds.push(lte(weeklySchedules.planDate, endDate));
    const rows = await this.db
      .select()
      .from(weeklySchedules)
      .where(and(...conds))
      .orderBy(asc(weeklySchedules.planDate));
    return rows.map(mapWeeklyScheduleRow);
  }

  async getWeeklySchedule(userID, planDate) {
    const rows = await this.db
      .select()
      .from(weeklySchedules)
      .where(and(eq(weeklySchedules.userId, userID), eq(weeklySchedules.planDate, planDate)))
      .limit(1);
    return rows[0] ? mapWeeklyScheduleRow(rows[0]) : null;
  }

  async upsertWeeklySchedule(userID, { planDate, dayType, eventType, bufferKcal, note }) {
    const existing = await this.getWeeklySchedule(userID, planDate);
    const id = existing?.id || randomUUID();
    const now = new Date();
    const next = {
      dayType: dayType ?? existing?.dayType ?? "rest",
      eventType: eventType ?? existing?.eventType ?? "normal",
      bufferKcal:
        bufferKcal !== undefined
          ? Math.max(0, Math.round(Number(bufferKcal) || 0))
          : (existing?.bufferKcal ?? 0),
      note:
        note !== undefined
          ? String(note ?? "")
              .trim()
              .slice(0, 200)
          : (existing?.note ?? ""),
      updatedAt: now,
    };
    const rows = await this.db
      .insert(weeklySchedules)
      .values({ id, userId: userID, planDate, ...next })
      .onConflictDoUpdate({
        target: [weeklySchedules.userId, weeklySchedules.planDate],
        set: next,
      })
      .returning();
    return mapWeeklyScheduleRow(rows[0]);
  }

  async createMealPlan(
    userID,
    { weekStartDate, title, summary = null, preferences = {}, days = [], groceryList = [] },
  ) {
    const id = randomUUID();
    const now = new Date();
    const saved = await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`meal_plans:${userID}`}))`);
      const countRows = await tx
        .select({ count: sql`count(*)::int` })
        .from(mealPlans)
        .where(eq(mealPlans.userId, userID));
      const existingCount = Number(countRows[0]?.count ?? 0);
      if (existingCount >= MAX_MEAL_PLANS_PER_USER) {
        throw createMealPlanLimitError(MAX_MEAL_PLANS_PER_USER);
      }
      const rows = await tx
        .insert(mealPlans)
        .values({
          id,
          userId: userID,
          weekStartDate,
          title,
          summary,
          preferencesJson: preferences,
          daysJson: days,
          groceryListJson: groceryList,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      return rows[0];
    });
    return mapMealPlanRow(saved);
  }

  async listMealPlans(
    userID,
    { weekStartDate, weekStartDates, limit = DEFAULT_MEAL_PLANS_LIMIT } = {},
  ) {
    const conds = [eq(mealPlans.userId, userID)];
    if (weekStartDate) conds.push(eq(mealPlans.weekStartDate, weekStartDate));
    if (Array.isArray(weekStartDates)) {
      if (weekStartDates.length === 0) return [];
      conds.push(inArray(mealPlans.weekStartDate, weekStartDates));
    }
    const safeLimit = Math.min(
      Math.max(Math.trunc(Number(limit) || DEFAULT_MEAL_PLANS_LIMIT), 1),
      MAX_MEAL_PLANS_PER_USER,
    );
    const rows = await this.db
      .select()
      .from(mealPlans)
      .where(and(...conds))
      .orderBy(desc(mealPlans.updatedAt))
      .limit(safeLimit);
    return rows.map(mapMealPlanRow);
  }

  async getMealPlanById(userID, planID) {
    const rows = await this.db
      .select()
      .from(mealPlans)
      .where(and(eq(mealPlans.userId, userID), eq(mealPlans.id, planID)))
      .limit(1);
    return rows[0] ? mapMealPlanRow(rows[0]) : null;
  }

  async updateMealPlanGrocery(userID, planID, groceryList) {
    const now = new Date();
    const rows = await this.db
      .update(mealPlans)
      .set({ groceryListJson: groceryList, updatedAt: now })
      .where(and(eq(mealPlans.userId, userID), eq(mealPlans.id, planID)))
      .returning();
    return rows[0] ? mapMealPlanRow(rows[0]) : null;
  }

  async listSavedPlaces(userID) {
    const places = await this.db
      .select()
      .from(savedPlaces)
      .where(eq(savedPlaces.userId, userID))
      .orderBy(desc(savedPlaces.visitCount), desc(savedPlaces.updatedAt));
    if (places.length === 0) return [];
    const placeIds = places.map((p) => p.id);
    const dishes = await this.db
      .select()
      .from(placeDishes)
      .where(and(eq(placeDishes.userId, userID), inArray(placeDishes.placeId, placeIds)))
      .orderBy(desc(placeDishes.createdAt));
    const byPlace = new Map();
    for (const d of dishes) {
      if (!byPlace.has(d.placeId)) byPlace.set(d.placeId, []);
      byPlace.get(d.placeId).push(d);
    }
    return places.map((p) => mapSavedPlaceRow(p, byPlace.get(p.id) || []));
  }

  async getSavedPlaceByPoiId(userID, poiId) {
    const rows = await this.db
      .select()
      .from(savedPlaces)
      .where(and(eq(savedPlaces.userId, userID), eq(savedPlaces.poiId, poiId)))
      .limit(1);
    if (!rows[0]) return null;
    const dishes = await this.db
      .select()
      .from(placeDishes)
      .where(and(eq(placeDishes.userId, userID), eq(placeDishes.placeId, rows[0].id)))
      .orderBy(desc(placeDishes.createdAt));
    return mapSavedPlaceRow(rows[0], dishes);
  }

  async upsertSavedPlace(userID, payload) {
    const existing = await this.getSavedPlaceByPoiId(userID, payload.poiId);
    const id = existing?.id || randomUUID();
    const now = new Date();
    const next = {
      name: payload.name ?? existing?.name ?? "",
      category: payload.category ?? existing?.category ?? "",
      address: payload.address ?? existing?.address ?? "",
      lat: Number(payload.lat ?? existing?.lat ?? 0),
      lng: Number(payload.lng ?? existing?.lng ?? 0),
      avgCostCny:
        payload.avgCostCny !== undefined ? payload.avgCostCny : (existing?.avgCostCny ?? null),
      businessHours:
        payload.businessHours !== undefined
          ? String(payload.businessHours || "")
          : existing?.businessHours || "",
      fitnessScore:
        payload.fitnessScore !== undefined
          ? Number(payload.fitnessScore)
          : (existing?.fitnessScore ?? 75),
      oilRating:
        payload.oilRating !== undefined ? payload.oilRating : (existing?.oilRating ?? "normal"),
      visitCount:
        payload.visitCount !== undefined ? Number(payload.visitCount) : (existing?.visitCount ?? 1),
      note: payload.note !== undefined ? String(payload.note || "") : existing?.note || "",
      lastVisitedAt: payload.lastVisitedAt
        ? new Date(payload.lastVisitedAt)
        : existing?.lastVisitedAt
          ? new Date(existing.lastVisitedAt)
          : now,
      updatedAt: now,
    };
    await this.db
      .insert(savedPlaces)
      .values({ id, userId: userID, poiId: payload.poiId, ...next, createdAt: now })
      .onConflictDoUpdate({
        target: [savedPlaces.userId, savedPlaces.poiId],
        set: next,
      });
    return this.getSavedPlaceByPoiId(userID, payload.poiId);
  }

  async deleteSavedPlace(userID, poiId) {
    const rows = await this.db
      .delete(savedPlaces)
      .where(and(eq(savedPlaces.userId, userID), eq(savedPlaces.poiId, poiId)))
      .returning({ id: savedPlaces.id });
    return rows.length > 0;
  }

  async incrementSavedPlaceVisit(userID, poiId) {
    const now = new Date();
    const rows = await this.db
      .update(savedPlaces)
      .set({
        visitCount: sql`${savedPlaces.visitCount} + 1`,
        lastVisitedAt: now,
        updatedAt: now,
      })
      .where(and(eq(savedPlaces.userId, userID), eq(savedPlaces.poiId, poiId)))
      .returning({ id: savedPlaces.id });
    if (rows.length === 0) return null;
    return this.getSavedPlaceByPoiId(userID, poiId);
  }

  async addPlaceDish(userID, poiId, dishPayload) {
    const place = await this.getSavedPlaceByPoiId(userID, poiId);
    if (!place) return null;
    const id = randomUUID();
    const now = new Date();
    const rows = await this.db
      .insert(placeDishes)
      .values({
        id,
        userId: userID,
        placeId: place.id,
        poiId,
        name: dishPayload.name,
        grams: dishPayload.grams ?? 100,
        kcal: dishPayload.kcal,
        proteinG: dishPayload.proteinG,
        carbsG: dishPayload.carbsG,
        fatG: dishPayload.fatG,
        oilNote: dishPayload.oilNote || "",
        source: dishPayload.source || "user_logged",
        createdAt: now,
      })
      .returning();
    await this.db
      .update(savedPlaces)
      .set({ lastVisitedAt: now, updatedAt: now })
      .where(and(eq(savedPlaces.userId, userID), eq(savedPlaces.id, place.id)));
    return mapPlaceDishRow(rows[0]);
  }

  async getPlaceDishById(userID, poiId, dishId) {
    const rows = await this.db
      .select()
      .from(placeDishes)
      .where(
        and(
          eq(placeDishes.userId, userID),
          eq(placeDishes.poiId, poiId),
          eq(placeDishes.id, dishId),
        ),
      )
      .limit(1);
    return rows[0] ? mapPlaceDishRow(rows[0]) : null;
  }

  async deletePlaceDish(userID, poiId, dishId) {
    const rows = await this.db
      .delete(placeDishes)
      .where(
        and(
          eq(placeDishes.userId, userID),
          eq(placeDishes.poiId, poiId),
          eq(placeDishes.id, dishId),
        ),
      )
      .returning({ id: placeDishes.id });
    return rows.length > 0;
  }

  async pruneAmapPoiCache(now = new Date(), maxEntries = this.amapCacheMaxEntries) {
    const safeMax =
      Number.isInteger(maxEntries) && maxEntries >= 1 ? maxEntries : this.amapCacheMaxEntries;
    await this.pool.query(`DELETE FROM amap_poi_cache WHERE expires_at <= $1`, [now]);
    await this.pool.query(
      `DELETE FROM amap_poi_cache
       WHERE cache_key IN (
         SELECT cache_key
         FROM amap_poi_cache
         ORDER BY expires_at DESC, fetched_at DESC
         OFFSET $1
       )`,
      [safeMax],
    );
  }

  async getAmapPoiCache(cacheKey, now = new Date()) {
    const rows = await this.db
      .select()
      .from(amapPoiCache)
      .where(eq(amapPoiCache.cacheKey, cacheKey))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    if (new Date(row.expiresAt).getTime() <= now.getTime()) {
      await this.pool.query(
        `DELETE FROM amap_poi_cache WHERE cache_key = $1 AND expires_at <= $2`,
        [cacheKey, now],
      );
      return null;
    }
    return {
      cacheKey: row.cacheKey,
      latGcj: Number(row.latGcj),
      lngGcj: Number(row.lngGcj),
      pois: Array.isArray(row.poisJson) ? row.poisJson : [],
      fetchedAt: toIsoString(row.fetchedAt),
      expiresAt: toIsoString(row.expiresAt),
    };
  }

  async saveAmapPoiCache(
    cacheKey,
    {
      latGcj,
      lngGcj,
      pois = [],
      ttlHours = 24,
      maxEntries = this.amapCacheMaxEntries,
      now = new Date(),
    },
  ) {
    const expiresAt = new Date(now.getTime() + ttlHours * 3_600_000);
    await this.db
      .insert(amapPoiCache)
      .values({
        cacheKey,
        latGcj,
        lngGcj,
        poisJson: pois,
        fetchedAt: now,
        expiresAt,
      })
      .onConflictDoUpdate({
        target: amapPoiCache.cacheKey,
        set: { latGcj, lngGcj, poisJson: pois, fetchedAt: now, expiresAt },
      });
    await this.pruneAmapPoiCache(now, maxEntries);
  }

  async isInsightDismissed(userID, weekKey) {
    const rows = await this.db
      .select({ weekKey: insightDismissals.weekKey })
      .from(insightDismissals)
      .where(and(eq(insightDismissals.userId, userID), eq(insightDismissals.weekKey, weekKey)))
      .limit(1);
    return rows.length > 0;
  }

  async dismissInsight(userID, weekKey) {
    const now = new Date();
    const rows = await this.db
      .insert(insightDismissals)
      .values({ userId: userID, weekKey, dismissedAt: now })
      .onConflictDoUpdate({
        target: [insightDismissals.userId, insightDismissals.weekKey],
        set: { dismissedAt: now },
      })
      .returning();
    return { weekKey: rows[0].weekKey, dismissedAt: toIsoString(rows[0].dismissedAt) };
  }

  async exportUserData(userID) {
    const [
      user,
      profile,
      memory,
      weightLogList,
      meals,
      templates,
      teamFoodList,
      remediations,
      reminders,
      dayStatusRows,
      weeklyScheduleRows,
      mealPlanRows,
      savedPlaceRows,
    ] = await Promise.all([
      this.findUserById(userID),
      this.getProfile(userID),
      this.getMemory(userID),
      this.listWeightLogs(userID),
      this.listMealsInRange(userID, "1970-01-01", "2999-12-31"),
      this.listTemplates(userID),
      this.listTeamFoods(userID),
      this.listRemediationPlans(userID),
      this.getReminderRule(userID),
      this.getDayStatusesInRange(userID, "1970-01-01", "2999-12-31"),
      this.listWeeklySchedules(userID),
      this.listMealPlans(userID),
      this.listSavedPlaces(userID),
    ]);
    return {
      version: "2.0.0",
      exportedAt: new Date().toISOString(),
      user: user ? { id: user.id, username: user.username, displayName: user.displayName } : null,
      profile,
      memory,
      weightLogs: weightLogList,
      dayStatuses: dayStatusRows,
      meals,
      templates,
      teamFoods: teamFoodList,
      remediationPlans: remediations,
      reminders,
      weeklySchedules: weeklyScheduleRows,
      mealPlans: mealPlanRows,
      savedPlaces: savedPlaceRows,
    };
  }

  // --- Login Lockouts ---

  async getLoginLockout(username, { now = new Date() } = {}) {
    const cleanUsername = normalizeLockoutUsername(username);
    if (!cleanUsername) return null;
    const nowDate = now instanceof Date ? now : new Date(now);
    const rows = await this.db
      .select()
      .from(loginLockouts)
      .where(and(eq(loginLockouts.username, cleanUsername), gt(loginLockouts.expiresAt, nowDate)))
      .limit(1);
    return rows[0] ? mapLoginLockoutRow(rows[0]) : null;
  }

  async recordLoginFailure(
    username,
    {
      now = new Date(),
      threshold = DEFAULT_LOGIN_LOCKOUT_THRESHOLD,
      baseCooldownMs = DEFAULT_LOGIN_LOCKOUT_BASE_MS,
      maxCooldownMs = DEFAULT_LOGIN_LOCKOUT_MAX_MS,
      windowMs = DEFAULT_LOGIN_LOCKOUT_WINDOW_MS,
    } = {},
  ) {
    const cleanUsername = normalizeLockoutUsername(username);
    if (!cleanUsername) return null;
    const nowDate = now instanceof Date ? now : new Date(now);
    const safeThreshold = Math.max(
      1,
      Math.floor(Number(threshold) || DEFAULT_LOGIN_LOCKOUT_THRESHOLD),
    );
    const safeBaseMs = Math.max(
      1_000,
      Math.floor(Number(baseCooldownMs) || DEFAULT_LOGIN_LOCKOUT_BASE_MS),
    );
    const safeMaxMs = Math.max(
      safeBaseMs,
      Math.floor(Number(maxCooldownMs) || DEFAULT_LOGIN_LOCKOUT_MAX_MS),
    );
    const safeWindowMs = Math.max(
      1_000,
      Math.floor(Number(windowMs) || DEFAULT_LOGIN_LOCKOUT_WINDOW_MS),
    );

    const res = await this.pool.query(
      `
        INSERT INTO login_lockouts (
          username, failed_attempts, lockout_count, locked_until, last_failed_at, expires_at
        )
        VALUES (
          $1,
          1,
          CASE WHEN 1 >= $2 THEN 1 ELSE 0 END,
          CASE WHEN 1 >= $2 THEN $3::timestamptz + ($4::double precision * interval '1 millisecond') ELSE NULL END,
          $3::timestamptz,
          CASE
            WHEN 1 >= $2 THEN $3::timestamptz + (($4::double precision + $6::double precision) * interval '1 millisecond')
            ELSE $3::timestamptz + ($6::double precision * interval '1 millisecond')
          END
        )
        ON CONFLICT (username) DO UPDATE SET
          failed_attempts = CASE
            WHEN login_lockouts.expires_at <= $3::timestamptz THEN 1
            WHEN login_lockouts.locked_until IS NOT NULL AND login_lockouts.locked_until > $3::timestamptz
              THEN login_lockouts.failed_attempts
            ELSE login_lockouts.failed_attempts + 1
          END,
          lockout_count = CASE
            WHEN login_lockouts.expires_at <= $3::timestamptz THEN
              CASE WHEN 1 >= $2 THEN 1 ELSE 0 END
            WHEN login_lockouts.locked_until IS NOT NULL AND login_lockouts.locked_until > $3::timestamptz
              THEN login_lockouts.lockout_count
            WHEN login_lockouts.failed_attempts + 1 >= $2 THEN
              login_lockouts.lockout_count + 1
            ELSE login_lockouts.lockout_count
          END,
          locked_until = CASE
            WHEN login_lockouts.expires_at <= $3::timestamptz THEN
              CASE WHEN 1 >= $2 THEN $3::timestamptz + ($4::double precision * interval '1 millisecond') ELSE NULL END
            WHEN login_lockouts.locked_until IS NOT NULL AND login_lockouts.locked_until > $3::timestamptz
              THEN login_lockouts.locked_until
            WHEN login_lockouts.failed_attempts + 1 >= $2 THEN
              $3::timestamptz + (
                LEAST(
                  $5::double precision,
                  $4::double precision * POWER(2, LEAST(login_lockouts.lockout_count, 10))
                ) * interval '1 millisecond'
              )
            ELSE NULL
          END,
          last_failed_at = CASE
            WHEN login_lockouts.locked_until IS NOT NULL AND login_lockouts.locked_until > $3::timestamptz
              THEN login_lockouts.last_failed_at
            ELSE $3::timestamptz
          END,
          expires_at = CASE
            WHEN login_lockouts.expires_at <= $3::timestamptz THEN
              CASE
                WHEN 1 >= $2 THEN $3::timestamptz + (($4::double precision + $6::double precision) * interval '1 millisecond')
                ELSE $3::timestamptz + ($6::double precision * interval '1 millisecond')
              END
            WHEN login_lockouts.locked_until IS NOT NULL AND login_lockouts.locked_until > $3::timestamptz
              THEN login_lockouts.expires_at
            WHEN login_lockouts.failed_attempts + 1 >= $2 THEN
              $3::timestamptz + (
                (
                  LEAST(
                    $5::double precision,
                    $4::double precision * POWER(2, LEAST(login_lockouts.lockout_count, 10))
                  ) + $6::double precision
                ) * interval '1 millisecond'
              )
            ELSE $3::timestamptz + ($6::double precision * interval '1 millisecond')
          END
        RETURNING username, failed_attempts, lockout_count, locked_until, last_failed_at, expires_at
      `,
      [cleanUsername, safeThreshold, nowDate.toISOString(), safeBaseMs, safeMaxMs, safeWindowMs],
    );
    return mapLoginLockoutRow(res.rows[0]);
  }

  async clearLoginLockout(username) {
    const cleanUsername = normalizeLockoutUsername(username);
    if (!cleanUsername) return false;
    const deleted = await this.db
      .delete(loginLockouts)
      .where(eq(loginLockouts.username, cleanUsername))
      .returning({ username: loginLockouts.username });
    return deleted.length > 0;
  }

  async pruneExpiredLoginLockouts({ now = new Date() } = {}) {
    const nowDate = now instanceof Date ? now : new Date(now);
    const deleted = await this.db
      .delete(loginLockouts)
      .where(lte(loginLockouts.expiresAt, nowDate))
      .returning({ username: loginLockouts.username });
    return deleted.length;
  }
}

// ---------------------------------------------------------------------------
// MemoryRepository (Zero-Postgres in-memory repository for fast unit/route tests)
// ---------------------------------------------------------------------------

export class MemoryRepository {
  constructor({
    tokenTtlMs = DEFAULT_TOKEN_TTL_MS,
    tokenIdleTtlMs = DEFAULT_TOKEN_IDLE_TTL_MS,
    maxActiveDevicesPerUser = DEFAULT_MAX_ACTIVE_DEVICES_PER_USER,
    amapCacheMaxEntries = DEFAULT_AMAP_CACHE_MAX_ENTRIES,
  } = {}) {
    this.tokenTtlMs =
      Number.isFinite(tokenTtlMs) && tokenTtlMs > 0 ? tokenTtlMs : DEFAULT_TOKEN_TTL_MS;
    this.tokenIdleTtlMs =
      Number.isFinite(tokenIdleTtlMs) && tokenIdleTtlMs > 0
        ? tokenIdleTtlMs
        : DEFAULT_TOKEN_IDLE_TTL_MS;
    this.maxActiveDevicesPerUser =
      Number.isInteger(maxActiveDevicesPerUser) && maxActiveDevicesPerUser >= 1
        ? maxActiveDevicesPerUser
        : DEFAULT_MAX_ACTIVE_DEVICES_PER_USER;
    this.amapCacheMaxEntries =
      Number.isInteger(amapCacheMaxEntries) && amapCacheMaxEntries >= 1
        ? amapCacheMaxEntries
        : DEFAULT_AMAP_CACHE_MAX_ENTRIES;
    this.users = new Map();
    this.usersByUsername = new Map();
    this.devices = new Map();
    this.profiles = new Map();
    this.memories = new Map();
    this.dayStatuses = new Map();
    this.meals = new Map();
    this.canonicalFoods = SEED_CANONICAL_FOODS.map((f) => ({ ...f, aliases: [...f.aliases] }));
    this.yieldFactors = SEED_YIELD_FACTORS.map((y) => ({ ...y }));
    this.teamFoods = new Map();
    this.templates = new Map();
    this.weightLogs = new Map();
    this.remediationPlans = new Map();
    this.pushSubscriptions = new Map();
    this.reminderRules = new Map();
    this.conversations = new Map();
    this.analyses = new Map();
    this.usage = new Map();
    this.amapUsage = new Map();
    // Phase 2 in-memory stores
    this.weeklySchedules = new Map();
    this.mealPlans = new Map();
    this.savedPlaces = new Map();
    this.placeDishes = new Map();
    this.amapPoiCache = new Map();
    this.insightDismissals = new Map();
    this.loginLockouts = new Map();
  }

  async initialize() {}
  async close() {}

  async createUser({
    id = randomUUID(),
    username,
    displayName,
    passwordHash,
    timezone = "Asia/Shanghai",
  }) {
    const cleanUsername = String(username).trim().toLowerCase();
    if (this.usersByUsername.has(cleanUsername)) {
      const error = new Error("用户名已存在");
      error.code = "23505";
      throw error;
    }
    const cleanName = String(displayName || cleanUsername)
      .trim()
      .slice(0, 80);
    const now = new Date().toISOString();
    const user = {
      id,
      username: cleanUsername,
      displayName: cleanName,
      passwordHash,
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(id, user);
    this.usersByUsername.set(cleanUsername, id);
    this.profiles.set(id, defaultProfile(id, timezone, cleanName));
    this.memories.set(id, { summaryText: "", updatedAt: now });
    this.reminderRules.set(id, defaultReminderRule(id, timezone));
    return { id, username: cleanUsername, displayName: cleanName };
  }

  async findUserByUsername(username) {
    const id = this.usersByUsername.get(
      String(username || "")
        .trim()
        .toLowerCase(),
    );
    return id ? { ...this.users.get(id) } : null;
  }

  async findUserById(userID) {
    const user = this.users.get(userID);
    return user ? { ...user } : null;
  }

  async createDevice({
    id = randomUUID(),
    userID,
    deviceName,
    token,
    expiresAt,
    maxActiveDevices,
    idleTtlMs,
    now,
  }) {
    const nowDate = now ? parseSafeDate(now, new Date(), "now") : new Date();
    const nowIso = nowDate.toISOString();
    const expiresAtDate = expiresAt
      ? parseSafeDate(expiresAt, new Date(nowDate.getTime() + this.tokenTtlMs), "expiresAt")
      : new Date(nowDate.getTime() + this.tokenTtlMs);
    const expiresAtIso = expiresAtDate.toISOString();
    const effectiveIdleMs =
      Number.isFinite(idleTtlMs) && idleTtlMs > 0 ? idleTtlMs : this.tokenIdleTtlMs;
    const idleCutoffMs = nowDate.getTime() - effectiveIdleMs;
    const cap =
      Number.isInteger(maxActiveDevices) && maxActiveDevices >= 1
        ? maxActiveDevices
        : this.maxActiveDevicesPerUser;

    this.devices.set(hashToken(token), {
      userID,
      deviceID: id,
      deviceName,
      createdAt: nowIso,
      lastUsedAt: nowIso,
      expiresAt: expiresAtIso,
      revokedAt: null,
    });

    const activeDevices = [...this.devices.values()]
      .map((d, idx) => ({ d, idx }))
      .filter(
        ({ d }) =>
          d.userID === userID &&
          d.revokedAt == null &&
          new Date(d.expiresAt).getTime() > nowDate.getTime() &&
          new Date(d.lastUsedAt).getTime() > idleCutoffMs,
      );

    if (activeDevices.length > cap) {
      const candidates = activeDevices
        .filter(({ d }) => d.deviceID !== id)
        .sort((a, b) => {
          const cmp = String(a.d.createdAt || "").localeCompare(String(b.d.createdAt || ""));
          return cmp !== 0 ? cmp : a.idx - b.idx;
        });
      const excess = activeDevices.length - cap;
      for (let i = 0; i < excess && i < candidates.length; i += 1) {
        candidates[i].d.revokedAt = nowIso;
      }
    }

    return { id, userID, deviceName, expiresAt: expiresAtIso };
  }

  async authenticate(token, { idleTtlMs, now } = {}) {
    const device = this.devices.get(hashToken(token));
    if (!device || device.revokedAt != null) return null;
    const nowDate = now ? parseSafeDate(now, new Date(), "now") : new Date();
    const nowMs = nowDate.getTime();
    const effectiveIdleMs =
      Number.isFinite(idleTtlMs) && idleTtlMs > 0 ? idleTtlMs : this.tokenIdleTtlMs;
    if (device.expiresAt && new Date(device.expiresAt).getTime() <= nowMs) return null;
    if (device.lastUsedAt && new Date(device.lastUsedAt).getTime() <= nowMs - effectiveIdleMs) {
      return null;
    }
    device.lastUsedAt = nowDate.toISOString();
    return {
      userID: device.userID,
      deviceID: device.deviceID,
      deviceName: device.deviceName,
      expiresAt: device.expiresAt ?? null,
    };
  }

  async listDevices(userID, { idleTtlMs, now } = {}) {
    const nowDate = now ? parseSafeDate(now, new Date(), "now") : new Date();
    const nowMs = nowDate.getTime();
    const effectiveIdleMs =
      Number.isFinite(idleTtlMs) && idleTtlMs > 0 ? idleTtlMs : this.tokenIdleTtlMs;
    return [...this.devices.values()]
      .filter(
        (d) =>
          d.userID === userID &&
          d.revokedAt == null &&
          (!d.expiresAt || new Date(d.expiresAt).getTime() > nowMs) &&
          (!d.lastUsedAt || new Date(d.lastUsedAt).getTime() > nowMs - effectiveIdleMs),
      )
      .map((d) => ({
        deviceID: d.deviceID,
        deviceName: d.deviceName,
        createdAt: d.createdAt,
        lastUsedAt: d.lastUsedAt,
        expiresAt: d.expiresAt ?? null,
      }));
  }

  async revokeDevice(userID, deviceID) {
    const device = [...this.devices.values()].find(
      (d) => d.userID === userID && d.deviceID === deviceID && d.revokedAt == null,
    );
    if (!device) return false;
    device.revokedAt = new Date().toISOString();
    return true;
  }

  async revokeAllDevices(userID) {
    const nowIso = new Date().toISOString();
    let count = 0;
    for (const device of this.devices.values()) {
      if (device.userID === userID && device.revokedAt == null) {
        device.revokedAt = nowIso;
        count += 1;
      }
    }
    return count;
  }

  async getProfile(userID) {
    const user = this.users.get(userID);
    if (!this.profiles.has(userID)) {
      this.profiles.set(userID, defaultProfile(userID, "Asia/Shanghai", user?.displayName || ""));
    }
    const profile = this.profiles.get(userID);
    return { ...profile, displayName: user?.displayName || profile.displayName || "" };
  }

  async updateProfile(userID, patch) {
    const existing = await this.getProfile(userID);
    const next = { ...existing, updatedAt: new Date().toISOString() };
    const allowedFields = [
      "sex",
      "age",
      "heightCm",
      "weightKg",
      "bodyFatPct",
      "activityLevel",
      "goal",
      "goalRatePct",
      "bmrFormula",
      "trainingDayCarbSplit",
      "proteinGPerKg",
      "fatGPerKg",
      "currentTdeeKcal",
      "timezone",
      "onboardingCompleted",
    ];
    for (const key of allowedFields) {
      if (patch[key] !== undefined) next[key] = patch[key];
    }
    next.goal = normalizeGoal(next.goal);
    next.bmrFormula = normalizeBmrFormula(next.bmrFormula);
    if (patch.goal !== undefined && next.goal !== existing.goal) {
      next.goalChangedAt = new Date().toISOString();
    }
    if (patch.displayName !== undefined) {
      const user = this.users.get(userID);
      const cleanName = String(patch.displayName).trim().slice(0, 80);
      next.displayName = cleanName;
      if (user) {
        user.displayName = cleanName;
        user.updatedAt = new Date().toISOString();
      }
    }
    this.profiles.set(userID, next);
    return { ...next };
  }

  async getMemory(userID) {
    return { ...(this.memories.get(userID) || { summaryText: "", updatedAt: null }) };
  }

  async updateMemory(userID, summaryText) {
    const entry = { summaryText, updatedAt: new Date().toISOString() };
    this.memories.set(userID, entry);
    return { ...entry };
  }

  async getDayStatus(userID, logDate) {
    const entry = this.dayStatuses.get(`${userID}:${logDate}`);
    if (!entry)
      return { date: logDate, dayType: "rest", dayStatus: "complete", note: "", updatedAt: null };
    return { ...entry };
  }

  async getDayStatusesInRange(userID, startDate, endDate) {
    const results = [];
    for (const [key, value] of this.dayStatuses.entries()) {
      if (key.startsWith(`${userID}:`) && value.date >= startDate && value.date <= endDate) {
        results.push({ ...value });
      }
    }
    return results.sort((a, b) => a.date.localeCompare(b.date));
  }

  async upsertDayStatus(userID, logDate, { dayType, dayStatus, note }) {
    const existing = await this.getDayStatus(userID, logDate);
    const next = {
      date: logDate,
      dayType: dayType ?? existing.dayType,
      dayStatus: dayStatus ?? existing.dayStatus,
      note: note !== undefined ? note : existing.note,
      updatedAt: new Date().toISOString(),
    };
    this.dayStatuses.set(`${userID}:${logDate}`, next);
    return { ...next };
  }

  async listMealsByDate(userID, logDate) {
    return this.listMealsInRange(userID, logDate, logDate);
  }

  async listMealsInRange(userID, startDate, endDate) {
    return [...this.meals.values()]
      .filter((m) => m.userId === userID && m.logDate >= startDate && m.logDate <= endDate)
      .sort((a, b) => a.logDate.localeCompare(b.logDate) || a.loggedAt.localeCompare(b.loggedAt))
      .map((m) => mapMealRow(m, m.items));
  }

  async getMealById(userID, mealID) {
    const meal = this.meals.get(mealID);
    if (!meal || meal.userId !== userID) return null;
    return mapMealRow(meal, meal.items);
  }

  async createMeal(userID, payload) {
    const id = payload.id || randomUUID();
    const nowDate = new Date();
    const now = nowDate.toISOString();
    const loggedAt = parseSafeDate(payload.loggedAt, nowDate, "loggedAt").toISOString();
    const stored = {
      id,
      userId: userID,
      logDate: payload.logDate,
      mealSlot: payload.mealSlot,
      title: payload.title,
      loggedAt,
      source: payload.source,
      confidence: payload.confidence,
      oilTier: payload.oilTier,
      rinsed: Boolean(payload.rinsed),
      totalGrams: payload.totalGrams,
      totalKcal: payload.kcal,
      totalProtein: payload.proteinG,
      totalCarbs: payload.carbsG,
      totalFat: payload.fatG,
      note: payload.note || "",
      photoUrl: payload.photoUrl ?? null,
      createdAt: now,
      updatedAt: now,
      items: (payload.items || []).map((item, idx) => ({
        ...item,
        id: item.id || randomUUID(),
        mealLogId: id,
        sortOrder: idx,
        protein: item.proteinG,
        carbs: item.carbsG,
        fat: item.fatG,
      })),
    };
    this.meals.set(id, stored);
    return mapMealRow(stored, stored.items);
  }

  async updateMeal(userID, mealID, patch) {
    const existing = this.meals.get(mealID);
    if (!existing || existing.userId !== userID) return null;
    const now = new Date().toISOString();
    const nextItems = Array.isArray(patch.items)
      ? patch.items.map((item, idx) => ({
          ...item,
          id: item.id || randomUUID(),
          mealLogId: mealID,
          sortOrder: idx,
          protein: item.proteinG,
          carbs: item.carbsG,
          fat: item.fatG,
        }))
      : existing.items;
    const updated = {
      ...existing,
      logDate: patch.logDate ?? existing.logDate,
      mealSlot: patch.mealSlot ?? existing.mealSlot,
      title: patch.title ?? existing.title,
      source: patch.source ?? existing.source,
      confidence: patch.confidence ?? existing.confidence,
      oilTier: patch.oilTier ?? existing.oilTier,
      rinsed: patch.rinsed !== undefined ? Boolean(patch.rinsed) : existing.rinsed,
      totalGrams: patch.totalGrams ?? existing.totalGrams,
      totalKcal: patch.kcal ?? existing.totalKcal,
      totalProtein: patch.proteinG ?? existing.totalProtein,
      totalCarbs: patch.carbsG ?? existing.totalCarbs,
      totalFat: patch.fatG ?? existing.totalFat,
      note: patch.note !== undefined ? patch.note : existing.note,
      photoUrl: patch.photoUrl !== undefined ? patch.photoUrl : existing.photoUrl,
      updatedAt: now,
      items: nextItems,
    };
    this.meals.set(mealID, updated);
    return mapMealRow(updated, updated.items);
  }

  async deleteMeal(userID, mealID) {
    const existing = this.meals.get(mealID);
    if (!existing || existing.userId !== userID) return false;
    this.meals.delete(mealID);
    return true;
  }

  async hasMealLoggedForSlot(userID, logDate, mealSlot) {
    return [...this.meals.values()].some(
      (m) => m.userId === userID && m.logDate === logDate && m.mealSlot === mealSlot,
    );
  }

  async searchFoods(userID, { q = "", state = "", limit = 20 } = {}) {
    const query = String(q || "")
      .trim()
      .slice(0, MAX_FOOD_SEARCH_QUERY_LEN);
    const normQuery = normalizeFoodMatchText(query);
    const stateFilter = FOOD_STATES.includes(state) ? state : "";
    const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 50);
    const hasLikeMeta = /[\\%_]/.test(query);
    const teamTerms = query ? expandTeamFoodSearchTerms(query).map((t) => t.toLowerCase()) : [];

    const teamList = [...this.teamFoods.values()]
      .filter((f) => {
        if (f.userId !== userID) return false;
        if (stateFilter && f.state !== stateFilter) return false;
        if (!query) return true;
        const nameLower = String(f.name || "").toLowerCase();
        const brandLower = String(f.brand || "").toLowerCase();
        return teamTerms.some((term) => nameLower.includes(term) || brandLower.includes(term));
      })
      .sort(
        (a, b) =>
          String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")) ||
          String(a.name || "").localeCompare(String(b.name || ""), "zh-CN"),
      )
      .slice(0, TEAM_FOODS_SEARCH_LIMIT)
      .map(mapTeamFoodRow);

    const canonicalList = this.canonicalFoods
      .filter((f) => !stateFilter || f.state === stateFilter)
      .map((f) => mapCanonicalFoodRow(f, this.yieldFactors));

    return [...teamList, ...canonicalList]
      .filter((item) => {
        if (!query) return true;
        if (hasLikeMeta || !normQuery) return matchesLiteralFoodQuery(item, query);
        return true;
      })
      .map((item) => ({ item, score: scoreFoodCandidate(item, normQuery) }))
      .filter(({ score }) => !query || hasLikeMeta || !normQuery || score > 0)
      .sort((a, b) => {
        if (a.item.tier !== b.item.tier) return a.item.tier - b.item.tier;
        if (b.score !== a.score) return b.score - a.score;
        return a.item.name.localeCompare(b.item.name, "zh-CN");
      })
      .slice(0, safeLimit)
      .map(({ item }) => item);
  }

  async findFoodByBarcode(userID, barcode) {
    const clean = String(barcode || "").trim();
    if (!clean) return null;
    const matches = [...this.teamFoods.values()].filter(
      (f) => f.barcode === clean && f.userId === userID,
    );
    if (matches.length === 0) return null;
    return mapTeamFoodRow(matches[0]);
  }

  async createTeamFood(userID, payload) {
    const id = payload.id || randomUUID();
    const now = new Date().toISOString();
    const food = {
      id,
      userId: userID,
      name: payload.name,
      brand: payload.brand || "",
      barcode: payload.barcode || null,
      state: payload.state || "ready_to_eat",
      ediblePct: payload.ediblePct ?? 100,
      porosityClass: payload.porosityClass || "none",
      servingSizeG: payload.servingSizeG ?? 100,
      servingUnit:
        String(payload.servingUnit || "份")
          .trim()
          .slice(0, 10) || "份",
      packageNetG: payload.packageNetG ?? null,
      servingNote: payload.servingNote ? String(payload.servingNote).trim().slice(0, 80) : null,
      kcalPer100g: payload.kcalPer100g,
      proteinPer100g: payload.proteinPer100g,
      carbsPer100g: payload.carbsPer100g,
      fatPer100g: payload.fatPer100g,
      fiberPer100g: payload.fiberPer100g ?? 0,
      sodiumMgPer100g: payload.sodiumMgPer100g ?? 0,
      source: payload.source || "user_custom",
      sharedWithTeam: false,
      createdAt: now,
      updatedAt: now,
    };
    this.teamFoods.set(id, food);
    return mapTeamFoodRow(food);
  }

  async listTeamFoods(userID) {
    return [...this.teamFoods.values()].filter((f) => f.userId === userID).map(mapTeamFoodRow);
  }

  async getTeamFoodById(userID, foodID) {
    const existing = this.teamFoods.get(foodID);
    if (!existing || existing.userId !== userID) return null;
    return mapTeamFoodRow(existing);
  }

  async updateTeamFood(userID, foodID, patch) {
    const existing = this.teamFoods.get(foodID);
    if (!existing || existing.userId !== userID) return null;
    const allowed = [
      "name",
      "brand",
      "barcode",
      "servingSizeG",
      "servingUnit",
      "packageNetG",
      "servingNote",
      "kcalPer100g",
      "proteinPer100g",
      "carbsPer100g",
      "fatPer100g",
    ];
    for (const key of allowed) {
      if (patch[key] !== undefined) existing[key] = patch[key];
    }
    existing.updatedAt = new Date().toISOString();
    return mapTeamFoodRow(existing);
  }

  async deleteTeamFood(userID, foodID) {
    const existing = this.teamFoods.get(foodID);
    if (!existing || existing.userId !== userID) return false;
    this.teamFoods.delete(foodID);
    return true;
  }

  async listYieldFactors() {
    return this.yieldFactors.map((y) => ({ ...y }));
  }

  async findBestFoodMatch(userID, { foodId = null, name, state }) {
    if (foodId && UUID_RE.test(String(foodId))) {
      const teamHit = await this.getTeamFoodById(userID, String(foodId));
      if (teamHit) {
        return { matchedFood: teamHit, rawFoodFallback: null, yieldFactor: null };
      }
      const canonicalHit = this.canonicalFoods.find((f) => f.id === String(foodId));
      if (canonicalHit) {
        return {
          matchedFood: mapCanonicalFoodRow(canonicalHit, this.yieldFactors),
          rawFoodFallback: null,
          yieldFactor: null,
        };
      }
    }

    const exactCandidates = (await this.searchFoods(userID, { q: name, state, limit: 15 })).filter(
      (c) => isStrictCanonicalMatch(c, name),
    );
    if (exactCandidates[0]) {
      return { matchedFood: exactCandidates[0], rawFoodFallback: null, yieldFactor: null };
    }
    if (state && state !== "raw" && state !== "dried" && state !== "ready_to_eat") {
      const strippedCore = normalizeStrictFoodCore(name).replace(COOKING_PREFIX_RE, "");
      const mappedQuery = GENERIC_RAW_EQUIVALENTS[strippedCore] || strippedCore || name;
      const rawQueries = [...new Set([name, mappedQuery].filter(Boolean))];
      const rawPool = [];
      for (const q of rawQueries) {
        rawPool.push(...(await this.searchFoods(userID, { q, state: "raw", limit: 10 })));
        rawPool.push(...(await this.searchFoods(userID, { q, state: "dried", limit: 10 })));
      }
      const rawCandidates = rawPool.filter((c) =>
        isStrictCanonicalMatch(c, name, { allowRawCookingStrip: true }),
      );
      for (const rawFood of rawCandidates) {
        if (!rawFood?.yieldCategory) continue;
        const yf = this.yieldFactors.find(
          (item) =>
            item.category === rawFood.yieldCategory &&
            item.fromState === rawFood.state &&
            item.toState === state,
        );
        if (yf) {
          return { matchedFood: null, rawFoodFallback: rawFood, yieldFactor: yf.yieldFactor };
        }
      }
    }
    return { matchedFood: null, rawFoodFallback: null, yieldFactor: null };
  }

  async listTemplates(userID) {
    return [...this.templates.values()]
      .filter((t) => t.userId === userID)
      .sort((a, b) => b.useCount - a.useCount || b.updatedAt.localeCompare(a.updatedAt))
      .map(mapTemplateRow);
  }

  async getTemplateById(userID, templateID) {
    const t = this.templates.get(templateID);
    if (!t || t.userId !== userID) return null;
    return mapTemplateRow(t);
  }

  async createTemplate(userID, payload) {
    const id = payload.id || randomUUID();
    const now = new Date().toISOString();
    const template = {
      id,
      userId: userID,
      name: payload.name,
      mealSlot: payload.mealSlot || "lunch",
      items: structuredClone(payload.items || []),
      totalKcal: payload.kcal,
      totalProtein: payload.proteinG,
      totalCarbs: payload.carbsG,
      totalFat: payload.fatG,
      useCount: 0,
      lastUsedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.templates.set(id, template);
    return mapTemplateRow(template);
  }

  async markTemplateUsed(userID, templateID) {
    const t = this.templates.get(templateID);
    if (!t || t.userId !== userID) return null;
    const now = new Date().toISOString();
    t.useCount += 1;
    t.lastUsedAt = now;
    t.updatedAt = now;
    return mapTemplateRow(t);
  }

  async listWeightLogs(userID, { startDate, endDate } = {}) {
    return [...this.weightLogs.values()]
      .filter(
        (w) =>
          w.userId === userID &&
          (!startDate || w.logDate >= startDate) &&
          (!endDate || w.logDate <= endDate),
      )
      .sort((a, b) => a.logDate.localeCompare(b.logDate))
      .map(({ userId: _u, ...rest }) => ({ ...rest }));
  }

  async upsertWeightLog(
    userID,
    { logDate, weightKg, bodyFatPct = null, source = "manual", note = "", measuredAt },
  ) {
    const key = `${userID}:${logDate}`;
    const existing = this.weightLogs.get(key);
    const nowDate = new Date();
    const now = nowDate.toISOString();
    const safeMeasuredAt = parseSafeDate(measuredAt, nowDate, "measuredAt").toISOString();
    const entry = {
      id: existing?.id || randomUUID(),
      userId: userID,
      logDate,
      weightKg: Number(weightKg),
      bodyFatPct: bodyFatPct != null ? Number(bodyFatPct) : null,
      source,
      note,
      measuredAt: safeMeasuredAt,
      createdAt: existing?.createdAt || now,
    };
    this.weightLogs.set(key, entry);

    const all = await this.listWeightLogs(userID);
    const latest = all[all.length - 1];
    if (!latest || latest.logDate <= logDate) {
      await this.updateProfile(userID, {
        weightKg: Number(weightKg),
        ...(bodyFatPct != null ? { bodyFatPct: Number(bodyFatPct) } : {}),
      });
    }

    const { userId: _u, ...rest } = entry;
    return rest;
  }

  async getActiveRemediationPlan(userID, date) {
    const active = [...this.remediationPlans.values()]
      .filter((p) => p.userId === userID && p.status === "active")
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    return mapActiveRemediation(active, date);
  }

  async listRemediationPlans(userID) {
    return [...this.remediationPlans.values()]
      .filter((p) => p.userId === userID)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((p) => structuredClone(p));
  }

  async applyRemediationPlan(userID, payload) {
    const now = new Date().toISOString();
    for (const plan of this.remediationPlans.values()) {
      if (plan.userId === userID && plan.status === "active") {
        plan.status = "superseded";
        plan.updatedAt = now;
      }
    }
    const id = randomUUID();
    const created = {
      id,
      userId: userID,
      triggerDate: payload.triggerDate,
      excessKcal: payload.excessKcal,
      optionCode: payload.optionCode,
      optionKey: REMEDIATION_OPTIONS[payload.optionCode] || "gentle_spread",
      status: "active",
      dailyAdjustments: structuredClone(payload.dailyAdjustments || []),
      writtenOffKcal: payload.writtenOffKcal ?? 0,
      safetyFloors: structuredClone(payload.safetyFloors || {}),
      summary: payload.summary || "",
      createdAt: now,
      updatedAt: now,
    };
    this.remediationPlans.set(id, created);
    return structuredClone(created);
  }

  async upsertPushSubscription(
    userID,
    { endpoint, p256dh, auth, userAgent = "", deviceId = null },
  ) {
    const existing = [...this.pushSubscriptions.values()].find(
      (s) => s.userId === userID && s.endpoint === endpoint,
    );
    let current;
    if (existing) {
      existing.p256dh = p256dh;
      existing.auth = auth;
      existing.userAgent = userAgent;
      existing.deviceId = deviceId;
      current = existing;
    } else {
      current = {
        id: randomUUID(),
        userId: userID,
        deviceId,
        endpoint,
        p256dh,
        auth,
        userAgent,
        createdAt: new Date().toISOString(),
        lastSentAt: null,
      };
      this.pushSubscriptions.set(current.id, current);
    }

    const userSubs = [...this.pushSubscriptions.values()].filter((s) => s.userId === userID);
    if (userSubs.length > MAX_PUSH_SUBSCRIPTIONS_PER_USER) {
      // Evict oldest subscriptions first while preserving the newly upserted one.
      const candidates = userSubs
        .map((s, idx) => ({ s, idx }))
        .filter(({ s }) => s.id !== current.id)
        .sort((a, b) => {
          const cmp = String(a.s.createdAt || "").localeCompare(String(b.s.createdAt || ""));
          return cmp !== 0 ? cmp : a.idx - b.idx;
        });
      const excess = userSubs.length - MAX_PUSH_SUBSCRIPTIONS_PER_USER;
      for (let i = 0; i < excess && i < candidates.length; i += 1) {
        this.pushSubscriptions.delete(candidates[i].s.id);
      }
    }

    return { ...current };
  }

  async listPushSubscriptions(userID) {
    return [...this.pushSubscriptions.values()]
      .filter((s) => s.userId === userID)
      .map((s) => ({ ...s }));
  }

  async deletePushSubscriptionById(userID, subscriptionId) {
    const existing = this.pushSubscriptions.get(subscriptionId);
    if (!existing || existing.userId !== userID) return false;
    this.pushSubscriptions.delete(subscriptionId);
    return true;
  }

  async deletePushSubscriptionsForDevice(userID, { deviceID = null, endpoint = null } = {}) {
    const cleanEndpoint = typeof endpoint === "string" ? endpoint.trim() : "";
    if (!deviceID && !cleanEndpoint) return 0;
    let deleted = 0;
    for (const [subId, sub] of this.pushSubscriptions.entries()) {
      if (sub.userId !== userID) continue;
      const matchesDevice = Boolean(deviceID && sub.deviceId === deviceID);
      const matchesEndpoint = Boolean(cleanEndpoint && sub.endpoint === cleanEndpoint);
      if (matchesDevice || matchesEndpoint) {
        this.pushSubscriptions.delete(subId);
        deleted += 1;
      }
    }
    return deleted;
  }

  async deleteAllPushSubscriptions(userID) {
    let deleted = 0;
    for (const [subId, sub] of this.pushSubscriptions.entries()) {
      if (sub.userId === userID) {
        this.pushSubscriptions.delete(subId);
        deleted += 1;
      }
    }
    return deleted;
  }

  async touchPushSubscriptionSent(userID, subscriptionId) {
    const existing = this.pushSubscriptions.get(subscriptionId);
    if (existing && existing.userId === userID) {
      existing.lastSentAt = new Date().toISOString();
    }
  }

  async getReminderRule(userID) {
    if (!this.reminderRules.has(userID)) {
      this.reminderRules.set(userID, defaultReminderRule(userID));
    }
    return structuredClone(this.reminderRules.get(userID));
  }

  async updateReminderRule(userID, patch) {
    const existing = await this.getReminderRule(userID);
    const maxPerDay = parseSafeMaxPerDay(patch.maxPerDay, existing.maxPerDay);
    const timezone = parseSafeTimezone(patch.timezone, existing.timezone);
    const next = {
      ...existing,
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : existing.enabled,
      maxPerDay,
      lunchTime: patch.lunchTime ?? existing.lunchTime,
      dinnerTime: patch.dinnerTime ?? existing.dinnerTime,
      quietStart: patch.quietStart ?? existing.quietStart,
      quietEnd: patch.quietEnd ?? existing.quietEnd,
      skipIfLogged:
        patch.skipIfLogged !== undefined ? Boolean(patch.skipIfLogged) : existing.skipIfLogged,
      timezone,
      updatedAt: new Date().toISOString(),
    };
    this.reminderRules.set(userID, next);
    return structuredClone(next);
  }

  async listEnabledReminderRules() {
    return [...this.reminderRules.values()].filter((r) => r.enabled).map((r) => structuredClone(r));
  }

  async recordReminderSent(userID, { date, slot }) {
    const rule = await this.getReminderRule(userID);
    const sameDay = rule.lastSentDate === date;
    const prevSlots = sameDay ? rule.sentSlotsToday : [];
    const nextSlots = prevSlots.includes(slot) ? prevSlots : [...prevSlots, slot];
    rule.lastSentDate = date;
    rule.sentCountToday = (sameDay ? rule.sentCountToday : 0) + 1;
    rule.sentSlotsToday = nextSlots;
    rule.updatedAt = new Date().toISOString();
    this.reminderRules.set(userID, rule);
  }

  async saveConversationTurn(userID, { role, mode = "chat", content, cardPayload = null }) {
    const list = this.conversations.get(userID) || [];
    const entry = {
      id: randomUUID(),
      role,
      mode,
      content,
      cardPayload: cardPayload ? structuredClone(cardPayload) : null,
      createdAt: new Date().toISOString(),
    };
    list.push(entry);
    this.conversations.set(userID, list);
    return structuredClone(entry);
  }

  async listRecentConversations(userID, limit = 20) {
    const list = this.conversations.get(userID) || [];
    return list.slice(-limit).map((item) => structuredClone(item));
  }

  async clearConversations(userID) {
    const prev = this.conversations.get(userID) || [];
    this.conversations.delete(userID);
    return prev.length;
  }

  async getAnalysis(userID, kind, inputHash) {
    const val = this.analyses.get(`${userID}:${kind}:${inputHash}`);
    return val ? structuredClone(val) : null;
  }

  async saveAnalysis(userID, kind, inputHash, result) {
    this.analyses.set(`${userID}:${kind}:${inputHash}`, structuredClone(result));
  }

  async clearAiCache(userID) {
    let cleared = 0;
    for (const key of [...this.analyses.keys()]) {
      if (key.startsWith(`${userID}:`)) {
        this.analyses.delete(key);
        cleared += 1;
      }
    }
    return cleared;
  }

  async consumeAIQuota(userID, dailyLimit, _timezone = "UTC") {
    const usageDate = getUtcQuotaDate();
    const key = `${userID}:${usageDate}`;
    const count = this.usage.get(key) || 0;
    if (count >= dailyLimit) {
      return { allowed: false, dailyLimit, usedToday: count, remaining: 0 };
    }
    const next = count + 1;
    this.usage.set(key, next);
    return {
      allowed: true,
      dailyLimit,
      usedToday: next,
      remaining: Math.max(0, dailyLimit - next),
    };
  }

  async peekAIQuota(userID, dailyLimit, _timezone = "UTC") {
    const usageDate = getUtcQuotaDate();
    const key = `${userID}:${usageDate}`;
    const usedToday = this.usage.get(key) || 0;
    return { dailyLimit, usedToday, remaining: Math.max(0, dailyLimit - usedToday) };
  }

  async consumeAmapQuota(userID, dailyLimit, _timezone = "UTC") {
    const usageDate = getUtcQuotaDate();
    const key = `${userID}:${usageDate}`;
    const count = this.amapUsage.get(key) || 0;
    if (count >= dailyLimit) {
      return { allowed: false, dailyLimit, usedToday: count, remaining: 0 };
    }
    const next = count + 1;
    this.amapUsage.set(key, next);
    return {
      allowed: true,
      dailyLimit,
      usedToday: next,
      remaining: Math.max(0, dailyLimit - next),
    };
  }

  async peekAmapQuota(userID, dailyLimit, _timezone = "UTC") {
    const usageDate = getUtcQuotaDate();
    const key = `${userID}:${usageDate}`;
    const usedToday = this.amapUsage.get(key) || 0;
    return { dailyLimit, usedToday, remaining: Math.max(0, dailyLimit - usedToday) };
  }

  // --- Phase 2 MemoryRepository Methods ---

  async listWeeklySchedules(userID, startDate, endDate) {
    return [...this.weeklySchedules.values()]
      .filter(
        (s) =>
          s.userId === userID &&
          (!startDate || s.planDate >= startDate) &&
          (!endDate || s.planDate <= endDate),
      )
      .sort((a, b) => a.planDate.localeCompare(b.planDate))
      .map(mapWeeklyScheduleRow);
  }

  async getWeeklySchedule(userID, planDate) {
    const entry = this.weeklySchedules.get(`${userID}:${planDate}`);
    return entry ? mapWeeklyScheduleRow(entry) : null;
  }

  async upsertWeeklySchedule(userID, { planDate, dayType, eventType, bufferKcal, note }) {
    const key = `${userID}:${planDate}`;
    const existing = this.weeklySchedules.get(key);
    const now = new Date().toISOString();
    const entry = {
      id: existing?.id || randomUUID(),
      userId: userID,
      planDate,
      dayType: dayType ?? existing?.dayType ?? "rest",
      eventType: eventType ?? existing?.eventType ?? "normal",
      bufferKcal:
        bufferKcal !== undefined
          ? Math.max(0, Math.round(Number(bufferKcal) || 0))
          : (existing?.bufferKcal ?? 0),
      note:
        note !== undefined
          ? String(note ?? "")
              .trim()
              .slice(0, 200)
          : (existing?.note ?? ""),
      updatedAt: now,
    };
    this.weeklySchedules.set(key, entry);
    return mapWeeklyScheduleRow(entry);
  }

  async createMealPlan(
    userID,
    { weekStartDate, title, summary = null, preferences = {}, days = [], groceryList = [] },
  ) {
    let existingCount = 0;
    for (const existing of this.mealPlans.values()) {
      if (existing.userId === userID) existingCount += 1;
    }
    if (existingCount >= MAX_MEAL_PLANS_PER_USER) {
      throw createMealPlanLimitError(MAX_MEAL_PLANS_PER_USER);
    }
    const id = randomUUID();
    const now = new Date().toISOString();
    const plan = {
      id,
      userId: userID,
      weekStartDate,
      title,
      summary,
      preferencesJson: structuredClone(preferences),
      daysJson: structuredClone(days),
      groceryListJson: structuredClone(groceryList),
      createdAt: now,
      updatedAt: now,
    };
    this.mealPlans.set(id, plan);
    return mapMealPlanRow(structuredClone(plan));
  }

  async listMealPlans(
    userID,
    { weekStartDate, weekStartDates, limit = DEFAULT_MEAL_PLANS_LIMIT } = {},
  ) {
    if (Array.isArray(weekStartDates) && weekStartDates.length === 0) return [];
    const safeLimit = Math.min(
      Math.max(Math.trunc(Number(limit) || DEFAULT_MEAL_PLANS_LIMIT), 1),
      MAX_MEAL_PLANS_PER_USER,
    );
    return [...this.mealPlans.values()]
      .filter(
        (p) =>
          p.userId === userID &&
          (!weekStartDate || p.weekStartDate === weekStartDate) &&
          (!Array.isArray(weekStartDates) || weekStartDates.includes(p.weekStartDate)),
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, safeLimit)
      .map((p) => mapMealPlanRow(structuredClone(p)));
  }

  async getMealPlanById(userID, planID) {
    const plan = this.mealPlans.get(planID);
    if (!plan || plan.userId !== userID) return null;
    return mapMealPlanRow(structuredClone(plan));
  }

  async updateMealPlanGrocery(userID, planID, groceryList) {
    const plan = this.mealPlans.get(planID);
    if (!plan || plan.userId !== userID) return null;
    plan.groceryListJson = structuredClone(groceryList);
    plan.updatedAt = new Date().toISOString();
    return mapMealPlanRow(structuredClone(plan));
  }

  async listSavedPlaces(userID) {
    const places = [...this.savedPlaces.values()]
      .filter((p) => p.userId === userID)
      .sort((a, b) => b.visitCount - a.visitCount || b.updatedAt.localeCompare(a.updatedAt));
    return places.map((place) => {
      const dishes = [...this.placeDishes.values()]
        .filter((d) => d.userId === userID && d.placeId === place.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return mapSavedPlaceRow(place, dishes);
    });
  }

  async getSavedPlaceByPoiId(userID, poiId) {
    const place = this.savedPlaces.get(`${userID}:${poiId}`);
    if (!place) return null;
    const dishes = [...this.placeDishes.values()]
      .filter((d) => d.userId === userID && d.placeId === place.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return mapSavedPlaceRow(place, dishes);
  }

  async upsertSavedPlace(userID, payload) {
    const key = `${userID}:${payload.poiId}`;
    const existing = this.savedPlaces.get(key);
    const now = new Date().toISOString();
    const entry = {
      id: existing?.id || randomUUID(),
      userId: userID,
      poiId: payload.poiId,
      name: payload.name ?? existing?.name ?? "",
      category: payload.category ?? existing?.category ?? "",
      address: payload.address ?? existing?.address ?? "",
      lat: Number(payload.lat ?? existing?.lat ?? 0),
      lng: Number(payload.lng ?? existing?.lng ?? 0),
      avgCostCny:
        payload.avgCostCny !== undefined ? payload.avgCostCny : (existing?.avgCostCny ?? null),
      businessHours:
        payload.businessHours !== undefined
          ? String(payload.businessHours || "")
          : existing?.businessHours || "",
      fitnessScore:
        payload.fitnessScore !== undefined
          ? Number(payload.fitnessScore)
          : (existing?.fitnessScore ?? 75),
      oilRating:
        payload.oilRating !== undefined ? payload.oilRating : (existing?.oilRating ?? "normal"),
      visitCount:
        payload.visitCount !== undefined ? Number(payload.visitCount) : (existing?.visitCount ?? 1),
      note: payload.note !== undefined ? String(payload.note || "") : existing?.note || "",
      lastVisitedAt: payload.lastVisitedAt || existing?.lastVisitedAt || now,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    this.savedPlaces.set(key, entry);
    return this.getSavedPlaceByPoiId(userID, payload.poiId);
  }

  async deleteSavedPlace(userID, poiId) {
    const key = `${userID}:${poiId}`;
    const existing = this.savedPlaces.get(key);
    if (!existing) return false;
    this.savedPlaces.delete(key);
    for (const [dishId, dish] of [...this.placeDishes.entries()]) {
      if (dish.userId === userID && dish.placeId === existing.id) {
        this.placeDishes.delete(dishId);
      }
    }
    return true;
  }

  async incrementSavedPlaceVisit(userID, poiId) {
    const key = `${userID}:${poiId}`;
    const existing = this.savedPlaces.get(key);
    if (!existing) return null;
    const now = new Date().toISOString();
    existing.visitCount += 1;
    existing.lastVisitedAt = now;
    existing.updatedAt = now;
    return this.getSavedPlaceByPoiId(userID, poiId);
  }

  async addPlaceDish(userID, poiId, dishPayload) {
    const key = `${userID}:${poiId}`;
    const place = this.savedPlaces.get(key);
    if (!place) return null;
    const now = new Date().toISOString();
    const dish = {
      id: randomUUID(),
      userId: userID,
      placeId: place.id,
      poiId,
      name: dishPayload.name,
      grams: dishPayload.grams ?? 100,
      kcal: dishPayload.kcal,
      proteinG: dishPayload.proteinG,
      carbsG: dishPayload.carbsG,
      fatG: dishPayload.fatG,
      oilNote: dishPayload.oilNote || "",
      source: dishPayload.source || "user_logged",
      createdAt: now,
    };
    this.placeDishes.set(dish.id, dish);
    place.lastVisitedAt = now;
    place.updatedAt = now;
    return mapPlaceDishRow(dish);
  }

  async getPlaceDishById(userID, poiId, dishId) {
    const dish = this.placeDishes.get(dishId);
    if (!dish || dish.userId !== userID || dish.poiId !== poiId) return null;
    return mapPlaceDishRow(dish);
  }

  async deletePlaceDish(userID, poiId, dishId) {
    const dish = this.placeDishes.get(dishId);
    if (!dish || dish.userId !== userID || dish.poiId !== poiId) return false;
    this.placeDishes.delete(dishId);
    return true;
  }

  async pruneAmapPoiCache(now = new Date(), maxEntries = this.amapCacheMaxEntries) {
    const nowMs = now.getTime();
    for (const [key, entry] of this.amapPoiCache.entries()) {
      if (new Date(entry.expiresAt).getTime() <= nowMs) {
        this.amapPoiCache.delete(key);
      }
    }
    const safeMax =
      Number.isInteger(maxEntries) && maxEntries >= 1 ? maxEntries : this.amapCacheMaxEntries;
    if (this.amapPoiCache.size > safeMax) {
      const sorted = [...this.amapPoiCache.entries()].sort(([, a], [, b]) => {
        const expDiff = new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime();
        if (expDiff !== 0) return expDiff;
        return new Date(a.fetchedAt).getTime() - new Date(b.fetchedAt).getTime();
      });
      const overflow = this.amapPoiCache.size - safeMax;
      for (let i = 0; i < overflow; i += 1) {
        this.amapPoiCache.delete(sorted[i][0]);
      }
    }
  }

  async getAmapPoiCache(cacheKey, now = new Date()) {
    const nowMs = now.getTime();
    for (const [key, entry] of this.amapPoiCache.entries()) {
      if (new Date(entry.expiresAt).getTime() <= nowMs) {
        this.amapPoiCache.delete(key);
      }
    }
    const entry = this.amapPoiCache.get(cacheKey);
    if (!entry) return null;
    return structuredClone(entry);
  }

  async saveAmapPoiCache(
    cacheKey,
    {
      latGcj,
      lngGcj,
      pois = [],
      ttlHours = 24,
      maxEntries = this.amapCacheMaxEntries,
      now = new Date(),
    },
  ) {
    const expiresAt = new Date(now.getTime() + ttlHours * 3_600_000);
    this.amapPoiCache.delete(cacheKey);
    this.amapPoiCache.set(cacheKey, {
      cacheKey,
      latGcj,
      lngGcj,
      pois: structuredClone(pois),
      fetchedAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
    });
    await this.pruneAmapPoiCache(now, maxEntries);
  }

  async isInsightDismissed(userID, weekKey) {
    return this.insightDismissals.has(`${userID}:${weekKey}`);
  }

  async dismissInsight(userID, weekKey) {
    const dismissedAt = new Date().toISOString();
    this.insightDismissals.set(`${userID}:${weekKey}`, { weekKey, dismissedAt });
    return { weekKey, dismissedAt };
  }

  async exportUserData(userID) {
    const [
      user,
      profile,
      memory,
      weightLogList,
      meals,
      templates,
      teamFoodList,
      remediations,
      reminders,
      dayStatusRows,
      weeklyScheduleRows,
      mealPlanRows,
      savedPlaceRows,
    ] = await Promise.all([
      this.findUserById(userID),
      this.getProfile(userID),
      this.getMemory(userID),
      this.listWeightLogs(userID),
      this.listMealsInRange(userID, "1970-01-01", "2999-12-31"),
      this.listTemplates(userID),
      this.listTeamFoods(userID),
      this.listRemediationPlans(userID),
      this.getReminderRule(userID),
      this.getDayStatusesInRange(userID, "1970-01-01", "2999-12-31"),
      this.listWeeklySchedules(userID),
      this.listMealPlans(userID),
      this.listSavedPlaces(userID),
    ]);
    return {
      version: "2.0.0",
      exportedAt: new Date().toISOString(),
      user: user ? { id: user.id, username: user.username, displayName: user.displayName } : null,
      profile,
      memory,
      weightLogs: weightLogList,
      dayStatuses: dayStatusRows,
      meals,
      templates,
      teamFoods: teamFoodList,
      remediationPlans: remediations,
      reminders,
      weeklySchedules: weeklyScheduleRows,
      mealPlans: mealPlanRows,
      savedPlaces: savedPlaceRows,
    };
  }

  // --- Login Lockouts ---

  async getLoginLockout(username, { now = new Date() } = {}) {
    const cleanUsername = normalizeLockoutUsername(username);
    if (!cleanUsername) return null;
    const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
    const record = this.loginLockouts.get(cleanUsername);
    if (!record) return null;
    if (new Date(record.expiresAt).getTime() <= nowMs) {
      return null;
    }
    return { ...record };
  }

  async recordLoginFailure(
    username,
    {
      now = new Date(),
      threshold = DEFAULT_LOGIN_LOCKOUT_THRESHOLD,
      baseCooldownMs = DEFAULT_LOGIN_LOCKOUT_BASE_MS,
      maxCooldownMs = DEFAULT_LOGIN_LOCKOUT_MAX_MS,
      windowMs = DEFAULT_LOGIN_LOCKOUT_WINDOW_MS,
    } = {},
  ) {
    const cleanUsername = normalizeLockoutUsername(username);
    if (!cleanUsername) return null;
    const nowDate = now instanceof Date ? now : new Date(now);
    const nowMs = nowDate.getTime();
    const safeThreshold = Math.max(
      1,
      Math.floor(Number(threshold) || DEFAULT_LOGIN_LOCKOUT_THRESHOLD),
    );
    const safeBaseMs = Math.max(
      1_000,
      Math.floor(Number(baseCooldownMs) || DEFAULT_LOGIN_LOCKOUT_BASE_MS),
    );
    const safeMaxMs = Math.max(
      safeBaseMs,
      Math.floor(Number(maxCooldownMs) || DEFAULT_LOGIN_LOCKOUT_MAX_MS),
    );
    const safeWindowMs = Math.max(
      1_000,
      Math.floor(Number(windowMs) || DEFAULT_LOGIN_LOCKOUT_WINDOW_MS),
    );

    const existing = this.loginLockouts.get(cleanUsername);
    if (
      existing &&
      new Date(existing.expiresAt).getTime() > nowMs &&
      existing.lockedUntil &&
      new Date(existing.lockedUntil).getTime() > nowMs
    ) {
      return { ...existing };
    }

    const isFresh = !existing || new Date(existing.expiresAt).getTime() <= nowMs;
    const nextFailedAttempts = isFresh ? 1 : existing.failedAttempts + 1;
    const prevLockoutCount = isFresh ? 0 : existing.lockoutCount;

    let nextLockoutCount = prevLockoutCount;
    let lockedUntil = null;
    let expiresAtMs = nowMs + safeWindowMs;

    if (nextFailedAttempts >= safeThreshold) {
      const cooldownMs = Math.min(safeMaxMs, safeBaseMs * 2 ** Math.min(prevLockoutCount, 10));
      nextLockoutCount = prevLockoutCount + 1;
      lockedUntil = new Date(nowMs + cooldownMs).toISOString();
      expiresAtMs = nowMs + cooldownMs + safeWindowMs;
    }

    const updated = {
      username: cleanUsername,
      failedAttempts: nextFailedAttempts,
      lockoutCount: nextLockoutCount,
      lockedUntil,
      lastFailedAt: nowDate.toISOString(),
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
    this.loginLockouts.set(cleanUsername, updated);
    return { ...updated };
  }

  async clearLoginLockout(username) {
    const cleanUsername = normalizeLockoutUsername(username);
    if (!cleanUsername) return false;
    return this.loginLockouts.delete(cleanUsername);
  }

  async pruneExpiredLoginLockouts({ now = new Date() } = {}) {
    const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
    let pruned = 0;
    for (const [key, record] of this.loginLockouts.entries()) {
      if (new Date(record.expiresAt).getTime() <= nowMs) {
        this.loginLockouts.delete(key);
        pruned += 1;
      }
    }
    return pruned;
  }
}
