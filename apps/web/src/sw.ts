/// <reference lib="webworker" />
import { clientsClaim } from "workbox-core";
import { cleanupOutdatedCaches, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { NetworkFirst } from "workbox-strategies";
import {
  createImageCacheStrategy,
  isSameOriginImageRequest,
  sanitizeNotificationUrl,
} from "./swGuards";

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

self.skipWaiting();
clientsClaim();

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST ?? []);

// 静态图片仅缓存同源 HTTP 200 响应，并限制条目数与过期时间；API 严格不缓存写接口，仅做网络优先读兜底
registerRoute(
  ({ request, url }) => isSameOriginImageRequest(request, url, self.location.origin),
  createImageCacheStrategy(),
);

registerRoute(
  new NavigationRoute(
    new NetworkFirst({
      cacheName: "meal-meter-pages-v2",
      networkTimeoutSeconds: 4,
    }),
    {
      denylist: [/^\/api\//],
    },
  ),
);

interface PushPayload {
  title?: string;
  body?: string;
  url?: string;
  tag?: string;
  data?: {
    url?: string;
  };
}

/**
 * Web Push 通知处理：
 * 严格遵守浏览器（尤其是 iOS Safari Web Push）userVisibleOnly 要求——
 * 每次收到 push 必须调用 showNotification，绝不静默丢弃以免被系统吊销订阅。
 */
self.addEventListener("push", (event) => {
  let payload: PushPayload = {};
  if (event.data) {
    try {
      payload = event.data.json() as PushPayload;
    } catch {
      payload = { body: event.data.text() };
    }
  }

  const title = payload.title?.trim() || "食衡 · 轻提醒";
  const body = payload.body?.trim() || "记得记录这一餐，保持全周节奏。";
  const rawUrl = payload.url || payload.data?.url;
  const targetUrl = sanitizeNotificationUrl(rawUrl, self.location.origin);

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      tag: payload.tag || "meal-meter-reminder",
      data: { url: targetUrl },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const rawUrl =
    event.notification.data && typeof event.notification.data.url === "string"
      ? event.notification.data.url
      : "/";
  const targetUrl = sanitizeNotificationUrl(rawUrl, self.location.origin);

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          void client.navigate(targetUrl);
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    }),
  );
});
