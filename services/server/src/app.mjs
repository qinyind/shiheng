import Fastify from "fastify";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import { randomUUID } from "node:crypto";
import { FifoConcurrencyQueue } from "./aiQueue.mjs";
import {
  buildInputHash,
  decideMealWithAI,
  ocrLabelWithAI,
  parseMealWithAI,
  runAssistantChat,
} from "./assistant.mjs";
import {
  DEFAULT_AI_MAX_CONCURRENT,
  DEFAULT_AI_MAX_QUEUE,
  DEFAULT_AI_TIMEOUT_MS,
  MAX_IMAGE_UPLOAD_BYTES,
} from "./config.mjs";
import {
  DAY_STATUSES,
  DAY_TYPES,
  DECIDE_MODES,
  FOOD_STATES,
  KG_PER_LB,
  MEAL_SLOTS,
  POROSITY_CLASSES,
  WEIGHT_BASES,
  addDays,
  buildDailySuggestion,
  calculateAbsorbedOil,
  calculateDailyTargets,
  calculateRemediationPreview,
  calculateSafetyFloors,
  calculateTrendAndCalibration,
  checkAtwaterConsistency,
  formatDateInTimeZone,
  isValidIsoDate,
  normalizeBmrFormula,
  normalizeGoal,
  normalizeOilSelection,
  round1,
  sumMealItems,
} from "./nutritionDomain.mjs";
import { createDeviceToken, hashPassword, verifyPassword } from "./security.mjs";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HHMM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const ALLOWED_IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
const DUMMY_PASSWORD_HASH_PROMISE = hashPassword("dummy-timing-guard-password");

