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
export const DEFAULT_AI_TIMEOUT_MS = 55_000;
export const DEFAULT_AI_MAX_CONCURRENT = 4;
export const DEFAULT_AI_MAX_QUEUE = 16;
export const MAX_IMAGE_UPLOAD_BYTES = 3 * 1024 * 1024; // 3 MiB binary multipart limit

export function readConfig(env = process.env) {
  const appOrigin = String(env.APP_ORIGIN || "").trim().replace(/\/+$/, "");
  const corsOrigin = String(env.CORS_ORIGIN ?? (appOrigin || "")).trim();
  const config = {
    nodeEnv: env.NODE_ENV || "development",
    port: Number(env.PORT || 8080),
    databaseURL: env.DATABASE_URL || "postgres://meal_meter:meal_meter@127.0.0.1:5432/meal_meter",
    appOrigin,
    corsOrigin,
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    aiBaseURL: env.AI_BASE_URL || env.OPENAI_BASE_URL || "https://api.openai.com/v1",
    aiKey: env.AI_API_KEY || env.OPENAI_API_KEY || "",
    aiModel: env.AI_MODEL || env.OPENAI_MODEL || "gemini-3.7-flash-high",
    aiTimeoutMs: Number(env.AI_TIMEOUT_MS || DEFAULT_AI_TIMEOUT_MS),
    aiDailyLimit: Number(env.AI_DAILY_LIMIT || 100),
    aiMaxConcurrent: Number(env.AI_MAX_CONCURRENT || DEFAULT_AI_MAX_CONCURRENT),
    aiMaxQueue: Number(env.AI_MAX_QUEUE || DEFAULT_AI_MAX_QUEUE),
    vapidPublicKey: String(env.VAPID_PUBLIC_KEY || "").trim(),
    vapidPrivateKey: String(env.VAPID_PRIVATE_KEY || "").trim(),
    vapidSubject: String(env.VAPID_SUBJECT || "mailto:admin@example.com").trim(),
    defaultTimezone: String(env.DEFAULT_TIMEZONE || "Asia/Shanghai").trim() || "Asia/Shanghai",
    reminderPollIntervalMs: Number(env.REMINDER_POLL_INTERVAL_MS || 60_000),
  };

  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error("PORT 无效");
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
  const aiURL = new URL(config.aiBaseURL);
  if (!["http:", "https:"].includes(aiURL.protocol)) {
    throw new Error("AI_BASE_URL 仅支持 HTTP 或 HTTPS");
  }
  return config;
}
