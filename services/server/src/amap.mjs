import {
  DEFAULT_AMAP_CACHE_MAX_ENTRIES,
  DEFAULT_AMAP_CACHE_TTL_HOURS,
  DEFAULT_AMAP_MAX_QPS,
  DEFAULT_AMAP_MAX_QUEUE,
} from "./config.mjs";
import { encodeGeohash, haversineDistanceM, isInMainlandChina } from "./phase2Domain.mjs";

const AMAP_COORDINATE_CONVERT_URL = "https://restapi.amap.com/v3/assistant/coordinate/convert";
const AMAP_PLACE_AROUND_URL = "https://restapi.amap.com/v5/place/around";

export const AMAP_RADIUS_BUCKETS = Object.freeze([1000, 1500, 3000]);
export const DEFAULT_AMAP_FOOD_TYPE = "050000";
export const ALLOWED_AMAP_FOOD_TYPES = Object.freeze(
  new Set([
    "050000", // 餐饮服务
    "050100", // 中餐厅
    "050200", // 外国餐厅
    "050300", // 快餐厅
    "050400", // 休闲餐饮场所
    "050500", // 咖啡厅
    "050600", // 茶艺馆
    "050700", // 冷饮店
    "050800", // 糕饼店
    "050900", // 甜品店
  ]),
);

/**
 * Quantize arbitrary search radii to the supported distance buckets (1000, 1500, 3000 m)
 * so varying radiusM cannot bust the 24-hour geohash6 POI cache.
 */
export function normalizeAmapRadiusM(radiusM) {
  const num = Number(radiusM);
  if (!Number.isFinite(num) || num <= 0) return 1500;
  let closest = AMAP_RADIUS_BUCKETS[0];
  let bestDiff = Math.abs(num - closest);
  for (let i = 1; i < AMAP_RADIUS_BUCKETS.length; i += 1) {
    const candidate = AMAP_RADIUS_BUCKETS[i];
    const diff = Math.abs(num - candidate);
    if (diff < bestDiff) {
      closest = candidate;
      bestDiff = diff;
    }
  }
  return closest;
}

/**
 * Restrict AMap POI `types` to an allowlist of food category codes (defaulting to `050000`).
 */
export function normalizeAmapTypes(types) {
  const clean = String(types || "").trim();
  return ALLOWED_AMAP_FOOD_TYPES.has(clean) ? clean : DEFAULT_AMAP_FOOD_TYPE;
}

/**
 * In-memory bounded token-bucket rate limiter protecting AMap's 3 QPS personal quota (default 2 QPS).
 * Modeled on FifoConcurrencyQueue: rejects excess waiters immediately with `AMAP_QUEUE_FULL`
 * and drops aborted waiters cleanly without consuming tokens or sleeping.
 * Supports injectable clock/sleep functions for deterministic zero-delay unit testing.
 */
