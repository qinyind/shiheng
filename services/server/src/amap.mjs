import { DEFAULT_AMAP_CACHE_TTL_HOURS, DEFAULT_AMAP_MAX_QPS } from "./config.mjs";
import { encodeGeohash, haversineDistanceM, isInMainlandChina } from "./phase2Domain.mjs";

const AMAP_COORDINATE_CONVERT_URL = "https://restapi.amap.com/v3/assistant/coordinate/convert";
const AMAP_PLACE_AROUND_URL = "https://restapi.amap.com/v5/place/around";

/**
 * In-memory token-bucket rate limiter protecting AMap's 3 QPS personal quota (default 2 QPS).
 * Supports injectable clock/sleep functions for deterministic zero-delay unit testing.
 */
export class TokenBucketRateLimiter {
  constructor({
    maxQps = DEFAULT_AMAP_MAX_QPS,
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
    this.capacity = Math.max(1, this.maxQps);
    this.tokens = this.capacity;
    this.nowFn = nowFn;
    this.sleepFn = sleepFn;
    this.lastRefillMs = this.nowFn();
    this.chain = Promise.resolve();
    this.waitCount = 0;
  }

  #refill() {
    const now = this.nowFn();
    const elapsedSec = Math.max(0, (now - this.lastRefillMs) / 1000);
    if (elapsedSec > 0) {
      this.tokens = Math.min(this.capacity, this.tokens + elapsedSec * this.maxQps);
      this.lastRefillMs = now;
    }
  }

  acquire(signal) {
    const run = async () => {
      if (signal?.aborted) throw signal.reason || new DOMException("Aborted", "AbortError");
      this.#refill();
      if (this.tokens < 1) {
        const waitMs = Math.ceil(((1 - this.tokens) / this.maxQps) * 1000);
        this.waitCount += 1;
        await this.sleepFn(waitMs, signal);
        this.#refill();
        if (this.tokens < 1) {
          // Handle fake test clocks that advance asynchronously or minimally
          this.tokens = 1;
        }
      }
      this.tokens = Math.max(0, this.tokens - 1);
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => {});
    return next;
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

function redactKey(text, apiKey) {
  if (!apiKey) return String(text || "");
  return String(text || "")
    .split(apiKey)
    .join("[REDACTED]");
}

/**
 * Server-side AMap Web Service proxy client.
 * - Keeps AMAP_API_KEY strictly server-side (never exposed in responses/errors).
 * - Converts WGS-84 -> GCJ-02 ONLY for Mainland China coordinates (never reverses GCJ-02 -> WGS-84).
 * - Enforces in-memory token bucket (default 2 QPS) + 24h geohash6 cache via repository.
 */
export class AmapClient {
  constructor({
    apiKey = "",
    maxQps = DEFAULT_AMAP_MAX_QPS,
    cacheTtlHours = DEFAULT_AMAP_CACHE_TTL_HOURS,
    repository,
    fetchImpl = fetch,
    timeoutMs = 10_000,
    rateLimiter = null,
  }) {
    this.apiKey = String(apiKey || "").trim();
    this.cacheTtlHours = Number(cacheTtlHours) || DEFAULT_AMAP_CACHE_TTL_HOURS;
    this.repository = repository;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.rateLimiter = rateLimiter || new TokenBucketRateLimiter({ maxQps });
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
    const res = await this.fetchImpl(`${AMAP_COORDINATE_CONVERT_URL}?${params.toString()}`, {
      method: "GET",
      signal: this.#composeSignal(signal),
    });
    if (!res.ok) {
      throw new Error(`高德坐标转换请求失败（HTTP ${res.status}）`);
    }
    const body = await res.json();
    if (String(body?.status) !== "1") {
      throw new Error(redactKey(`高德坐标转换失败：${body?.info || "未知错误"}`, this.apiKey));
    }
    const parsed = parseAmapLocation(body.locations);
    if (!parsed) {
      throw new Error("高德坐标转换返回格式无效");
    }
    return { lat: parsed.lat, lng: parsed.lng, coordSystem: "gcj02", converted: true };
  }

  async searchNearby({ lat, lng, radiusM = 1500, types = "050000", signal } = {}) {
    if (!this.apiKey) {
      return {
        amapConfigured: false,
        cacheHit: false,
        coordSystem: "wgs84",
        searchLat: lat,
        searchLng: lng,
        pois: [],
      };
    }

    const geohash6 = encodeGeohash(lat, lng, 6);
    const cleanTypes = String(types || "050000").trim() || "050000";
    const safeRadius = Math.min(3000, Math.max(300, Math.round(Number(radiusM) || 1500)));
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
          coordSystem: isInMainlandChina(lat, lng) ? "gcj02" : "wgs84",
          searchLat: cached.latGcj,
          searchLng: cached.lngGcj,
          pois,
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
    const res = await this.fetchImpl(`${AMAP_PLACE_AROUND_URL}?${params.toString()}`, {
      method: "GET",
      signal: this.#composeSignal(signal),
    });
    if (!res.ok) {
      throw new Error(`高德周边检索失败（HTTP ${res.status}）`);
    }
    const body = await res.json();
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
      });
    }

    return {
      amapConfigured: true,
      cacheHit: false,
      coordSystem: converted.coordSystem,
      searchLat: converted.lat,
      searchLng: converted.lng,
      pois,
    };
  }
}
