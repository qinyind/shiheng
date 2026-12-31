import { CacheableResponsePlugin } from "workbox-cacheable-response";
import { ExpirationPlugin } from "workbox-expiration";
import { StaleWhileRevalidate } from "workbox-strategies";

export const IMAGE_CACHE_NAME = "meal-meter-images-v2";
export const IMAGE_CACHE_MAX_ENTRIES = 60;
export const IMAGE_CACHE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

/**
 * Only cache same-origin image requests so third-party / opaque responses
 * cannot pollute or bloat the offline image cache.
 */
export function isSameOriginImageRequest(
  request: Pick<Request, "destination">,
  url: Pick<URL, "origin">,
  origin: string,
): boolean {
  return request.destination === "image" && url.origin === origin;
}

/**
 * Bounded StaleWhileRevalidate strategy for same-origin static images:
 * caches only HTTP 200 responses and evicts entries beyond count and age limits.
 */
export function createImageCacheStrategy(): StaleWhileRevalidate {
  return new StaleWhileRevalidate({
    cacheName: IMAGE_CACHE_NAME,
    plugins: [
      new CacheableResponsePlugin({ statuses: [200] }),
      new ExpirationPlugin({
        maxEntries: IMAGE_CACHE_MAX_ENTRIES,
        maxAgeSeconds: IMAGE_CACHE_MAX_AGE_SECONDS,
        purgeOnQuotaError: true,
      }),
    ],
  });
}

/**
 * Validates push and notificationclick target URLs against the service worker origin.
 * Rejects cross-origin URLs, protocol-relative URLs (e.g. `//example.com`),
 * non-HTTP(S) schemes (e.g. `javascript:...`), and malformed inputs, falling back to `"/"`.
 */
export function sanitizeNotificationUrl(rawUrl: unknown, origin: string): string {
  if (typeof rawUrl !== "string") return "/";
  const trimmed = rawUrl.trim();
  if (!trimmed) return "/";

  try {
    const parsed = new URL(trimmed, origin);
    if (parsed.origin !== origin || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
      return "/";
    }
    const normalized = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    if (!normalized.startsWith("/") || normalized.startsWith("//")) {
      return "/";
    }
    return normalized;
  } catch {
    return "/";
  }
}