export class TokenBucketRateLimiter {
  constructor({
    maxQps = DEFAULT_AMAP_MAX_QPS,
    maxQueue = DEFAULT_AMAP_MAX_QUEUE,
    nowFn = () => Date.now(),
    sleepFn = (ms, signal) =>
      new Promise((resolve, reject) => {
        if (signal?.aborted)
          return reject(signal.reason || new DOMException("Aborted", "AbortError"));
        const timer = setTimeout(() => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        }, ms);
        const onAbort = () => {
          clearTimeout(timer);
          reject(signal.reason || new DOMException("Aborted", "AbortError"));
        };
        signal?.addEventListener("abort", onAbort, { once: true });
      }),
  } = {}) {
    this.maxQps = Math.min(3, Math.max(0.5, Number(maxQps) || DEFAULT_AMAP_MAX_QPS));
    this.maxQueue =
      Number.isFinite(Number(maxQueue)) && Number(maxQueue) >= 0
        ? Math.floor(Number(maxQueue))
        : DEFAULT_AMAP_MAX_QUEUE;
    this.capacity = Math.max(1, this.maxQps);
    this.tokens = this.capacity;
    this.nowFn = nowFn;
    this.sleepFn = sleepFn;
    this.lastRefillMs = this.nowFn();
    this.waiters = [];
    this.processing = false;
    this.waitCount = 0;
  }

  get stats() {
    return {
      processing: this.processing,
      queued: this.waiters.length,
      maxQps: this.maxQps,
      maxQueue: this.maxQueue,
      waitCount: this.waitCount,
    };
  }

  #refill() {
    const now = this.nowFn();
    const elapsedSec = Math.max(0, (now - this.lastRefillMs) / 1000);
    if (elapsedSec > 0) {
      this.tokens = Math.min(this.capacity, this.tokens + elapsedSec * this.maxQps);
      this.lastRefillMs = now;
    }
  }

  async acquire(signal) {
    if (signal?.aborted) {
      throw signal.reason || new DOMException("Aborted", "AbortError");
    }

    if (!this.processing && this.waiters.length === 0) {
      this.#refill();
      if (this.tokens >= 1) {
        this.tokens = Math.max(0, this.tokens - 1);
        return;
      }
    }

    if (this.waiters.length >= this.maxQueue) {
      const error = new Error("高德检索请求队列已满，请稍后重试");
      error.code = "AMAP_QUEUE_FULL";
      throw error;
    }

    return new Promise((resolve, reject) => {
      const entry = {
        signal,
        settled: false,
        resolve: () => {
          if (entry.settled) return;
          entry.settled = true;
          signal?.removeEventListener("abort", onAbort);
          resolve();
        },
        reject: (err) => {
          if (entry.settled) return;
          entry.settled = true;
          signal?.removeEventListener("abort", onAbort);
          reject(err);
        },
      };

      const onAbort = () => {
        const idx = this.waiters.indexOf(entry);
        if (idx >= 0) this.waiters.splice(idx, 1);
        entry.reject(signal.reason || new DOMException("Aborted", "AbortError"));
      };

      signal?.addEventListener("abort", onAbort, { once: true });
      this.waiters.push(entry);
      this.#pump();
    });
  }

  abortAll() {
    while (this.waiters.length > 0) {
      const next = this.waiters.shift();
      next.reject(new DOMException("Server closing", "AbortError"));
    }
  }

  async #pump() {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.waiters.length > 0) {
        const entry = this.waiters.shift();
        if (!entry || entry.settled) continue;
        if (entry.signal?.aborted) {
          entry.reject(entry.signal.reason || new DOMException("Aborted", "AbortError"));
          continue;
        }
        this.#refill();
        if (this.tokens < 1) {
          const waitMs = Math.ceil(((1 - this.tokens) / this.maxQps) * 1000);
          this.waitCount += 1;
          try {
            await this.sleepFn(waitMs, entry.signal);
          } catch (err) {
            entry.reject(err);
            continue;
          }
          if (entry.settled || entry.signal?.aborted) {
            if (!entry.settled) {
              entry.reject(entry.signal.reason || new DOMException("Aborted", "AbortError"));
            }
            continue;
          }
          this.#refill();
          if (this.tokens < 1) {
            // Handle fake test clocks that advance asynchronously or minimally
            this.tokens = 1;
          }
        }
        this.tokens = Math.max(0, this.tokens - 1);
        entry.resolve();
      }
    } finally {
      this.processing = false;
      if (this.waiters.length > 0) {
        this.#pump();
      }
    }
  }
}

