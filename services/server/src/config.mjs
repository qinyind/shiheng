import { DEFAULT_PUSH_TIMEOUT_MS, parsePushAllowedHosts } from "./pushSecurity.mjs";

/**
 * Parse TRUST_PROXY from env into boolean, numeric hop count, or IP/CIDR string.
 */
export function parseTrustProxy(value) {
  if (value === undefined || value === null || value === false) return false;
  if (value === true) return true;
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value < 0) throw new Error("TRUST_PROXY 无效");
    return value === 0 ? false : value;
  }
  const trimmed = String(value).trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower === "false") return false;
  if (lower === "true") return true;
  if (/^\d+$/.test(trimmed)) {
    const hops = Number(trimmed);
    if (!Number.isSafeInteger(hops) || hops < 0) throw new Error("TRUST_PROXY 无效");
    return hops === 0 ? false : hops;
  }
  return trimmed;
}

// Timeout alignment across stack: Caddy 70s > Frontend 65s > Backend AI upstream 55s.
export const DEFAULT_DB_POOL_MAX = 20;
export const DEFAULT_AI_TIMEOUT_MS = 55_000;
export const DEFAULT_AI_MAX_CONCURRENT = 4;
export const DEFAULT_AI_MAX_QUEUE = 16;
export const DEFAULT_AI_FAST_MAX_CONCURRENT = 2;
export const DEFAULT_AI_FAST_MAX_QUEUE = 8;
export const DEFAULT_AI_LONG_MAX_CONCURRENT = 2;
export const DEFAULT_AI_LONG_MAX_QUEUE = 8;
export const DEFAULT_AI_AGENT_MAX_OUTPUT_TOKENS = 2_048;
export const DEFAULT_AI_AGENT_DEEP_THINK_MAX_OUTPUT_TOKENS = 4_096;
export const DEFAULT_AI_AGENT_RETRY_MAX_OUTPUT_TOKENS = 1_024;
export const MAX_IMAGE_UPLOAD_BYTES = 3 * 1024 * 1024; // 3 MiB binary multipart limit
export const DEFAULT_AI_MAX_IMAGE_BUDGET_BYTES = 36 * 1024 * 1024; // 36 MiB global in-flight image buffer ceiling
// Authoritative PCM WAV sizing: 30s * 16,000 Hz * 2 bytes/sample = 960,000 B + 44 B header.
// 2 MiB accommodates full 30s 16 kHz mono/stereo WAV while compressed codecs cap at 512 KiB.
export const MAX_AUDIO_UPLOAD_BYTES = 2 * 1024 * 1024;
export const MAX_COMPRESSED_AUDIO_UPLOAD_BYTES = 512 * 1024;
export const MAX_AUDIO_DURATION_SEC = 30;
// AMap personal developer quota guard: personal free tier hard limit is 3 QPS -> default 2 QPS
export const DEFAULT_AMAP_MAX_QPS = 2;
export const DEFAULT_AMAP_DAILY_LIMIT = 30;
export const DEFAULT_AMAP_MAX_QUEUE = 16;
export const DEFAULT_AMAP_CACHE_MAX_ENTRIES = 2000;
export { DEFAULT_PUSH_TIMEOUT_MS, parsePushAllowedHosts };
export const DEFAULT_AMAP_CACHE_TTL_HOURS = 24;
export const DEFAULT_TOKEN_TTL_DAYS = 30;
export const DEFAULT_TOKEN_IDLE_TTL_DAYS = 14;
export const DEFAULT_MAX_ACTIVE_DEVICES_PER_USER = 10;
export const DEFAULT_LOGIN_LOCKOUT_THRESHOLD = 5;
export const DEFAULT_LOGIN_LOCKOUT_BASE_SEC = 300;
export const DEFAULT_LOGIN_LOCKOUT_MAX_SEC = 3600;
export const DEFAULT_LOGIN_LOCKOUT_WINDOW_HOURS = 24;
export const DEFAULT_LOGIN_LOCKOUT_PRUNE_INTERVAL_MS = 15 * 60_000;

