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
export const MAX_IMAGE_UPLOAD_BYTES = 3 * 1024 * 1024; // 3 MiB binary multipart limit
// Authoritative PCM WAV sizing: 30s * 16,000 Hz * 2 bytes/sample = 960,000 B + 44 B header.
// 2 MiB accommodates full 30s 16 kHz mono/stereo WAV or Ogg Opus well below DeepSeek ASR 8 MiB and multipart 3 MiB caps.
export const MAX_AUDIO_UPLOAD_BYTES = 2 * 1024 * 1024;
export const MAX_AUDIO_DURATION_SEC = 30;
// AMap personal developer quota guard: personal free tier hard limit is 3 QPS -> default 2 QPS
export const DEFAULT_AMAP_MAX_QPS = 2;
export { DEFAULT_PUSH_TIMEOUT_MS, parsePushAllowedHosts };
export const DEFAULT_AMAP_CACHE_TTL_HOURS = 24;

export function isTextOnlyModelName(modelName) {
  const name = String(modelName || "").trim().toLowerCase();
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

export function readConfig(env = process.env) {
  const appOrigin = String(env.APP_ORIGIN || "").trim().replace(/\/+$/, "");
  const corsOrigin = String(env.CORS_ORIGIN ?? (appOrigin || "")).trim();
  const aiVisionBaseURL = String(env.AI_VISION_BASE_URL || "").trim();
  const aiVisionKey = String(env.AI_VISION_API_KEY || "").trim();
  const aiVisionModel = String(env.AI_VISION_MODEL || "").trim();
  const amapApiKey = String(env.AMAP_API_KEY || "").trim();
  const amapMaxQps = env.AMAP_MAX_QPS !== undefined && String(env.AMAP_MAX_QPS).trim() !== ""
    ? Number(env.AMAP_MAX_QPS)
    : DEFAULT_AMAP_MAX_QPS;
  const amapCacheTtlHours = env.AMAP_CACHE_TTL_HOURS !== undefined && String(env.AMAP_CACHE_TTL_HOURS).trim() !== ""
    ? Number(env.AMAP_CACHE_TTL_HOURS)
    : DEFAULT_AMAP_CACHE_TTL_HOURS;
  const dbPoolMax = env.DB_POOL_MAX !== undefined && String(env.DB_POOL_MAX).trim() !== ""
    ? Number(env.DB_POOL_MAX)
    : DEFAULT_DB_POOL_MAX;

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
    aiMaxConcurrent: Number(env.AI_MAX_CONCURRENT || DEFAULT_AI_MAX_CONCURRENT),
    aiMaxQueue: Number(env.AI_MAX_QUEUE || DEFAULT_AI_MAX_QUEUE),
    amapApiKey,
    amapMaxQps,
    amapCacheTtlHours,
    vapidPublicKey: String(env.VAPID_PUBLIC_KEY || "").trim(),
    vapidPrivateKey: String(env.VAPID_PRIVATE_KEY || "").trim(),
    vapidSubject: String(env.VAPID_SUBJECT || "mailto:admin@example.com").trim(),
    pushAllowedHosts: parsePushAllowedHosts(env.PUSH_ALLOWED_HOSTS),
    pushTimeoutMs: env.PUSH_REQUEST_TIMEOUT_MS !== undefined && String(env.PUSH_REQUEST_TIMEOUT_MS).trim() !== ""
      ? Number(env.PUSH_REQUEST_TIMEOUT_MS)
      : DEFAULT_PUSH_TIMEOUT_MS,
    defaultTimezone: String(env.DEFAULT_TIMEZONE || "Asia/Shanghai").trim() || "Asia/Shanghai",
    reminderPollIntervalMs: Number(env.REMINDER_POLL_INTERVAL_MS || 60_000),
  };

  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error("PORT 无效");
  }
  if (!Number.isInteger(config.dbPoolMax) || config.dbPoolMax < 1 || config.dbPoolMax > 100) {
    throw new Error("DB_POOL_MAX 无效");
  }
  if (!Number.isInteger(config.aiTimeoutMs) || config.aiTimeoutMs < 1_000 || config.aiTimeoutMs > 120_000) {
    throw new Error("AI_TIMEOUT_MS 无效");
  }
  if (!Number.isInteger(config.aiDailyLimit) || config.aiDailyLimit < 1 || config.aiDailyLimit > 10_000) {
    throw new Error("AI_DAILY_LIMIT 无效");
  }
  if (!Number.isInteger(config.aiMaxConcurrent) || config.aiMaxConcurrent < 1 || config.aiMaxConcurrent > 20) {
    throw new Error("AI_MAX_CONCURRENT 无效");
  }
  if (!Number.isInteger(config.aiMaxQueue) || config.aiMaxQueue < 0 || config.aiMaxQueue > 200) {
    throw new Error("AI_MAX_QUEUE 无效");
  }
  if (!Number.isFinite(config.amapMaxQps) || config.amapMaxQps <= 0 || config.amapMaxQps > 3) {
    throw new Error("AMAP_MAX_QPS 需在 (0, 3] 之间（严格不超高德个人 3 QPS 上限）");
  }
  if (!Number.isFinite(config.amapCacheTtlHours) || config.amapCacheTtlHours < 1 || config.amapCacheTtlHours > 168) {
    throw new Error("AMAP_CACHE_TTL_HOURS 需在 1-168 小时之间");
  }
  if (!Number.isInteger(config.pushTimeoutMs) || config.pushTimeoutMs < 1_000 || config.pushTimeoutMs > 60_000) {
    throw new Error("PUSH_REQUEST_TIMEOUT_MS 无效");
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
