import Fastify from "fastify";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import { randomUUID } from "node:crypto";
import {
  AssistantChatRequestSchema,
  AssistantDecideRequestSchema,
  CreateMealRequestSchema,
  CreateWeightLogRequestSchema,
  DateKeySchema,
  LoginRequestSchema,
  OcrLabelRequestSchema,
  ParseMealRequestSchema,
  RemediationApplyRequestSchema,
  RemediationPreviewRequestSchema,
  RepeatYesterdayRequestSchema,
  TodayHandoffRequestSchema,
  UpdateDayStatusRequestSchema,
  UpdateMealRequestSchema,
  UpdateMemoryRequestSchema,
  UpdateProfileRequestSchema,
  UpdateRemindersRequestSchema,
  UpdateScheduleDayRequestSchema,
} from "@diet/domain/contracts";
import { FifoConcurrencyQueue, ImageByteBudget } from "./aiQueue.mjs";
import { resolveDeepThinkMode, runMealMeterAgent } from "./agentKernel.mjs";
import {
  AmapClient,
  normalizeAmapRadiusM,
  normalizeAmapTypes,
  sanitizeAmapError,
} from "./amap.mjs";
import { getMaxAudioBytesForMime, inspectAudioBuffer, isWavAudioMime } from "./audioParser.mjs";
import { validateAndSanitizeImageBuffer } from "./imageSanitizer.mjs";
import { UNTRUSTED_PLACE_DATA_NOTICE, sanitizeUntrustedText } from "./promptSafety.mjs";
import { parseWithSchema } from "./validation.mjs";
import {
  AudioFallbackError,
  NoMealIngredientsError,
  buildInputHash,
  decideMealWithAI,
  enrichNearbyPlacesWithAI,
  generateWeeklyRecipesWithAI,
  ocrLabelWithAI,
  parseAudioWithAI,
  parseMealWithAI,
  parsePlanCommandWithAI,
  runAssistantChat,
  transcribeAudioWithAI,
} from "./assistant.mjs";
import {
  DEFAULT_AI_FAST_MAX_CONCURRENT,
  DEFAULT_AI_FAST_MAX_QUEUE,
  DEFAULT_AI_LONG_MAX_CONCURRENT,
  DEFAULT_AI_LONG_MAX_QUEUE,
  DEFAULT_AI_MAX_IMAGE_BUDGET_BYTES,
  DEFAULT_AI_TIMEOUT_MS,
  DEFAULT_AMAP_DAILY_LIMIT,
  DEFAULT_MAX_ACTIVE_DEVICES_PER_USER,
  DEFAULT_TOKEN_IDLE_TTL_DAYS,
  DEFAULT_TOKEN_TTL_DAYS,
  MAX_AUDIO_DURATION_SEC,
  MAX_IMAGE_UPLOAD_BYTES,
  resolveAiEndpoint,
} from "./config.mjs";
import {
  DAY_TYPES,
  FOOD_STATES,
  MEAL_SLOTS,
  MORNING_HANDOFF_MIN_EXCESS_KCAL,
  OIL_TIERS,
  OIL_TIER_MULTIPLIERS,
  POROSITY_CLASSES,
  RINSED_OIL_MULTIPLIER,
  WEIGHT_BASES,
  addDays,
  appendDayStatusTag,
  buildDailySuggestion,
  buildYesterdayHandoff,
  calculateAbsorbedOil,
  calculateDailyTargets,
  calculateRemediationPreview,
  calculateSafetyFloors,
  calculateTrendAndCalibration,
  checkAtwaterConsistency,
  clamp,
  formatDateInTimeZone,
  isCookingOilItem,
  isValidIsoDate,
  normalizeBmrFormula,
  normalizeGoal,
  normalizeOilSelection,
  round1,
  sumMealItems,
} from "./nutritionDomain.mjs";
import {
  COOKING_MODES,
  EVENT_TYPES,
  GROCERY_CATEGORY_LABELS,
  aggregateGroceryList,
  buildRuleFallbackPlaceAdvice,
  buildWeeklySummaryLines,
  computeMacroFitScore,
  computePreFeastBuffer,
  computeWeeklyAdherence,
  detectHiddenPatterns,
  getIsoWeekKey,
  getIsoWeekday,
  getMondayOfWeek,
  haversineDistanceM,
  inferEdiblePct,
  inferGroceryCategory,
  matchChainItems,
} from "./phase2Domain.mjs";
import { createDeviceToken, hashPassword, verifyPassword } from "./security.mjs";
import { validatePushEndpoint } from "./pushSecurity.mjs";
import { mapActiveRemediation } from "./repository.mjs";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_WEEK_KEY_PATTERN = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/;
const ALLOWED_IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_AUDIO_MIMES = new Set([
  "audio/mp4",
  "audio/m4a",
  "audio/x-m4a",
  "audio/webm",
  "audio/ogg",
  "audio/wav",
  "audio/wave",
  "audio/x-wav",
  "audio/mpeg",
  "audio/mp3",
  "video/webm",
]);
const DUMMY_PASSWORD_HASH_PROMISE = hashPassword("dummy-timing-guard-password");

function bearerToken(request) {
  const header = request.headers.authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

function inferCurrentMealSlotInTimeZone(date = new Date(), timeZone = "Asia/Shanghai") {
  let hour = date.getHours();
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "numeric",
      hourCycle: "h23",
    }).formatToParts(date);
    const hourPart = parts.find((p) => p.type === "hour")?.value;
    const parsed = Number(hourPart);
    if (Number.isFinite(parsed)) {
      hour = parsed % 24;
    }
  } catch {
    // Fallback to local hour if timezone is invalid
  }
  if (hour < 10) return "breakfast";
  if (hour < 14) return "lunch";
  if (hour < 21) return "dinner";
  return "snack";
}
function normalizeInboundMealItem(raw, defaultOilTier = "normal", defaultRinsed = false) {
  if (!raw || typeof raw !== "object") return null;
  const name = String(raw.name || "")
    .trim()
    .slice(0, 80);
  if (!name) return null;
  const grams = Number(raw.grams);
  const kcal = Number(raw.kcal);
  const proteinG = Number(raw.proteinG ?? raw.protein ?? 0);
  const carbsG = Number(raw.carbsG ?? raw.carbs ?? 0);
  const fatG = Number(raw.fatG ?? raw.fat ?? 0);
  if (!Number.isFinite(grams) || grams <= 0 || grams > 10_000) return null;
  if (![kcal, proteinG, carbsG, fatG].every((v) => Number.isFinite(v) && v >= 0 && v <= 20_000))
    return null;

  const oil = normalizeOilSelection(raw.oilTier ?? defaultOilTier, raw.rinsed ?? defaultRinsed);
  return {
    id: UUID_PATTERN.test(String(raw.id || "")) ? String(raw.id) : randomUUID(),
    name,
    foodId: UUID_PATTERN.test(String(raw.foodId || "")) ? String(raw.foodId) : null,
    foodTier: Number.isInteger(raw.foodTier) ? raw.foodTier : null,
    state: FOOD_STATES.includes(raw.state) ? raw.state : "ready_to_eat",
    weightBasis: WEIGHT_BASES.includes(raw.weightBasis) ? raw.weightBasis : "edible",
    grams: round1(grams),
    rawEquivGrams: Number.isFinite(Number(raw.rawEquivGrams))
      ? round1(Number(raw.rawEquivGrams))
      : null,
    yieldFactor:
      Number.isFinite(Number(raw.yieldFactor)) && Number(raw.yieldFactor) > 0
        ? Number(raw.yieldFactor)
        : null,
    ediblePct: Number.isFinite(Number(raw.ediblePct))
      ? Math.min(100, Math.max(1, Number(raw.ediblePct)))
      : 100,
    porosityClass: POROSITY_CLASSES.includes(raw.porosityClass) ? raw.porosityClass : "none",
    oilTier: oil.oilTier,
    rinsed: oil.rinsed,
    absorbedOilG: Number.isFinite(Number(raw.absorbedOilG))
      ? Math.max(0, round1(Number(raw.absorbedOilG)))
      : 0,
    kcal: round1(kcal),
    proteinG: round1(proteinG),
    carbsG: round1(carbsG),
    fatG: round1(fatG),
    source: String(raw.source || "manual")
      .trim()
      .slice(0, 40),
    needsConfirmation: Boolean(raw.needsConfirmation),
    verificationNotes: Array.isArray(raw.verificationNotes)
      ? raw.verificationNotes.map((n) => String(n).slice(0, 160)).slice(0, 8)
      : [],
  };
}

function stripDoubleCountedOil(items) {
  if (!Array.isArray(items) || !items.some((item) => isCookingOilItem(item))) {
    return items;
  }
  return items.map((item) => {
    if (isCookingOilItem(item)) return item;
    const hiddenOil = Math.max(0, Number(item.absorbedOilG) || 0);
    if (hiddenOil <= 0) return item;
    return {
      ...item,
      absorbedOilG: 0,
      fatG: Math.max(0, round1((Number(item.fatG) || 0) - hiddenOil)),
      kcal: Math.max(0, round1((Number(item.kcal) || 0) - hiddenOil * 9)),
    };
  });
}

function recalculateItemsForOilChange(items, oilTier, rinsed) {
  const normalized = normalizeOilSelection(oilTier, rinsed);
  const hasExplicitOil = items.some((item) => isCookingOilItem(item));
  const nextMult =
    (OIL_TIER_MULTIPLIERS[normalized.oilTier] ?? 1.0) *
    (normalized.rinsed ? RINSED_OIL_MULTIPLIER : 1.0);

  return items.map((item) => {
    if (hasExplicitOil) {
      if (isCookingOilItem(item)) {
        const prevOil = normalizeOilSelection(item.oilTier ?? "normal", Boolean(item.rinsed));
        const prevMult =
          (OIL_TIER_MULTIPLIERS[prevOil.oilTier] ?? 1.0) *
          (prevOil.rinsed ? RINSED_OIL_MULTIPLIER : 1.0);
        const scaledGrams = round1(
          Math.max(0, (Number(item.grams) || 0) * (nextMult / Math.max(prevMult, 0.05))),
        );
        return {
          ...item,
          grams: scaledGrams,
          rawEquivGrams: scaledGrams,
          oilTier: normalized.oilTier,
          rinsed: normalized.rinsed,
          absorbedOilG: 0,
          kcal: round1(scaledGrams * 9),
          fatG: scaledGrams,
          proteinG: 0,
          carbsG: 0,
        };
      }
      return {
        ...item,
        oilTier: normalized.oilTier,
        rinsed: normalized.rinsed,
        absorbedOilG: 0,
      };
    }

    const prevOilG = Math.max(0, Number(item.absorbedOilG) || 0);
    const baseKcal = Math.max(0, Number(item.kcal) - prevOilG * 9);
    const baseFatG = Math.max(0, Number(item.fatG) - prevOilG);
    const oilCalc = calculateAbsorbedOil({
      rawEquivGrams: item.rawEquivGrams ?? item.grams,
      porosityClass: item.porosityClass,
      state: item.state,
      oilTier: normalized.oilTier,
      rinsed: normalized.rinsed,
    });
    return {
      ...item,
      oilTier: oilCalc.oilTier,
      rinsed: oilCalc.rinsed,
      absorbedOilG: oilCalc.absorbedOilG,
      kcal: round1(baseKcal + oilCalc.addedKcal),
      fatG: round1(baseFatG + oilCalc.addedFatG),
    };
  });
}

const MULTIPART_FRAMING_SLACK_BYTES = 64 * 1024;

async function readMultipartOrJson(request, { imageBudget = null, signal = null } = {}) {
  if (typeof request.isMultipart === "function" && request.isMultipart()) {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    if (imageBudget) {
      const budgetStats = imageBudget.stats;
      if (budgetStats.availableBytes <= 0) {
        const err = new Error("当前图片处理并发内存已达上限，请稍后重试");
        err.code = "IMAGE_BUDGET_EXCEEDED";
        err.statusCode = 503;
        throw err;
      }
      const rawContentLength = Number(request.headers?.["content-length"]);
      if (
        Number.isFinite(rawContentLength) &&
        rawContentLength > budgetStats.availableBytes + MULTIPART_FRAMING_SLACK_BYTES
      ) {
        const err = new Error("当前图片处理并发内存已达上限，请稍后重试");
        err.code = "IMAGE_BUDGET_EXCEEDED";
        err.statusCode = 503;
        throw err;
      }
    }

    const budgetTracker = imageBudget ? imageBudget.createTracker() : null;
    const fields = {};
    const images = [];
    try {
      for await (const part of request.parts()) {
        if (signal?.aborted) {
          if (part.type === "file") part.file.resume();
          throw new DOMException("Aborted", "AbortError");
        }
        if (part.type === "file") {
          if (
            part.fieldname !== "image" &&
            part.fieldname !== "images" &&
            part.fieldname !== "file"
          ) {
            part.file.resume();
            continue;
          }
          if (!ALLOWED_IMAGE_MIMES.has(part.mimetype)) {
            part.file.resume();
            const err = new Error("图片仅支持 JPEG、PNG 或 WebP 格式");
            err.statusCode = 400;
            throw err;
          }
          if (images.length >= 4) {
            part.file.resume();
            continue;
          }
          const chunks = [];
          let partBytes = 0;
          for await (const chunk of part.file) {
            if (signal?.aborted) {
              part.file.resume();
              throw new DOMException("Aborted", "AbortError");
            }
            partBytes += chunk.length;
            if (partBytes > MAX_IMAGE_UPLOAD_BYTES) {
              part.file.resume();
              const err = new Error("图片不能超过 3MB");
              err.code = "FST_REQ_FILE_TOO_LARGE";
              err.statusCode = 413;
              throw err;
            }
            try {
              budgetTracker?.reserve(chunk.length);
            } catch (budgetErr) {
              part.file.resume();
              throw budgetErr;
            }
            chunks.push(chunk);
          }
          if (part.file.truncated) {
            const err = new Error("图片不能超过 3MB");
            err.code = "FST_REQ_FILE_TOO_LARGE";
            err.statusCode = 413;
            throw err;
          }
          if (partBytes > 0) {
            const rawBuffer = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
            const sanitized = validateAndSanitizeImageBuffer(rawBuffer, part.mimetype);
            images.push({ buffer: sanitized.buffer, mime: sanitized.mime });
          }
        } else {
          fields[part.fieldname] =
            typeof part.value === "string" ? part.value : String(part.value ?? "");
        }
      }
      return {
        fields,
        images,
        imageBuffer: images[0]?.buffer ?? null,
        imageMime: images[0]?.mime ?? "",
        releaseImageBudget: () => budgetTracker?.release(),
      };
    } catch (error) {
      budgetTracker?.release();
      throw error;
    }
  }
  const body = request.body && typeof request.body === "object" ? request.body : {};
  return {
    fields: body,
    images: [],
    imageBuffer: null,
    imageMime: "",
    releaseImageBudget: () => {},
  };
}

async function readAudioMultipart(request) {
  if (typeof request.isMultipart !== "function" || !request.isMultipart()) {
    const err = new Error("请以 multipart/form-data 上传音频文件");
    err.statusCode = 400;
    throw err;
  }
  const fields = {};
  let audioBuffer = null;
  let audioMime = "";
  for await (const part of request.parts()) {
    if (part.type === "file") {
      if (part.fieldname !== "audio" && part.fieldname !== "file") {
        part.file.resume();
        continue;
      }
      const baseMime = String(part.mimetype || "")
        .split(";")[0]
        .trim()
        .toLowerCase();
      if (!ALLOWED_AUDIO_MIMES.has(baseMime)) {
        part.file.resume();
        const err = new Error(
          "音频仅支持 audio/mp4、audio/webm、audio/ogg、audio/wav 或 audio/mpeg 格式",
        );
        err.statusCode = 400;
        throw err;
      }
      const maxAudioBytes = getMaxAudioBytesForMime(baseMime);
      const chunks = [];
      let totalBytes = 0;
      for await (const chunk of part.file) {
        totalBytes += chunk.length;
        if (totalBytes > maxAudioBytes) {
          part.file.resume();
          const err = new Error(
            isWavAudioMime(baseMime) ? "音频文件不能超过 2MB" : "压缩音频文件不能超过 512KB",
          );
          err.statusCode = 413;
          throw err;
        }
        chunks.push(chunk);
      }
      audioMime = baseMime;
      audioBuffer = Buffer.concat(chunks);
    } else {
      fields[part.fieldname] =
        typeof part.value === "string" ? part.value : String(part.value ?? "");
    }
  }
  let parsedDurationSec = null;
  if (audioBuffer && audioBuffer.length > 0) {
    const inspected = inspectAudioBuffer(audioBuffer, audioMime);
    parsedDurationSec = inspected.durationSec;
  }
  return { fields, audioBuffer, audioMime, parsedDurationSec };
}

function writeSseEvent(rawResponse, event, data) {
  if (rawResponse.writableEnded || rawResponse.destroyed) return;
  rawResponse.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

const LOGGER_REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "*.apiKey",
  "*.amapApiKey",
  "*.aiKey",
  "*.aiVisionKey",
  "*.key",
];

function buildFastifyLoggerOption(logger) {
  if (logger === true) {
    return {
      redact: {
        paths: LOGGER_REDACT_PATHS,
        censor: "[REDACTED]",
      },
    };
  }
  if (logger && typeof logger === "object") {
    return {
      ...logger,
      redact: logger.redact ?? {
        paths: LOGGER_REDACT_PATHS,
        censor: "[REDACTED]",
      },
    };
  }
  return logger;
}