function bearerToken(request) {
  const header = request.headers.authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

function buildWebhookUrl(config, request, webhookToken) {
  const origin = config.appOrigin || (request.headers.host ? `${request.protocol}://${request.headers.host}` : "");
  return origin ? `${origin}/api/v1/webhooks/weight/${webhookToken}` : `/api/v1/webhooks/weight/${webhookToken}`;
}

function normalizeInboundMealItem(raw, defaultOilTier = "normal", defaultRinsed = false) {
  if (!raw || typeof raw !== "object") return null;
  const name = String(raw.name || "").trim().slice(0, 80);
  if (!name) return null;
  const grams = Number(raw.grams);
  const kcal = Number(raw.kcal);
  const proteinG = Number(raw.proteinG ?? raw.protein ?? 0);
  const carbsG = Number(raw.carbsG ?? raw.carbs ?? 0);
  const fatG = Number(raw.fatG ?? raw.fat ?? 0);
  if (!Number.isFinite(grams) || grams <= 0 || grams > 10_000) return null;
  if (![kcal, proteinG, carbsG, fatG].every((v) => Number.isFinite(v) && v >= 0 && v <= 20_000)) return null;

  const oil = normalizeOilSelection(raw.oilTier ?? defaultOilTier, raw.rinsed ?? defaultRinsed);
  return {
    id: UUID_PATTERN.test(String(raw.id || "")) ? String(raw.id) : randomUUID(),
    name,
    foodId: UUID_PATTERN.test(String(raw.foodId || "")) ? String(raw.foodId) : null,
    foodTier: Number.isInteger(raw.foodTier) ? raw.foodTier : null,
    state: FOOD_STATES.includes(raw.state) ? raw.state : "ready_to_eat",
    weightBasis: WEIGHT_BASES.includes(raw.weightBasis) ? raw.weightBasis : "edible",
    grams: round1(grams),
    rawEquivGrams: Number.isFinite(Number(raw.rawEquivGrams)) ? round1(Number(raw.rawEquivGrams)) : null,
    yieldFactor: Number.isFinite(Number(raw.yieldFactor)) && Number(raw.yieldFactor) > 0 ? Number(raw.yieldFactor) : null,
    ediblePct: Number.isFinite(Number(raw.ediblePct)) ? Math.min(100, Math.max(1, Number(raw.ediblePct))) : 100,
    porosityClass: POROSITY_CLASSES.includes(raw.porosityClass) ? raw.porosityClass : "none",
    oilTier: oil.oilTier,
    rinsed: oil.rinsed,
    absorbedOilG: Number.isFinite(Number(raw.absorbedOilG)) ? Math.max(0, round1(Number(raw.absorbedOilG))) : 0,
    kcal: round1(kcal),
    proteinG: round1(proteinG),
    carbsG: round1(carbsG),
    fatG: round1(fatG),
    source: String(raw.source || "manual").trim().slice(0, 40),
    needsConfirmation: Boolean(raw.needsConfirmation),
    verificationNotes: Array.isArray(raw.verificationNotes)
      ? raw.verificationNotes.map((n) => String(n).slice(0, 160)).slice(0, 8)
      : [],
  };
}

function recalculateItemsForOilChange(items, oilTier, rinsed) {
  const normalized = normalizeOilSelection(oilTier, rinsed);
  return items.map((item) => {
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

async function readMultipartOrJson(request) {
  if (typeof request.isMultipart === "function" && request.isMultipart()) {
    const fields = {};
    let imageBuffer = null;
    let imageMime = "";
    for await (const part of request.parts()) {
      if (part.type === "file") {
        if (part.fieldname !== "image" && part.fieldname !== "file") {
          part.file.resume();
          continue;
        }
        if (!ALLOWED_IMAGE_MIMES.has(part.mimetype)) {
          part.file.resume();
          const err = new Error("图片仅支持 JPEG、PNG 或 WebP 格式");
          err.statusCode = 400;
          throw err;
        }
        imageMime = part.mimetype;
        imageBuffer = await part.toBuffer();
      } else {
        fields[part.fieldname] = typeof part.value === "string" ? part.value : String(part.value ?? "");
      }
    }
    return { fields, imageBuffer, imageMime };
  }
  const body = request.body && typeof request.body === "object" ? request.body : {};
  return { fields: body, imageBuffer: null, imageMime: "" };
}

function writeSseEvent(rawResponse, event, data) {
  if (rawResponse.writableEnded || rawResponse.destroyed) return;
  rawResponse.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export async function buildApp({ config, repository, fetchImpl = fetch, logger = true }) {
  const app = Fastify({
    logger,
    bodyLimit: 1_048_576, // 1 MiB for JSON routes; binary images use @fastify/multipart (3 MiB limit)
    trustProxy: config.trustProxy ?? false,
  });

  const aiQueue = new FifoConcurrencyQueue({
    maxConcurrent: config.aiMaxConcurrent ?? DEFAULT_AI_MAX_CONCURRENT,
    maxQueue: config.aiMaxQueue ?? DEFAULT_AI_MAX_QUEUE,
  });
  const aiTimeoutMs = config.aiTimeoutMs ?? DEFAULT_AI_TIMEOUT_MS;
  const inFlightAI = new Map();
  const corsOrigin = config.corsOrigin || "";

  await app.register(multipart, {
    limits: {
      fileSize: MAX_IMAGE_UPLOAD_BYTES,
      files: 1,
      fields: 16,
      fieldSize: 32_768,
    },
  });

  app.setErrorHandler((error, request, reply) => {
    if (error.code === "FST_REQ_FILE_TOO_LARGE") {
      return reply.code(413).send({ error: "图片不能超过 3MB" });
    }
    if (error.code === "FST_FILES_LIMIT") {
      return reply.code(400).send({ error: "单次最多上传 1 张图片" });
    }
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ error: error.message });
    }
    request.log.error(error);
    return reply.code(500).send({ error: "服务器内部错误" });
  });

  app.addHook("onClose", async () => {
    aiQueue.abortAll();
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

  async function buildTodayResponse(userID, requestedDate) {
    const profile = await repository.getProfile(userID);
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const date = isValidIsoDate(requestedDate) ? requestedDate : formatDateInTimeZone(new Date(), tz);
    const weekStart = addDays(date, -6);
    const yesterday = addDays(date, -1);

    const [dayStatus, meals, activeRemediation, weekMeals, yesterdayMeals] = await Promise.all([
      repository.getDayStatus(userID, date),
      repository.listMealsByDate(userID, date),
      repository.getActiveRemediationPlan(userID, date),
      repository.listMealsInRange(userID, weekStart, date),
      repository.listMealsByDate(userID, yesterday),
    ]);

    const targets = calculateDailyTargets(profile, {
      dayType: dayStatus.dayType,
      remediationDeltaKcal: activeRemediation?.dailyDeltaKcal || 0,
    });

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

    const pct = (value, target) => (target > 0 ? Math.min(200, Math.round((value / target) * 100)) : 0);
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

    const yesterdayLunch =
      yesterdayMeals.find((m) => m.mealSlot === "lunch") ||
      yesterdayMeals[0] ||
      null;

    const suggestion = buildDailySuggestion({ targets, remaining, meals, activeRemediation });

    return {
      date,
      dayType: dayStatus.dayType,
      dayStatus: dayStatus.dayStatus,
      targets,
      consumed,
      remaining,
      progress,
      weekBudget,
      meals,
      yesterdayLunch,
      suggestion,
      activeRemediation,
    };
  }

  async function buildTrendResponse(userID, days = 20) {
    const profile = await repository.getProfile(userID);
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const todayDate = formatDateInTimeZone(new Date(), tz);
    const lookbackStart = addDays(todayDate, -Math.max(days + 14, 45));

    const [weightLogsList, mealsList, statusList] = await Promise.all([
      repository.listWeightLogs(userID),
      repository.listMealsInRange(userID, lookbackStart, todayDate),
      repository.getDayStatusesInRange(userID, lookbackStart, todayDate),
    ]);

    const dailyCaloriesByDate = new Map();
    const dailyLowConfCaloriesByDate = new Map();
    for (const meal of mealsList) {
      dailyCaloriesByDate.set(meal.logDate, (dailyCaloriesByDate.get(meal.logDate) || 0) + meal.kcal);
      if (meal.confidence === "low") {
        dailyLowConfCaloriesByDate.set(meal.logDate, (dailyLowConfCaloriesByDate.get(meal.logDate) || 0) + meal.kcal);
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

  // --- Shared AI Execution Helper (Cache + In-flight Dedup + FIFO Queue + Disconnect Abort) ---

  async function runQueuedAiTask({ request, reply, kind, inputHash = null, taskFn }) {
    if (!config.aiKey) {
      return reply.code(503).send({ error: "服务器尚未配置 AI_API_KEY" });
    }
    const userID = request.identity.userID;
    const profile = await repository.getProfile(userID);
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";

    if (inputHash) {
      const cached = await repository.getAnalysis(userID, kind, inputHash);
      if (cached) {
        const quota = await repository.peekAIQuota(userID, config.aiDailyLimit, tz);
        return { ok: true, result: cached, cached: true, quota };
      }
    }

    const inflightKey = inputHash ? `${userID}:${kind}:${inputHash}` : null;
    const waiterToken = Symbol("ai-waiter");
    let entry = inflightKey ? inFlightAI.get(inflightKey) : null;

    if (entry && !entry.controller.signal.aborted) {
      entry.waiters.add(waiterToken);
    } else {
      const controller = new AbortController();
      const created = { controller, waiters: new Set([waiterToken]), owner: waiterToken, promise: null };
      created.promise = (async () => {
        let releaseSlot = null;
        try {
          releaseSlot = await aiQueue.acquire(controller.signal);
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
            quota: { dailyLimit: quota.dailyLimit, usedToday: quota.usedToday, remaining: quota.remaining },
          };
        } catch (error) {
          if (error?.code === "QUEUE_FULL") {
            return { statusCode: 503, body: { error: "AI 助手繁忙，请稍后重试" } };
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

  app.post("/api/v1/auth/login", {
    bodyLimit: 16_384,
    config: { rateLimit: { max: 10, timeWindow: "15 minutes", groupId: "auth-login" } },
  }, async (request, reply) => {
    const username = String(request.body?.username || "").trim().toLowerCase();
    const password = String(request.body?.password || "");
    const deviceName = String(request.body?.deviceName || "Web PWA").trim().slice(0, 80) || "Web PWA";
    if (!username || !password) {
      return reply.code(400).send({ error: "请填写用户名与密码" });
    }
    const user = await repository.findUserByUsername(username);
    const dummyHash = await DUMMY_PASSWORD_HASH_PROMISE;
    const valid = await verifyPassword(password, user ? user.passwordHash : dummyHash);
    if (!user || !valid) {
      return reply.code(401).send({ error: "用户名或密码错误" });
    }

    const token = createDeviceToken();
    await repository.createDevice({ id: randomUUID(), userID: user.id, deviceName, token });
    const profile = await repository.getProfile(user.id);
    return reply.code(200).send({
      token,
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        webhookToken: user.webhookToken,
        onboardingCompleted: Boolean(profile.onboardingCompleted),
      },
    });
  });

  // -------------------------------------------------------------------------
  // Public iOS Shortcut Weight Webhook (Authenticated by per-user webhookToken)
  // -------------------------------------------------------------------------

  app.post("/api/v1/webhooks/weight/:webhookToken", {
    bodyLimit: 16_384,
    config: { rateLimit: { max: 30, timeWindow: "15 minutes", groupId: "weight-webhook" } },
  }, async (request, reply) => {
    const token = String(request.params.webhookToken || "").trim();
    const user = await repository.findUserByWebhookToken(token);
    if (!user) {
      return reply.code(401).send({ error: "Webhook 令牌无效" });
    }
    const body = request.body && typeof request.body === "object" ? request.body : {};
    const rawWeight = Number(body.weightKg ?? body.weight);
    const unit = String(body.unit || "kg").trim().toLowerCase();
    const weightKg = unit === "lb" || unit === "lbs" ? rawWeight * KG_PER_LB : rawWeight;
    if (!Number.isFinite(weightKg) || weightKg < 25 || weightKg > 300) {
      return reply.code(400).send({ error: "体重数值无效（需在 25-300 kg 之间）" });
    }
    const bodyFatPct = body.bodyFatPct != null && body.bodyFatPct !== "" ? Number(body.bodyFatPct) : null;
    if (bodyFatPct != null && (!Number.isFinite(bodyFatPct) || bodyFatPct < 3 || bodyFatPct > 70)) {
      return reply.code(400).send({ error: "体脂率数值无效" });
    }
    const profile = await repository.getProfile(user.id);
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const candidateDate = body.logDate ?? body.date;
    const logDate = isValidIsoDate(candidateDate) ? candidateDate : formatDateInTimeZone(new Date(), tz);

    const weightLog = await repository.upsertWeightLog(user.id, {
      logDate,
      weightKg: Math.round(weightKg * 100) / 100,
      bodyFatPct,
      source: "apple_health_shortcut",
      note: String(body.note || "Apple Health 自动同步").trim().slice(0, 120),
      measuredAt: body.measuredAt || new Date().toISOString(),
    });
    return reply.code(200).send({ ok: true, weightLog });
  });

  // -------------------------------------------------------------------------
  // Bearer Auth Guard for all remaining /api/v1/* endpoints
  // -------------------------------------------------------------------------

  app.addHook("preHandler", async (request, reply) => {
    const pathname = request.url.split("?")[0];
    if (!pathname.startsWith("/api/v1/")) return;
    if (pathname === "/api/v1/auth/login") return;
    if (pathname.startsWith("/api/v1/webhooks/weight/")) return;

    const token = bearerToken(request);
    const identity = token ? await repository.authenticate(token) : null;
    if (!identity) {
      return reply.code(401).send({ error: "未登录或设备令牌已失效" });
    }
    request.identity = identity;
  });

  app.post("/api/v1/auth/logout", async (request) => {
    await repository.revokeDevice(request.identity.userID, request.identity.deviceID);
    return { ok: true, revoked: true };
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
        webhookToken: user.webhookToken,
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
    const devices = await repository.listDevices(request.identity.userID);
    return {
      devices: devices.map((d) => ({
        id: d.deviceID,
        deviceName: d.deviceName,
        createdAt: d.createdAt,
        lastUsedAt: d.lastUsedAt,
        current: d.deviceID === request.identity.deviceID,
      })),
    };
  });

  app.post("/api/v1/devices/:id/revoke", async (request, reply) => {
    const deviceID = String(request.params.id || "");
    if (!UUID_PATTERN.test(deviceID)) return reply.code(400).send({ error: "设备 ID 格式无效" });
    const revoked = await repository.revokeDevice(request.identity.userID, deviceID);
    if (!revoked) return reply.code(404).send({ error: "设备不存在" });
    return { ok: true, revoked: true };
  });

  // -------------------------------------------------------------------------
  // Today, Meals & Day Status
  // -------------------------------------------------------------------------

  app.get("/api/v1/today", async (request, reply) => {
    const requestedDate = request.query?.date;
    if (requestedDate && !isValidIsoDate(String(requestedDate))) {
      return reply.code(400).send({ error: "日期格式需为 YYYY-MM-DD" });
    }
    return buildTodayResponse(request.identity.userID, requestedDate ? String(requestedDate) : undefined);
  });

  app.post("/api/v1/days/:date/status", async (request, reply) => {
    const date = String(request.params.date || "");
    if (!isValidIsoDate(date)) return reply.code(400).send({ error: "日期格式需为 YYYY-MM-DD" });
    const body = request.body && typeof request.body === "object" ? request.body : {};
    if (body.dayType !== undefined && !DAY_TYPES.includes(body.dayType)) {
      return reply.code(400).send({ error: "dayType 仅支持 training 或 rest" });
    }
    if (body.dayStatus !== undefined && !DAY_STATUSES.includes(body.dayStatus)) {
      return reply.code(400).send({ error: "dayStatus 仅支持 complete、rough、skipped 或 feast" });
    }
    await repository.upsertDayStatus(request.identity.userID, date, {
      dayType: body.dayType,
      dayStatus: body.dayStatus,
      note: body.note !== undefined ? String(body.note).trim().slice(0, 200) : undefined,
    });
    return buildTodayResponse(request.identity.userID, date);
  });

  app.post("/api/v1/meals", async (request, reply) => {
    const body = request.body && typeof request.body === "object" ? request.body : {};
    const profile = await repository.getProfile(request.identity.userID);
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const rawLogDate = body.logDate ?? body.date;
    const logDate = rawLogDate ? String(rawLogDate) : formatDateInTimeZone(new Date(), tz);
    if (!isValidIsoDate(logDate)) return reply.code(400).send({ error: "logDate 格式需为 YYYY-MM-DD" });

    const mealSlot = MEAL_SLOTS.includes(body.mealSlot) ? body.mealSlot : "lunch";
    const oil = normalizeOilSelection(body.oilTier, body.rinsed);
    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0 || rawItems.length > 30) {
      return reply.code(400).send({ error: "请提供 1-30 条有效食材记录" });
    }
    const items = rawItems.map((item) => normalizeInboundMealItem(item, oil.oilTier, oil.rinsed));
    if (items.some((item) => !item)) {
      return reply.code(400).send({ error: "食材克重或营养数值格式无效" });
    }

    const totals = sumMealItems(items);
    const title = String(body.title || "").trim().slice(0, 100) || items.map((i) => i.name).join(" + ").slice(0, 100);
    const confidence = ["low", "medium", "high"].includes(body.confidence) ? body.confidence : "high";
    const source = String(body.source || "manual").trim().slice(0, 40);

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
      note: String(body.note || "").trim().slice(0, 300),
      photoUrl: body.photoUrl ? String(body.photoUrl).slice(0, 2048) : null,
      items,
    });
    return reply.code(201).send({ meal });
  });

  app.patch("/api/v1/meals/:id", async (request, reply) => {
    const mealID = String(request.params.id || "");
    if (!UUID_PATTERN.test(mealID)) return reply.code(400).send({ error: "餐次 ID 格式无效" });
    const existing = await repository.getMealById(request.identity.userID, mealID);
    if (!existing) return reply.code(404).send({ error: "餐次记录不存在" });

    const body = request.body && typeof request.body === "object" ? request.body : {};
    const patchLogDate = body.logDate ?? body.date;
    if (patchLogDate !== undefined && !isValidIsoDate(String(patchLogDate))) {
      return reply.code(400).send({ error: "logDate 格式需为 YYYY-MM-DD" });
    }
    const nextOil = body.oilTier !== undefined || body.rinsed !== undefined
      ? normalizeOilSelection(body.oilTier ?? existing.oilTier, body.rinsed ?? existing.rinsed)
      : { oilTier: existing.oilTier, rinsed: existing.rinsed };

    let nextItems = null;
    if (Array.isArray(body.items)) {
      if (body.items.length === 0 || body.items.length > 30) {
        return reply.code(400).send({ error: "请提供 1-30 条有效食材记录" });
      }
      const normalized = body.items.map((item) => normalizeInboundMealItem(item, nextOil.oilTier, nextOil.rinsed));
      if (normalized.some((i) => !i)) return reply.code(400).send({ error: "食材数据格式无效" });
      nextItems = normalized;
    } else if (body.oilTier !== undefined || body.rinsed !== undefined) {
      nextItems = recalculateItemsForOilChange(existing.items, nextOil.oilTier, nextOil.rinsed);
    }

    const totals = sumMealItems(nextItems ?? existing.items);
    const updated = await repository.updateMeal(request.identity.userID, mealID, {
      logDate: patchLogDate !== undefined ? String(patchLogDate) : existing.logDate,
      mealSlot: MEAL_SLOTS.includes(body.mealSlot) ? body.mealSlot : existing.mealSlot,
      title: body.title !== undefined ? String(body.title).trim().slice(0, 100) || existing.title : existing.title,
      confidence: ["low", "medium", "high"].includes(body.confidence) ? body.confidence : existing.confidence,
      oilTier: nextOil.oilTier,
      rinsed: nextOil.rinsed,
      totalGrams: totals.totalGrams,
      kcal: totals.kcal,
      proteinG: totals.proteinG,
      carbsG: totals.carbsG,
      fatG: totals.fatG,
      note: body.note !== undefined ? String(body.note).trim().slice(0, 300) : existing.note,
      photoUrl: body.photoUrl !== undefined ? (body.photoUrl ? String(body.photoUrl).slice(0, 2048) : null) : existing.photoUrl,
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
    const body = request.body && typeof request.body === "object" ? request.body : {};
    const profile = await repository.getProfile(request.identity.userID);
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const rawRepeatDate = body.date ?? body.logDate;
    const targetDate = rawRepeatDate ? String(rawRepeatDate) : formatDateInTimeZone(new Date(), tz);
    if (!isValidIsoDate(targetDate)) return reply.code(400).send({ error: "date 格式需为 YYYY-MM-DD" });

    const yesterday = addDays(targetDate, -1);
    const yesterdayMeals = await repository.listMealsByDate(request.identity.userID, yesterday);
    if (yesterdayMeals.length === 0) {
      return reply.code(404).send({ error: "昨天没有可复用的餐食记录" });
    }

    const requestedSlot = body.mealSlot ? String(body.mealSlot) : "";
    let sourceMeals = [];
    if (requestedSlot && MEAL_SLOTS.includes(requestedSlot)) {
      sourceMeals = yesterdayMeals.filter((m) => m.mealSlot === requestedSlot);
    } else {
      const lunches = yesterdayMeals.filter((m) => m.mealSlot === "lunch");
      sourceMeals = lunches.length > 0 ? lunches : [yesterdayMeals[yesterdayMeals.length - 1]];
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
    const name = String(body.name || "").trim().slice(0, 100);
    if (!name) return reply.code(400).send({ error: "请填写食物名称" });

    const kcalPer100g = Number(body.kcalPer100g ?? body.kcal);
    const proteinPer100g = Number(body.proteinPer100g ?? body.proteinG ?? body.protein ?? 0);
    const carbsPer100g = Number(body.carbsPer100g ?? body.carbsG ?? body.carbs ?? 0);
    const fatPer100g = Number(body.fatPer100g ?? body.fatG ?? body.fat ?? 0);
    if (![kcalPer100g, proteinPer100g, carbsPer100g, fatPer100g].every((v) => Number.isFinite(v) && v >= 0 && v <= 1000)) {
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
    const porosityClass = POROSITY_CLASSES.includes(body.porosityClass) ? body.porosityClass : "none";
    const food = await repository.createTeamFood(request.identity.userID, {
      name,
      brand: String(body.brand || "").trim().slice(0, 80),
      barcode: body.barcode ? String(body.barcode).trim().slice(0, 64) : null,
      state,
      ediblePct: Number.isFinite(Number(body.ediblePct)) ? Math.min(100, Math.max(1, Number(body.ediblePct))) : 100,
      porosityClass,
      servingSizeG: Number.isFinite(Number(body.servingSizeG)) && Number(body.servingSizeG) > 0 ? Number(body.servingSizeG) : 100,
      kcalPer100g: round1(kcalPer100g),
      proteinPer100g: round1(proteinPer100g),
      carbsPer100g: round1(carbsPer100g),
      fatPer100g: round1(fatPer100g),
      fiberPer100g: Math.max(0, round1(Number(body.fiberPer100g ?? body.fiberG ?? 0) || 0)),
      sodiumMgPer100g: Math.max(0, round1(Number(body.sodiumMgPer100g ?? body.sodiumMg ?? 0) || 0)),
      source: String(body.source || "user_custom").trim().slice(0, 40),
      sharedWithTeam: Boolean(body.sharedWithTeam),
    });
    return reply.code(201).send({ food });
  });

  app.get("/api/v1/templates", async (request) => {
    const templates = await repository.listTemplates(request.identity.userID);
    return { templates };
  });

  app.post("/api/v1/templates", async (request, reply) => {
    const body = request.body && typeof request.body === "object" ? request.body : {};
    const name = String(body.name || "").trim().slice(0, 80);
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
    if (!isValidIsoDate(logDate)) return reply.code(400).send({ error: "logDate 格式需为 YYYY-MM-DD" });
    const scale = Number.isFinite(Number(body.scale)) ? Math.min(5, Math.max(0.25, Number(body.scale))) : 1;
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

  app.post("/api/v1/weights", async (request, reply) => {
    const body = request.body && typeof request.body === "object" ? request.body : {};
    const weightKg = Number(body.weightKg);
    if (!Number.isFinite(weightKg) || weightKg < 25 || weightKg > 300) {
      return reply.code(400).send({ error: "体重需在 25-300 kg 之间" });
    }
    const bodyFatPct = body.bodyFatPct != null && body.bodyFatPct !== "" ? Number(body.bodyFatPct) : null;
    if (bodyFatPct != null && (!Number.isFinite(bodyFatPct) || bodyFatPct < 3 || bodyFatPct > 70)) {
      return reply.code(400).send({ error: "体脂率需在 3-70% 之间" });
    }
    const profile = await repository.getProfile(request.identity.userID);
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const rawWeightDate = body.logDate ?? body.date;
    const logDate = rawWeightDate ? String(rawWeightDate) : formatDateInTimeZone(new Date(), tz);
    if (!isValidIsoDate(logDate)) return reply.code(400).send({ error: "logDate 格式需为 YYYY-MM-DD" });

    const weightLog = await repository.upsertWeightLog(request.identity.userID, {
      logDate,
      weightKg: Math.round(weightKg * 100) / 100,
      bodyFatPct,
      source: "manual",
      note: String(body.note || "").trim().slice(0, 160),
      measuredAt: body.measuredAt || new Date().toISOString(),
    });
    return reply.code(201).send({ weightLog });
  });

  app.get("/api/v1/memory", async (request) => {
    const memory = await repository.getMemory(request.identity.userID);
    return { ...memory, maxLength: 300 };
  });

  app.put("/api/v1/memory", async (request, reply) => {
    const body = request.body && typeof request.body === "object" ? request.body : {};
    const raw = body.summaryText !== undefined ? body.summaryText : body.content;
    if (typeof raw !== "string") {
      return reply.code(400).send({ error: "请提供 summaryText 文本内容" });
    }
    const trimmed = raw.trim();
    if (trimmed.length > 300) {
      return reply.code(400).send({ error: "个人饮食记忆卡不能超过 300 字" });
    }
    const saved = await repository.updateMemory(request.identity.userID, trimmed);
    return { ...saved, maxLength: 300 };
  });

  app.get("/api/v1/profile", async (request) => {
    const [user, profile, webhookConnected] = await Promise.all([
      repository.findUserById(request.identity.userID),
      repository.getProfile(request.identity.userID),
      repository.hasWebhookWeightSync(request.identity.userID),
    ]);
    const targets = calculateDailyTargets(profile);
    const safetyFloors = calculateSafetyFloors(profile, targets.baseKcal);
    const webhookToken = user?.webhookToken || "";
    return {
      profile,
      safetyFloors,
      webhookToken,
      webhookUrl: buildWebhookUrl(config, request, webhookToken),
      webhookConnected,
    };
  });

  app.put("/api/v1/profile", async (request, reply) => {
    const body = request.body && typeof request.body === "object" ? request.body : {};
    const patch = {};
    if (body.displayName !== undefined) patch.displayName = String(body.displayName).trim().slice(0, 80);
    if (body.sex !== undefined) {
      if (!["male", "female"].includes(body.sex)) return reply.code(400).send({ error: "sex 仅支持 male 或 female" });
      patch.sex = body.sex;
    }
    if (body.age !== undefined) {
      const age = Number(body.age);
      if (!Number.isInteger(age) || age < 14 || age > 95) return reply.code(400).send({ error: "年龄需为 14-95 整数" });
      patch.age = age;
    }
    if (body.heightCm !== undefined) {
      const h = Number(body.heightCm);
      if (!Number.isFinite(h) || h < 120 || h > 230) return reply.code(400).send({ error: "身高需在 120-230 cm 之间" });
      patch.heightCm = h;
    }
    if (body.weightKg !== undefined) {
      const w = Number(body.weightKg);
      if (!Number.isFinite(w) || w < 30 || w > 250) return reply.code(400).send({ error: "体重需在 30-250 kg 之间" });
      patch.weightKg = w;
    }
    if (body.bodyFatPct !== undefined) {
      if (body.bodyFatPct === null || body.bodyFatPct === "") {
        patch.bodyFatPct = null;
      } else {
        const bf = Number(body.bodyFatPct);
        if (!Number.isFinite(bf) || bf < 4 || bf > 60) return reply.code(400).send({ error: "体脂率需在 4-60% 之间" });
        patch.bodyFatPct = bf;
      }
    }
    if (body.activityLevel !== undefined) {
      if (!["sedentary", "light", "moderate", "active", "very_active"].includes(body.activityLevel)) {
        return reply.code(400).send({ error: "activityLevel 无效" });
      }
      patch.activityLevel = body.activityLevel;
    }
    if (body.goal !== undefined) patch.goal = normalizeGoal(body.goal);
    if (body.goalRatePct !== undefined) {
      const rate = Number(body.goalRatePct);
      if (!Number.isFinite(rate) || rate < -25 || rate > 15) {
        return reply.code(400).send({ error: "goalRatePct 需为 -25 至 15 的百分点" });
      }
      patch.goalRatePct = rate;
    }
    if (body.bmrFormula !== undefined) patch.bmrFormula = normalizeBmrFormula(body.bmrFormula);
    const splitVal = body.trainingDayCarbSplit ?? body.trainingDaySplit ?? body.trainingDayCarbSplitEnabled;
    if (splitVal !== undefined) patch.trainingDayCarbSplit = Boolean(splitVal);
    if (body.proteinGPerKg !== undefined) {
      const p = Number(body.proteinGPerKg);
      if (!Number.isFinite(p) || p < 1.2 || p > 3.5) return reply.code(400).send({ error: "proteinGPerKg 需在 1.2-3.5 之间" });
      patch.proteinGPerKg = p;
    }
    if (body.fatGPerKg !== undefined) {
      const f = Number(body.fatGPerKg);
      if (!Number.isFinite(f) || f < 0.5 || f > 1.8) return reply.code(400).send({ error: "fatGPerKg 需在 0.5-1.8 之间" });
      patch.fatGPerKg = f;
    }
    if (body.timezone !== undefined) patch.timezone = String(body.timezone).trim().slice(0, 64) || "Asia/Shanghai";
    if (body.onboardingCompleted !== undefined) patch.onboardingCompleted = Boolean(body.onboardingCompleted);

    const [profile, user, webhookConnected] = await Promise.all([
      repository.updateProfile(request.identity.userID, patch),
      repository.findUserById(request.identity.userID),
      repository.hasWebhookWeightSync(request.identity.userID),
    ]);
    const targets = calculateDailyTargets(profile);
    const safetyFloors = calculateSafetyFloors(profile, targets.baseKcal);
    const webhookToken = user?.webhookToken || "";
    return {
      profile,
      safetyFloors,
      webhookToken,
      webhookUrl: buildWebhookUrl(config, request, webhookToken),
      webhookConnected,
    };
  });

  app.post("/api/v1/profile/webhook-token/rotate", async (request) => {
    const webhookToken = await repository.rotateWebhookToken(request.identity.userID);
    return {
      webhookToken,
      webhookUrl: buildWebhookUrl(config, request, webhookToken),
    };
  });

  app.get("/api/v1/export", async (request) => repository.exportUserData(request.identity.userID));

  app.delete("/api/v1/ai/cache", {
    config: { rateLimit: { max: 30, timeWindow: "1 minute", groupId: "data-rights" } },
  }, async (request) => {
    const analysesCleared = await repository.clearAiCache(request.identity.userID);
    return { ok: true, analysesCleared };
  });

  app.get("/api/v1/ai/status", {
    config: { rateLimit: { max: 60, timeWindow: "1 minute", groupId: "ai-status" } },
  }, async (request) => {
    const stats = aiQueue.stats;
    if (!config.aiKey) {
      return {
        configured: false,
        dailyLimit: config.aiDailyLimit,
        usedToday: 0,
        remaining: 0,
        activeRequests: stats.active,
        queuedRequests: stats.queued,
        maxConcurrent: stats.maxConcurrent,
      };
    }
    const profile = await repository.getProfile(request.identity.userID);
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const quota = await repository.peekAIQuota(request.identity.userID, config.aiDailyLimit, tz);
    return {
      configured: true,
      dailyLimit: quota.dailyLimit,
      usedToday: quota.usedToday,
      remaining: quota.remaining,
      activeRequests: stats.active,
      queuedRequests: stats.queued,
      maxConcurrent: stats.maxConcurrent,
    };
  });

  // -------------------------------------------------------------------------
  // Deterministic Post-Feast Remediation
  // -------------------------------------------------------------------------

  app.post("/api/v1/remediation/preview", async (request, reply) => {
    const body = request.body && typeof request.body === "object" ? request.body : {};
    const profile = await repository.getProfile(request.identity.userID);
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const triggerDate = body.date ? String(body.date) : formatDateInTimeZone(new Date(), tz);
    if (!isValidIsoDate(triggerDate)) return reply.code(400).send({ error: "date 格式需为 YYYY-MM-DD" });

    const today = await buildTodayResponse(request.identity.userID, triggerDate);
    const excessKcal = body.excessKcal !== undefined
      ? Math.max(0, Number(body.excessKcal) || 0)
      : Math.max(0, Math.round(today.consumed.kcal - today.targets.baseKcal));
    const proteinDeficitG = body.proteinDeficitG !== undefined
      ? Math.max(0, Number(body.proteinDeficitG) || 0)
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
    const body = request.body && typeof request.body === "object" ? request.body : {};
    const profile = await repository.getProfile(request.identity.userID);
    const tz = profile.timezone || config.defaultTimezone || "Asia/Shanghai";
    const triggerDate = body.date ? String(body.date) : formatDateInTimeZone(new Date(), tz);
    if (!isValidIsoDate(triggerDate)) return reply.code(400).send({ error: "date 格式需为 YYYY-MM-DD" });

    const rawCode = String(body.optionCode || body.optionKey || "").trim();
    const codeMap = { A: "A", B: "B", C: "C", flip_page: "A", gentle_spread: "B", eat_move_combo: "C" };
    const optionCode = codeMap[rawCode];
    if (!optionCode) {
      return reply.code(400).send({ error: "optionCode 仅支持 A、B 或 C" });
    }

    const today = await buildTodayResponse(request.identity.userID, triggerDate);
    const excessKcal = body.excessKcal !== undefined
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
      await repository.upsertDayStatus(request.identity.userID, triggerDate, { dayStatus: "feast" });
    }

    return reply.code(201).send({ plan });
  });

  // -------------------------------------------------------------------------
  // Built-in AI Assistant (Never bypasses user confirmation to mutate meals!)
  // -------------------------------------------------------------------------

  app.post("/api/v1/assistant/parse-meal", {
    config: { rateLimit: { max: 20, timeWindow: "1 minute", groupId: "ai-assistant" } },
  }, async (request, reply) => {
    const { fields, imageBuffer, imageMime } = await readMultipartOrJson(request);
    const description = String(fields.description ?? fields.text ?? "").trim();
    if (!description && !imageBuffer) {
      return reply.code(400).send({ error: "请上传菜品照片或输入食物描述" });
    }
    if (description.length > 2000) {
      return reply.code(400).send({ error: "食物描述不能超过 2000 字" });
    }
    const mealSlot = MEAL_SLOTS.includes(fields.mealSlot) ? fields.mealSlot : "lunch";
    const oil = normalizeOilSelection(fields.oilTier, fields.rinsed === true || fields.rinsed === "true");
    const memory = await repository.getMemory(request.identity.userID);

    const inputHash = buildInputHash("parse_meal", [
      description,
      imageBuffer || "",
      mealSlot,
      oil.oilTier,
      oil.rinsed,
      memory.summaryText,
    ]);

    const outcome = await runQueuedAiTask({
      request,
      reply,
      kind: "parse_meal",
      inputHash,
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
          apiKey: config.aiKey,
          model: config.aiModel,
          baseURL: config.aiBaseURL,
          timeoutMs: aiTimeoutMs,
          fetchImpl,
          signal,
        }),
    });
    if (!outcome.ok) return;
    return { preview: outcome.result, cached: outcome.cached, quota: outcome.quota };
  });

  app.post("/api/v1/assistant/ocr-label", {
    config: { rateLimit: { max: 20, timeWindow: "1 minute", groupId: "ai-assistant" } },
  }, async (request, reply) => {
    const { fields, imageBuffer, imageMime } = await readMultipartOrJson(request);
    const rawText = String(fields.rawText ?? fields.text ?? "").trim();
    const barcode = fields.barcode ? String(fields.barcode).trim().slice(0, 64) : null;
    const productName = String(fields.productName ?? fields.name ?? "").trim().slice(0, 100);
    if (!imageBuffer && !rawText) {
      return reply.code(400).send({ error: "请上传营养成分表照片或提供标签文字" });
    }

    const inputHash = buildInputHash("ocr_label", [imageBuffer || "", rawText, barcode || "", productName]);
    const outcome = await runQueuedAiTask({
      request,
      reply,
      kind: "ocr_label",
      inputHash,
      taskFn: ({ signal }) =>
        ocrLabelWithAI({
          imageBuffer,
          imageMime,
          rawText,
          barcode,
          productName,
          apiKey: config.aiKey,
          model: config.aiModel,
          baseURL: config.aiBaseURL,
          timeoutMs: aiTimeoutMs,
          fetchImpl,
          signal,
        }),
    });
    if (!outcome.ok) return;
    return { preview: outcome.result, cached: outcome.cached, quota: outcome.quota };
  });

  app.post("/api/v1/assistant/decide", {
    config: { rateLimit: { max: 20, timeWindow: "1 minute", groupId: "ai-assistant" } },
  }, async (request, reply) => {
    const { fields, imageBuffer, imageMime } = await readMultipartOrJson(request);
    const mode = String(fields.mode || "fridge").trim();
    if (!DECIDE_MODES.includes(mode)) {
      return reply.code(400).send({ error: "mode 仅支持 fridge、menu 或 compare" });
    }
    const prompt = String(fields.prompt ?? fields.text ?? "").trim().slice(0, 1000);
    const requestedDate = fields.date && isValidIsoDate(String(fields.date)) ? String(fields.date) : undefined;
    const [today, memory] = await Promise.all([
      buildTodayResponse(request.identity.userID, requestedDate),
      repository.getMemory(request.identity.userID),
    ]);

    const outcome = await runQueuedAiTask({
      request,
      reply,
      kind: "decide",
      inputHash: null,
      taskFn: ({ signal }) =>
        decideMealWithAI({
          mode,
          prompt,
          imageBuffer,
          imageMime,
          remainingBudget: today.remaining,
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
    return { ...outcome.result, quota: outcome.quota };
  });

  app.post("/api/v1/assistant/chat", {
    config: { rateLimit: { max: 20, timeWindow: "1 minute", groupId: "ai-assistant" } },
  }, async (request, reply) => {
    if (!config.aiKey) {
      return reply.code(503).send({ error: "服务器尚未配置 AI_API_KEY" });
    }
    const body = request.body && typeof request.body === "object" ? request.body : {};
    const message = String(body.message || "").trim();
    if (!message || message.length > 2000) {
      return reply.code(400).send({ error: "请输入 1-2000 字的问题" });
    }

    const userID = request.identity.userID;
    const requestedDate = body.date && isValidIsoDate(String(body.date)) ? String(body.date) : undefined;
    const mealId = body.mealId && UUID_PATTERN.test(String(body.mealId)) ? String(body.mealId) : null;
    const wantsStream =
      body.stream !== false &&
      (body.stream === true || String(request.headers.accept || "").includes("text/event-stream") || body.stream === undefined);

    const [profile, todayContext, trendContext, memory, targetMeal, recentHistory] = await Promise.all([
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
      try {
        releaseSlot = await aiQueue.acquire(controller.signal);
        const quota = await repository.consumeAIQuota(userID, config.aiDailyLimit, tz);
        if (!quota.allowed) {
          return reply.code(429).send({ error: "今日 AI 助手额度已用完" });
        }
        await repository.saveConversationTurn(userID, { role: "user", mode: "chat", content: message });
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
          quota: { dailyLimit: quota.dailyLimit, usedToday: quota.usedToday, remaining: quota.remaining },
        };
      } catch (error) {
        if (error?.code === "QUEUE_FULL") return reply.code(503).send({ error: "AI 助手繁忙，请稍后重试" });
        request.log.error(error);
        return reply.code(502).send({ error: "AI 助手暂时不可用，请稍后重试" });
      } finally {
        releaseSlot?.();
        reply.raw.off("close", onClose);
        request.raw.off("aborted", onClose);
      }
    }

    // SSE Streaming Response (`text/event-stream`)
    let releaseSlot = null;
    let quota = null;
    try {
      releaseSlot = await aiQueue.acquire(controller.signal);
      quota = await repository.consumeAIQuota(userID, config.aiDailyLimit, tz);
      if (!quota.allowed) {
        releaseSlot();
        releaseSlot = null;
        return reply.code(429).send({ error: "今日 AI 助手额度已用完" });
      }
    } catch (error) {
      releaseSlot?.();
      reply.raw.off("close", onClose);
      request.raw.off("aborted", onClose);
      if (error?.code === "QUEUE_FULL") return reply.code(503).send({ error: "AI 助手繁忙，请稍后重试" });
      return reply.code(499).send({ error: "请求已取消" });
    }

    reply.hijack();
    const headers = {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    };
    if (corsOrigin) headers["Access-Control-Allow-Origin"] = corsOrigin;
    reply.raw.writeHead(200, headers);

    try {
      await repository.saveConversationTurn(userID, { role: "user", mode: "chat", content: message });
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
        quota: { dailyLimit: quota.dailyLimit, usedToday: quota.usedToday, remaining: quota.remaining },
      });
    } catch (error) {
      if (!controller.signal.aborted) {
        request.log.error(error);
        writeSseEvent(reply.raw, "error", { error: "AI 助手暂时不可用，请稍后重试" });
      }
    } finally {
      releaseSlot?.();
      reply.raw.off("close", onClose);
      request.raw.off("aborted", onClose);
      if (!reply.raw.writableEnded) reply.raw.end();
    }
  });

  // -------------------------------------------------------------------------
  // Smart Low-Noise Reminders & Web Push
  // -------------------------------------------------------------------------

  app.post("/api/v1/push/subscribe", async (request, reply) => {
    const body = request.body && typeof request.body === "object" ? request.body : {};
    const sub = body.subscription && typeof body.subscription === "object" ? body.subscription : body;
    const endpoint = String(sub.endpoint || "").trim();
    const p256dh = String(sub.keys?.p256dh || "").trim();
    const auth = String(sub.keys?.auth || "").trim();
    if (!endpoint || !p256dh || !auth) {
      return reply.code(400).send({ error: "推送订阅信息缺少 endpoint 或 keys" });
    }
    try {
      const parsed = new URL(endpoint);
      if (!["https:", "http:"].includes(parsed.protocol)) throw new Error("invalid protocol");
    } catch {
      return reply.code(400).send({ error: "推送 endpoint URL 无效" });
    }
    const saved = await repository.upsertPushSubscription(request.identity.userID, {
      endpoint,
      p256dh,
      auth,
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
    const body = request.body && typeof request.body === "object" ? request.body : {};
    for (const key of ["lunchTime", "dinnerTime", "quietStart", "quietEnd"]) {
      if (body[key] !== undefined && !HHMM_PATTERN.test(String(body[key]))) {
        return reply.code(400).send({ error: `${key} 格式需为 HH:MM` });
      }
    }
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

  return app;
}