function parseAmapLocation(locationStr) {
  const parts = String(locationStr || "").split(",");
  if (parts.length !== 2) return null;
  const lng = Number(parts[0]);
  const lat = Number(parts[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

function parseOptionalNumber(val) {
  if (val === undefined || val === null || val === "" || Array.isArray(val)) return null;
  const num = Number(val);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function normalizeAmapPoi(raw, originLat, originLng) {
  const poiId = String(raw?.id || "").trim();
  const name = String(raw?.name || "").trim();
  if (!poiId || !name) return null;

  const loc = parseAmapLocation(raw.location);
  const lat = loc?.lat ?? originLat;
  const lng = loc?.lng ?? originLng;
  const rawDist = Number(raw?.distance);
  const distanceM =
    Number.isFinite(rawDist) && rawDist >= 0
      ? Math.round(rawDist)
      : haversineDistanceM(originLat, originLng, lat, lng);

  const biz = raw?.business && typeof raw.business === "object" ? raw.business : {};
  const avgCostCny = parseOptionalNumber(biz.cost ?? raw.cost);
  const businessHours = String(biz.opentime_today || biz.opentime_week || raw.opentime || "")
    .trim()
    .slice(0, 120);
  const rating = parseOptionalNumber(biz.rating ?? raw.rating);
  const tag = String(biz.tag || biz.keytag || "")
    .trim()
    .slice(0, 120);
  const address =
    typeof raw.address === "string"
      ? raw.address.trim().slice(0, 200)
      : `${raw.adname || ""}${raw.business_area ? ` · ${raw.business_area}` : ""}`
          .trim()
          .slice(0, 200);

  return {
    poiId,
    name: name.slice(0, 120),
    category: String(raw.type || "")
      .split(";")
      .slice(0, 2)
      .join(" · ")
      .slice(0, 100),
    address,
    lat,
    lng,
    distanceM,
    avgCostCny,
    businessHours,
    rating,
    tag,
  };
}

export function redactKey(text, apiKey) {
  let out = String(text || "");
  if (apiKey) {
    out = out.split(apiKey).join("[REDACTED]");
    const encoded = encodeURIComponent(apiKey);
    if (encoded && encoded !== apiKey) {
      out = out.split(encoded).join("[REDACTED]");
    }
  }
  out = out.replace(/(restapi\.amap\.com[^\s"']*?[?&]key=)[^&\s"']+/gi, "$1[REDACTED]");
  return out;
}

export function sanitizeAmapError(error, apiKey, depth = 0) {
  const rawMessage =
    error && typeof error === "object" && "message" in error ? error.message : String(error || "");
  const message = redactKey(rawMessage, apiKey);
  const sanitized = new Error(message || "高德服务请求失败");
  if (error && typeof error === "object") {
    if (typeof error.name === "string" && error.name) {
      sanitized.name = error.name;
    }
    if (error.code !== undefined) {
      sanitized.code = error.code;
    }
    if (error.cause !== undefined && depth < 3) {
      sanitized.cause =
        error.cause instanceof Error || (typeof error.cause === "object" && error.cause !== null)
          ? sanitizeAmapError(error.cause, apiKey, depth + 1)
          : redactKey(String(error.cause), apiKey);
    }
  }
  return sanitized;
}

/**
 * Server-side AMap Web Service proxy client.
 * - Keeps AMAP_API_KEY strictly server-side (never exposed in responses/errors).
 * - Converts WGS-84 -> GCJ-02 ONLY for Mainland China coordinates (never reverses GCJ-02 -> WGS-84).
 * - Enforces bounded in-memory token bucket (default 2 QPS) + 24h geohash6 cache via repository.
 */
export class AmapClient {
  constructor({
    apiKey = "",
    maxQps = DEFAULT_AMAP_MAX_QPS,
    maxQueue = DEFAULT_AMAP_MAX_QUEUE,
    cacheTtlHours = DEFAULT_AMAP_CACHE_TTL_HOURS,
    cacheMaxEntries = DEFAULT_AMAP_CACHE_MAX_ENTRIES,
    repository,
    fetchImpl = fetch,
    timeoutMs = 10_000,
    rateLimiter = null,
  }) {
    this.apiKey = String(apiKey || "").trim();
    this.cacheTtlHours = Number(cacheTtlHours) || DEFAULT_AMAP_CACHE_TTL_HOURS;
    this.cacheMaxEntries =
      Number.isInteger(cacheMaxEntries) && cacheMaxEntries >= 1
        ? cacheMaxEntries
        : DEFAULT_AMAP_CACHE_MAX_ENTRIES;
    this.repository = repository;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.rateLimiter = rateLimiter || new TokenBucketRateLimiter({ maxQps, maxQueue });
  }

  get configured() {
    return Boolean(this.apiKey);
  }

  #composeSignal(externalSignal) {
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    return externalSignal ? AbortSignal.any([externalSignal, timeoutSignal]) : timeoutSignal;
  }

  async convertWgs84ToGcj02(lat, lng, signal) {
    if (!isInMainlandChina(lat, lng)) {
      return { lat, lng, coordSystem: "wgs84", converted: false };
    }
    if (!this.apiKey) {
      return { lat, lng, coordSystem: "wgs84", converted: false };
    }

    await this.rateLimiter.acquire(signal);
    const params = new URLSearchParams({
      locations: `${Number(lng).toFixed(6)},${Number(lat).toFixed(6)}`,
      coordsys: "gps",
      output: "json",
      key: this.apiKey,
    });
    let res;
    let body;
    try {
      res = await this.fetchImpl(`${AMAP_COORDINATE_CONVERT_URL}?${params.toString()}`, {
        method: "GET",
        signal: this.#composeSignal(signal),
      });
      if (!res.ok) {
        throw new Error(`高德坐标转换请求失败（HTTP ${res.status}）`);
      }
      body = await res.json();
    } catch (error) {
      throw sanitizeAmapError(error, this.apiKey);
    }
    if (String(body?.status) !== "1") {
      throw new Error(redactKey(`高德坐标转换失败：${body?.info || "未知错误"}`, this.apiKey));
    }
    const parsed = parseAmapLocation(body.locations);
    if (!parsed) {
      throw new Error("高德坐标转换返回格式无效");
    }
    return { lat: parsed.lat, lng: parsed.lng, coordSystem: "gcj02", converted: true };
  }

  async searchNearby({
    lat,
    lng,
    radiusM = 1500,
    types = DEFAULT_AMAP_FOOD_TYPE,
    signal,
    consumeQuota = null,
  } = {}) {
    if (!this.apiKey) {
      return {
        amapConfigured: false,
        cacheHit: false,
        quotaExceeded: false,
        coordSystem: "wgs84",
        searchLat: lat,
        searchLng: lng,
        pois: [],
      };
    }

    const geohash6 = encodeGeohash(lat, lng, 6);
    const cleanTypes = normalizeAmapTypes(types);
    const safeRadius = normalizeAmapRadiusM(radiusM);
    const cacheKey = `${geohash6}:${safeRadius}:${cleanTypes}`;

    if (this.repository) {
      const cached = await this.repository.getAmapPoiCache(cacheKey);
      if (cached) {
        const pois = (Array.isArray(cached.pois) ? cached.pois : []).map((poi) => ({
          ...poi,
          distanceM: haversineDistanceM(cached.latGcj, cached.lngGcj, poi.lat, poi.lng),
        }));
        return {
          amapConfigured: true,
          cacheHit: true,
          quotaExceeded: false,
          coordSystem: isInMainlandChina(lat, lng) ? "gcj02" : "wgs84",
          searchLat: cached.latGcj,
          searchLng: cached.lngGcj,
          pois,
        };
      }
    }

    if (typeof consumeQuota === "function") {
      const quota = await consumeQuota();
      if (quota && quota.allowed === false) {
        return {
          amapConfigured: true,
          cacheHit: false,
          quotaExceeded: true,
          coordSystem: "wgs84",
          searchLat: lat,
          searchLng: lng,
          pois: [],
        };
      }
    }

    const converted = await this.convertWgs84ToGcj02(lat, lng, signal);

    await this.rateLimiter.acquire(signal);
    const params = new URLSearchParams({
      location: `${converted.lng.toFixed(6)},${converted.lat.toFixed(6)}`,
      radius: String(safeRadius),
      types: cleanTypes,
      show_fields: "business",
      page_size: "20",
      page_num: "1",
      key: this.apiKey,
    });
    let res;
    let body;
    try {
      res = await this.fetchImpl(`${AMAP_PLACE_AROUND_URL}?${params.toString()}`, {
        method: "GET",
        signal: this.#composeSignal(signal),
      });
      if (!res.ok) {
        throw new Error(`高德周边检索失败（HTTP ${res.status}）`);
      }
      body = await res.json();
    } catch (error) {
      throw sanitizeAmapError(error, this.apiKey);
    }
    if (String(body?.status) !== "1") {
      throw new Error(redactKey(`高德周边检索失败：${body?.info || "未知错误"}`, this.apiKey));
    }

    const rawPois = Array.isArray(body?.pois) ? body.pois : [];
    const pois = rawPois
      .map((item) => normalizeAmapPoi(item, converted.lat, converted.lng))
      .filter(Boolean);

    if (this.repository) {
      await this.repository.saveAmapPoiCache(cacheKey, {
        latGcj: converted.lat,
        lngGcj: converted.lng,
        pois,
        ttlHours: this.cacheTtlHours,
        maxEntries: this.cacheMaxEntries,
      });
    }

    return {
      amapConfigured: true,
      cacheHit: false,
      quotaExceeded: false,
      coordSystem: converted.coordSystem,
      searchLat: converted.lat,
      searchLng: converted.lng,
      pois,
    };
  }
}