export function isTextOnlyModelName(modelName) {
  const name = String(modelName || "")
    .trim()
    .toLowerCase();
  if (!name) return false;
  // DeepSeek V4 (deepseek-chat / deepseek-flash / deepseek-v4-*) and explicit multimodal models support vision natively.
  if (/(vl|vision|omni|multimodal|v4|flash)/i.test(name)) return false;
  return /deepseek-(reasoner|v[23]|r1)/i.test(name);
}

/**
 * Resolve primary vs vision AI upstream configuration.
 * When `hasImage` is true and AI_VISION_* is configured, routes to vision model;
 * otherwise falls back to primary AI_* config, guarding against text-only DeepSeek models.
 */
export function resolveAiEndpoint(config, { hasImage = false } = {}) {
  if (!hasImage) {
    return {
      baseURL: config.aiBaseURL,
      apiKey: config.aiKey,
      model: config.aiModel,
      isVision: false,
      visionUnsupported: false,
      errorMessage: null,
    };
  }

  const hasVisionOverride = Boolean(
    String(config.aiVisionBaseURL || "").trim() ||
    String(config.aiVisionKey || "").trim() ||
    String(config.aiVisionModel || "").trim(),
  );
  const baseURL = String(config.aiVisionBaseURL || "").trim() || config.aiBaseURL;
  const apiKey = String(config.aiVisionKey || "").trim() || config.aiKey;
  const model = String(config.aiVisionModel || "").trim() || config.aiModel;

  if (!hasVisionOverride && isTextOnlyModelName(model)) {
    return {
      baseURL,
      apiKey,
      model,
      isVision: false,
      visionUnsupported: true,
      errorMessage:
        "当前主模型仅支持文本，暂无法识别图片。请在服务端配置 AI_VISION_MODEL / AI_VISION_API_KEY（视觉模型），或直接输入文字描述餐食。",
    };
  }

  return {
    baseURL,
    apiKey,
    model,
    isVision: hasVisionOverride,
    visionUnsupported: false,
    errorMessage: null,
  };
}

function readOptionalNumber(value, fallback) {
  if (value === undefined || value === null || String(value).trim() === "") return fallback;
  return Number(value);
}

