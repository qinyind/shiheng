import { describe, expect, it } from "vitest";
import { CacheableResponsePlugin } from "workbox-cacheable-response";
import { ExpirationPlugin } from "workbox-expiration";
import {
  IMAGE_CACHE_MAX_AGE_SECONDS,
  IMAGE_CACHE_MAX_ENTRIES,
  IMAGE_CACHE_NAME,
  createImageCacheStrategy,
  isSameOriginImageRequest,
  sanitizeNotificationUrl,
} from "../swGuards";

const ORIGIN = "https://meal.example.com";

describe("sanitizeNotificationUrl", () => {
  it("allows safe same-origin relative routes", () => {
    expect(sanitizeNotificationUrl("/", ORIGIN)).toBe("/");
    expect(sanitizeNotificationUrl("/?quickLog=1", ORIGIN)).toBe("/?quickLog=1");
    expect(sanitizeNotificationUrl("/trend", ORIGIN)).toBe("/trend");
    expect(sanitizeNotificationUrl("/plan?week=2026-W01#grocery", ORIGIN)).toBe(
      "/plan?week=2026-W01#grocery",
    );
  });

  it("normalizes same-origin absolute URLs to relative paths", () => {
    expect(sanitizeNotificationUrl("https://meal.example.com/trend?tab=weekly", ORIGIN)).toBe(
      "/trend?tab=weekly",
    );
  });

  it("rejects protocol-relative, cross-origin, and dangerous scheme URLs", () => {
    expect(sanitizeNotificationUrl("//example.com", ORIGIN)).toBe("/");
    expect(sanitizeNotificationUrl("//example.com/phish", ORIGIN)).toBe("/");
    expect(sanitizeNotificationUrl("///example.com", ORIGIN)).toBe("/");
    expect(sanitizeNotificationUrl("https://example.com", ORIGIN)).toBe("/");
    expect(sanitizeNotificationUrl("https://example.com/trend", ORIGIN)).toBe("/");
    expect(sanitizeNotificationUrl("http://meal.example.com/trend", ORIGIN)).toBe("/");
    expect(sanitizeNotificationUrl("javascript:alert(1)", ORIGIN)).toBe("/");
    expect(sanitizeNotificationUrl("data:text/html,<script>alert(1)</script>", ORIGIN)).toBe("/");
    expect(sanitizeNotificationUrl("https://meal.example.com//example.com", ORIGIN)).toBe("/");
  });

  it("falls back to / for empty, whitespace, or non-string values", () => {
    expect(sanitizeNotificationUrl("", ORIGIN)).toBe("/");
    expect(sanitizeNotificationUrl("   ", ORIGIN)).toBe("/");
    expect(sanitizeNotificationUrl(undefined, ORIGIN)).toBe("/");
    expect(sanitizeNotificationUrl(null, ORIGIN)).toBe("/");
    expect(sanitizeNotificationUrl(42, ORIGIN)).toBe("/");
  });
});

describe("isSameOriginImageRequest", () => {
  it("matches only same-origin image requests", () => {
    expect(
      isSameOriginImageRequest(
        { destination: "image" },
        new URL("https://meal.example.com/icons/icon-192.png"),
        ORIGIN,
      ),
    ).toBe(true);
  });

  it("rejects cross-origin image requests", () => {
    expect(
      isSameOriginImageRequest(
        { destination: "image" },
        new URL("https://cdn.example.net/photo.jpg"),
        ORIGIN,
      ),
    ).toBe(false);
  });

  it("rejects non-image destinations even when same-origin", () => {
    expect(
      isSameOriginImageRequest(
        { destination: "script" },
        new URL("https://meal.example.com/assets/app.js"),
        ORIGIN,
      ),
    ).toBe(false);
    expect(
      isSameOriginImageRequest(
        { destination: "" },
        new URL("https://meal.example.com/api/v1/profile"),
        ORIGIN,
      ),
    ).toBe(false);
  });
});

describe("createImageCacheStrategy", () => {
  it("uses meal-meter-images-v2 with HTTP 200 cacheability and bounded expiration", async () => {
    const strategy = createImageCacheStrategy();
    expect(strategy.cacheName).toBe(IMAGE_CACHE_NAME);

    const cacheablePlugin = strategy.plugins.find(
      (plugin): plugin is CacheableResponsePlugin => plugin instanceof CacheableResponsePlugin,
    );
    const expirationPlugin = strategy.plugins.find(
      (plugin): plugin is ExpirationPlugin => plugin instanceof ExpirationPlugin,
    );

    expect(cacheablePlugin).toBeDefined();
    expect(expirationPlugin).toBeDefined();

    // Verify HTTP 200 is cacheable while non-200 / opaque responses are rejected
    const okResponse = new Response("ok", { status: 200 });
    const partialResponse = new Response("partial", { status: 206 });
    const notFoundResponse = new Response("missing", { status: 404 });
    const serverErrorResponse = new Response("err", { status: 500 });
    const opaqueResponse = Response.error();
    expect(opaqueResponse.status).toBe(0);

    expect(
      await cacheablePlugin!.cacheWillUpdate!({
        request: new Request("https://meal.example.com/icons/icon-192.png"),
        response: okResponse,
        event: {} as ExtendableEvent,
        state: {},
      }),
    ).toBe(okResponse);
    expect(
      await cacheablePlugin!.cacheWillUpdate!({
        request: new Request("https://meal.example.com/icons/icon-192.png"),
        response: partialResponse,
        event: {} as ExtendableEvent,
        state: {},
      }),
    ).toBeNull();
    expect(
      await cacheablePlugin!.cacheWillUpdate!({
        request: new Request("https://meal.example.com/icons/icon-192.png"),
        response: notFoundResponse,
        event: {} as ExtendableEvent,
        state: {},
      }),
    ).toBeNull();
    expect(
      await cacheablePlugin!.cacheWillUpdate!({
        request: new Request("https://meal.example.com/icons/icon-192.png"),
        response: serverErrorResponse,
        event: {} as ExtendableEvent,
        state: {},
      }),
    ).toBeNull();
    expect(
      await cacheablePlugin!.cacheWillUpdate!({
        request: new Request("https://meal.example.com/icons/icon-192.png"),
        response: opaqueResponse,
        event: {} as ExtendableEvent,
        state: {},
      }),
    ).toBeNull();

    // Verify expiration limits are bounded
    const expirationConfig = (
      expirationPlugin as unknown as {
        _config: { maxEntries?: number; maxAgeSeconds?: number };
      }
    )._config;
    expect(expirationConfig.maxEntries).toBe(IMAGE_CACHE_MAX_ENTRIES);
    expect(expirationConfig.maxEntries).toBeGreaterThan(0);
    expect(expirationConfig.maxAgeSeconds).toBe(IMAGE_CACHE_MAX_AGE_SECONDS);
    expect(expirationConfig.maxAgeSeconds).toBeGreaterThan(0);
  });
});