export async function buildApp({
  config,
  repository,
  fetchImpl = fetch,
  amapClient = null,
  pushLookup = undefined,
  logger = true,
}) {
  const app = Fastify({
    logger: buildFastifyLoggerOption(logger),
    bodyLimit: 1_048_576, // 1 MiB for JSON routes; binary images use @fastify/multipart (3 MiB limit)
    trustProxy: config.trustProxy ?? false,
  });

  const fastMaxConcurrent =
    config.aiFastMaxConcurrent ??
    (config.aiMaxConcurrent !== undefined
      ? Math.max(1, Math.ceil(Number(config.aiMaxConcurrent) / 2))
      : DEFAULT_AI_FAST_MAX_CONCURRENT);
  const fastMaxQueue =
    config.aiFastMaxQueue ??
    (config.aiMaxQueue !== undefined
      ? Math.ceil(Number(config.aiMaxQueue) / 2)
      : DEFAULT_AI_FAST_MAX_QUEUE);
  const longMaxConcurrent =
    config.aiLongMaxConcurrent ??
    (config.aiMaxConcurrent !== undefined
      ? Math.max(1, Math.floor(Number(config.aiMaxConcurrent) / 2))
      : DEFAULT_AI_LONG_MAX_CONCURRENT);
  const longMaxQueue =
    config.aiLongMaxQueue ??
    (config.aiMaxQueue !== undefined
      ? Math.floor(Number(config.aiMaxQueue) / 2)
      : DEFAULT_AI_LONG_MAX_QUEUE);

  const fastAiQueue = new FifoConcurrencyQueue({
    maxConcurrent: fastMaxConcurrent,
    maxQueue: fastMaxQueue,
  });
  const longAiQueue = new FifoConcurrencyQueue({
    maxConcurrent: longMaxConcurrent,
    maxQueue: longMaxQueue,
  });
  const imageBudget = new ImageByteBudget({
    maxBytes: config.aiMaxImageBudgetBytes ?? DEFAULT_AI_MAX_IMAGE_BUDGET_BYTES,
  });
  const aiTimeoutMs = config.aiTimeoutMs ?? DEFAULT_AI_TIMEOUT_MS;
  const tokenTtlMs = (config.tokenTtlDays ?? DEFAULT_TOKEN_TTL_DAYS) * 86_400_000;
  const tokenIdleTtlMs = (config.tokenIdleTtlDays ?? DEFAULT_TOKEN_IDLE_TTL_DAYS) * 86_400_000;
  const maxActiveDevicesPerUser =
    config.maxActiveDevicesPerUser ?? DEFAULT_MAX_ACTIVE_DEVICES_PER_USER;
  const inFlightAI = new Map();
  const corsOrigin = config.corsOrigin || "";
  const amapDailyLimit = config.amapDailyLimit ?? DEFAULT_AMAP_DAILY_LIMIT;
  const amap =
    amapClient ||
    new AmapClient({
      apiKey: config.amapApiKey || "",
      maxQps: config.amapMaxQps,
      maxQueue: config.amapMaxQueue,
      cacheTtlHours: config.amapCacheTtlHours,
      cacheMaxEntries: config.amapCacheMaxEntries,
      repository,
      fetchImpl,
    });

  await app.register(multipart, {
    limits: {
      fileSize: MAX_IMAGE_UPLOAD_BYTES,
      files: 4,
      fields: 16,
      fieldSize: 32_768,
    },
  });

  app.setErrorHandler((error, request, reply) => {
    if (error.code === "FST_REQ_FILE_TOO_LARGE") {
      return reply.code(413).send({ error: "图片不能超过 3MB" });
    }
    if (error.code === "FST_FILES_LIMIT") {
      return reply.code(400).send({ error: "单次最多上传 4 张图片" });
    }
    if (error.code === "IMAGE_BUDGET_EXCEEDED") {
      return reply
        .code(503)
        .send({ error: error.message || "当前图片处理并发内存已达上限，请稍后重试" });
    }
    if (error.code === "QUEUE_FULL") {
      return reply.code(503).send({ error: "AI 助手繁忙，请稍后重试" });
    }
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ error: error.message });
    }
    request.log.error(error);
    return reply.code(500).send({ error: "服务器内部错误" });
  });

  app.addHook("onClose", async () => {
    fastAiQueue.abortAll();
    longAiQueue.abortAll();
    amap.rateLimiter?.abortAll?.();
    for (const entry of inFlightAI.values()) {
      entry.controller.abort();
    }
    inFlightAI.clear();
  });

  app.addHook("onRequest", async (request, reply) => {
    if (corsOrigin) {
      reply.header("Access-Control-Allow-Origin", corsOrigin);
      reply.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      reply.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
      reply.header("Access-Control-Max-Age", "86400");
      if (corsOrigin !== "*") reply.header("Vary", "Origin");
    }
    if (request.method === "OPTIONS") {
      return reply.code(204).send();
    }
  });

  app.addHook("onSend", async (request, reply, payload) => {
    if (!reply.getHeader("x-content-type-options")) {
      reply.header("X-Content-Type-Options", "nosniff");
    }
    if (!reply.getHeader("x-frame-options")) {
      reply.header("X-Frame-Options", "DENY");
    }
    if (!reply.getHeader("referrer-policy")) {
      reply.header("Referrer-Policy", "strict-origin-when-cross-origin");
    }
    if (request.url === "/api" || request.url.startsWith("/api/")) {
      if (!reply.getHeader("cache-control")) {
        reply.header("Cache-Control", "no-store");
        if (!reply.getHeader("pragma")) {
          reply.header("Pragma", "no-cache");
        }
      }
    }
    return payload;
  });

  await app.register(rateLimit, {
    global: true,
    max: 120,
    timeWindow: "1 minute",
    errorResponseBuilder: (_request, context) => ({
      statusCode: 429,
      error: "请求过于频繁",
      message: `请在 ${context.after} 后重试`,
    }),
  });

  // --- Shared View Builders ---

  function defaultDayStatus(date) {
    return { date, dayType: "rest", dayStatus: "complete", note: "", updatedAt: null };
  }

  async function buildTodayResponse(userID, requestedDate, preloaded = {}) {
    const profile = preloaded.profile ?? (await repository.getProfile(userID));
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const date = isValidIsoDate(requestedDate)
      ? requestedDate
      : formatDateInTimeZone(new Date(), tz);
    const weekStart = addDays(date, -6);
    const yesterday = addDays(date, -1);

    const weekRangeStart = getMondayOfWeek(date);
    const weekRangeEnd = addDays(weekRangeStart, 6);
    const scheduleFetchStart = yesterday < weekRangeStart ? yesterday : weekRangeStart;

    const [statusRows, allSchedules, rawWeekMeals, activeRemediation] = await Promise.all([
      preloaded.dayStatuses !== undefined
        ? Promise.resolve(preloaded.dayStatuses)
        : repository.getDayStatusesInRange(userID, yesterday, date),
      preloaded.weekSchedules !== undefined
        ? Promise.resolve(preloaded.weekSchedules)
        : repository.listWeeklySchedules(userID, scheduleFetchStart, weekRangeEnd),
      preloaded.weekMeals !== undefined
        ? Promise.resolve(preloaded.weekMeals)
        : repository.listMealsInRange(userID, weekStart, date),
      preloaded.activeRemediation !== undefined
        ? Promise.resolve(preloaded.activeRemediation)
        : repository.getActiveRemediationPlan(userID, date),
    ]);

    const dayStatus = statusRows.find((s) => s.date === date) || defaultDayStatus(date);
    const yesterdayStatus =
      statusRows.find((s) => s.date === yesterday) || defaultDayStatus(yesterday);
    const weeklySchedule = allSchedules.find((s) => s.planDate === date) || null;
    const yesterdaySchedule = allSchedules.find((s) => s.planDate === yesterday) || null;
    const weekScheduleRows = allSchedules.filter(
      (s) => s.planDate >= weekRangeStart && s.planDate <= weekRangeEnd,
    );
    const weekMeals =
      preloaded.weekMeals !== undefined
        ? rawWeekMeals.filter((m) => m.logDate >= weekStart && m.logDate <= date)
        : rawWeekMeals;
    const meals = weekMeals.filter((m) => m.logDate === date);
    const yesterdayMeals = weekMeals.filter((m) => m.logDate === yesterday);

    const effectiveDayType =
      dayStatus.updatedAt == null && weeklySchedule?.dayType
        ? weeklySchedule.dayType
        : dayStatus.dayType;

    const scheduledTrainingDays =
      weekScheduleRows.length >= 4
        ? weekScheduleRows.filter((d) => d.dayType === "training").length
        : 3;

    const yesterdayEffectiveDayType =
      yesterdayStatus.updatedAt == null && yesterdaySchedule?.dayType
        ? yesterdaySchedule.dayType
        : yesterdayStatus.dayType;
    const yesterdayTargets = calculateDailyTargets(profile, {
      dayType: yesterdayEffectiveDayType,
      trainingDaysPerWeek: scheduledTrainingDays,
    });
    const yesterdayConsumedKcal = round1(yesterdayMeals.reduce((sum, m) => sum + m.kcal, 0));
    const yesterdayHandoff = buildYesterdayHandoff({
      profile,
      yesterdayDate: yesterday,
      todayDayType: effectiveDayType,
      yesterdayDayType: yesterdayEffectiveDayType,
      yesterdayStatus,
      yesterdayConsumedKcal,
      yesterdayTargets,
      activeRemediation,
    });

    const baseTargets = calculateDailyTargets(profile, {
      dayType: effectiveDayType,
      remediationDeltaKcal: activeRemediation?.dailyDeltaKcal || 0,
      trainingDaysPerWeek: scheduledTrainingDays,
    });

    const preFeastBuffer =
      weeklySchedule?.eventType === "feast" && weeklySchedule.bufferKcal > 0
        ? computePreFeastBuffer({
            profile,
            baseTargetKcal: baseTargets.kcal,
            requestedBufferKcal: weeklySchedule.bufferKcal,
            dayType: effectiveDayType,
          })
        : null;

    const targets = {
      ...baseTargets,
      preFeastBufferKcal: preFeastBuffer ? preFeastBuffer.cappedBufferKcal : 0,
      daytimeTargetKcal: preFeastBuffer ? preFeastBuffer.adjustedDaytimeKcal : baseTargets.kcal,
    };

    const consumed = meals.reduce(
      (acc, meal) => ({
        kcal: round1(acc.kcal + meal.kcal),
        proteinG: round1(acc.proteinG + meal.proteinG),
        carbsG: round1(acc.carbsG + meal.carbsG),
        fatG: round1(acc.fatG + meal.fatG),
      }),
      { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
    );

    const remaining = {
      kcal: round1(targets.kcal - consumed.kcal),
      proteinG: round1(targets.proteinG - consumed.proteinG),
      carbsG: round1(targets.carbsG - consumed.carbsG),
      fatG: round1(targets.fatG - consumed.fatG),
    };

    const pct = (value, target) =>
      target > 0 ? Math.min(200, Math.round((value / target) * 100)) : 0;
    const progress = {
      kcalPct: pct(consumed.kcal, targets.kcal),
      proteinPct: pct(consumed.proteinG, targets.proteinG),
      carbsPct: pct(consumed.carbsG, targets.carbsG),
      fatPct: pct(consumed.fatG, targets.fatG),
    };

    const weekConsumedKcal = round1(weekMeals.reduce((sum, m) => sum + m.kcal, 0));
    const weekTargetKcal = Math.round(targets.baseKcal * 7);
    const weekRemainingKcal = round1(weekTargetKcal - weekConsumedKcal);
    const weekExcessKcal = round1(Math.max(0, weekConsumedKcal - weekTargetKcal));
    const weekDaysLogged = new Set(weekMeals.map((m) => m.logDate)).size;

    const weekBudget = {
      startDate: weekStart,
      endDate: date,
      targetKcal: weekTargetKcal,
      consumedKcal: weekConsumedKcal,
      remainingKcal: weekRemainingKcal,
      excessKcal: weekExcessKcal,
      weeklyImpactPct: weekTargetKcal > 0 ? round1((weekExcessKcal / weekTargetKcal) * 100) : 0,
      daysLogged: weekDaysLogged,
      avgDailyKcal: weekDaysLogged > 0 ? Math.round(weekConsumedKcal / weekDaysLogged) : 0,
    };

    const yesterdayMealPreviews = yesterdayMeals.map((m) => ({
      id: m.id,
      mealSlot: m.mealSlot,
      title: m.title,
      kcal: m.kcal,
      proteinG: m.proteinG,
      photoUrl: m.photoUrl ?? null,
    }));

    const yesterdayLunch =
      yesterdayMeals.find((m) => m.mealSlot === "lunch") ||
      yesterdayMeals[yesterdayMeals.length - 1] ||
      null;

    const suggestion = buildDailySuggestion({ targets, remaining, meals, activeRemediation });

    return {
      date,
      dayType: effectiveDayType,
      dayStatus: dayStatus.dayStatus,
      targets,
      consumed,
      remaining,
      progress,
      weekBudget,
      meals,
      yesterdayMeals: yesterdayMealPreviews,
      yesterdayLunch,
      suggestion,
      activeRemediation,
      yesterdayHandoff,
      schedule: {
        eventType: weeklySchedule?.eventType || "normal",
        bufferKcal: preFeastBuffer ? preFeastBuffer.cappedBufferKcal : 0,
        note: weeklySchedule?.note || "",
        preFeastBuffer,
      },
    };
  }

  function buildWeeklyScheduleDayView({
    profile,
    planDate,
    scheduleRow,
    dayStatusRow,
    remediationDeltaKcal = 0,
    requestedBufferOverride = null,
  }) {
    const dayType = DAY_TYPES.includes(scheduleRow?.dayType)
      ? scheduleRow.dayType
      : DAY_TYPES.includes(dayStatusRow?.dayType)
        ? dayStatusRow.dayType
        : "rest";
    const eventType = EVENT_TYPES.includes(scheduleRow?.eventType)
      ? scheduleRow.eventType
      : "normal";
    const targets = calculateDailyTargets(profile, { dayType, remediationDeltaKcal });
    const rawRequested =
      eventType === "feast"
        ? Math.max(0, Math.round(Number(requestedBufferOverride ?? scheduleRow?.bufferKcal ?? 0)))
        : 0;
    const preFeastBuffer =
      eventType === "feast" && rawRequested > 0
        ? computePreFeastBuffer({
            profile,
            baseTargetKcal: targets.kcal,
            requestedBufferKcal: rawRequested,
            dayType,
          })
        : null;

    return {
      planDate,
      weekday: getIsoWeekday(planDate),
      dayType,
      eventType,
      bufferKcal: preFeastBuffer ? preFeastBuffer.cappedBufferKcal : 0,
      requestedBufferKcal: rawRequested,
      cappedBufferKcal: preFeastBuffer ? preFeastBuffer.cappedBufferKcal : 0,
      note: scheduleRow?.note || "",
      baseTargetKcal: targets.baseKcal,
      effectiveTargetKcal: targets.kcal,
      targetProteinG: targets.proteinG,
      targetCarbsG: targets.carbsG,
      targetFatG: targets.fatG,
      preFeastBuffer,
      updatedAt: scheduleRow?.updatedAt ?? null,
    };
  }

  async function buildWeeklyPlanResponse(userID, requestedStartDate, preloaded = {}) {
    const profile = preloaded.profile ?? (await repository.getProfile(userID));
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const todayDate = formatDateInTimeZone(new Date(), tz);
    const weekStartDate = isValidIsoDate(requestedStartDate)
      ? requestedStartDate
      : getMondayOfWeek(todayDate);
    const weekEndDate = addDays(weekStartDate, 6);

    const [schedules, statuses, plans, activeRemediation] = await Promise.all([
      preloaded.schedules !== undefined
        ? Promise.resolve(
            preloaded.schedules.filter(
              (s) => s.planDate >= weekStartDate && s.planDate <= weekEndDate,
            ),
          )
        : repository.listWeeklySchedules(userID, weekStartDate, weekEndDate),
      preloaded.dayStatuses !== undefined
        ? Promise.resolve(
            preloaded.dayStatuses.filter((s) => s.date >= weekStartDate && s.date <= weekEndDate),
          )
        : repository.getDayStatusesInRange(userID, weekStartDate, weekEndDate),
      preloaded.mealPlans !== undefined
        ? Promise.resolve(preloaded.mealPlans.filter((p) => p.weekStartDate === weekStartDate))
        : repository.listMealPlans(userID, { weekStartDate }),
      preloaded.activeRemediation !== undefined
        ? Promise.resolve(preloaded.activeRemediation)
        : repository.getActiveRemediationPlan(userID, weekStartDate),
    ]);

    const scheduleByDate = new Map(schedules.map((s) => [s.planDate, s]));
    const statusByDate = new Map(statuses.map((s) => [s.date, s]));
    const remByDate = new Map(
      (activeRemediation?.dailyAdjustments || []).map((adj) => [
        adj.date,
        Number(adj.deltaKcal) || 0,
      ]),
    );

    const days = Array.from({ length: 7 }, (_, idx) => {
      const planDate = addDays(weekStartDate, idx);
      return buildWeeklyScheduleDayView({
        profile,
        planDate,
        scheduleRow: scheduleByDate.get(planDate) || null,
        dayStatusRow: statusByDate.get(planDate) || null,
        remediationDeltaKcal: remByDate.get(planDate) || 0,
      });
    });

    const refTargets = calculateDailyTargets(profile);
    const safetyFloors = calculateSafetyFloors(profile, refTargets.baseKcal);

    return {
      weekStartDate,
      weekEndDate,
      days,
      safetyFloors,
      mealPlan: plans[0] || null,
    };
  }

  async function buildTrendResponse(userID, days = 20, preloaded = {}) {
    const profile = preloaded.profile ?? (await repository.getProfile(userID));
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const todayDate = formatDateInTimeZone(new Date(), tz);
    const lookbackStart = addDays(todayDate, -Math.max(days + 14, 45));

    const [weightLogsList, mealsList, statusList] = await Promise.all([
      preloaded.weightLogs !== undefined
        ? Promise.resolve(preloaded.weightLogs)
        : repository.listWeightLogs(userID),
      preloaded.meals !== undefined
        ? Promise.resolve(
            preloaded.meals.filter((m) => m.logDate >= lookbackStart && m.logDate <= todayDate),
          )
        : repository.listMealsInRange(userID, lookbackStart, todayDate),
      preloaded.dayStatuses !== undefined
        ? Promise.resolve(
            preloaded.dayStatuses.filter((s) => s.date >= lookbackStart && s.date <= todayDate),
          )
        : repository.getDayStatusesInRange(userID, lookbackStart, todayDate),
    ]);

    const dailyCaloriesByDate = new Map();
    const dailyLowConfCaloriesByDate = new Map();
    for (const meal of mealsList) {
      dailyCaloriesByDate.set(
        meal.logDate,
        (dailyCaloriesByDate.get(meal.logDate) || 0) + meal.kcal,
      );
      if (meal.confidence === "low") {
        dailyLowConfCaloriesByDate.set(
          meal.logDate,
          (dailyLowConfCaloriesByDate.get(meal.logDate) || 0) + meal.kcal,
        );
      }
    }
    const dayStatusesByDate = new Map(statusList.map((s) => [s.date, s]));

    return calculateTrendAndCalibration({
      profile,
      weightLogs: weightLogsList,
      dailyCaloriesByDate,
      dailyLowConfCaloriesByDate,
      dayStatusesByDate,
      days,
      todayDate,
    });
  }

  // --- Shared AI Execution Helper (Cache + In-flight Dedup + Lane FIFO Queue + Disconnect Abort) ---

  async function acquirePreUploadSlot({ request, reply, queue }) {
    const controller = new AbortController();
    const socket = request.raw.socket ?? reply.raw.socket ?? null;
    const onDisconnect = () => {
      if (!reply.raw.writableFinished && !reply.sent) controller.abort();
    };
    const onAborted = () => {
      if (!reply.sent) onDisconnect();
    };
    reply.raw.on("close", onDisconnect);
    request.raw.on("aborted", onAborted);
    socket?.on("close", onDisconnect);
    const detach = () => {
      reply.raw.off("close", onDisconnect);
      request.raw.off("aborted", onAborted);
      socket?.off("close", onDisconnect);
    };

    try {
      const releaseSlot = await queue.acquire(controller.signal);
      return { ok: true, releaseSlot, controller, detach };
    } catch (error) {
      detach();
      if (error?.code === "QUEUE_FULL") {
        reply.code(503).send({ error: "AI 助手繁忙，请稍后重试" });
        return { ok: false };
      }
      if (error?.name === "AbortError" || controller.signal.aborted) {
        if (!reply.sent) reply.code(499).send({ error: "请求已取消" });
        return { ok: false };
      }
      throw error;
    }
  }

  async function runQueuedAiTask({
    request,
    reply,
    kind,
    lane = "fast",
    preAcquiredRelease = null,
    inputHash = null,
    apiKeyOverride = null,
    taskFn,
  }) {
    const targetQueue = lane === "long" ? longAiQueue : fastAiQueue;
    let ownedRelease = preAcquiredRelease;
    const releaseOwned = () => {
      const fn = ownedRelease;
      ownedRelease = null;
      fn?.();
    };

    try {
      const effectiveKey = apiKeyOverride ?? config.aiKey;
      if (!effectiveKey) {
        releaseOwned();
        return reply.code(503).send({ error: "服务器尚未配置 AI_API_KEY" });
      }
      const userID = request.identity.userID;
      const profile = await repository.getProfile(userID);
      const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";

      if (inputHash) {
        const cached = await repository.getAnalysis(userID, kind, inputHash);
        if (cached) {
          releaseOwned();
          const quota = await repository.peekAIQuota(userID, config.aiDailyLimit, tz);
          return { ok: true, result: cached, cached: true, quota };
        }
      }

      const inflightKey = inputHash ? `${userID}:${kind}:${inputHash}` : null;
      const waiterToken = Symbol("ai-waiter");
      let entry = inflightKey ? inFlightAI.get(inflightKey) : null;

      if (entry && !entry.controller.signal.aborted) {
        releaseOwned();
        entry.waiters.add(waiterToken);
      } else {
        const slotToUse = ownedRelease;
        ownedRelease = null;
        const controller = new AbortController();
        const created = {
          controller,
          waiters: new Set([waiterToken]),
          owner: waiterToken,
          promise: null,
        };
        created.promise = (async () => {
          let releaseSlot = slotToUse;
          try {
            if (!releaseSlot) {
              releaseSlot = await targetQueue.acquire(controller.signal);
            }
            const quota = await repository.consumeAIQuota(userID, config.aiDailyLimit, tz);
            if (!quota.allowed) {
              return { statusCode: 429, body: { error: "今日 AI 助手额度已用完" } };
            }
            const result = await taskFn({ signal: controller.signal, profile, tz });
            if (inputHash) {
              await repository.saveAnalysis(userID, kind, inputHash, result);
            }
            return {
              statusCode: 200,
              result,
              quota: {
                dailyLimit: quota.dailyLimit,
                usedToday: quota.usedToday,
                remaining: quota.remaining,
              },
            };
          } catch (error) {
            if (error?.code === "QUEUE_FULL") {
              return { statusCode: 503, body: { error: "AI 助手繁忙，请稍后重试" } };
            }
            if (error?.code === "IMAGE_BUDGET_EXCEEDED") {
              return {
                statusCode: 503,
                body: { error: error.message || "当前图片处理并发内存已达上限，请稍后重试" },
              };
            }
            if (error instanceof AudioFallbackError || error?.fallback === "dictation") {
              request.log.warn({ kind, reason: error.message }, "Audio fallback triggered");
              return { statusCode: 422, body: { error: error.message, fallback: "dictation" } };
            }
            if (error instanceof NoMealIngredientsError || error?.code === "NO_INGREDIENTS_FOUND") {
              return {
                statusCode: 422,
                body: { error: error.message, code: "NO_INGREDIENTS_FOUND" },
              };
            }
            if (error?.name === "AbortError" || controller.signal.aborted) {
              return { statusCode: 499, body: { error: "请求已取消" } };
            }
            request.log.error(error);
            return { statusCode: 502, body: { error: "AI 助手暂时不可用，请稍后重试" } };
          } finally {
            releaseSlot?.();
            if (inflightKey && inFlightAI.get(inflightKey) === created) {
              inFlightAI.delete(inflightKey);
            }
          }
        })();
        entry = created;
        if (inflightKey) inFlightAI.set(inflightKey, entry);
      }

      let disconnected = false;
      let resolveDisconnect = null;
      const onDisconnect = () => {
        if (disconnected || reply.raw.writableFinished || reply.sent) return;
        disconnected = true;
        entry.waiters.delete(waiterToken);
        if (entry.waiters.size === 0) {
          if (inflightKey && inFlightAI.get(inflightKey) === entry) {
            inFlightAI.delete(inflightKey);
          }
          entry.controller.abort();
        }
        resolveDisconnect?.({ disconnected: true });
      };
      const onAborted = () => {
        if (!reply.sent) onDisconnect();
      };
      reply.raw.on("close", onDisconnect);
      request.raw.on("aborted", onAborted);

      try {
        const outcome = await Promise.race([
          entry.promise,
          new Promise((resolve) => {
            if (disconnected) resolve({ disconnected: true });
            else resolveDisconnect = resolve;
          }),
        ]);
        if (outcome.disconnected || disconnected) {
          reply.hijack();
          return { ok: false, hijacked: true };
        }
        if (outcome.statusCode !== 200) {
          reply.code(outcome.statusCode).send(outcome.body);
          return { ok: false, hijacked: false };
        }
        return {
          ok: true,
          result: outcome.result,
          cached: entry.owner !== waiterToken,
          quota: outcome.quota,
        };
      } finally {
        reply.raw.off("close", onDisconnect);
        request.raw.off("aborted", onAborted);
        entry.waiters.delete(waiterToken);
      }
    } catch (error) {
      releaseOwned();
      throw error;
    }
  }

  // -------------------------------------------------------------------------
  // Health Check
  // -------------------------------------------------------------------------

  app.get("/health", { config: { rateLimit: false } }, async () => ({
    ok: true,
    service: "meal-meter",
    version: "2.0.0",
  }));

  // -------------------------------------------------------------------------
  // Authentication (No invite codes, no public signup; CLI-provisioned users)
  // -------------------------------------------------------------------------

  app.post(
    "/api/v1/auth/login",
    {
      bodyLimit: 16_384,
      config: { rateLimit: { max: 10, timeWindow: "15 minutes", groupId: "auth-login" } },
    },
    async (request, reply) => {
      const rawBody = request.body && typeof request.body === "object" ? request.body : {};
      const parsed = parseWithSchema(
        LoginRequestSchema,
        {
          username:
            typeof rawBody.username === "string"
              ? rawBody.username.trim().toLowerCase()
              : rawBody.username,
          password: rawBody.password,
          deviceName:
            typeof rawBody.deviceName === "string"
              ? rawBody.deviceName.trim().slice(0, 80)
              : rawBody.deviceName,
        },
        { reply, fallbackMessage: "请填写用户名与密码" },
      );
      if (!parsed.ok) return;
      const username = parsed.data.username;
      const password = parsed.data.password;
      const deviceName = parsed.data.deviceName || "Web PWA";
      const user = await repository.findUserByUsername(username);
      const dummyHash = await DUMMY_PASSWORD_HASH_PROMISE;
      const valid = await verifyPassword(password, user ? user.passwordHash : dummyHash);
      if (!user || !valid) {
        return reply.code(401).send({ error: "用户名或密码错误" });
      }

      const token = createDeviceToken();
      const createdDevice = await repository.createDevice({
        id: randomUUID(),
        userID: user.id,
        deviceName,
        token,
        expiresAt: new Date(Date.now() + tokenTtlMs),
        maxActiveDevices: maxActiveDevicesPerUser,
        idleTtlMs: tokenIdleTtlMs,
      });
      const profile = await repository.getProfile(user.id);
      return reply.code(200).send({
        token,
        expiresAt: createdDevice.expiresAt,
        user: {
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          onboardingCompleted: Boolean(profile.onboardingCompleted),
        },
      });
    },
  );

  // -------------------------------------------------------------------------
  // Bearer Auth Guard for all remaining /api/v1/* endpoints
  // -------------------------------------------------------------------------

  app.addHook("preHandler", async (request, reply) => {
    const pathname = request.url.split("?")[0];
    if (!pathname.startsWith("/api/v1/")) return;
    if (pathname === "/api/v1/auth/login") return;

    const token = bearerToken(request);
    const identity = token
      ? await repository.authenticate(token, { idleTtlMs: tokenIdleTtlMs })
      : null;
    if (!identity) {
      return reply.code(401).send({ error: "未登录或设备令牌已失效" });
    }
    request.identity = identity;
  });

  app.post("/api/v1/auth/logout", async (request) => {
    const body = request.body && typeof request.body === "object" ? request.body : {};
    const endpoint = typeof body.endpoint === "string" ? body.endpoint.trim() : "";
    const [, pushSubscriptionsDeleted] = await Promise.all([
      repository.revokeDevice(request.identity.userID, request.identity.deviceID),
      repository.deletePushSubscriptionsForDevice(request.identity.userID, {
        deviceID: request.identity.deviceID,
        endpoint: endpoint || null,
      }),
    ]);
    return { ok: true, revoked: true, pushSubscriptionsDeleted };
  });

  app.post("/api/v1/auth/logout-all", async (request) => {
    const [revokedDevices, deletedPushSubscriptions] = await Promise.all([
      repository.revokeAllDevices(request.identity.userID),
      repository.deleteAllPushSubscriptions(request.identity.userID),
    ]);
    return { ok: true, revokedDevices, deletedPushSubscriptions };
  });

  app.get("/api/v1/auth/me", async (request, reply) => {
    const user = await repository.findUserById(request.identity.userID);
    if (!user) return reply.code(401).send({ error: "账号不存在" });
    const [profile, memory] = await Promise.all([
      repository.getProfile(user.id),
      repository.getMemory(user.id),
    ]);
    return {
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        onboardingCompleted: Boolean(profile.onboardingCompleted),
      },
      device: {
        id: request.identity.deviceID,
        deviceName: request.identity.deviceName,
      },
      profile,
      memory: { ...memory, maxLength: 300 },
    };
  });

  app.get("/api/v1/devices", async (request) => {
    const devices = await repository.listDevices(request.identity.userID, {
      idleTtlMs: tokenIdleTtlMs,
    });
    return {
      devices: devices.map((d) => ({
        id: d.deviceID,
        deviceName: d.deviceName,
        createdAt: d.createdAt,
        lastUsedAt: d.lastUsedAt,
        expiresAt: d.expiresAt ?? null,
        current: d.deviceID === request.identity.deviceID,
      })),
    };
  });

  app.post("/api/v1/devices/:id/revoke", async (request, reply) => {
    const deviceID = String(request.params.id || "");
    if (!UUID_PATTERN.test(deviceID)) return reply.code(400).send({ error: "设备 ID 格式无效" });
    const revoked = await repository.revokeDevice(request.identity.userID, deviceID);
    if (!revoked) return reply.code(404).send({ error: "设备不存在" });
    await repository.deletePushSubscriptionsForDevice(request.identity.userID, { deviceID });
    return { ok: true, revoked: true };
  });

  // -------------------------------------------------------------------------
  // Today, Meals & Day Status
  // -------------------------------------------------------------------------

  app.get("/api/v1/today", async (request, reply) => {
    const requestedDate = request.query?.date;
    if (requestedDate !== undefined && requestedDate !== "") {
      const parsedDate = parseWithSchema(DateKeySchema, String(requestedDate), {
        reply,
        fallbackMessage: "日期格式需为 YYYY-MM-DD",
      });
      if (!parsedDate.ok) return;
      return buildTodayResponse(request.identity.userID, parsedDate.data);
    }
    return buildTodayResponse(request.identity.userID, undefined);
  });

  app.post("/api/v1/days/:date/status", async (request, reply) => {
    const parsedDate = parseWithSchema(DateKeySchema, String(request.params.date || ""), {
      reply,
      fallbackMessage: "日期格式需为 YYYY-MM-DD",
    });
    if (!parsedDate.ok) return;
    const date = parsedDate.data;
    const parsedBody = parseWithSchema(
      UpdateDayStatusRequestSchema,
      request.body && typeof request.body === "object" ? request.body : {},
      { reply, fallbackMessage: "日状态参数格式无效" },
    );
    if (!parsedBody.ok) return;
    const body = parsedBody.data;
    await repository.upsertDayStatus(request.identity.userID, date, {
      dayType: body.dayType,
      dayStatus: body.dayStatus,
      note:
        body.note !== undefined
          ? String(body.note ?? "")
              .trim()
              .slice(0, 200)
          : undefined,
    });
    if (body.dayType !== undefined) {
      const existingSchedule = await repository.getWeeklySchedule(request.identity.userID, date);
      if (existingSchedule) {
        await repository.upsertWeeklySchedule(request.identity.userID, {
          planDate: date,
          dayType: body.dayType,
        });
      }
    }
    return buildTodayResponse(request.identity.userID, date);
  });

  app.post("/api/v1/today/handoff", async (request, reply) => {
    const parsedBody = parseWithSchema(
      TodayHandoffRequestSchema,
      request.body && typeof request.body === "object" ? request.body : {},
      { reply, fallbackMessage: "衔接操作参数格式无效" },
    );
    if (!parsedBody.ok) return;
    const body = parsedBody.data;
    const userID = request.identity.userID;
    const profile = await repository.getProfile(userID);
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const targetDate = body.date ?? formatDateInTimeZone(new Date(), tz);
    const action = body.action;

    const yesterdayDate = addDays(targetDate, -1);

    if (action === "flip_page" || action === "gentle_spread") {
      const weekStart = addDays(targetDate, -6);
      const weekRangeStart = getMondayOfWeek(targetDate);
      const weekRangeEnd = addDays(weekRangeStart, 6);
      const yesterdayWeekStart = getMondayOfWeek(yesterdayDate);
      const yesterdayWeekEnd = addDays(yesterdayWeekStart, 6);
      const scheduleFetchStart =
        yesterdayWeekStart < weekRangeStart ? yesterdayWeekStart : weekRangeStart;

      const [dayStatusRows, weekMeals, allSchedules, yesterdayActiveRemediation] =
        await Promise.all([
          repository.getDayStatusesInRange(userID, yesterdayDate, targetDate),
          repository.listMealsInRange(userID, weekStart, targetDate),
          repository.listWeeklySchedules(userID, scheduleFetchStart, weekRangeEnd),
          repository.getActiveRemediationPlan(userID, yesterdayDate),
        ]);

      const yesterdayStatus =
        dayStatusRows.find((s) => s.date === yesterdayDate) || defaultDayStatus(yesterdayDate);
      const todayStatusRow = dayStatusRows.find((s) => s.date === targetDate) || null;
      const yesterdayMeals = weekMeals.filter((m) => m.logDate === yesterdayDate);
      const yesterdayWeekSchedules = allSchedules.filter(
        (s) => s.planDate >= yesterdayWeekStart && s.planDate <= yesterdayWeekEnd,
      );
      const yesterdaySchedule =
        yesterdayWeekSchedules.find((s) => s.planDate === yesterdayDate) || null;
      const yEffectiveDayType =
        yesterdayStatus.updatedAt == null && yesterdaySchedule?.dayType
          ? yesterdaySchedule.dayType
          : yesterdayStatus.dayType;
      const yScheduledTrainingDays =
        yesterdayWeekSchedules.length >= 4
          ? yesterdayWeekSchedules.filter((d) => d.dayType === "training").length
          : 3;
      const yTargets = calculateDailyTargets(profile, {
        dayType: yEffectiveDayType,
        remediationDeltaKcal: yesterdayActiveRemediation?.dailyDeltaKcal || 0,
        trainingDaysPerWeek: yScheduledTrainingDays,
      });
      const yConsumedKcal = round1(yesterdayMeals.reduce((sum, m) => sum + m.kcal, 0));

      const excessKcal = Math.max(
        MORNING_HANDOFF_MIN_EXCESS_KCAL,
        Math.round(yConsumedKcal - yTargets.kcal),
      );
      const optCode = action === "flip_page" ? "A" : "B";
      const preview = calculateRemediationPreview({
        profile,
        triggerDate: yesterdayDate,
        excessKcal,
        spreadDays: 3,
        baseTargetKcal: yTargets.baseKcal,
      });
      const chosen = preview.options.find((o) => o.code === optCode);
      const appliedRemediation = await repository.applyRemediationPlan(userID, {
        triggerDate: yesterdayDate,
        excessKcal: preview.excessKcal,
        optionCode: optCode,
        dailyAdjustments: chosen.dailyAdjustments,
        writtenOffKcal: chosen.writtenOffKcal,
        safetyFloors: preview.safetyFloors,
        summary: `${chosen.title}：${chosen.description}`,
      });
      const updatedYesterdayStatus = await repository.upsertDayStatus(userID, yesterdayDate, {
        ...(optCode === "A" ? { dayStatus: "feast" } : {}),
        note: appendDayStatusTag(yesterdayStatus.note, "[handoff:ack]"),
      });

      return buildTodayResponse(userID, targetDate, {
        profile,
        weekMeals,
        dayStatuses: [updatedYesterdayStatus, ...(todayStatusRow ? [todayStatusRow] : [])],
        weekSchedules: allSchedules,
        activeRemediation: mapActiveRemediation(appliedRemediation, targetDate),
      });
    }

    const yesterdayStatus = await repository.getDayStatus(userID, yesterdayDate);

    if (action === "dismiss") {
      await repository.upsertDayStatus(userID, yesterdayDate, {
        note: appendDayStatusTag(yesterdayStatus.note, "[handoff:ack]"),
      });
    } else if (action === "mark_rough") {
      await repository.upsertDayStatus(userID, yesterdayDate, {
        dayStatus: "rough",
        note: appendDayStatusTag(yesterdayStatus.note, "[handoff:ack]"),
      });
    } else if (action === "confirm_trained") {
      await repository.upsertDayStatus(userID, yesterdayDate, {
        dayType: "training",
        note: appendDayStatusTag(yesterdayStatus.note, "[workout:done][handoff:ack]"),
      });
    } else if (action === "defer_training_to_today") {
      await repository.upsertDayStatus(userID, yesterdayDate, {
        dayType: "rest",
        note: appendDayStatusTag(yesterdayStatus.note, "[workout:moved][handoff:ack]"),
      });
      await repository.upsertDayStatus(userID, targetDate, {
        dayType: "training",
      });
      const [ySched, tSched] = await Promise.all([
        repository.getWeeklySchedule(userID, yesterdayDate),
        repository.getWeeklySchedule(userID, targetDate),
      ]);
      if (ySched) {
        await repository.upsertWeeklySchedule(userID, {
          planDate: yesterdayDate,
          dayType: "rest",
        });
      }
      if (tSched || ySched) {
        await repository.upsertWeeklySchedule(userID, {
          planDate: targetDate,
          dayType: "training",
        });
      }
    }

    return buildTodayResponse(userID, targetDate, { profile });
  });

  app.post("/api/v1/meals", async (request, reply) => {
    const parsedBody = parseWithSchema(
      CreateMealRequestSchema,
      request.body && typeof request.body === "object" ? request.body : {},
      { reply, fallbackMessage: "餐次参数格式无效" },
    );
    if (!parsedBody.ok) return;
    const body = parsedBody.data;
    const profile = await repository.getProfile(request.identity.userID);
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const logDate = body.logDate ?? body.date ?? formatDateInTimeZone(new Date(), tz);

    const mealSlot = body.mealSlot;
    const oil = normalizeOilSelection(body.oilTier, body.rinsed);
    const normalizedItems = body.items.map((item) =>
      normalizeInboundMealItem(item, oil.oilTier, oil.rinsed),
    );
    if (normalizedItems.some((item) => !item)) {
      return reply.code(400).send({ error: "食材克重或营养数值格式无效" });
    }
    const items = stripDoubleCountedOil(normalizedItems);

    const totals = sumMealItems(items);
    const title =
      String(body.title || "")
        .trim()
        .slice(0, 100) ||
      items
        .map((i) => i.name)
        .join(" + ")
        .slice(0, 100);
    const confidence = body.confidence;
    const source = String(body.source || "manual")
      .trim()
      .slice(0, 40);

    const meal = await repository.createMeal(request.identity.userID, {
      logDate,
      mealSlot,
      title,
      loggedAt: body.loggedAt || new Date().toISOString(),
      source,
      confidence,
      oilTier: oil.oilTier,
      rinsed: oil.rinsed,
      totalGrams: totals.totalGrams,
      kcal: totals.kcal,
      proteinG: totals.proteinG,
      carbsG: totals.carbsG,
      fatG: totals.fatG,
      note: String(body.note || "")
        .trim()
        .slice(0, 300),
      photoUrl: body.photoUrl ?? null,
      items,
    });
    return reply.code(201).send({ meal });
  });

  app.patch("/api/v1/meals/:id", async (request, reply) => {
    const mealID = String(request.params.id || "");
    if (!UUID_PATTERN.test(mealID)) return reply.code(400).send({ error: "餐次 ID 格式无效" });
    const parsedBody = parseWithSchema(
      UpdateMealRequestSchema,
      request.body && typeof request.body === "object" ? request.body : {},
      { reply, fallbackMessage: "餐次更新参数格式无效" },
    );
    if (!parsedBody.ok) return;
    const body = parsedBody.data;
    const existing = await repository.getMealById(request.identity.userID, mealID);
    if (!existing) return reply.code(404).send({ error: "餐次记录不存在" });

    const patchLogDate = body.logDate ?? body.date;
    const nextOil =
      body.oilTier !== undefined || body.rinsed !== undefined
        ? normalizeOilSelection(body.oilTier ?? existing.oilTier, body.rinsed ?? existing.rinsed)
        : { oilTier: existing.oilTier, rinsed: existing.rinsed };

    let nextItems = null;
    if (Array.isArray(body.items)) {
      const normalized = body.items.map((item) =>
        normalizeInboundMealItem(item, nextOil.oilTier, nextOil.rinsed),
      );
      if (normalized.some((i) => !i)) return reply.code(400).send({ error: "食材数据格式无效" });
      nextItems = stripDoubleCountedOil(normalized);
    } else if (body.oilTier !== undefined || body.rinsed !== undefined) {
      nextItems = recalculateItemsForOilChange(existing.items, nextOil.oilTier, nextOil.rinsed);
    }

    const totals = sumMealItems(nextItems ?? existing.items);
    const updated = await repository.updateMeal(request.identity.userID, mealID, {
      logDate: patchLogDate !== undefined ? patchLogDate : existing.logDate,
      mealSlot: body.mealSlot ?? existing.mealSlot,
      title:
        body.title !== undefined
          ? String(body.title).trim().slice(0, 100) || existing.title
          : existing.title,
      confidence: body.confidence ?? existing.confidence,
      oilTier: nextOil.oilTier,
      rinsed: nextOil.rinsed,
      totalGrams: totals.totalGrams,
      kcal: totals.kcal,
      proteinG: totals.proteinG,
      carbsG: totals.carbsG,
      fatG: totals.fatG,
      note:
        body.note !== undefined
          ? String(body.note ?? "")
              .trim()
              .slice(0, 300)
          : existing.note,
      photoUrl: body.photoUrl !== undefined ? body.photoUrl : existing.photoUrl,
      ...(nextItems ? { items: nextItems } : {}),
    });
    return { meal: updated };
  });

  app.delete("/api/v1/meals/:id", async (request, reply) => {
    const mealID = String(request.params.id || "");
    if (!UUID_PATTERN.test(mealID)) return reply.code(400).send({ error: "餐次 ID 格式无效" });
    const deleted = await repository.deleteMeal(request.identity.userID, mealID);
    if (!deleted) return reply.code(404).send({ error: "餐次记录不存在" });
    return { ok: true, id: mealID };
  });

  app.post("/api/v1/meals/repeat-yesterday", async (request, reply) => {
    const rawBody = request.body && typeof request.body === "object" ? request.body : {};
    const parsedBody = parseWithSchema(
      RepeatYesterdayRequestSchema,
      {
        date: rawBody.date ?? rawBody.logDate,
        mealSlot: rawBody.mealSlot === "" ? undefined : rawBody.mealSlot,
      },
      { reply, fallbackMessage: "复用昨日餐次参数无效" },
    );
    if (!parsedBody.ok) return;
    const body = parsedBody.data;
    const profile = await repository.getProfile(request.identity.userID);
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const targetDate = body.date ?? formatDateInTimeZone(new Date(), tz);

    const yesterday = addDays(targetDate, -1);
    const yesterdayMeals = await repository.listMealsByDate(request.identity.userID, yesterday);
    if (yesterdayMeals.length === 0) {
      return reply.code(404).send({ error: "昨天没有可复用的餐食记录" });
    }

    const requestedSlot = body.mealSlot || "";
    let sourceMeals = [];
    if (requestedSlot) {
      sourceMeals = yesterdayMeals.filter((m) => m.mealSlot === requestedSlot);
    } else {
      const currentSlot = inferCurrentMealSlotInTimeZone(new Date(), tz);
      const matched = yesterdayMeals.filter((m) => m.mealSlot === currentSlot);
      if (matched.length > 0) {
        sourceMeals = matched;
      } else {
        const latestSlot = yesterdayMeals[yesterdayMeals.length - 1].mealSlot;
        sourceMeals = yesterdayMeals.filter((m) => m.mealSlot === latestSlot);
      }
    }

    if (sourceMeals.length === 0) {
      return reply.code(404).send({ error: "昨天该餐次没有可复用的记录" });
    }

    const copied = [];
    for (const src of sourceMeals) {
      const created = await repository.createMeal(request.identity.userID, {
        logDate: targetDate,
        mealSlot: src.mealSlot,
        title: src.title,
        loggedAt: new Date().toISOString(),
        source: "repeat_yesterday",
        confidence: src.confidence,
        oilTier: src.oilTier,
        rinsed: src.rinsed,
        totalGrams: src.totalGrams,
        kcal: src.kcal,
        proteinG: src.proteinG,
        carbsG: src.carbsG,
        fatG: src.fatG,
        note: src.note,
        photoUrl: src.photoUrl,
        items: src.items.map((item) => ({ ...item, id: randomUUID() })),
      });
      copied.push(created);
    }
    return reply.code(201).send({ meals: copied, copiedCount: copied.length });
  });

  // -------------------------------------------------------------------------
  // Foods & Templates
  // -------------------------------------------------------------------------

  app.get("/api/v1/foods/search", async (request, reply) => {
    const q = String(request.query?.q || "").trim();
    const state = String(request.query?.state || "").trim();
    const limit = Number(request.query?.limit || 20);
    if (state && !FOOD_STATES.includes(state)) {
      return reply.code(400).send({ error: "无效的食物生熟状态 state" });
    }
    const foods = await repository.searchFoods(request.identity.userID, { q, state, limit });
    return { foods };
  });

  app.get("/api/v1/foods/barcode/:code", async (request, reply) => {
    const code = String(request.params.code || "").trim();
    if (!code || code.length > 64) return reply.code(400).send({ error: "条码格式无效" });
    const food = await repository.findFoodByBarcode(request.identity.userID, code);
    if (!food) return reply.code(404).send({ found: false, error: "未找到该条码对应的食物" });
    return { found: true, food };
  });

  app.post("/api/v1/foods/team", async (request, reply) => {
    const body = request.body && typeof request.body === "object" ? request.body : {};
    const name = String(body.name || "")
      .trim()
      .slice(0, 100);
    if (!name) return reply.code(400).send({ error: "请填写食物名称" });

    const kcalPer100g = Number(body.kcalPer100g ?? body.kcal);
    const proteinPer100g = Number(body.proteinPer100g ?? body.proteinG ?? body.protein ?? 0);
    const carbsPer100g = Number(body.carbsPer100g ?? body.carbsG ?? body.carbs ?? 0);
    const fatPer100g = Number(body.fatPer100g ?? body.fatG ?? body.fat ?? 0);
    if (
      ![kcalPer100g, proteinPer100g, carbsPer100g, fatPer100g].every(
        (v) => Number.isFinite(v) && v >= 0 && v <= 1000,
      )
    ) {
      return reply.code(400).send({ error: "每 100g 营养数值无效" });
    }
    if (proteinPer100g + carbsPer100g + fatPer100g > 105) {
      return reply.code(422).send({ error: "每 100g 三大营养素合计超过 105g，请核对标签数值" });
    }
    const atwater = checkAtwaterConsistency({
      kcal: kcalPer100g,
      proteinG: proteinPer100g,
      carbsG: carbsPer100g,
      fatG: fatPer100g,
      tolerance: 0.25,
    });
    if (!atwater.passed && !body.forceSave) {
      return reply.code(422).send({
        error: `热量 (${atwater.declaredKcal} kcal) 与三大营养素计算 (${atwater.calculatedKcal} kcal) 偏差 ${atwater.deviationPct}%`,
        atwaterCheck: atwater,
      });
    }

    const state = FOOD_STATES.includes(body.state) ? body.state : "ready_to_eat";
    const porosityClass = POROSITY_CLASSES.includes(body.porosityClass)
      ? body.porosityClass
      : "none";
    const food = await repository.createTeamFood(request.identity.userID, {
      name,
      brand: String(body.brand || "")
        .trim()
        .slice(0, 80),
      barcode: body.barcode ? String(body.barcode).trim().slice(0, 64) : null,
      state,
      ediblePct: Number.isFinite(Number(body.ediblePct))
        ? Math.min(100, Math.max(1, Number(body.ediblePct)))
        : 100,
      porosityClass,
      servingSizeG:
        Number.isFinite(Number(body.servingSizeG)) &&
        Number(body.servingSizeG) > 0 &&
        Number(body.servingSizeG) <= 5000
          ? round1(Number(body.servingSizeG))
          : 100,
      servingUnit:
        String(body.servingUnit || "份")
          .trim()
          .slice(0, 10) || "份",
      packageNetG:
        body.packageNetG !== undefined &&
        body.packageNetG !== null &&
        Number.isFinite(Number(body.packageNetG)) &&
        Number(body.packageNetG) > 0
          ? Math.min(20000, round1(Number(body.packageNetG)))
          : null,
      servingNote: body.servingNote ? String(body.servingNote).trim().slice(0, 80) : null,
      kcalPer100g: round1(kcalPer100g),
      proteinPer100g: round1(proteinPer100g),
      carbsPer100g: round1(carbsPer100g),
      fatPer100g: round1(fatPer100g),
      fiberPer100g: Math.max(0, round1(Number(body.fiberPer100g ?? body.fiberG ?? 0) || 0)),
      sodiumMgPer100g: Math.max(0, round1(Number(body.sodiumMgPer100g ?? body.sodiumMg ?? 0) || 0)),
      source: String(body.source || "user_custom")
        .trim()
        .slice(0, 40),
      sharedWithTeam: false,
    });
    return reply.code(201).send({ food });
  });

  app.patch("/api/v1/foods/team/:id", async (request, reply) => {
    const foodID = String(request.params.id || "");
    if (!UUID_PATTERN.test(foodID)) return reply.code(400).send({ error: "食物 ID 格式无效" });
    const existing = await repository.getTeamFoodById(request.identity.userID, foodID);
    if (!existing) return reply.code(404).send({ error: "未找到该扫码食物记录" });

    const body = request.body && typeof request.body === "object" ? request.body : {};
    const patch = {};
    if (body.name !== undefined) {
      const n = String(body.name || "")
        .trim()
        .slice(0, 100);
      if (!n) return reply.code(400).send({ error: "食物名称不能为空" });
      patch.name = n;
    }
    if (body.brand !== undefined)
      patch.brand = String(body.brand || "")
        .trim()
        .slice(0, 80);
    if (body.barcode !== undefined)
      patch.barcode = body.barcode ? String(body.barcode).trim().slice(0, 64) : null;
    if (body.servingSizeG !== undefined) {
      const s = Number(body.servingSizeG);
      if (!Number.isFinite(s) || s <= 0 || s > 5000) {
        return reply.code(400).send({ error: "单份克重需在 1-5000g 之间" });
      }
      patch.servingSizeG = round1(s);
    }
    if (body.servingUnit !== undefined) {
      patch.servingUnit =
        String(body.servingUnit || "份")
          .trim()
          .slice(0, 10) || "份";
    }
    if (body.packageNetG !== undefined) {
      patch.packageNetG =
        body.packageNetG === null || body.packageNetG === ""
          ? null
          : Number.isFinite(Number(body.packageNetG)) && Number(body.packageNetG) > 0
            ? Math.min(20000, round1(Number(body.packageNetG)))
            : existing.packageNetG;
    }
    if (body.servingNote !== undefined) {
      patch.servingNote = body.servingNote ? String(body.servingNote).trim().slice(0, 80) : null;
    }
    for (const key of ["kcalPer100g", "proteinPer100g", "carbsPer100g", "fatPer100g"]) {
      if (body[key] !== undefined) {
        const v = Number(body[key]);
        if (!Number.isFinite(v) || v < 0 || v > 1000) {
          return reply.code(400).send({ error: `无效的营养数值：${key}` });
        }
        patch[key] = round1(v);
      }
    }
    const food = await repository.updateTeamFood(request.identity.userID, foodID, patch);
    return { food };
  });

  app.delete("/api/v1/foods/team/:id", async (request, reply) => {
    const foodID = String(request.params.id || "");
    if (!UUID_PATTERN.test(foodID)) return reply.code(400).send({ error: "食物 ID 格式无效" });
    const deleted = await repository.deleteTeamFood(request.identity.userID, foodID);
    if (!deleted) return reply.code(404).send({ error: "未找到该扫码食物记录" });
    return { ok: true, id: foodID };
  });

  app.get("/api/v1/templates", async (request) => {
    const templates = await repository.listTemplates(request.identity.userID);
    return { templates };
  });

  app.post("/api/v1/templates", async (request, reply) => {
    const body = request.body && typeof request.body === "object" ? request.body : {};
    const name = String(body.name || "")
      .trim()
      .slice(0, 80);
    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (!name || rawItems.length === 0 || rawItems.length > 30) {
      return reply.code(400).send({ error: "请提供模板名称与至少 1 条食材" });
    }
    const items = rawItems.map((item) => normalizeInboundMealItem(item));
    if (items.some((i) => !i)) return reply.code(400).send({ error: "模板食材格式无效" });
    const totals = sumMealItems(items);
    const template = await repository.createTemplate(request.identity.userID, {
      name,
      mealSlot: MEAL_SLOTS.includes(body.mealSlot) ? body.mealSlot : "lunch",
      items,
      kcal: totals.kcal,
      proteinG: totals.proteinG,
      carbsG: totals.carbsG,
      fatG: totals.fatG,
    });
    return reply.code(201).send({ template });
  });

  app.post("/api/v1/templates/:id/apply", async (request, reply) => {
    const templateID = String(request.params.id || "");
    if (!UUID_PATTERN.test(templateID)) return reply.code(400).send({ error: "模板 ID 格式无效" });
    const template = await repository.getTemplateById(request.identity.userID, templateID);
    if (!template) return reply.code(404).send({ error: "餐次模板不存在" });

    const body = request.body && typeof request.body === "object" ? request.body : {};
    const profile = await repository.getProfile(request.identity.userID);
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const rawApplyDate = body.logDate ?? body.date;
    const logDate = rawApplyDate ? String(rawApplyDate) : formatDateInTimeZone(new Date(), tz);
    if (!isValidIsoDate(logDate))
      return reply.code(400).send({ error: "logDate 格式需为 YYYY-MM-DD" });
    const scale = Number.isFinite(Number(body.scale))
      ? Math.min(5, Math.max(0.25, Number(body.scale)))
      : 1;
    const oil = normalizeOilSelection(
      body.oilTier ?? template.items[0]?.oilTier ?? "normal",
      body.rinsed ?? template.items[0]?.rinsed ?? false,
    );

    const scaledItems = template.items.map((item) => ({
      ...item,
      id: randomUUID(),
      grams: round1(item.grams * scale),
      rawEquivGrams: item.rawEquivGrams != null ? round1(item.rawEquivGrams * scale) : null,
      oilTier: body.oilTier !== undefined ? oil.oilTier : (item.oilTier ?? oil.oilTier),
      rinsed: body.rinsed !== undefined ? oil.rinsed : Boolean(item.rinsed ?? oil.rinsed),
      absorbedOilG: round1((item.absorbedOilG || 0) * scale),
      kcal: round1(item.kcal * scale),
      proteinG: round1((item.proteinG ?? item.protein ?? 0) * scale),
      carbsG: round1((item.carbsG ?? item.carbs ?? 0) * scale),
      fatG: round1((item.fatG ?? item.fat ?? 0) * scale),
      source: "template",
    }));
    const totals = sumMealItems(scaledItems);

    const meal = await repository.createMeal(request.identity.userID, {
      logDate,
      mealSlot: MEAL_SLOTS.includes(body.mealSlot) ? body.mealSlot : template.mealSlot,
      title: template.name,
      loggedAt: new Date().toISOString(),
      source: "template",
      confidence: "high",
      oilTier: oil.oilTier,
      rinsed: oil.rinsed,
      totalGrams: totals.totalGrams,
      kcal: totals.kcal,
      proteinG: totals.proteinG,
      carbsG: totals.carbsG,
      fatG: totals.fatG,
      note: scale !== 1 ? `按模板 ${scale}x 份量记入` : "",
      photoUrl: null,
      items: scaledItems,
    });
    const updatedTemplate = await repository.markTemplateUsed(request.identity.userID, templateID);
    return reply.code(201).send({ meal, template: updatedTemplate });
  });

  // -------------------------------------------------------------------------
  // Trend, Weights, Memory, Profile, Export, AI Status & Cache
  // -------------------------------------------------------------------------

  app.get("/api/v1/trend", async (request) => {
    const days = Number(request.query?.days || 20);
    return buildTrendResponse(request.identity.userID, days);
  });

  app.post("/api/v1/trend/calibration/apply", async (request, reply) => {
    const userID = request.identity.userID;
    const body = request.body && typeof request.body === "object" ? request.body : {};
    let nextTdee;
    if (body.tdeeKcal !== undefined && body.tdeeKcal !== null) {
      const num = Number(body.tdeeKcal);
      if (!Number.isFinite(num) || num < 1000 || num > 6000) {
        return reply.code(400).send({ error: "tdeeKcal 需在 1000-6000 kcal 之间" });
      }
      nextTdee = Math.round(num);
    } else {
      const trend = await buildTrendResponse(userID, 20);
      if (!trend.calibration.canApplyCalibration && !trend.calibration.observedTdeeKcal) {
        return reply.code(409).send({
          error: trend.calibration.skipReason || "当前数据暂不满足动态校准条件",
        });
      }
      nextTdee = Math.round(trend.calibration.recommendedTdeeKcal);
    }
    const profile = await repository.updateProfile(userID, { currentTdeeKcal: nextTdee });
    const targets = calculateDailyTargets(profile);
    const trendAfter = await buildTrendResponse(userID, 20);
    return {
      profile,
      targets,
      calibration: trendAfter.calibration,
    };
  });

  app.post("/api/v1/weights", async (request, reply) => {
    const parsedBody = parseWithSchema(
      CreateWeightLogRequestSchema,
      request.body && typeof request.body === "object" ? request.body : {},
      { reply, fallbackMessage: "体重记录参数格式无效" },
    );
    if (!parsedBody.ok) return;
    const body = parsedBody.data;
    const bodyFatPct =
      body.bodyFatPct != null && body.bodyFatPct !== "" ? Number(body.bodyFatPct) : null;
    const profile = await repository.getProfile(request.identity.userID);
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const logDate = body.logDate ?? body.date ?? formatDateInTimeZone(new Date(), tz);

    const weightLog = await repository.upsertWeightLog(request.identity.userID, {
      logDate,
      weightKg: Math.round(body.weightKg * 100) / 100,
      bodyFatPct,
      source: body.source,
      note: String(body.note || "")
        .trim()
        .slice(0, 160),
      measuredAt: body.measuredAt || new Date().toISOString(),
    });
    return reply.code(201).send({ weightLog });
  });

  app.get("/api/v1/memory", async (request) => {
    const memory = await repository.getMemory(request.identity.userID);
    return { ...memory, maxLength: 300 };
  });

  app.put("/api/v1/memory", async (request, reply) => {
    const rawBody = request.body && typeof request.body === "object" ? request.body : {};
    const parsedBody = parseWithSchema(
      UpdateMemoryRequestSchema,
      {
        summaryText:
          typeof rawBody.summaryText === "string"
            ? rawBody.summaryText.trim()
            : rawBody.summaryText,
        content: typeof rawBody.content === "string" ? rawBody.content.trim() : rawBody.content,
      },
      { reply, fallbackMessage: "个人饮食记忆卡格式无效（不能超过 300 字）" },
    );
    if (!parsedBody.ok) return;
    const trimmed = (parsedBody.data.summaryText ?? parsedBody.data.content ?? "").trim();
    const saved = await repository.updateMemory(request.identity.userID, trimmed);
    return { ...saved, maxLength: 300 };
  });

  app.get("/api/v1/profile", async (request) => {
    const profile = await repository.getProfile(request.identity.userID);
    const targets = calculateDailyTargets(profile);
    const safetyFloors = calculateSafetyFloors(profile, targets.baseKcal);
    return {
      profile,
      safetyFloors,
    };
  });

  app.put("/api/v1/profile", async (request, reply) => {
    const parsedBody = parseWithSchema(
      UpdateProfileRequestSchema,
      request.body && typeof request.body === "object" ? request.body : {},
      { reply, fallbackMessage: "个人档案参数格式无效" },
    );
    if (!parsedBody.ok) return;
    const body = parsedBody.data;
    const patch = {};
    if (body.displayName !== undefined) patch.displayName = body.displayName;
    if (body.sex !== undefined) patch.sex = body.sex;
    if (body.age !== undefined) patch.age = body.age;
    if (body.heightCm !== undefined) patch.heightCm = body.heightCm;
    if (body.weightKg !== undefined) patch.weightKg = body.weightKg;
    if (body.currentTdeeKcal !== undefined) {
      patch.currentTdeeKcal =
        body.currentTdeeKcal === null || body.currentTdeeKcal === ""
          ? null
          : Math.round(body.currentTdeeKcal);
    }
    if (body.bodyFatPct !== undefined) {
      patch.bodyFatPct =
        body.bodyFatPct === null || body.bodyFatPct === "" ? null : body.bodyFatPct;
    }
    if (body.activityLevel !== undefined) patch.activityLevel = body.activityLevel;
    if (body.goal !== undefined) patch.goal = normalizeGoal(body.goal);
    if (body.goalRatePct !== undefined) patch.goalRatePct = body.goalRatePct;
    if (body.bmrFormula !== undefined) patch.bmrFormula = normalizeBmrFormula(body.bmrFormula);
    const splitVal =
      body.trainingDayCarbSplit ?? body.trainingDaySplit ?? body.trainingDayCarbSplitEnabled;
    if (splitVal !== undefined) patch.trainingDayCarbSplit = Boolean(splitVal);
    if (body.proteinGPerKg !== undefined) patch.proteinGPerKg = body.proteinGPerKg;
    if (body.fatGPerKg !== undefined) patch.fatGPerKg = body.fatGPerKg;
    if (body.timezone !== undefined) patch.timezone = body.timezone;
    if (body.onboardingCompleted !== undefined)
      patch.onboardingCompleted = Boolean(body.onboardingCompleted);

    const profile = await repository.updateProfile(request.identity.userID, patch);
    const targets = calculateDailyTargets(profile);
    const safetyFloors = calculateSafetyFloors(profile, targets.baseKcal);
    return {
      profile,
      safetyFloors,
    };
  });

  app.get("/api/v1/export", async (request) => repository.exportUserData(request.identity.userID));

  app.delete(
    "/api/v1/ai/cache",
    {
      config: { rateLimit: { max: 30, timeWindow: "1 minute", groupId: "data-rights" } },
    },
    async (request) => {
      const analysesCleared = await repository.clearAiCache(request.identity.userID);
      return { ok: true, analysesCleared };
    },
  );

  app.get(
    "/api/v1/ai/status",
    {
      config: { rateLimit: { max: 60, timeWindow: "1 minute", groupId: "ai-status" } },
    },
    async (request) => {
      const fastStats = fastAiQueue.stats;
      const longStats = longAiQueue.stats;
      const queueStatus = {
        activeRequests: fastStats.active + longStats.active,
        queuedRequests: fastStats.queued + longStats.queued,
        maxConcurrent: fastStats.maxConcurrent + longStats.maxConcurrent,
        lanes: {
          fast: {
            activeRequests: fastStats.active,
            queuedRequests: fastStats.queued,
            maxConcurrent: fastStats.maxConcurrent,
            maxQueue: fastStats.maxQueue,
          },
          long: {
            activeRequests: longStats.active,
            queuedRequests: longStats.queued,
            maxConcurrent: longStats.maxConcurrent,
            maxQueue: longStats.maxQueue,
          },
        },
        imageBudget: imageBudget.stats,
      };
      const visionEndpoint = resolveAiEndpoint(config, { hasImage: true });
      const visionConfigured = Boolean(visionEndpoint.apiKey) && !visionEndpoint.visionUnsupported;
      const amapConfigured = Boolean(amap.configured);
      if (!config.aiKey) {
        return {
          configured: false,
          visionConfigured,
          amapConfigured,
          dailyLimit: config.aiDailyLimit,
          usedToday: 0,
          remaining: 0,
          ...queueStatus,
        };
      }
      const profile = await repository.getProfile(request.identity.userID);
      const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
      const quota = await repository.peekAIQuota(request.identity.userID, config.aiDailyLimit, tz);
      return {
        configured: true,
        visionConfigured,
        amapConfigured,
        dailyLimit: quota.dailyLimit,
        usedToday: quota.usedToday,
        remaining: quota.remaining,
        ...queueStatus,
      };
    },
  );

  // -------------------------------------------------------------------------
  // Deterministic Post-Feast Remediation
  // -------------------------------------------------------------------------

  app.post("/api/v1/remediation/preview", async (request, reply) => {
    const parsedBody = parseWithSchema(
      RemediationPreviewRequestSchema,
      request.body && typeof request.body === "object" ? request.body : {},
      { reply, fallbackMessage: "补救预览参数格式无效" },
    );
    if (!parsedBody.ok) return;
    const body = parsedBody.data;
    const profile = await repository.getProfile(request.identity.userID);
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const triggerDate = body.date ?? formatDateInTimeZone(new Date(), tz);

    const today = await buildTodayResponse(request.identity.userID, triggerDate);
    const excessKcal =
      body.excessKcal !== undefined
        ? Math.max(0, body.excessKcal)
        : Math.max(0, Math.round(today.consumed.kcal - today.targets.baseKcal));
    const proteinDeficitG =
      body.proteinDeficitG !== undefined
        ? Math.max(0, body.proteinDeficitG)
        : Math.max(0, round1(today.targets.proteinG - today.consumed.proteinG));

    return calculateRemediationPreview({
      profile,
      triggerDate,
      excessKcal,
      proteinDeficitG,
      spreadDays: body.spreadDays ?? 3,
      baseTargetKcal: today.targets.baseKcal,
    });
  });

  app.post("/api/v1/remediation/apply", async (request, reply) => {
    const parsedBody = parseWithSchema(
      RemediationApplyRequestSchema,
      request.body && typeof request.body === "object" ? request.body : {},
      { reply, fallbackMessage: "补救方案参数格式无效" },
    );
    if (!parsedBody.ok) return;
    const body = parsedBody.data;
    const profile = await repository.getProfile(request.identity.userID);
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const triggerDate = body.date ?? formatDateInTimeZone(new Date(), tz);

    const rawCode = body.optionCode ?? body.optionKey;
    const codeMap = {
      A: "A",
      B: "B",
      C: "C",
      flip_page: "A",
      gentle_spread: "B",
      eat_move_combo: "C",
    };
    const optionCode = codeMap[rawCode];

    const today = await buildTodayResponse(request.identity.userID, triggerDate);
    const excessKcal =
      body.excessKcal !== undefined
        ? Math.max(0, Number(body.excessKcal) || 0)
        : Math.max(0, Math.round(today.consumed.kcal - today.targets.baseKcal));
    const preview = calculateRemediationPreview({
      profile,
      triggerDate,
      excessKcal,
      spreadDays: body.spreadDays ?? 3,
      baseTargetKcal: today.targets.baseKcal,
    });
    const chosen = preview.options.find((opt) => opt.code === optionCode);

    const plan = await repository.applyRemediationPlan(request.identity.userID, {
      triggerDate,
      excessKcal: preview.excessKcal,
      optionCode,
      dailyAdjustments: chosen.dailyAdjustments,
      writtenOffKcal: chosen.writtenOffKcal,
      safetyFloors: preview.safetyFloors,
      summary: `${chosen.title}：${chosen.description}`,
    });

    if (optionCode === "A") {
      // Mark triggerDate as feast so dynamic TDEE automatically excludes it
      await repository.upsertDayStatus(request.identity.userID, triggerDate, {
        dayStatus: "feast",
      });
    }

    return reply.code(201).send({ plan });
  });

  // -------------------------------------------------------------------------
  // Built-in AI Assistant (Never bypasses user confirmation to mutate meals!)
  // -------------------------------------------------------------------------

  app.post(
    "/api/v1/assistant/parse-meal",
    {
      config: { rateLimit: { max: 20, timeWindow: "1 minute", groupId: "ai-assistant" } },
    },
    async (request, reply) => {
      const isMultipart = typeof request.isMultipart === "function" && request.isMultipart();
      let preAcquired = null;
      if (isMultipart) {
        preAcquired = await acquirePreUploadSlot({ request, reply, queue: fastAiQueue });
        if (!preAcquired.ok) return;
      }
      let releasePreSlot = preAcquired?.releaseSlot ?? null;
      let releaseImageBudget = () => {};
      try {
        const parsed = await readMultipartOrJson(request, {
          imageBudget: isMultipart ? imageBudget : null,
          signal: preAcquired?.controller.signal ?? null,
        });
        releaseImageBudget = parsed.releaseImageBudget;
        const { fields, imageBuffer, imageMime } = parsed;
        const validated = parseWithSchema(ParseMealRequestSchema, fields, {
          reply,
          fallbackMessage: "餐食解析参数格式无效",
        });
        if (!validated.ok) return;
        const description = String(validated.data.description ?? validated.data.text ?? "").trim();
        if (!description && !imageBuffer) {
          return reply.code(400).send({ error: "请上传菜品照片或输入食物描述" });
        }
        const aiEndpoint = resolveAiEndpoint(config, { hasImage: Boolean(imageBuffer) });
        if (aiEndpoint.visionUnsupported) {
          return reply
            .code(422)
            .send({ error: aiEndpoint.errorMessage, code: "VISION_MODEL_REQUIRED" });
        }

        const mealSlot = validated.data.mealSlot ?? "lunch";
        const oil = normalizeOilSelection(validated.data.oilTier, validated.data.rinsed);
        const memory = await repository.getMemory(request.identity.userID);

        const inputHash = buildInputHash("parse_meal", [
          description,
          imageBuffer || "",
          mealSlot,
          oil.oilTier,
          oil.rinsed,
          memory.summaryText,
          aiEndpoint.model,
        ]);

        preAcquired?.detach();
        const handedOffRelease = releasePreSlot;
        releasePreSlot = null;
        const outcome = await runQueuedAiTask({
          request,
          reply,
          kind: "parse_meal",
          lane: "fast",
          preAcquiredRelease: handedOffRelease,
          inputHash,
          apiKeyOverride: aiEndpoint.apiKey,
          taskFn: ({ signal }) =>
            parseMealWithAI({
              description,
              imageBuffer,
              imageMime,
              mealSlot,
              oilTier: oil.oilTier,
              rinsed: oil.rinsed,
              userMemory: memory.summaryText,
              userID: request.identity.userID,
              repository,
              apiKey: aiEndpoint.apiKey,
              model: aiEndpoint.model,
              baseURL: aiEndpoint.baseURL,
              timeoutMs: aiTimeoutMs,
              fetchImpl,
              signal,
            }),
        });
        if (!outcome.ok) return;
        return { preview: outcome.result, cached: outcome.cached, quota: outcome.quota };
      } catch (error) {
        if (error?.name === "AbortError" || preAcquired?.controller.signal.aborted) {
          if (!reply.sent) return reply.code(499).send({ error: "请求已取消" });
          return;
        }
        throw error;
      } finally {
        preAcquired?.detach();
        releasePreSlot?.();
        releaseImageBudget();
      }
    },
  );

  app.post(
    "/api/v1/assistant/ocr-label",
    {
      config: { rateLimit: { max: 20, timeWindow: "1 minute", groupId: "ai-assistant" } },
    },
    async (request, reply) => {
      const isMultipart = typeof request.isMultipart === "function" && request.isMultipart();
      let preAcquired = null;
      if (isMultipart) {
        preAcquired = await acquirePreUploadSlot({ request, reply, queue: fastAiQueue });
        if (!preAcquired.ok) return;
      }
      let releasePreSlot = preAcquired?.releaseSlot ?? null;
      let releaseImageBudget = () => {};
      try {
        const parsed = await readMultipartOrJson(request, {
          imageBudget: isMultipart ? imageBudget : null,
          signal: preAcquired?.controller.signal ?? null,
        });
        releaseImageBudget = parsed.releaseImageBudget;
        const { fields, imageBuffer, imageMime } = parsed;
        const validated = parseWithSchema(OcrLabelRequestSchema, fields, {
          reply,
          fallbackMessage: "营养标签 OCR 参数格式无效（标签文字不能超过 4000 字）",
        });
        if (!validated.ok) return;
        const rawText = String(validated.data.rawText ?? validated.data.text ?? "").trim();
        const barcode = validated.data.barcode ? validated.data.barcode.trim() : null;
        const productName = String(validated.data.productName ?? validated.data.name ?? "").trim();
        if (!imageBuffer && !rawText) {
          return reply.code(400).send({ error: "请上传营养成分表照片或提供标签文字" });
        }
        const aiEndpoint = resolveAiEndpoint(config, { hasImage: Boolean(imageBuffer) });
        if (aiEndpoint.visionUnsupported) {
          return reply
            .code(422)
            .send({ error: aiEndpoint.errorMessage, code: "VISION_MODEL_REQUIRED" });
        }

        const inputHash = buildInputHash("ocr_label", [
          imageBuffer || "",
          rawText,
          barcode || "",
          productName,
          aiEndpoint.model,
        ]);
        preAcquired?.detach();
        const handedOffRelease = releasePreSlot;
        releasePreSlot = null;
        const outcome = await runQueuedAiTask({
          request,
          reply,
          kind: "ocr_label",
          lane: "fast",
          preAcquiredRelease: handedOffRelease,
          inputHash,
          apiKeyOverride: aiEndpoint.apiKey,
          taskFn: ({ signal }) =>
            ocrLabelWithAI({
              imageBuffer,
              imageMime,
              rawText,
              barcode,
              productName,
              apiKey: aiEndpoint.apiKey,
              model: aiEndpoint.model,
              baseURL: aiEndpoint.baseURL,
              timeoutMs: aiTimeoutMs,
              fetchImpl,
              signal,
            }),
        });
        if (!outcome.ok) return;
        const p = outcome.result;
        const netText = p.netContentG
          ? `，包装净含量约 ${p.netContentG}g/ml${p.netContentNote ? `（${p.netContentNote}）` : ""}`
          : "";
        const ocrSummary = `[实拍营养表] ${p.brand ? `${p.brand} ` : ""}${p.name}：每 100g 热量 ${Math.round(p.per100g.kcal)} kcal、蛋白 ${p.per100g.proteinG}g、碳水 ${p.per100g.carbsG}g、脂肪 ${p.per100g.fatG}g${netText}${p.convertedFromKj ? "（已将千焦换算为千卡）" : ""}。`;
        const saved = await repository.saveConversationTurn(request.identity.userID, {
          role: "assistant",
          mode: "ocr_label",
          content: ocrSummary,
          cardPayload: { type: "food_label_preview", payload: p },
        });
        return {
          preview: outcome.result,
          cached: outcome.cached,
          quota: outcome.quota,
          messageId: saved.id,
        };
      } catch (error) {
        if (error?.name === "AbortError" || preAcquired?.controller.signal.aborted) {
          if (!reply.sent) return reply.code(499).send({ error: "请求已取消" });
          return;
        }
        throw error;
      } finally {
        preAcquired?.detach();
        releasePreSlot?.();
        releaseImageBudget();
      }
    },
  );

  app.post(
    "/api/v1/assistant/decide",
    {
      config: { rateLimit: { max: 20, timeWindow: "1 minute", groupId: "ai-assistant" } },
    },
    async (request, reply) => {
      const isMultipart = typeof request.isMultipart === "function" && request.isMultipart();
      let preAcquired = null;
      if (isMultipart) {
        preAcquired = await acquirePreUploadSlot({ request, reply, queue: fastAiQueue });
        if (!preAcquired.ok) return;
      }
      let releasePreSlot = preAcquired?.releaseSlot ?? null;
      let releaseImageBudget = () => {};
      try {
        const parsed = await readMultipartOrJson(request, {
          imageBudget: isMultipart ? imageBudget : null,
          signal: preAcquired?.controller.signal ?? null,
        });
        releaseImageBudget = parsed.releaseImageBudget;
        const { fields, imageBuffer, imageMime } = parsed;
        const validated = parseWithSchema(
          AssistantDecideRequestSchema,
          {
            mode: fields.mode === "" ? undefined : fields.mode,
            prompt: fields.prompt,
            text: fields.text,
            date: fields.date === "" ? undefined : fields.date,
          },
          { reply, fallbackMessage: "点餐决策参数格式无效" },
        );
        if (!validated.ok) return;
        const mode = validated.data.mode;
        const aiEndpoint = resolveAiEndpoint(config, { hasImage: Boolean(imageBuffer) });
        if (aiEndpoint.visionUnsupported) {
          return reply
            .code(422)
            .send({ error: aiEndpoint.errorMessage, code: "VISION_MODEL_REQUIRED" });
        }
        const prompt = String(validated.data.prompt ?? validated.data.text ?? "").trim();
        const requestedDate = validated.data.date;
        const [today, memory] = await Promise.all([
          buildTodayResponse(request.identity.userID, requestedDate),
          repository.getMemory(request.identity.userID),
        ]);

        preAcquired?.detach();
        const handedOffRelease = releasePreSlot;
        releasePreSlot = null;
        const outcome = await runQueuedAiTask({
          request,
          reply,
          kind: "decide",
          lane: "fast",
          preAcquiredRelease: handedOffRelease,
          inputHash: null,
          apiKeyOverride: aiEndpoint.apiKey,
          taskFn: ({ signal }) =>
            decideMealWithAI({
              mode,
              prompt,
              imageBuffer,
              imageMime,
              remainingBudget: today.remaining,
              userMemory: memory.summaryText,
              apiKey: aiEndpoint.apiKey,
              model: aiEndpoint.model,
              baseURL: aiEndpoint.baseURL,
              timeoutMs: aiTimeoutMs,
              fetchImpl,
              signal,
            }),
        });
        if (!outcome.ok) return;
        return { ...outcome.result, quota: outcome.quota };
      } catch (error) {
        if (error?.name === "AbortError" || preAcquired?.controller.signal.aborted) {
          if (!reply.sent) return reply.code(499).send({ error: "请求已取消" });
          return;
        }
        throw error;
      } finally {
        preAcquired?.detach();
        releasePreSlot?.();
        releaseImageBudget();
      }
    },
  );

  app.post(
    "/api/v1/assistant/parse-audio",
    {
      config: { rateLimit: { max: 20, timeWindow: "1 minute", groupId: "ai-assistant" } },
    },
    async (request, reply) => {
      const preAcquired = await acquirePreUploadSlot({ request, reply, queue: fastAiQueue });
      if (!preAcquired.ok) return;
      let releasePreSlot = preAcquired.releaseSlot;
      try {
        const { fields, audioBuffer, audioMime, parsedDurationSec } =
          await readAudioMultipart(request);
        if (!audioBuffer || audioBuffer.length === 0) {
          return reply.code(400).send({ error: "请上传有效音频文件" });
        }
        if (
          !Number.isFinite(parsedDurationSec) ||
          parsedDurationSec <= 0 ||
          parsedDurationSec > MAX_AUDIO_DURATION_SEC
        ) {
          return reply
            .code(400)
            .send({ error: `单次语音时长需在 1-${MAX_AUDIO_DURATION_SEC} 秒之间` });
        }
        let durationSec = round1(parsedDurationSec);
        if (fields.durationSec !== undefined && String(fields.durationSec).trim() !== "") {
          const parsedDuration = Number(fields.durationSec);
          if (
            !Number.isFinite(parsedDuration) ||
            parsedDuration <= 0 ||
            parsedDuration > MAX_AUDIO_DURATION_SEC
          ) {
            return reply
              .code(400)
              .send({ error: `单次语音时长需在 1-${MAX_AUDIO_DURATION_SEC} 秒之间` });
          }
          durationSec = round1(parsedDuration);
        }

        if (!config.aiKey) {
          return reply.code(422).send({
            error: "当前服务尚未配置语音识别模型，已为你切换文字输入，可直接用键盘语音听写",
            fallback: "dictation",
          });
        }

        const mealSlot = MEAL_SLOTS.includes(fields.mealSlot) ? fields.mealSlot : "lunch";
        const oil = normalizeOilSelection(
          fields.oilTier,
          fields.rinsed === true || fields.rinsed === "true",
        );
        const memory = await repository.getMemory(request.identity.userID);

        preAcquired.detach();
        const handedOffRelease = releasePreSlot;
        releasePreSlot = null;
        const outcome = await runQueuedAiTask({
          request,
          reply,
          kind: "parse_audio",
          lane: "fast",
          preAcquiredRelease: handedOffRelease,
          inputHash: null,
          taskFn: ({ signal }) =>
            parseAudioWithAI({
              audioBuffer,
              audioMime,
              durationSec,
              mealSlot,
              oilTier: oil.oilTier,
              rinsed: oil.rinsed,
              userMemory: memory.summaryText,
              userID: request.identity.userID,
              repository,
              apiKey: config.aiKey,
              model: config.aiModel,
              baseURL: config.aiBaseURL,
              timeoutMs: aiTimeoutMs,
              fetchImpl,
              signal,
            }),
        });
        if (!outcome.ok) return;
        return {
          intent: outcome.result.intent || "meal",
          transcript: outcome.result.transcript,
          durationSec: outcome.result.durationSec,
          preview: outcome.result.preview,
          quota: outcome.quota,
        };
      } finally {
        preAcquired.detach();
        releasePreSlot?.();
      }
    },
  );

  app.post(
    "/api/v1/assistant/transcribe-audio",
    {
      config: { rateLimit: { max: 20, timeWindow: "1 minute", groupId: "ai-assistant" } },
    },
    async (request, reply) => {
      const preAcquired = await acquirePreUploadSlot({ request, reply, queue: fastAiQueue });
      if (!preAcquired.ok) return;
      let releasePreSlot = preAcquired.releaseSlot;
      try {
        const { fields, audioBuffer, audioMime, parsedDurationSec } =
          await readAudioMultipart(request);
        if (!audioBuffer || audioBuffer.length === 0) {
          return reply.code(400).send({ error: "请上传有效音频文件" });
        }
        if (
          !Number.isFinite(parsedDurationSec) ||
          parsedDurationSec <= 0 ||
          parsedDurationSec > MAX_AUDIO_DURATION_SEC
        ) {
          return reply
            .code(400)
            .send({ error: `单次语音时长需在 1-${MAX_AUDIO_DURATION_SEC} 秒之间` });
        }
        let durationSec = round1(parsedDurationSec);
        if (fields.durationSec !== undefined && String(fields.durationSec).trim() !== "") {
          const parsedDuration = Number(fields.durationSec);
          if (
            !Number.isFinite(parsedDuration) ||
            parsedDuration <= 0 ||
            parsedDuration > MAX_AUDIO_DURATION_SEC
          ) {
            return reply
              .code(400)
              .send({ error: `单次语音时长需在 1-${MAX_AUDIO_DURATION_SEC} 秒之间` });
          }
          durationSec = round1(parsedDuration);
        }

        if (!config.aiKey) {
          return reply.code(422).send({
            error: "当前服务尚未配置语音识别模型，已为你切换文字输入，可直接用键盘语音听写",
            fallback: "dictation",
          });
        }

        preAcquired.detach();
        const handedOffRelease = releasePreSlot;
        releasePreSlot = null;
        const outcome = await runQueuedAiTask({
          request,
          reply,
          kind: "transcribe_audio",
          lane: "fast",
          preAcquiredRelease: handedOffRelease,
          inputHash: null,
          taskFn: ({ signal }) =>
            transcribeAudioWithAI({
              audioBuffer,
              audioMime,
              durationSec,
              apiKey: config.aiKey,
              model: config.aiModel,
              baseURL: config.aiBaseURL,
              timeoutMs: aiTimeoutMs,
              fetchImpl,
              signal,
            }),
        });
        if (!outcome.ok) return;
        return {
          transcript: outcome.result.transcript,
          durationSec: outcome.result.durationSec,
          quota: outcome.quota,
        };
      } finally {
        preAcquired.detach();
        releasePreSlot?.();
      }
    },
  );

  app.post(
    "/api/v1/assistant/chat",
    {
      config: { rateLimit: { max: 20, timeWindow: "1 minute", groupId: "ai-assistant" } },
    },
    async (request, reply) => {
      if (!config.aiKey) {
        return reply.code(503).send({ error: "服务器尚未配置 AI_API_KEY" });
      }
      const parsedBody = parseWithSchema(
        AssistantChatRequestSchema,
        request.body && typeof request.body === "object" ? request.body : {},
        { reply, fallbackMessage: "请输入 1-2000 字的问题" },
      );
      if (!parsedBody.ok) return;
      const body = parsedBody.data;
      const message = body.message;

      const userID = request.identity.userID;
      const requestedDate = body.date;
      const mealId = body.mealId && UUID_PATTERN.test(body.mealId) ? body.mealId : null;
      const wantsStream =
        body.stream !== false &&
        (body.stream === true ||
          String(request.headers.accept || "").includes("text/event-stream") ||
          body.stream === undefined);

      const [profile, todayContext, trendContext, memory, targetMeal, recentHistory] =
        await Promise.all([
          repository.getProfile(userID),
          buildTodayResponse(userID, requestedDate),
          buildTrendResponse(userID, 20),
          repository.getMemory(userID),
          mealId ? repository.getMealById(userID, mealId) : Promise.resolve(null),
          repository.listRecentConversations(userID, 8),
        ]);
      const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";

      const controller = new AbortController();
      const onClose = () => {
        if (!reply.raw.writableFinished) controller.abort();
      };
      reply.raw.on("close", onClose);
      request.raw.on("aborted", onClose);

      if (!wantsStream) {
        let releaseSlot = null;
        const releaseLaneSlot = () => {
          const fn = releaseSlot;
          releaseSlot = null;
          fn?.();
        };
        try {
          releaseSlot = await longAiQueue.acquire(controller.signal);
          const quota = await repository.consumeAIQuota(userID, config.aiDailyLimit, tz);
          if (!quota.allowed) {
            return reply.code(429).send({ error: "今日 AI 助手额度已用完" });
          }
          await repository.saveConversationTurn(userID, {
            role: "user",
            mode: "chat",
            content: message,
          });
          const result = await runAssistantChat({
            message,
            todayContext,
            trendContext,
            userMemory: memory.summaryText,
            targetMeal,
            recentHistory,
            apiKey: config.aiKey,
            model: config.aiModel,
            baseURL: config.aiBaseURL,
            timeoutMs: aiTimeoutMs,
            fetchImpl,
            signal: controller.signal,
          });
          releaseLaneSlot();
          const saved = await repository.saveConversationTurn(userID, {
            role: "assistant",
            mode: "chat",
            content: result.reply,
            cardPayload: result.card,
          });
          return {
            messageId: saved.id,
            reply: result.reply,
            card: result.card,
            quota: {
              dailyLimit: quota.dailyLimit,
              usedToday: quota.usedToday,
              remaining: quota.remaining,
            },
          };
        } catch (error) {
          if (error?.code === "QUEUE_FULL")
            return reply.code(503).send({ error: "AI 助手繁忙，请稍后重试" });
          request.log.error(error);
          return reply.code(502).send({ error: "AI 助手暂时不可用，请稍后重试" });
        } finally {
          releaseLaneSlot();
          reply.raw.off("close", onClose);
          request.raw.off("aborted", onClose);
        }
      }

      // SSE Streaming Response (`text/event-stream`)
      let releaseSlot = null;
      const releaseLaneSlot = () => {
        const fn = releaseSlot;
        releaseSlot = null;
        fn?.();
      };
      let quota = null;
      try {
        releaseSlot = await longAiQueue.acquire(controller.signal);
        quota = await repository.consumeAIQuota(userID, config.aiDailyLimit, tz);
        if (!quota.allowed) {
          releaseLaneSlot();
          return reply.code(429).send({ error: "今日 AI 助手额度已用完" });
        }
      } catch (error) {
        releaseLaneSlot();
        reply.raw.off("close", onClose);
        request.raw.off("aborted", onClose);
        if (error?.code === "QUEUE_FULL")
          return reply.code(503).send({ error: "AI 助手繁忙，请稍后重试" });
        return reply.code(499).send({ error: "请求已取消" });
      }

      reply.hijack();
      const headers = {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "strict-origin-when-cross-origin",
      };
      if (corsOrigin) headers["Access-Control-Allow-Origin"] = corsOrigin;
      reply.raw.writeHead(200, headers);

      try {
        await repository.saveConversationTurn(userID, {
          role: "user",
          mode: "chat",
          content: message,
        });
        const result = await runAssistantChat({
          message,
          todayContext,
          trendContext,
          userMemory: memory.summaryText,
          targetMeal,
          recentHistory,
          apiKey: config.aiKey,
          model: config.aiModel,
          baseURL: config.aiBaseURL,
          timeoutMs: aiTimeoutMs,
          fetchImpl,
          signal: controller.signal,
          onDelta: (text) => writeSseEvent(reply.raw, "delta", { text }),
        });
        releaseLaneSlot();

        if (result.card) {
          writeSseEvent(reply.raw, "card", result.card);
        }
        const saved = await repository.saveConversationTurn(userID, {
          role: "assistant",
          mode: "chat",
          content: result.reply,
          cardPayload: result.card,
        });
        writeSseEvent(reply.raw, "done", {
          messageId: saved.id,
          quota: {
            dailyLimit: quota.dailyLimit,
            usedToday: quota.usedToday,
            remaining: quota.remaining,
          },
        });
      } catch (error) {
        if (!controller.signal.aborted) {
          request.log.error(error);
          writeSseEvent(reply.raw, "error", { error: "AI 助手暂时不可用，请稍后重试" });
        }
      } finally {
        releaseLaneSlot();
        reply.raw.off("close", onClose);
        request.raw.off("aborted", onClose);
        if (!reply.raw.writableEnded) reply.raw.end();
      }
    },
  );

  // -------------------------------------------------------------------------
  // Smart Low-Noise Reminders & Web Push
  // -------------------------------------------------------------------------

  app.post("/api/v1/push/subscribe", async (request, reply) => {
    const body = request.body && typeof request.body === "object" ? request.body : {};
    const sub =
      body.subscription && typeof body.subscription === "object" ? body.subscription : body;
    const endpoint = String(sub.endpoint || "").trim();
    const p256dh = String(sub.keys?.p256dh || "").trim();
    const auth = String(sub.keys?.auth || "").trim();
    if (!endpoint || !p256dh || !auth) {
      return reply.code(400).send({ error: "推送订阅信息缺少 endpoint 或 keys" });
    }
    try {
      await validatePushEndpoint(endpoint, {
        allowedHosts: config.pushAllowedHosts,
        lookup: pushLookup,
      });
    } catch {
      return reply.code(400).send({ error: "推送 endpoint URL 无效或不受支持" });
    }
    const saved = await repository.upsertPushSubscription(request.identity.userID, {
      endpoint,
      p256dh,
      auth,
      deviceId: request.identity.deviceID,
      userAgent: String(body.userAgent || request.headers["user-agent"] || "").slice(0, 240),
    });
    return reply.code(201).send({
      ok: true,
      id: saved.id,
      vapidPublicKey: config.vapidPublicKey || "",
    });
  });

  app.get("/api/v1/reminders", async (request) => {
    const [rule, subs] = await Promise.all([
      repository.getReminderRule(request.identity.userID),
      repository.listPushSubscriptions(request.identity.userID),
    ]);
    return {
      rule: {
        enabled: rule.enabled,
        maxPerDay: rule.maxPerDay,
        lunchTime: rule.lunchTime,
        dinnerTime: rule.dinnerTime,
        quietStart: rule.quietStart,
        quietEnd: rule.quietEnd,
        skipIfLogged: rule.skipIfLogged,
        timezone: rule.timezone,
        sentCountToday: rule.sentCountToday,
        sentSlotsToday: rule.sentSlotsToday,
      },
      vapidPublicKey: config.vapidPublicKey || "",
      pushSubscribed: subs.length > 0,
      subscriptionCount: subs.length,
    };
  });

  app.put("/api/v1/reminders", async (request, reply) => {
    const parsedBody = parseWithSchema(
      UpdateRemindersRequestSchema,
      request.body && typeof request.body === "object" ? request.body : {},
      { reply, fallbackMessage: "提醒规则参数格式无效" },
    );
    if (!parsedBody.ok) return;
    const body = parsedBody.data;
    const [updated, subs] = await Promise.all([
      repository.updateReminderRule(request.identity.userID, {
        enabled: body.enabled,
        maxPerDay: body.maxPerDay,
        lunchTime: body.lunchTime,
        dinnerTime: body.dinnerTime,
        quietStart: body.quietStart,
        quietEnd: body.quietEnd,
        skipIfLogged: body.skipIfLogged,
        timezone: body.timezone,
      }),
      repository.listPushSubscriptions(request.identity.userID),
    ]);
    return {
      rule: {
        enabled: updated.enabled,
        maxPerDay: updated.maxPerDay,
        lunchTime: updated.lunchTime,
        dinnerTime: updated.dinnerTime,
        quietStart: updated.quietStart,
        quietEnd: updated.quietEnd,
        skipIfLogged: updated.skipIfLogged,
        timezone: updated.timezone,
        sentCountToday: updated.sentCountToday,
        sentSlotsToday: updated.sentSlotsToday,
      },
      vapidPublicKey: config.vapidPublicKey || "",
      pushSubscribed: subs.length > 0,
      subscriptionCount: subs.length,
    };
  });

  // -------------------------------------------------------------------------
  // Phase 2: Weekly Schedule, Pre-Feast Buffer, AI Recipes & Grocery List
  // -------------------------------------------------------------------------

  async function applySingleScheduleDayUpdate(userID, profile, rawInput) {
    const planDate = String(rawInput.planDate ?? rawInput.date ?? "").trim();
    if (!isValidIsoDate(planDate)) {
      const err = new Error("planDate 格式需为 YYYY-MM-DD");
      err.statusCode = 400;
      throw err;
    }
    if (rawInput.dayType !== undefined && !DAY_TYPES.includes(rawInput.dayType)) {
      const err = new Error("dayType 仅支持 training 或 rest");
      err.statusCode = 400;
      throw err;
    }
    if (rawInput.eventType !== undefined && !EVENT_TYPES.includes(rawInput.eventType)) {
      const err = new Error("eventType 仅支持 normal、feast 或 travel");
      err.statusCode = 400;
      throw err;
    }

    const [existingSchedule, existingDayStatus, activeRemediation] = await Promise.all([
      repository.getWeeklySchedule(userID, planDate),
      repository.getDayStatus(userID, planDate),
      repository.getActiveRemediationPlan(userID, planDate),
    ]);

    const nextDayType =
      rawInput.dayType ?? existingSchedule?.dayType ?? existingDayStatus.dayType ?? "rest";
    const nextEventType = rawInput.eventType ?? existingSchedule?.eventType ?? "normal";
    const nextNote =
      rawInput.note !== undefined
        ? String(rawInput.note ?? "")
            .trim()
            .slice(0, 200)
        : (existingSchedule?.note ?? "");

    const dayTargets = calculateDailyTargets(profile, {
      dayType: nextDayType,
      remediationDeltaKcal: activeRemediation?.dailyDeltaKcal || 0,
    });

    let requestedBufferKcal = 0;
    let storedBufferKcal = 0;
    if (nextEventType === "feast") {
      requestedBufferKcal = Math.max(
        0,
        Math.round(Number(rawInput.bufferKcal ?? existingSchedule?.bufferKcal ?? 0)),
      );
      if (requestedBufferKcal > 0) {
        const bufferCheck = computePreFeastBuffer({
          profile,
          baseTargetKcal: dayTargets.kcal,
          requestedBufferKcal,
          dayType: nextDayType,
        });
        storedBufferKcal = bufferCheck.cappedBufferKcal;
      }
    }

    const saved = await repository.upsertWeeklySchedule(userID, {
      planDate,
      dayType: nextDayType,
      eventType: nextEventType,
      bufferKcal: storedBufferKcal,
      note: nextNote,
    });
    // Keep day_statuses.dayType strictly synchronized with weekly_schedules
    await repository.upsertDayStatus(userID, planDate, { dayType: nextDayType });

    return buildWeeklyScheduleDayView({
      profile,
      planDate,
      scheduleRow: saved,
      dayStatusRow: {
        date: planDate,
        dayType: nextDayType,
        dayStatus: existingDayStatus.dayStatus,
      },
      remediationDeltaKcal: activeRemediation?.dailyDeltaKcal || 0,
      requestedBufferOverride: requestedBufferKcal,
    });
  }

  app.get("/api/v1/plan/week", async (request, reply) => {
    const rawStart = request.query?.startDate ? String(request.query.startDate) : undefined;
    if (rawStart && !isValidIsoDate(rawStart)) {
      return reply.code(400).send({ error: "startDate 格式需为 YYYY-MM-DD" });
    }
    return buildWeeklyPlanResponse(request.identity.userID, rawStart);
  });

  app.put("/api/v1/plan/week/day", async (request, reply) => {
    const parsedBody = parseWithSchema(
      UpdateScheduleDayRequestSchema,
      request.body && typeof request.body === "object" ? request.body : {},
      { reply, fallbackMessage: "排班参数格式无效" },
    );
    if (!parsedBody.ok) return;
    const profile = await repository.getProfile(request.identity.userID);
    const day = await applySingleScheduleDayUpdate(
      request.identity.userID,
      profile,
      parsedBody.data,
    );
    const refTargets = calculateDailyTargets(profile, { dayType: day.dayType });
    const safetyFloors = calculateSafetyFloors(profile, refTargets.baseKcal);
    const today = await buildTodayResponse(request.identity.userID, day.planDate);
    return { day, safetyFloors, today };
  });

  app.put("/api/v1/plan/week/batch", async (request, reply) => {
    const body = request.body && typeof request.body === "object" ? request.body : {};
    if (!Array.isArray(body.days) || body.days.length === 0 || body.days.length > 14) {
      return reply.code(400).send({ error: "请提供 1-14 条有效的周排班变更" });
    }
    const validatedDays = [];
    for (const item of body.days) {
      const parsedDay = parseWithSchema(UpdateScheduleDayRequestSchema, item, {
        reply,
        fallbackMessage: "排班条目格式无效",
      });
      if (!parsedDay.ok) return;
      validatedDays.push(parsedDay.data);
    }
    let weekStartOverride = null;
    if (body.startDate !== undefined && body.startDate !== "") {
      const parsedStart = parseWithSchema(DateKeySchema, String(body.startDate), {
        reply,
        fallbackMessage: "startDate 格式需为 YYYY-MM-DD",
      });
      if (!parsedStart.ok) return;
      weekStartOverride = parsedStart.data;
    }
    const profile = await repository.getProfile(request.identity.userID);
    const updatedDays = [];
    for (const item of validatedDays) {
      updatedDays.push(await applySingleScheduleDayUpdate(request.identity.userID, profile, item));
    }
    const weekStart = weekStartOverride ?? getMondayOfWeek(updatedDays[0].planDate);
    const week = await buildWeeklyPlanResponse(request.identity.userID, weekStart);
    return { updatedDays, week };
  });

  app.post(
    "/api/v1/plan/generate-recipes",
    {
      config: { rateLimit: { max: 12, timeWindow: "1 minute", groupId: "ai-assistant" } },
    },
    async (request, reply) => {
      const body = request.body && typeof request.body === "object" ? request.body : {};
      const rawStart = body.startDate ? String(body.startDate) : undefined;
      if (rawStart && !isValidIsoDate(rawStart)) {
        return reply.code(400).send({ error: "startDate 格式需为 YYYY-MM-DD" });
      }
      if (body.cookingMode !== undefined && !COOKING_MODES.includes(body.cookingMode)) {
        return reply
          .code(400)
          .send({ error: "cookingMode 仅支持 self_cook、mixed 或 takeout_friendly" });
      }
      const [week, memory, profile] = await Promise.all([
        buildWeeklyPlanResponse(request.identity.userID, rawStart),
        repository.getMemory(request.identity.userID),
        repository.getProfile(request.identity.userID),
      ]);

      const preferences = {
        daysCount:
          body.daysCount !== undefined ? clamp(Math.round(Number(body.daysCount) || 7), 1, 7) : 7,
        budgetCny:
          body.budgetCny !== undefined && Number(body.budgetCny) > 0
            ? Math.round(Number(body.budgetCny))
            : null,
        cookingMode: COOKING_MODES.includes(body.cookingMode) ? body.cookingMode : "mixed",
        dislikes: Array.isArray(body.dislikes)
          ? body.dislikes
              .map((d) => String(d).trim())
              .filter(Boolean)
              .slice(0, 12)
          : [],
        includeStaples: body.includeStaples !== false,
      };

      const outcome = await runQueuedAiTask({
        request,
        reply,
        kind: "generate_recipes",
        lane: "long",
        inputHash: null,
        taskFn: ({ signal }) =>
          generateWeeklyRecipesWithAI({
            weekStartDate: week.weekStartDate,
            scheduleDays: week.days,
            preferences,
            profile,
            userMemory: memory.summaryText,
            apiKey: config.aiKey,
            model: config.aiModel,
            baseURL: config.aiBaseURL,
            timeoutMs: aiTimeoutMs,
            fetchImpl,
            signal,
          }),
      });
      if (!outcome.ok) return;
      return { preview: outcome.result, quota: outcome.quota };
    },
  );

  app.post("/api/v1/plan/recipes/save", async (request, reply) => {
    const body = request.body && typeof request.body === "object" ? request.body : {};
    const weekStartDate = String(body.weekStartDate || "").trim();
    if (!isValidIsoDate(weekStartDate)) {
      return reply.code(400).send({ error: "weekStartDate 格式需为 YYYY-MM-DD" });
    }
    const title = String(body.title || "")
      .trim()
      .slice(0, 80);
    if (!title) {
      return reply.code(400).send({ error: "请填写食谱方案标题" });
    }
    if (!Array.isArray(body.days) || body.days.length === 0 || body.days.length > 7) {
      return reply.code(400).send({ error: "请提供 1-7 天有效食谱内容" });
    }

    const normalizedDays = body.days.map((day, idx) => {
      const rawDate = String(day?.planDate ?? day?.date ?? addDays(weekStartDate, idx)).trim();
      const planDate = isValidIsoDate(rawDate) ? rawDate : addDays(weekStartDate, idx);
      const meals = (Array.isArray(day?.meals) ? day.meals : []).map((m) => ({
        mealSlot: MEAL_SLOTS.includes(m?.mealSlot) ? m.mealSlot : "lunch",
        title: String(m?.title || "均衡餐")
          .trim()
          .slice(0, 80),
        kcal: round1(Math.max(0, Number(m?.kcal) || 0)),
        proteinG: round1(Math.max(0, Number(m?.proteinG) || 0)),
        carbsG: round1(Math.max(0, Number(m?.carbsG) || 0)),
        fatG: round1(Math.max(0, Number(m?.fatG) || 0)),
        prepMinutes:
          Number.isFinite(Number(m?.prepMinutes)) && Number(m.prepMinutes) >= 0
            ? Math.round(Number(m.prepMinutes))
            : null,
        cookingNote: m?.cookingNote ? String(m.cookingNote).trim().slice(0, 120) : null,
        ingredients: (Array.isArray(m?.ingredients) ? m.ingredients : [])
          .map((ing) => {
            const name = String(ing?.name || "")
              .trim()
              .slice(0, 60);
            const edibleGrams = round1(Math.max(0, Number(ing?.edibleGrams ?? ing?.grams) || 0));
            if (!name || edibleGrams <= 0) return null;
            return {
              name,
              category: inferGroceryCategory(name, ing?.category),
              edibleGrams,
              ediblePct: inferEdiblePct(name, ing?.ediblePct),
            };
          })
          .filter(Boolean),
      }));
      return {
        planDate,
        weekday: getIsoWeekday(planDate),
        dayType: DAY_TYPES.includes(day?.dayType) ? day.dayType : "rest",
        eventType: EVENT_TYPES.includes(day?.eventType) ? day.eventType : "normal",
        targetKcal: Math.round(Number(day?.targetKcal) || 0),
        totalKcal: round1(meals.reduce((s, m) => s + m.kcal, 0)),
        totalProteinG: round1(meals.reduce((s, m) => s + m.proteinG, 0)),
        totalCarbsG: round1(meals.reduce((s, m) => s + m.carbsG, 0)),
        totalFatG: round1(meals.reduce((s, m) => s + m.fatG, 0)),
        meals,
      };
    });

    const existingChecked = new Map();
    if (Array.isArray(body.groceryList)) {
      for (const item of body.groceryList) {
        if (item?.id && item?.checked) existingChecked.set(String(item.id), true);
      }
    }
    const groceryList =
      Array.isArray(body.groceryList) && body.groceryList.length > 0
        ? body.groceryList.map((g, idx) => {
            const cat = inferGroceryCategory(g.name, g.category);
            return {
              id: String(g.id || `groc_${idx + 1}`),
              name: String(g.name || "食材")
                .trim()
                .slice(0, 60),
              category: cat,
              categoryLabel: String(g.categoryLabel || GROCERY_CATEGORY_LABELS[cat] || ""),
              edibleGrams: round1(Math.max(0, Number(g.edibleGrams) || 0)),
              ediblePct: inferEdiblePct(g.name, g.ediblePct),
              purchaseGrams: Math.max(
                1,
                Math.ceil(Number(g.purchaseGrams) || Number(g.edibleGrams) || 1),
              ),
              checked: Boolean(g.checked),
              usedInDays: Array.isArray(g.usedInDays) ? g.usedInDays.map(String) : [],
            };
          })
        : aggregateGroceryList(normalizedDays, existingChecked);

    const preferences = {
      daysCount: clamp(
        Math.round(Number(body.preferences?.daysCount) || normalizedDays.length),
        1,
        7,
      ),
      budgetCny:
        body.preferences?.budgetCny != null && Number(body.preferences.budgetCny) > 0
          ? Math.round(Number(body.preferences.budgetCny))
          : null,
      cookingMode: COOKING_MODES.includes(body.preferences?.cookingMode)
        ? body.preferences.cookingMode
        : "mixed",
      dislikes: Array.isArray(body.preferences?.dislikes)
        ? body.preferences.dislikes.map(String).slice(0, 12)
        : [],
      includeStaples: body.preferences?.includeStaples !== false,
    };

    const mealPlan = await repository.createMealPlan(request.identity.userID, {
      weekStartDate,
      title,
      summary: body.summary ? String(body.summary).trim().slice(0, 200) : null,
      preferences,
      days: normalizedDays,
      groceryList,
    });
    return reply.code(201).send({ mealPlan });
  });

  app.get("/api/v1/plan/recipes", async (request, reply) => {
    const weekStartDate = request.query?.weekStartDate
      ? String(request.query.weekStartDate)
      : undefined;
    if (weekStartDate && !isValidIsoDate(weekStartDate)) {
      return reply.code(400).send({ error: "weekStartDate 格式需为 YYYY-MM-DD" });
    }
    const mealPlans = await repository.listMealPlans(request.identity.userID, { weekStartDate });
    return { mealPlans };
  });

  app.patch("/api/v1/plan/recipes/:id/grocery", async (request, reply) => {
    const planID = String(request.params.id || "");
    if (!UUID_PATTERN.test(planID)) return reply.code(400).send({ error: "食谱计划 ID 格式无效" });
    const existing = await repository.getMealPlanById(request.identity.userID, planID);
    if (!existing) return reply.code(404).send({ error: "食谱计划不存在" });

    const body = request.body && typeof request.body === "object" ? request.body : {};
    const updates = new Map();
    if (Array.isArray(body.items)) {
      for (const item of body.items) {
        if (item?.id !== undefined) updates.set(String(item.id), Boolean(item.checked));
      }
    } else if (body.itemId !== undefined) {
      updates.set(String(body.itemId), Boolean(body.checked));
    } else {
      return reply.code(400).send({ error: "请提供 itemId/checked 或 items 更新列表" });
    }

    let matchedAny = false;
    const nextGrocery = existing.groceryList.map((item) => {
      if (updates.has(item.id)) {
        matchedAny = true;
        return { ...item, checked: updates.get(item.id) };
      }
      return item;
    });
    if (!matchedAny) {
      return reply.code(404).send({ error: "未找到指定的采买项" });
    }

    const updated = await repository.updateMealPlanGrocery(
      request.identity.userID,
      planID,
      nextGrocery,
    );
    return { mealPlan: updated };
  });

  app.post(
    "/api/v1/assistant/plan-command",
    {
      config: { rateLimit: { max: 20, timeWindow: "1 minute", groupId: "ai-assistant" } },
    },
    async (request, reply) => {
      const body = request.body && typeof request.body === "object" ? request.body : {};
      const command = String(body.command || "").trim();
      if (!command || command.length > 500) {
        return reply.code(400).send({ error: "请输入 1-500 字的排班调整指令" });
      }
      const rawStart = body.startDate ? String(body.startDate) : undefined;
      if (rawStart && !isValidIsoDate(rawStart)) {
        return reply.code(400).send({ error: "startDate 格式需为 YYYY-MM-DD" });
      }

      const userID = request.identity.userID;
      const profile = await repository.getProfile(userID);
      const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
      const todayDate = formatDateInTimeZone(new Date(), tz);
      const thisMonday = getMondayOfWeek(todayDate);
      const resolvedStart =
        (!rawStart || rawStart === thisMonday) && /下周/.test(command)
          ? addDays(thisMonday, 7)
          : rawStart;
      const week = await buildWeeklyPlanResponse(userID, resolvedStart);

      let parsedResult;
      let quota;
      if (config.aiKey) {
        const outcome = await runQueuedAiTask({
          request,
          reply,
          kind: "plan_command",
          lane: "fast",
          inputHash: null,
          taskFn: ({ signal }) =>
            parsePlanCommandWithAI({
              command,
              weekStartDate: week.weekStartDate,
              existingDays: week.days,
              profile,
              apiKey: config.aiKey,
              model: config.aiModel,
              baseURL: config.aiBaseURL,
              timeoutMs: aiTimeoutMs,
              fetchImpl,
              signal,
            }),
        });
        if (!outcome.ok) return;
        parsedResult = outcome.result;
        quota = outcome.quota;
      } else {
        parsedResult = await parsePlanCommandWithAI({
          command,
          weekStartDate: week.weekStartDate,
          existingDays: week.days,
          apiKey: "",
        });
        quota = await repository.peekAIQuota(userID, config.aiDailyLimit, tz);
      }

      const existingByDate = new Map(week.days.map((d) => [d.planDate, d]));
      const warnings = [];
      const changes = [];

      for (const proposed of parsedResult.proposedDays) {
        const beforeDay = existingByDate.get(proposed.planDate);
        if (!beforeDay) continue;
        const nextDayType = DAY_TYPES.includes(proposed.dayType)
          ? proposed.dayType
          : beforeDay.dayType;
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

      return {
        preview: {
          weekStartDate: week.weekStartDate,
          summary: parsedResult.summary,
          changes,
          warnings,
        },
        quota,
      };
    },
  );

  // -------------------------------------------------------------------------
  // Phase 2: AMap poi_id Nearby Dining Flywheel & Saved Places
  // -------------------------------------------------------------------------

  app.post(
    "/api/v1/places/nearby",
    {
      config: { rateLimit: { max: 30, timeWindow: "1 minute", groupId: "places-nearby" } },
    },
    async (request, reply) => {
      const body = request.body && typeof request.body === "object" ? request.body : {};
      const lat = Number(body.lat);
      const lng = Number(body.lng);
      if (
        !Number.isFinite(lat) ||
        lat < -90 ||
        lat > 90 ||
        !Number.isFinite(lng) ||
        lng < -180 ||
        lng > 180
      ) {
        return reply.code(400).send({ error: "请提供有效的经纬度坐标 lat / lng" });
      }
      const radiusM = normalizeAmapRadiusM(body.radiusM);
      const types = normalizeAmapTypes(body.types);
      const budgetCny =
        body.budgetCny !== undefined && Number(body.budgetCny) > 0 ? Number(body.budgetCny) : null;
      const requestedDate =
        body.date && isValidIsoDate(String(body.date)) ? String(body.date) : undefined;

      const userID = request.identity.userID;
      const [profile, today, memory, savedRecords] = await Promise.all([
        repository.getProfile(userID),
        buildTodayResponse(userID, requestedDate),
        repository.getMemory(userID),
        repository.listSavedPlaces(userID),
      ]);
      const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";

      const controller = new AbortController();
      const onDisconnect = () => {
        if (!reply.raw.writableFinished && !reply.sent) controller.abort();
      };
      reply.raw.on("close", onDisconnect);
      request.raw.on("aborted", onDisconnect);

      try {
        let amapResult = {
          amapConfigured: amap.configured,
          cacheHit: false,
          coordSystem: "wgs84",
          searchLat: lat,
          searchLng: lng,
          pois: [],
        };
        let notice = null;

        if (!amap.configured) {
          notice = "服务端尚未配置高德检索 Key，已为你展示附近已沉淀的好店白名单。";
        } else {
          try {
            amapResult = await amap.searchNearby({
              lat,
              lng,
              radiusM,
              types,
              signal: controller.signal,
              consumeQuota: () => repository.consumeAmapQuota(userID, amapDailyLimit, tz),
            });
            if (amapResult.quotaExceeded) {
              notice = "今日附近门店实时检索次数已达上限，先为你展示已沉淀的好店白名单。";
            }
          } catch (error) {
            if (!controller.signal.aborted) {
              const safeError = sanitizeAmapError(error, config.amapApiKey);
              request.log.error(
                {
                  err: {
                    name: safeError.name,
                    code: safeError.code,
                    message: safeError.message,
                  },
                },
                "AMap nearby search failed",
              );
            }
            notice = "附近门店实时检索暂时繁忙，先为你展示已沉淀的好店白名单。";
          }
        }

        const amapPoiById = new Map(amapResult.pois.map((p) => [p.poiId, p]));
        const savedByPoiId = new Map(savedRecords.map((p) => [p.poiId, p]));
        const maxSavedRadiusM = Math.max(radiusM, 3000);

        const savedPlaces = savedRecords
          .map((saved) => {
            const livePoi = amapPoiById.get(saved.poiId);
            const distanceM = livePoi
              ? livePoi.distanceM
              : haversineDistanceM(
                  amapResult.searchLat,
                  amapResult.searchLng,
                  saved.lat,
                  saved.lng,
                );
            const chainMatches = matchChainItems(saved.name, saved.category);
            const dishFitScores = saved.dishes.map((d) =>
              computeMacroFitScore({
                kcal: d.kcal,
                proteinG: d.proteinG,
                fatG: d.fatG,
                remainingBudget: today.remaining,
              }),
            );
            const bestFit =
              dishFitScores.length > 0
                ? Math.max(...dishFitScores)
                : chainMatches.length > 0
                  ? Math.max(
                      ...chainMatches.map((c) =>
                        computeMacroFitScore({ ...c, remainingBudget: today.remaining }),
                      ),
                    )
                  : saved.fitnessScore;

            return {
              poiId: saved.poiId,
              placeId: saved.id,
              name: saved.name,
              category: saved.category,
              address: saved.address,
              lat: saved.lat,
              lng: saved.lng,
              distanceM,
              avgCostCny: saved.avgCostCny ?? null,
              businessHours: saved.businessHours || null,
              visited: true,
              visitCount: saved.visitCount,
              lastVisitedAt: saved.lastVisitedAt ?? null,
              fitnessScore: saved.fitnessScore,
              fitScore: clamp(Math.round(bestFit), 15, 100),
              oilRating: saved.oilRating,
              note: saved.note || null,
              dishes: saved.dishes,
              chainMatches,
              aiSuggestion: null,
            };
          })
          .filter((place) => place.distanceM <= maxSavedRadiusM)
          .sort((a, b) => a.distanceM - b.distanceM || b.fitScore - a.fitScore);

        const rawDiscovered = amapResult.pois
          .filter((poi) => !savedByPoiId.has(poi.poiId))
          .filter(
            (poi) => !budgetCny || poi.avgCostCny == null || poi.avgCostCny <= budgetCny * 1.25,
          );

        let aiAdviceMap = new Map();
        if (config.aiKey && rawDiscovered.length > 0 && !controller.signal.aborted) {
          const nonChainPois = rawDiscovered.filter(
            (p) => matchChainItems(p.name, p.category).length === 0,
          );
          if (nonChainPois.length > 0) {
            let releaseSlot = null;
            try {
              releaseSlot = await fastAiQueue.acquire(controller.signal);
              const quota = await repository.consumeAIQuota(userID, config.aiDailyLimit, tz);
              if (quota.allowed) {
                aiAdviceMap = await enrichNearbyPlacesWithAI({
                  pois: nonChainPois,
                  remainingBudget: today.remaining,
                  userMemory: memory.summaryText,
                  apiKey: config.aiKey,
                  model: config.aiModel,
                  baseURL: config.aiBaseURL,
                  timeoutMs: Math.min(aiTimeoutMs, 20_000),
                  fetchImpl,
                  signal: controller.signal,
                });
              }
            } catch {
              // Queue full, client abort, or AI error -> silently fall back to rule-based advice
            } finally {
              releaseSlot?.();
            }
          }
        }

        const discoveredPlaces = rawDiscovered
          .map((poi) => {
            const chainMatches = matchChainItems(poi.name, poi.category);
            const aiAdvice = aiAdviceMap.get(poi.poiId) || null;
            const fallbackAdvice = buildRuleFallbackPlaceAdvice({
              poiName: poi.name,
              category: poi.category,
              avgCostCny: poi.avgCostCny,
              chainMatches,
              remainingBudget: today.remaining,
            });
            const chosen = aiAdvice || fallbackAdvice;
            const fitScore =
              chainMatches.length > 0
                ? Math.max(
                    ...chainMatches.map((c) =>
                      computeMacroFitScore({ ...c, remainingBudget: today.remaining }),
                    ),
                  )
                : chosen.fitnessScore;

            return {
              poiId: poi.poiId,
              placeId: null,
              name: poi.name,
              category: poi.category,
              address: poi.address,
              lat: poi.lat,
              lng: poi.lng,
              distanceM: poi.distanceM,
              avgCostCny: poi.avgCostCny ?? null,
              businessHours: poi.businessHours || null,
              visited: false,
              visitCount: 0,
              lastVisitedAt: null,
              fitnessScore: chosen.fitnessScore,
              fitScore: clamp(Math.round(fitScore), 15, 100),
              oilRating: null,
              note: null,
              dishes: [],
              chainMatches,
              aiSuggestion: chosen.aiSuggestion || null,
            };
          })
          .sort((a, b) => b.fitScore - a.fitScore || a.distanceM - b.distanceM);

        return {
          amapConfigured: amapResult.amapConfigured,
          cacheHit: amapResult.cacheHit,
          coordSystem: amapResult.coordSystem,
          remainingBudget: today.remaining,
          savedPlaces,
          discoveredPlaces,
          places: [...savedPlaces, ...discoveredPlaces],
          notice,
        };
      } finally {
        reply.raw.off("close", onDisconnect);
        request.raw.off("aborted", onDisconnect);
      }
    },
  );

  app.get("/api/v1/places/saved", async (request) => {
    const places = await repository.listSavedPlaces(request.identity.userID);
    return { places };
  });

  app.post("/api/v1/places/saved", async (request, reply) => {
    const body = request.body && typeof request.body === "object" ? request.body : {};
    const poiId = String(body.poiId || "")
      .trim()
      .slice(0, 100);
    const name = String(body.name || "")
      .trim()
      .slice(0, 120);
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (!poiId || !name) return reply.code(400).send({ error: "请提供 poiId 与门店名称 name" });
    if (
      !Number.isFinite(lat) ||
      lat < -90 ||
      lat > 90 ||
      !Number.isFinite(lng) ||
      lng < -180 ||
      lng > 180
    ) {
      return reply.code(400).send({ error: "门店坐标 lat / lng 无效" });
    }
    if (
      body.oilRating !== undefined &&
      body.oilRating !== null &&
      !OIL_TIERS.includes(body.oilRating)
    ) {
      return reply.code(400).send({ error: "oilRating 仅支持 light、normal 或 heavy" });
    }

    const place = await repository.upsertSavedPlace(request.identity.userID, {
      poiId,
      name,
      category: String(body.category || "")
        .trim()
        .slice(0, 100),
      address: String(body.address || "")
        .trim()
        .slice(0, 200),
      lat,
      lng,
      avgCostCny:
        body.avgCostCny != null && Number.isFinite(Number(body.avgCostCny))
          ? Number(body.avgCostCny)
          : null,
      businessHours: body.businessHours ? String(body.businessHours).trim().slice(0, 120) : "",
      fitnessScore:
        body.fitnessScore !== undefined
          ? clamp(Math.round(Number(body.fitnessScore) || 75), 0, 100)
          : 75,
      oilRating: OIL_TIERS.includes(body.oilRating) ? body.oilRating : "normal",
      note: body.note ? String(body.note).trim().slice(0, 240) : "",
    });
    return reply.code(201).send({ place });
  });

  app.delete("/api/v1/places/saved/:poiId", async (request, reply) => {
    const poiId = String(request.params.poiId || "").trim();
    if (!poiId) return reply.code(400).send({ error: "poiId 不能为空" });
    const deleted = await repository.deleteSavedPlace(request.identity.userID, poiId);
    if (!deleted) return reply.code(404).send({ error: "已存门店不存在" });
    return { ok: true, poiId };
  });

  app.post("/api/v1/places/:poiId/dishes", async (request, reply) => {
    const poiId = String(request.params.poiId || "")
      .trim()
      .slice(0, 100);
    if (!poiId) return reply.code(400).send({ error: "poiId 无效" });
    const body = request.body && typeof request.body === "object" ? request.body : {};
    const name = String(body.name || "")
      .trim()
      .slice(0, 100);
    const grams = body.grams !== undefined ? Number(body.grams) : 100;
    const kcal = Number(body.kcal);
    const proteinG = Number(body.proteinG ?? body.protein ?? 0);
    const carbsG = Number(body.carbsG ?? body.carbs ?? 0);
    const fatG = Number(body.fatG ?? body.fat ?? 0);

    if (!name) return reply.code(400).send({ error: "请填写实测菜品名称" });
    if (!Number.isFinite(grams) || grams <= 0 || grams > 5000) {
      return reply.code(400).send({ error: "菜品克重 grams 无效" });
    }
    if (![kcal, proteinG, carbsG, fatG].every((v) => Number.isFinite(v) && v >= 0 && v <= 10_000)) {
      return reply.code(400).send({ error: "菜品营养数值无效" });
    }

    let place = await repository.getSavedPlaceByPoiId(request.identity.userID, poiId);
    if (!place) {
      if (body.place && typeof body.place === "object" && String(body.place.name || "").trim()) {
        const rawLat =
          body.place.lat !== undefined && body.place.lat !== null && body.place.lat !== ""
            ? Number(body.place.lat)
            : NaN;
        const rawLng =
          body.place.lng !== undefined && body.place.lng !== null && body.place.lng !== ""
            ? Number(body.place.lng)
            : NaN;
        const isManualPlace = poiId.startsWith("manual_");
        if ((!Number.isFinite(rawLat) || !Number.isFinite(rawLng)) && !isManualPlace) {
          return reply.code(400).send({ error: "自动收藏门店需提供有效的 place.lat / place.lng" });
        }
        const pLat = Number.isFinite(rawLat) ? rawLat : 0;
        const pLng = Number.isFinite(rawLng) ? rawLng : 0;
        place = await repository.upsertSavedPlace(request.identity.userID, {
          poiId,
          name: String(body.place.name).trim().slice(0, 120),
          category: String(body.place.category || "")
            .trim()
            .slice(0, 100),
          address: String(body.place.address || "")
            .trim()
            .slice(0, 200),
          lat: pLat,
          lng: pLng,
          avgCostCny: body.place.avgCostCny != null ? Number(body.place.avgCostCny) : null,
          businessHours: body.place.businessHours
            ? String(body.place.businessHours).trim().slice(0, 120)
            : "",
          fitnessScore:
            body.place.fitnessScore !== undefined
              ? clamp(Math.round(Number(body.place.fitnessScore) || 75), 0, 100)
              : 75,
          oilRating: OIL_TIERS.includes(body.place.oilRating) ? body.place.oilRating : "normal",
          note: body.place.note ? String(body.place.note).trim().slice(0, 240) : "",
        });
      } else {
        return reply
          .code(404)
          .send({ error: "门店尚未收藏，请先收藏门店或在请求中附带 place 信息" });
      }
    }

    const allowedDishSources = new Set([
      "user_logged",
      "evergreen_chain",
      "ai_estimated",
      "manual",
    ]);
    const rawSource = String(body.source || "user_logged").trim();
    const dishSource = allowedDishSources.has(rawSource) ? rawSource : "user_logged";
    const dish = await repository.addPlaceDish(request.identity.userID, poiId, {
      name,
      grams: round1(grams),
      kcal: round1(kcal),
      proteinG: round1(proteinG),
      carbsG: round1(carbsG),
      fatG: round1(fatG),
      oilNote: String(body.oilNote || "")
        .trim()
        .slice(0, 120),
      source: dishSource,
    });
    const updatedPlace = await repository.getSavedPlaceByPoiId(request.identity.userID, poiId);
    return reply.code(201).send({ place: updatedPlace, dish });
  });

  app.delete("/api/v1/places/:poiId/dishes/:dishId", async (request, reply) => {
    const poiId = String(request.params.poiId || "").trim();
    const dishId = String(request.params.dishId || "").trim();
    if (!poiId || !UUID_PATTERN.test(dishId)) {
      return reply.code(400).send({ error: "门店或菜品 ID 格式无效" });
    }
    const deleted = await repository.deletePlaceDish(request.identity.userID, poiId, dishId);
    if (!deleted) return reply.code(404).send({ error: "菜品记录不存在" });
    return { ok: true, id: dishId };
  });

  app.post("/api/v1/places/:poiId/dishes/:dishId/log", async (request, reply) => {
    const poiId = String(request.params.poiId || "").trim();
    const dishId = String(request.params.dishId || "").trim();
    if (!poiId || !UUID_PATTERN.test(dishId)) {
      return reply.code(400).send({ error: "门店或菜品 ID 格式无效" });
    }
    const [place, dish, profile] = await Promise.all([
      repository.getSavedPlaceByPoiId(request.identity.userID, poiId),
      repository.getPlaceDishById(request.identity.userID, poiId, dishId),
      repository.getProfile(request.identity.userID),
    ]);
    if (!place || !dish) return reply.code(404).send({ error: "门店或实测菜品不存在" });

    const body = request.body && typeof request.body === "object" ? request.body : {};
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const rawDate = body.logDate ?? body.date;
    const logDate = rawDate ? String(rawDate) : formatDateInTimeZone(new Date(), tz);
    if (!isValidIsoDate(logDate))
      return reply.code(400).send({ error: "logDate 格式需为 YYYY-MM-DD" });

    const scale = Number.isFinite(Number(body.scale)) ? clamp(Number(body.scale), 0.25, 5) : 1;
    const mealSlot = MEAL_SLOTS.includes(body.mealSlot) ? body.mealSlot : "lunch";
    const oil = normalizeOilSelection(
      body.oilTier ?? place.oilRating ?? "normal",
      body.rinsed ?? false,
    );

    const scaledItem = {
      id: randomUUID(),
      name: dish.name,
      foodId: null,
      foodTier: 0,
      state: "ready_to_eat",
      weightBasis: "edible",
      grams: round1(dish.grams * scale),
      rawEquivGrams: null,
      yieldFactor: null,
      ediblePct: 100,
      porosityClass: "none",
      oilTier: oil.oilTier,
      rinsed: oil.rinsed,
      absorbedOilG: 0,
      kcal: round1(dish.kcal * scale),
      proteinG: round1(dish.proteinG * scale),
      carbsG: round1(dish.carbsG * scale),
      fatG: round1(dish.fatG * scale),
      source: "saved_place",
      needsConfirmation: false,
      verificationNotes: dish.oilNote
        ? [`门店实测：${dish.oilNote}`]
        : [`来自好店「${place.name}」`],
    };

    const meal = await repository.createMeal(request.identity.userID, {
      logDate,
      mealSlot,
      title: `${place.name} · ${dish.name}`.slice(0, 100),
      loggedAt: new Date().toISOString(),
      source: "saved_place",
      confidence: "high",
      oilTier: oil.oilTier,
      rinsed: oil.rinsed,
      totalGrams: scaledItem.grams,
      kcal: scaledItem.kcal,
      proteinG: scaledItem.proteinG,
      carbsG: scaledItem.carbsG,
      fatG: scaledItem.fatG,
      note: String(body.note || dish.oilNote || `好店复点：${place.name}`)
        .trim()
        .slice(0, 300),
      photoUrl: null,
      items: [scaledItem],
    });
    const updatedPlace = await repository.incrementSavedPlaceVisit(request.identity.userID, poiId);
    return reply.code(201).send({ meal, place: updatedPlace });
  });

  // -------------------------------------------------------------------------
  // Phase 2: Cross-Week Hidden Pattern Insights & Low-Pressure Weekly Review
  // -------------------------------------------------------------------------

  async function buildWeeklyInsightsResponse(userID, rawDate) {
    const profile = await repository.getProfile(userID);
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const todayDate = formatDateInTimeZone(new Date(), tz);
    const refDate = rawDate || todayDate;
    const weekStartDate = getMondayOfWeek(refDate);
    const weekEndDate = addDays(weekStartDate, 6);
    const weekKey = getIsoWeekKey(refDate);
    const lookbackStart = addDays(refDate, -27);

    const [mealsLast28d, weightLogsList, statusRows, scheduleRows, dismissed] = await Promise.all([
      repository.listMealsInRange(userID, lookbackStart, weekEndDate),
      repository.listWeightLogs(userID),
      repository.getDayStatusesInRange(userID, lookbackStart, weekEndDate),
      repository.listWeeklySchedules(userID, lookbackStart, weekEndDate),
      repository.isInsightDismissed(userID, weekKey),
    ]);

    const dayStatusesByDate = new Map(statusRows.map((s) => [s.date, s]));
    const schedulesByDate = new Map(scheduleRows.map((s) => [s.planDate, s]));
    const mealsInWeek = mealsLast28d.filter(
      (m) => m.logDate >= weekStartDate && m.logDate <= weekEndDate,
    );

    const adherence = computeWeeklyAdherence({
      weekStartDate,
      todayDate: refDate,
      profile,
      mealsInWeek,
      dayStatusesByDate,
      schedulesByDate,
    });
    const patternAnalysis = detectHiddenPatterns({
      todayDate: refDate,
      profile,
      mealsLast28d,
      weightLogs: weightLogsList,
      dayStatusesByDate,
      schedulesByDate,
    });
    const summaryLines = buildWeeklySummaryLines({ adherence, patternAnalysis });

    return {
      weekKey,
      weekStartDate,
      weekEndDate,
      dismissed,
      adherence,
      patternAnalysis,
      summaryLines,
    };
  }

  function extractScannedLabelsFromHistory(historyRows) {
    const labels = [];
    for (const row of historyRows || []) {
      const cp = row?.cardPayload;
      if (!cp || typeof cp !== "object") continue;
      if ((cp.type === "food_label_preview" || cp.type === "ocr_label_preview") && cp.payload) {
        labels.push(cp.payload);
      } else if (cp.type === "card_bundle" && Array.isArray(cp.cards)) {
        for (const c of cp.cards) {
          if ((c?.type === "food_label_preview" || c?.type === "ocr_label_preview") && c?.payload) {
            labels.push(c.payload);
          }
        }
      }
    }
    return labels.slice(-6);
  }

  app.post(
    "/api/v1/assistant/agent",
    {
      config: { rateLimit: { max: 20, timeWindow: "1 minute", groupId: "ai-assistant" } },
    },
    async (request, reply) => {
      if (!config.aiKey && !config.aiVisionKey) {
        return reply.code(503).send({ error: "AI 助手尚未配置 API Key" });
      }

      const controller = new AbortController();
      const socket = request.raw.socket ?? reply.raw.socket ?? null;
      const onClose = () => {
        if (!reply.raw.writableFinished) controller.abort();
      };
      reply.raw.on("close", onClose);
      request.raw.on("aborted", onClose);
      socket?.on("close", onClose);

      let releaseSlot = null;
      const releaseLaneSlot = () => {
        const fn = releaseSlot;
        releaseSlot = null;
        fn?.();
      };
      let releaseImageBudget = () => {};
      let hijacked = false;

      try {
        try {
          releaseSlot = await longAiQueue.acquire(controller.signal);
        } catch (error) {
          if (error?.code === "QUEUE_FULL")
            return reply.code(503).send({ error: "AI 助手繁忙，请稍后重试" });
          return reply.code(499).send({ error: "请求已取消" });
        }

        const isMultipart = typeof request.isMultipart === "function" && request.isMultipart();
        const parsed = await readMultipartOrJson(request, {
          imageBudget: isMultipart ? imageBudget : null,
          signal: controller.signal,
        });
        releaseImageBudget = parsed.releaseImageBudget;
        const fields = parsed.fields;
        const images = parsed.images;
        let imageBuffer = parsed.imageBuffer;
        const imageMime = parsed.imageMime;
        const releaseBufferedImages = () => {
          images.length = 0;
          imageBuffer = null;
          releaseImageBudget();
        };

        const message = String(fields.message ?? fields.description ?? fields.text ?? "").trim();
        if (!message && images.length === 0) {
          return reply.code(400).send({ error: "请输入你想说的话或上传图片" });
        }
        if (message.length > 2000) {
          return reply.code(400).send({ error: "输入内容不能超过 2000 字" });
        }

        const aiEndpoint = resolveAiEndpoint(config, { hasImage: images.length > 0 });
        if (aiEndpoint.visionUnsupported) {
          return reply
            .code(422)
            .send({ error: aiEndpoint.errorMessage, code: "VISION_MODEL_REQUIRED" });
        }
        if (!aiEndpoint.apiKey) {
          return reply.code(503).send({ error: "AI 助手尚未配置 API Key" });
        }

        const userID = request.identity.userID;
        const requestedDate =
          fields.date && isValidIsoDate(String(fields.date)) ? String(fields.date) : undefined;
        const viewingDate =
          fields.viewingDate && isValidIsoDate(String(fields.viewingDate))
            ? String(fields.viewingDate)
            : null;
        const mealSlot = MEAL_SLOTS.includes(fields.mealSlot) ? fields.mealSlot : "lunch";
        const oil = normalizeOilSelection(
          fields.oilTier,
          fields.rinsed === true || fields.rinsed === "true",
        );
        const mealId =
          fields.mealId && UUID_PATTERN.test(String(fields.mealId)) ? String(fields.mealId) : null;
        const draftSummary = String(fields.draftSummary || "")
          .trim()
          .slice(0, 400);
        const deepThink =
          fields.deepThink === true || fields.deepThink === "true"
            ? true
            : fields.deepThink === false || fields.deepThink === "false"
              ? false
              : undefined;
        const predictedDeepThink = resolveDeepThinkMode({ deepThink, message });
        const rawLat = fields.lat !== undefined && fields.lat !== "" ? Number(fields.lat) : NaN;
        const rawLng = fields.lng !== undefined && fields.lng !== "" ? Number(fields.lng) : NaN;
        const userCoords =
          Number.isFinite(rawLat) &&
          Math.abs(rawLat) <= 90 &&
          Number.isFinite(rawLng) &&
          Math.abs(rawLng) <= 180
            ? { lat: rawLat, lng: rawLng }
            : null;
        const wantsStream =
          fields.stream !== false &&
          fields.stream !== "false" &&
          (fields.stream === true ||
            fields.stream === "true" ||
            String(request.headers.accept || "").includes("text/event-stream") ||
            fields.stream === undefined);

        const turnStartedAt = Date.now();
        const profile = await repository.getProfile(userID);
        const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
        const realTodayDate = formatDateInTimeZone(new Date(), tz);
        const isProd = config.nodeEnv === "production";
        // In production, never let a stale/cached client's browsed date hijack "今天".
        const targetDate = isProd ? realTodayDate : requestedDate || realTodayDate;
        const effectiveViewingDate =
          viewingDate || (requestedDate && requestedDate !== targetDate ? requestedDate : null);
        const yesterdayDate = addDays(targetDate, -1);
        const thisMonday = getMondayOfWeek(targetDate);
        const nextMonday = addDays(thisMonday, 7);
        const nextWeekEnd = addDays(nextMonday, 6);
        const trendLookbackStart = addDays(realTodayDate, -45);
        const todayWeekStart = addDays(targetDate, -6);

        const mealStart = todayWeekStart < trendLookbackStart ? todayWeekStart : trendLookbackStart;
        const mealEnd = targetDate > realTodayDate ? targetDate : realTodayDate;
        const statusStart = [trendLookbackStart, yesterdayDate, thisMonday].sort()[0];
        const statusEnd = [realTodayDate, targetDate, nextWeekEnd].sort().at(-1);
        const scheduleStart = yesterdayDate < thisMonday ? yesterdayDate : thisMonday;
        const scheduleEnd = nextWeekEnd;

        const [
          allMeals,
          allDayStatuses,
          allSchedules,
          allMealPlans,
          activeRemediation,
          weightLogs,
          memory,
          targetMeal,
          recentHistory,
          teamFoods,
          templates,
          savedPlaces,
        ] = await Promise.all([
          repository.listMealsInRange(userID, mealStart, mealEnd),
          repository.getDayStatusesInRange(userID, statusStart, statusEnd),
          repository.listWeeklySchedules(userID, scheduleStart, scheduleEnd),
          repository.listMealPlans(userID, { weekStartDates: [thisMonday, nextMonday] }),
          repository.getActiveRemediationPlan(userID, targetDate),
          repository.listWeightLogs(userID),
          repository.getMemory(userID),
          mealId ? repository.getMealById(userID, mealId) : Promise.resolve(null),
          repository.listRecentConversations(userID, 12),
          repository.listTeamFoods(userID),
          repository.listTemplates(userID),
          repository.listSavedPlaces(userID),
        ]);
        const yesterdayMeals = allMeals.filter((m) => m.logDate === yesterdayDate);
        const [todayContext, trendContext, weekContext, nextWeekContext] = await Promise.all([
          buildTodayResponse(userID, targetDate, {
            profile,
            weekMeals: allMeals,
            dayStatuses: allDayStatuses,
            weekSchedules: allSchedules,
            activeRemediation,
          }),
          buildTrendResponse(userID, 20, {
            profile,
            weightLogs,
            meals: allMeals,
            dayStatuses: allDayStatuses,
          }),
          buildWeeklyPlanResponse(userID, thisMonday, {
            profile,
            schedules: allSchedules,
            dayStatuses: allDayStatuses,
            mealPlans: allMealPlans,
            activeRemediation,
          }),
          buildWeeklyPlanResponse(userID, nextMonday, {
            profile,
            schedules: allSchedules,
            dayStatuses: allDayStatuses,
            mealPlans: allMealPlans,
            activeRemediation,
          }),
        ]);
        const scannedLabels = extractScannedLabelsFromHistory(recentHistory);

        let latestQuota = null;

        const contextLoaders = {
          listSavedPlaces: () => repository.listSavedPlaces(userID),
          listRecentMeals: () =>
            repository.listMealsInRange(userID, addDays(todayContext.date, -6), todayContext.date),
          listTemplates: () => repository.listTemplates(userID),
          listTeamFoods: () => repository.listTeamFoods(userID),
          searchFoods: ({ q, state, limit }) => repository.searchFoods(userID, { q, state, limit }),
          getWeeklyInsights: () => buildWeeklyInsightsResponse(userID, todayContext.date),
          generateWeeklyRecipes: async ({ week, daysCount, budgetCny, cookingMode, dislikes }) => {
            const nestedQuota = await repository.consumeAIQuota(userID, config.aiDailyLimit);
            if (!nestedQuota.allowed) {
              latestQuota = {
                dailyLimit: nestedQuota.dailyLimit,
                usedToday: nestedQuota.usedToday,
                remaining: nestedQuota.remaining,
              };
              return {
                quotaExhausted: true,
                status: "quota_exhausted",
                reason: "今日 AI 助手额度已用完，暂时无法生成周食谱预览",
              };
            }
            latestQuota = nestedQuota;
            return generateWeeklyRecipesWithAI({
              weekStartDate: week.weekStartDate,
              scheduleDays: week.days,
              preferences: {
                daysCount: clamp(Math.round(Number(daysCount) || 5), 1, 7),
                budgetCny: budgetCny ? Math.round(Number(budgetCny)) : null,
                cookingMode: COOKING_MODES.includes(cookingMode) ? cookingMode : "mixed",
                dislikes: Array.isArray(dislikes) ? dislikes.slice(0, 10) : [],
                includeStaples: true,
              },
              profile,
              userMemory: memory.summaryText,
              apiKey: config.aiKey,
              model: config.aiModel,
              baseURL: config.aiBaseURL,
              timeoutMs: aiTimeoutMs,
              fetchImpl,
              signal: controller.signal,
            });
          },
          searchNearbyPlaces: async ({ lat, lng, budgetCny, radiusM = 1500 }) => {
            const savedRecords = await repository.listSavedPlaces(userID);
            const sanitizeSavedPlace = (
              saved,
              { includeAddress = false, includeChains = false } = {},
            ) => {
              const safeName = sanitizeUntrustedText(saved.name, 100);
              const safeCategory = sanitizeUntrustedText(saved.category, 80);
              const entry = {
                poiId: sanitizeUntrustedText(saved.poiId, 64),
                placeId: saved.id,
                name: safeName,
                category: safeCategory,
                avgCostCny: saved.avgCostCny ?? null,
                visitCount: saved.visitCount,
                dishes: (saved.dishes || []).map((d) => ({
                  ...d,
                  name: sanitizeUntrustedText(d.name, 80),
                })),
              };
              if (includeAddress) {
                entry.address = sanitizeUntrustedText(saved.address, 160);
              }
              if (includeChains) {
                entry.chainMatches = matchChainItems(safeName, safeCategory);
              }
              return entry;
            };
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
              return {
                dataNotice: UNTRUSTED_PLACE_DATA_NOTICE,
                amapConfigured: amap.configured,
                hasCoords: false,
                remainingBudget: todayContext.remaining,
                savedPlaces: savedRecords.map((saved) =>
                  sanitizeSavedPlace(saved, { includeAddress: true, includeChains: true }),
                ),
                discoveredPlaces: [],
                notice: "暂未开启定位，已为你展示常去好店白名单；开启定位后可探索附近新店。",
              };
            }
            let amapResult = { amapConfigured: amap.configured, pois: [] };
            let notice = null;
            if (amap.configured) {
              try {
                amapResult = await amap.searchNearby({
                  lat,
                  lng,
                  radiusM: normalizeAmapRadiusM(radiusM),
                  signal: controller.signal,
                  consumeQuota: () => repository.consumeAmapQuota(userID, amapDailyLimit, tz),
                });
                if (amapResult.quotaExceeded) {
                  notice = "今日附近门店实时检索次数已达上限，先展示你的好店白名单。";
                }
              } catch {
                notice = "附近实时检索暂时繁忙，先展示你的好店白名单。";
              }
            } else {
              notice = "服务端未配置高德检索 Key，已展示好店白名单。";
            }
            const savedIds = new Set(savedRecords.map((s) => s.poiId));
            const discoveredPlaces = (amapResult.pois || [])
              .filter((poi) => !savedIds.has(poi.poiId))
              .filter(
                (poi) => !budgetCny || poi.avgCostCny == null || poi.avgCostCny <= budgetCny * 1.25,
              )
              .slice(0, 6)
              .map((poi) => {
                const safePoiId = sanitizeUntrustedText(poi.poiId, 64);
                const safeName = sanitizeUntrustedText(poi.name, 100);
                const safeCategory = sanitizeUntrustedText(poi.category, 80);
                const safeAddress = sanitizeUntrustedText(poi.address, 160);
                const chainMatches = matchChainItems(safeName, safeCategory);
                const advice = buildRuleFallbackPlaceAdvice({
                  poiName: safeName,
                  category: safeCategory,
                  avgCostCny: poi.avgCostCny,
                  chainMatches,
                  remainingBudget: todayContext.remaining,
                });
                return {
                  poiId: safePoiId,
                  name: safeName,
                  category: safeCategory,
                  address: safeAddress,
                  distanceM: poi.distanceM,
                  avgCostCny: poi.avgCostCny ?? null,
                  fitnessScore: advice.fitnessScore,
                  chainMatches,
                  aiSuggestion: advice.aiSuggestion || null,
                  untrustedData: true,
                };
              });
            return {
              dataNotice: UNTRUSTED_PLACE_DATA_NOTICE,
              amapConfigured: amapResult.amapConfigured,
              hasCoords: true,
              remainingBudget: todayContext.remaining,
              savedPlaces: savedRecords.map((saved) => sanitizeSavedPlace(saved)),
              discoveredPlaces,
              notice,
            };
          },
        };

        const userTurnContent =
          message || (images.length > 1 ? `（上传 ${images.length} 张图片）` : "（上传图片）");
        const packCardPayload = (cardsList) => {
          if (!Array.isArray(cardsList) || cardsList.length === 0) return null;
          if (cardsList.length === 1) return cardsList[0];
          return { type: "card_bundle", cards: cardsList };
        };

        const quota = await repository.consumeAIQuota(userID, config.aiDailyLimit, tz);
        if (!quota.allowed) {
          return reply.code(429).send({ error: "今日 AI 助手额度已用完" });
        }
        latestQuota = quota;

        if (!wantsStream) {
          try {
            const result = await runMealMeterAgent({
              message,
              images,
              imageBuffer,
              imageMime,
              mealSlot,
              oilTier: oil.oilTier,
              rinsed: oil.rinsed,
              draftSummary,
              viewingDate: effectiveViewingDate,
              profile,
              todayContext,
              trendContext,
              weekContext,
              nextWeekContext,
              scannedLabels,
              teamFoods,
              templates,
              savedPlaces,
              yesterdayMeals,
              userCoords,
              userMemory: memory.summaryText,
              targetMeal,
              recentHistory,
              userID,
              repository,
              contextLoaders,
              apiKey: aiEndpoint.apiKey,
              model: aiEndpoint.model,
              baseURL: aiEndpoint.baseURL,
              timeoutMs: aiTimeoutMs,
              fetchImpl,
              signal: controller.signal,
              stream: false,
              deepThink,
              maxOutputTokens: config.aiAgentMaxOutputTokens,
              deepThinkMaxOutputTokens: config.aiAgentDeepThinkMaxOutputTokens,
              retryMaxOutputTokens: config.aiAgentRetryMaxOutputTokens,
              onImagesReleased: releaseBufferedImages,
            });
            releaseLaneSlot();
            releaseBufferedImages();
            const allCards =
              Array.isArray(result.cards) && result.cards.length > 0
                ? result.cards
                : result.card
                  ? [result.card]
                  : [];
            request.log.info({
              event: "agent_turn_summary",
              stream: false,
              deepThinkUsed: Boolean(result.meta?.deepThinkUsed),
              toolCalls: result.toolCalls,
              cardTypes: allCards.map((c) => c.type),
              retriedWithRequired: Boolean(result.meta?.retriedWithRequired),
              usedRemediationFallback: Boolean(result.meta?.usedRemediationFallback),
              teamFoodsCount: teamFoods.length,
              templatesCount: templates.length,
              todayMealsCount: todayContext.meals?.length ?? 0,
              historyTurns: recentHistory.length,
              durationMs: Date.now() - turnStartedAt,
            });
            await repository.saveConversationTurn(userID, {
              role: "user",
              mode: "agent",
              content: userTurnContent,
            });
            const saved = await repository.saveConversationTurn(userID, {
              role: "assistant",
              mode: "agent",
              content: result.reply,
              cardPayload: packCardPayload(allCards),
            });
            return {
              messageId: saved.id,
              reply: result.reply,
              card: result.card,
              cards: allCards,
              toolCalls: result.toolCalls,
              deepThinkUsed: Boolean(result.meta?.deepThinkUsed),
              quota: {
                dailyLimit: latestQuota.dailyLimit,
                usedToday: latestQuota.usedToday,
                remaining: latestQuota.remaining,
              },
            };
          } catch (error) {
            if (error?.name === "AbortError" || controller.signal.aborted) {
              return reply.code(499).send({ error: "请求已取消" });
            }
            request.log.error(error);
            return reply.code(502).send({ error: "AI 助手暂时不可用，请稍后重试" });
          }
        }

        hijacked = true;
        reply.hijack();
        const headers = {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY",
          "Referrer-Policy": "strict-origin-when-cross-origin",
        };
        if (corsOrigin) headers["Access-Control-Allow-Origin"] = corsOrigin;
        reply.raw.writeHead(200, headers);

        try {
          if (predictedDeepThink) {
            writeSseEvent(reply.raw, "status", { text: "正在深度思考…" });
          }
          const result = await runMealMeterAgent({
            message,
            images,
            imageBuffer,
            imageMime,
            mealSlot,
            oilTier: oil.oilTier,
            rinsed: oil.rinsed,
            draftSummary,
            viewingDate: effectiveViewingDate,
            profile,
            todayContext,
            trendContext,
            weekContext,
            nextWeekContext,
            scannedLabels,
            teamFoods,
            templates,
            savedPlaces,
            yesterdayMeals,
            userCoords,
            userMemory: memory.summaryText,
            targetMeal,
            recentHistory,
            userID,
            repository,
            contextLoaders,
            apiKey: aiEndpoint.apiKey,
            model: aiEndpoint.model,
            baseURL: aiEndpoint.baseURL,
            timeoutMs: aiTimeoutMs,
            fetchImpl,
            signal: controller.signal,
            stream: true,
            deepThink,
            maxOutputTokens: config.aiAgentMaxOutputTokens,
            deepThinkMaxOutputTokens: config.aiAgentDeepThinkMaxOutputTokens,
            retryMaxOutputTokens: config.aiAgentRetryMaxOutputTokens,
            onStatus: (text) => writeSseEvent(reply.raw, "status", { text }),
            onDelta: (text) => writeSseEvent(reply.raw, "delta", { text }),
            onImagesReleased: releaseBufferedImages,
          });
          releaseLaneSlot();
          releaseBufferedImages();
          const allCards =
            Array.isArray(result.cards) && result.cards.length > 0
              ? result.cards
              : result.card
                ? [result.card]
                : [];
          request.log.info({
            event: "agent_turn_summary",
            stream: true,
            deepThinkUsed: Boolean(result.meta?.deepThinkUsed),
            toolCalls: result.toolCalls,
            cardTypes: allCards.map((c) => c.type),
            retriedWithRequired: Boolean(result.meta?.retriedWithRequired),
            usedRemediationFallback: Boolean(result.meta?.usedRemediationFallback),
            teamFoodsCount: teamFoods.length,
            templatesCount: templates.length,
            todayMealsCount: todayContext.meals?.length ?? 0,
            historyTurns: recentHistory.length,
            durationMs: Date.now() - turnStartedAt,
          });
          for (const card of allCards) {
            writeSseEvent(reply.raw, "card", card);
          }
          await repository.saveConversationTurn(userID, {
            role: "user",
            mode: "agent",
            content: userTurnContent,
          });
          const saved = await repository.saveConversationTurn(userID, {
            role: "assistant",
            mode: "agent",
            content: result.reply,
            cardPayload: packCardPayload(allCards),
          });
          writeSseEvent(reply.raw, "done", {
            messageId: saved.id,
            toolCalls: result.toolCalls,
            deepThinkUsed: Boolean(result.meta?.deepThinkUsed),
            quota: {
              dailyLimit: latestQuota.dailyLimit,
              usedToday: latestQuota.usedToday,
              remaining: latestQuota.remaining,
            },
          });
        } catch (error) {
          if (!controller.signal.aborted) {
            request.log.error(error);
            writeSseEvent(reply.raw, "error", { error: "AI 助手暂时不可用，请稍后重试" });
          }
        }
      } catch (error) {
        if (error?.name === "AbortError" || controller.signal.aborted) {
          if (!hijacked && !reply.sent) return reply.code(499).send({ error: "请求已取消" });
          return;
        }
        throw error;
      } finally {
        releaseLaneSlot();
        releaseImageBudget();
        reply.raw.off("close", onClose);
        request.raw.off("aborted", onClose);
        socket?.off("close", onClose);
        if (hijacked && !reply.raw.writableEnded) reply.raw.end();
      }
    },
  );

  app.get("/api/v1/assistant/history", async (request) => {
    const rawLimit = Number(request.query?.limit);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(50, Math.round(rawLimit))) : 20;
    const messages = await repository.listRecentConversations(request.identity.userID, limit);
    return { messages };
  });

  app.delete("/api/v1/assistant/history", async (request) => {
    const deleted = await repository.clearConversations(request.identity.userID);
    return { ok: true, deleted };
  });

  app.get("/api/v1/insights/weekly", async (request, reply) => {
    const rawDate = request.query?.date ? String(request.query.date) : undefined;
    if (rawDate && !isValidIsoDate(rawDate)) {
      return reply.code(400).send({ error: "date 格式需为 YYYY-MM-DD" });
    }
    return buildWeeklyInsightsResponse(request.identity.userID, rawDate);
  });

  app.post("/api/v1/insights/dismiss", async (request, reply) => {
    const body = request.body && typeof request.body === "object" ? request.body : {};
    const profile = await repository.getProfile(request.identity.userID);
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";

    let weekKey = body.weekKey ? String(body.weekKey).trim() : "";
    if (weekKey) {
      if (!ISO_WEEK_KEY_PATTERN.test(weekKey)) {
        return reply.code(400).send({ error: "weekKey 格式需为 YYYY-Www（如 2026-W52）" });
      }
    } else {
      const refDate = body.date ? String(body.date) : formatDateInTimeZone(new Date(), tz);
      if (!isValidIsoDate(refDate)) {
        return reply.code(400).send({ error: "date 格式需为 YYYY-MM-DD" });
      }
      weekKey = getIsoWeekKey(refDate);
    }

    const record = await repository.dismissInsight(request.identity.userID, weekKey);
    return { ok: true, weekKey: record.weekKey, dismissed: true, dismissedAt: record.dismissedAt };
  });

  return app;
}