export function readConfig(env = process.env) {
  const appOrigin = String(env.APP_ORIGIN || "")
    .trim()
    .replace(/\/+$/, "");
  const corsOrigin = String(env.CORS_ORIGIN ?? (appOrigin || "")).trim();
  const aiVisionBaseURL = String(env.AI_VISION_BASE_URL || "").trim();
  const aiVisionKey = String(env.AI_VISION_API_KEY || "").trim();
  const aiVisionModel = String(env.AI_VISION_MODEL || "").trim();
  const amapApiKey = String(env.AMAP_API_KEY || "").trim();
  const amapMaxQps = readOptionalNumber(env.AMAP_MAX_QPS, DEFAULT_AMAP_MAX_QPS);
  const amapDailyLimit = readOptionalNumber(env.AMAP_DAILY_LIMIT, DEFAULT_AMAP_DAILY_LIMIT);
  const amapMaxQueue = readOptionalNumber(env.AMAP_MAX_QUEUE, DEFAULT_AMAP_MAX_QUEUE);
  const amapCacheTtlHours = readOptionalNumber(
    env.AMAP_CACHE_TTL_HOURS,
    DEFAULT_AMAP_CACHE_TTL_HOURS,
  );
  const amapCacheMaxEntries = readOptionalNumber(
    env.AMAP_CACHE_MAX_ENTRIES,
    DEFAULT_AMAP_CACHE_MAX_ENTRIES,
  );
  const dbPoolMax = readOptionalNumber(env.DB_POOL_MAX, DEFAULT_DB_POOL_MAX);
  const aiMaxConcurrent = readOptionalNumber(env.AI_MAX_CONCURRENT, DEFAULT_AI_MAX_CONCURRENT);
  const aiMaxQueue = readOptionalNumber(env.AI_MAX_QUEUE, DEFAULT_AI_MAX_QUEUE);
  const aiFastMaxConcurrent = readOptionalNumber(
    env.AI_FAST_MAX_CONCURRENT,
    env.AI_MAX_CONCURRENT !== undefined && String(env.AI_MAX_CONCURRENT).trim() !== ""
      ? Math.max(1, Math.ceil(aiMaxConcurrent / 2))
      : DEFAULT_AI_FAST_MAX_CONCURRENT,
  );
  const aiFastMaxQueue = readOptionalNumber(
    env.AI_FAST_MAX_QUEUE,
    env.AI_MAX_QUEUE !== undefined && String(env.AI_MAX_QUEUE).trim() !== ""
      ? Math.ceil(aiMaxQueue / 2)
      : DEFAULT_AI_FAST_MAX_QUEUE,
  );
  const aiLongMaxConcurrent = readOptionalNumber(
    env.AI_LONG_MAX_CONCURRENT,
    env.AI_MAX_CONCURRENT !== undefined && String(env.AI_MAX_CONCURRENT).trim() !== ""
      ? Math.max(1, Math.floor(aiMaxConcurrent / 2))
      : DEFAULT_AI_LONG_MAX_CONCURRENT,
  );
  const aiLongMaxQueue = readOptionalNumber(
    env.AI_LONG_MAX_QUEUE,
    env.AI_MAX_QUEUE !== undefined && String(env.AI_MAX_QUEUE).trim() !== ""
      ? Math.floor(aiMaxQueue / 2)
      : DEFAULT_AI_LONG_MAX_QUEUE,
  );
  const aiMaxImageBudgetBytes = readOptionalNumber(
    env.AI_MAX_IMAGE_BUDGET_BYTES,
    DEFAULT_AI_MAX_IMAGE_BUDGET_BYTES,
  );
  const aiAgentMaxOutputTokens = readOptionalNumber(
    env.AI_AGENT_MAX_OUTPUT_TOKENS,
    DEFAULT_AI_AGENT_MAX_OUTPUT_TOKENS,
  );
  const aiAgentDeepThinkMaxOutputTokens = readOptionalNumber(
    env.AI_AGENT_DEEP_THINK_MAX_OUTPUT_TOKENS,
    DEFAULT_AI_AGENT_DEEP_THINK_MAX_OUTPUT_TOKENS,
  );
  const aiAgentRetryMaxOutputTokens = readOptionalNumber(
    env.AI_AGENT_RETRY_MAX_OUTPUT_TOKENS,
    DEFAULT_AI_AGENT_RETRY_MAX_OUTPUT_TOKENS,
  );
  const tokenTtlDays = readOptionalNumber(env.TOKEN_TTL_DAYS, DEFAULT_TOKEN_TTL_DAYS);
  const tokenIdleTtlDays = readOptionalNumber(env.TOKEN_IDLE_TTL_DAYS, DEFAULT_TOKEN_IDLE_TTL_DAYS);
  const maxActiveDevicesPerUser = readOptionalNumber(
    env.MAX_ACTIVE_DEVICES_PER_USER,
    DEFAULT_MAX_ACTIVE_DEVICES_PER_USER,
  );
  const loginLockoutThreshold = readOptionalNumber(
    env.LOGIN_LOCKOUT_THRESHOLD,
    DEFAULT_LOGIN_LOCKOUT_THRESHOLD,
  );
  const loginLockoutBaseSec = readOptionalNumber(
    env.LOGIN_LOCKOUT_BASE_SEC,
    DEFAULT_LOGIN_LOCKOUT_BASE_SEC,
  );
  const loginLockoutMaxSec = readOptionalNumber(
    env.LOGIN_LOCKOUT_MAX_SEC,
    DEFAULT_LOGIN_LOCKOUT_MAX_SEC,
  );
  const loginLockoutWindowHours = readOptionalNumber(
    env.LOGIN_LOCKOUT_WINDOW_HOURS,
    DEFAULT_LOGIN_LOCKOUT_WINDOW_HOURS,
  );
  const loginLockoutPruneIntervalMs = readOptionalNumber(
    env.LOGIN_LOCKOUT_PRUNE_INTERVAL_MS,
    DEFAULT_LOGIN_LOCKOUT_PRUNE_INTERVAL_MS,
  );

  const config = {
    nodeEnv: env.NODE_ENV || "development",
    port: Number(env.PORT || 8080),
    databaseURL: env.DATABASE_URL || "postgres://meal_meter:meal_meter@127.0.0.1:5432/meal_meter",
    dbPoolMax,
    appOrigin,
    corsOrigin,
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    aiBaseURL: env.AI_BASE_URL || env.OPENAI_BASE_URL || "https://api.openai.com/v1",
    aiKey: env.AI_API_KEY || env.OPENAI_API_KEY || "",
    aiModel: env.AI_MODEL || env.OPENAI_MODEL || "gemini-3.7-flash-high",
    aiVisionBaseURL,
    aiVisionKey,
    aiVisionModel,
    aiTimeoutMs: Number(env.AI_TIMEOUT_MS || DEFAULT_AI_TIMEOUT_MS),
    aiDailyLimit: Number(env.AI_DAILY_LIMIT || 100),
    aiMaxConcurrent,
    aiMaxQueue,
    aiFastMaxConcurrent,
    aiFastMaxQueue,
    aiLongMaxConcurrent,
    aiLongMaxQueue,
    aiMaxImageBudgetBytes,
    aiAgentMaxOutputTokens,
    aiAgentDeepThinkMaxOutputTokens,
    aiAgentRetryMaxOutputTokens,
    amapApiKey,
    amapMaxQps,
    amapDailyLimit,
    amapMaxQueue,
    amapCacheTtlHours,
    amapCacheMaxEntries,
    vapidPublicKey: String(env.VAPID_PUBLIC_KEY || "").trim(),
    vapidPrivateKey: String(env.VAPID_PRIVATE_KEY || "").trim(),
    vapidSubject: String(env.VAPID_SUBJECT || "mailto:admin@example.com").trim(),
    pushAllowedHosts: parsePushAllowedHosts(env.PUSH_ALLOWED_HOSTS),
    pushTimeoutMs:
      env.PUSH_REQUEST_TIMEOUT_MS !== undefined && String(env.PUSH_REQUEST_TIMEOUT_MS).trim() !== ""
        ? Number(env.PUSH_REQUEST_TIMEOUT_MS)
        : DEFAULT_PUSH_TIMEOUT_MS,
    defaultTimezone: String(env.DEFAULT_TIMEZONE || "Asia/Shanghai").trim() || "Asia/Shanghai",
    reminderPollIntervalMs: Number(env.REMINDER_POLL_INTERVAL_MS || 60_000),
    tokenTtlDays,
    tokenIdleTtlDays,
    maxActiveDevicesPerUser,
    loginLockoutThreshold,
    loginLockoutBaseSec,
    loginLockoutMaxSec,
    loginLockoutWindowHours,
    loginLockoutPruneIntervalMs,
  };

  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error("PORT 无效");
  }
  if (!Number.isInteger(config.dbPoolMax) || config.dbPoolMax < 1 || config.dbPoolMax > 100) {
    throw new Error("DB_POOL_MAX 无效");
  }
  if (
    !Number.isInteger(config.aiTimeoutMs) ||
    config.aiTimeoutMs < 1_000 ||
    config.aiTimeoutMs > 120_000
  ) {
    throw new Error("AI_TIMEOUT_MS 无效");
  }
  if (
    !Number.isInteger(config.aiDailyLimit) ||
    config.aiDailyLimit < 1 ||
    config.aiDailyLimit > 10_000
  ) {
    throw new Error("AI_DAILY_LIMIT 无效");
  }
  if (
    !Number.isInteger(config.aiMaxConcurrent) ||
    config.aiMaxConcurrent < 1 ||
    config.aiMaxConcurrent > 20
  ) {
    throw new Error("AI_MAX_CONCURRENT 无效");
  }
  if (!Number.isInteger(config.aiMaxQueue) || config.aiMaxQueue < 0 || config.aiMaxQueue > 200) {
    throw new Error("AI_MAX_QUEUE 无效");
  }
  if (
    !Number.isInteger(config.aiFastMaxConcurrent) ||
    config.aiFastMaxConcurrent < 1 ||
    config.aiFastMaxConcurrent > 20
  ) {
    throw new Error("AI_FAST_MAX_CONCURRENT 无效");
  }
  if (
    !Number.isInteger(config.aiFastMaxQueue) ||
    config.aiFastMaxQueue < 0 ||
    config.aiFastMaxQueue > 200
  ) {
    throw new Error("AI_FAST_MAX_QUEUE 无效");
  }
  if (
    !Number.isInteger(config.aiLongMaxConcurrent) ||
    config.aiLongMaxConcurrent < 1 ||
    config.aiLongMaxConcurrent > 20
  ) {
    throw new Error("AI_LONG_MAX_CONCURRENT 无效");
  }
  if (
    !Number.isInteger(config.aiLongMaxQueue) ||
    config.aiLongMaxQueue < 0 ||
    config.aiLongMaxQueue > 200
  ) {
    throw new Error("AI_LONG_MAX_QUEUE 无效");
  }
  if (
    !Number.isInteger(config.aiMaxImageBudgetBytes) ||
    config.aiMaxImageBudgetBytes < MAX_IMAGE_UPLOAD_BYTES ||
    config.aiMaxImageBudgetBytes > 256 * 1024 * 1024
  ) {
    throw new Error("AI_MAX_IMAGE_BUDGET_BYTES 无效");
  }
  if (
    !Number.isInteger(config.aiAgentMaxOutputTokens) ||
    config.aiAgentMaxOutputTokens < 128 ||
    config.aiAgentMaxOutputTokens > 32_768
  ) {
    throw new Error("AI_AGENT_MAX_OUTPUT_TOKENS 无效");
  }
  if (
    !Number.isInteger(config.aiAgentDeepThinkMaxOutputTokens) ||
    config.aiAgentDeepThinkMaxOutputTokens < 128 ||
    config.aiAgentDeepThinkMaxOutputTokens > 32_768
  ) {
    throw new Error("AI_AGENT_DEEP_THINK_MAX_OUTPUT_TOKENS 无效");
  }
  if (
    !Number.isInteger(config.aiAgentRetryMaxOutputTokens) ||
    config.aiAgentRetryMaxOutputTokens < 128 ||
    config.aiAgentRetryMaxOutputTokens > 32_768
  ) {
    throw new Error("AI_AGENT_RETRY_MAX_OUTPUT_TOKENS 无效");
  }
  if (!Number.isFinite(config.amapMaxQps) || config.amapMaxQps <= 0 || config.amapMaxQps > 3) {
    throw new Error("AMAP_MAX_QPS 需在 (0, 3] 之间（严格不超高德个人 3 QPS 上限）");
  }
  if (
    !Number.isInteger(config.amapDailyLimit) ||
    config.amapDailyLimit < 1 ||
    config.amapDailyLimit > 10_000
  ) {
    throw new Error("AMAP_DAILY_LIMIT 无效");
  }
  if (
    !Number.isInteger(config.amapMaxQueue) ||
    config.amapMaxQueue < 0 ||
    config.amapMaxQueue > 200
  ) {
    throw new Error("AMAP_MAX_QUEUE 无效");
  }
  if (
    !Number.isFinite(config.amapCacheTtlHours) ||
    config.amapCacheTtlHours < 1 ||
    config.amapCacheTtlHours > 168
  ) {
    throw new Error("AMAP_CACHE_TTL_HOURS 需在 1-168 小时之间");
  }
  if (
    !Number.isInteger(config.amapCacheMaxEntries) ||
    config.amapCacheMaxEntries < 10 ||
    config.amapCacheMaxEntries > 100_000
  ) {
    throw new Error("AMAP_CACHE_MAX_ENTRIES 无效");
  }
  if (
    !Number.isInteger(config.pushTimeoutMs) ||
    config.pushTimeoutMs < 1_000 ||
    config.pushTimeoutMs > 60_000
  ) {
    throw new Error("PUSH_REQUEST_TIMEOUT_MS 无效");
  }
  if (
    !Number.isInteger(config.tokenTtlDays) ||
    config.tokenTtlDays < 1 ||
    config.tokenTtlDays > 365
  ) {
    throw new Error("TOKEN_TTL_DAYS 无效");
  }
  if (
    !Number.isInteger(config.tokenIdleTtlDays) ||
    config.tokenIdleTtlDays < 1 ||
    config.tokenIdleTtlDays > 365
  ) {
    throw new Error("TOKEN_IDLE_TTL_DAYS 无效");
  }
  if (
    !Number.isInteger(config.maxActiveDevicesPerUser) ||
    config.maxActiveDevicesPerUser < 1 ||
    config.maxActiveDevicesPerUser > 100
  ) {
    throw new Error("MAX_ACTIVE_DEVICES_PER_USER 无效");
  }
  if (
    !Number.isInteger(config.loginLockoutThreshold) ||
    config.loginLockoutThreshold < 1 ||
    config.loginLockoutThreshold > 50
  ) {
    throw new Error("LOGIN_LOCKOUT_THRESHOLD 无效");
  }
  if (
    !Number.isInteger(config.loginLockoutBaseSec) ||
    config.loginLockoutBaseSec < 1 ||
    config.loginLockoutBaseSec > 3600
  ) {
    throw new Error("LOGIN_LOCKOUT_BASE_SEC 无效");
  }
  if (
    !Number.isInteger(config.loginLockoutMaxSec) ||
    config.loginLockoutMaxSec < config.loginLockoutBaseSec ||
    config.loginLockoutMaxSec > 86_400
  ) {
    throw new Error("LOGIN_LOCKOUT_MAX_SEC 无效");
  }
  if (
    !Number.isInteger(config.loginLockoutWindowHours) ||
    config.loginLockoutWindowHours < 1 ||
    config.loginLockoutWindowHours > 168
  ) {
    throw new Error("LOGIN_LOCKOUT_WINDOW_HOURS 无效");
  }
  if (
    !Number.isInteger(config.loginLockoutPruneIntervalMs) ||
    config.loginLockoutPruneIntervalMs < 5_000 ||
    config.loginLockoutPruneIntervalMs > 86_400_000
  ) {
    throw new Error("LOGIN_LOCKOUT_PRUNE_INTERVAL_MS 无效");
  }
  const aiURL = new URL(config.aiBaseURL);
  if (!["http:", "https:"].includes(aiURL.protocol)) {
    throw new Error("AI_BASE_URL 仅支持 HTTP 或 HTTPS");
  }
  if (config.aiVisionBaseURL) {
    const visionURL = new URL(config.aiVisionBaseURL);
    if (!["http:", "https:"].includes(visionURL.protocol)) {
      throw new Error("AI_VISION_BASE_URL 仅支持 HTTP 或 HTTPS");
    }
  }
  return config;
}
