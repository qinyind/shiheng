import { Capacitor } from "@capacitor/core";

export type RuntimePlatform = "android_capacitor" | "ios_pwa" | "ios_web" | "web";

export interface LocalReminderSlot {
  id: number;
  title: string;
  body: string;
  hour: number;
  minute: number;
  mealSlot: "lunch" | "dinner";
}

export interface SerializedPushSubscription {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface RomWhitelistGuide {
  vendor: "xiaomi" | "huawei" | "honor" | "oppo" | "vivo" | "generic";
  brandName: string;
  steps: string[];
}

interface CapacitorLocalNotificationsPlugin {
  requestPermissions: () => Promise<{ display: string }>;
  cancel: (options: { notifications: Array<{ id: number }> }) => Promise<void>;
  schedule: (options: {
    notifications: Array<{
      id: number;
      title: string;
      body: string;
      schedule: {
        on: { hour: number; minute: number };
        repeats: boolean;
        allowWhileIdle: boolean;
      };
      extra?: Record<string, unknown>;
    }>;
  }) => Promise<void>;
}

interface WindowWithCapacitor extends Window {
  Capacitor?: {
    Plugins?: {
      LocalNotifications?: CapacitorLocalNotificationsPlugin;
    };
  };
}

/**
 * 国产 Android ROM 省电白名单引导目录（避免离线闹钟被后台杀进程）
 */
export const ROM_WHITELIST_GUIDES: Record<RomWhitelistGuide["vendor"], RomWhitelistGuide> = {
  xiaomi: {
    vendor: "xiaomi",
    brandName: "小米 / Redmi（HyperOS / MIUI）",
    steps: [
      "系统设置 -> 应用设置 -> 应用管理 -> 找到「食衡」",
      "开启「自启动」权限",
      "省电策略设为「无限制」",
      "通知管理中确认允许「锁屏通知」与「悬浮通知」",
    ],
  },
  huawei: {
    vendor: "huawei",
    brandName: "华为（HarmonyOS / EMUI）",
    steps: [
      "系统设置 -> 应用和服务 -> 应用启动管理 -> 找到「食衡」",
      "关闭「自动管理」，手动开启「允许自启动」「允许后台活动」",
      "电池 -> 更多电池设置 -> 确认未限制「食衡」后台耗电",
    ],
  },
  honor: {
    vendor: "honor",
    brandName: "荣耀（MagicOS）",
    steps: [
      "系统设置 -> 应用 -> 应用启动管理 -> 找到「食衡」",
      "切换为「手动管理」并开启自启动与后台活动",
      "通知中心中开启「食衡」提醒权限",
    ],
  },
  oppo: {
    vendor: "oppo",
    brandName: "OPPO / 一加 / 真我（ColorOS）",
    steps: [
      "系统设置 -> 应用 -> 应用管理 -> 找到「食衡」",
      "耗电管理中开启「允许完全后台行为」与「允许自启动」",
      "通知管理中开启餐次提醒通道",
    ],
  },
  vivo: {
    vendor: "vivo",
    brandName: "vivo / iQOO（OriginOS）",
    steps: [
      "系统设置 -> 电池 -> 后台耗电管理 -> 找到「食衡」设为「允许后台高耗电」",
      "i 管家 -> 应用管理 -> 权限管理 -> 开启「自启动」",
      "允许「食衡」发送锁屏提醒",
    ],
  },
  generic: {
    vendor: "generic",
    brandName: "标准 Android 设备",
    steps: ["系统设置 -> 应用 -> 食衡 -> 电池设为「不受限制」", "开启「闹钟和提醒」与「通知」权限"],
  },
};

export function detectRuntimePlatform(
  userAgent = typeof navigator !== "undefined" ? navigator.userAgent : "",
  standalone = typeof window !== "undefined" &&
    (window.matchMedia?.("(display-mode: standalone)").matches ||
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone)),
): RuntimePlatform {
  try {
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") {
      return "android_capacitor";
    }
  } catch {
    // 非 Capacitor 环境安全回退
  }
  const isIOS = /iPad|iPhone|iPod/i.test(userAgent);
  if (isIOS) {
    return standalone ? "ios_pwa" : "ios_web";
  }
  return "web";
}

export function detectAndroidVendor(
  userAgent = typeof navigator !== "undefined" ? navigator.userAgent : "",
): RomWhitelistGuide["vendor"] {
  const ua = userAgent.toLowerCase();
  if (ua.includes("xiaomi") || ua.includes("miui") || ua.includes("redmi") || ua.includes("poco")) {
    return "xiaomi";
  }
  if (ua.includes("huawei") || ua.includes("harmony")) {
    return "huawei";
  }
  if (ua.includes("honor") || ua.includes("magic")) {
    return "honor";
  }
  if (ua.includes("oppo") || ua.includes("oneplus") || ua.includes("realme")) {
    return "oppo";
  }
  if (ua.includes("vivo") || ua.includes("iqoo")) {
    return "vivo";
  }
  return "generic";
}

/**
 * RFC 4648 §5 Base64URL 解码为 Uint8Array（用于 PushManager VAPID applicationServerKey）。
 */
export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

/**
 * 浏览器 / iOS 主屏 PWA：发起 VAPID Web Push 订阅。
 */
export async function subscribeWebPush(vapidPublicKey: string): Promise<
  | { ok: true; subscription: SerializedPushSubscription }
  | {
      ok: false;
      reason: "unsupported" | "denied" | "ios_not_installed" | "missing_key" | "error";
      message: string;
    }
> {
  const platform = detectRuntimePlatform();
  if (platform === "ios_web") {
    return {
      ok: false,
      reason: "ios_not_installed",
      message: "iOS 需先点击 Safari 底部「分享 -> 添加到主屏幕」，从主屏打开后即可开启推送提醒。",
    };
  }
  if (!vapidPublicKey) {
    return {
      ok: false,
      reason: "missing_key",
      message: "服务端尚未配置 VAPID 公钥，当前已保存本地提醒偏好。",
    };
  }
  if (
    typeof window === "undefined" ||
    !("Notification" in window) ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window)
  ) {
    return {
      ok: false,
      reason: "unsupported",
      message: "当前浏览器暂不支持 Web Push，提醒偏好已同步至云端。",
    };
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      return {
        ok: false,
        reason: "denied",
        message: "通知权限未开启，可在系统设置中随时重新允许。",
      };
    }

    const registration = await navigator.serviceWorker.ready;
    let sub = await registration.pushManager.getSubscription();
    if (!sub) {
      sub = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
    }
    const json = sub.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
      return {
        ok: false,
        reason: "error",
        message: "推送订阅凭证不完整，请稍后重试。",
      };
    }
    return {
      ok: true,
      subscription: {
        endpoint: json.endpoint,
        keys: {
          p256dh: json.keys.p256dh,
          auth: json.keys.auth,
        },
      },
    };
  } catch {
    return {
      ok: false,
      reason: "error",
      message: "无法建立推送订阅，请检查网络与 HTTPS 环境。",
    };
  }
}

/**
 * Android Capacitor 薄壳：通过 LocalNotifications 注册精确本地闹钟（每日最多 2 次，低打扰原则）。
 */
export async function syncAndroidLocalAlarms(
  enabled: boolean,
  slots: LocalReminderSlot[],
): Promise<{ ok: boolean; scheduledCount: number; message: string }> {
  const cappedSlots = slots.slice(0, 2);
  const plugin =
    typeof window !== "undefined"
      ? (window as WindowWithCapacitor).Capacitor?.Plugins?.LocalNotifications
      : undefined;

  if (!plugin) {
    return {
      ok: true,
      scheduledCount: enabled ? cappedSlots.length : 0,
      message: enabled
        ? "已保存提醒时段；安装 Android 壳后将自动注册精确本地闹钟。"
        : "已关闭本地提醒。",
    };
  }

  if (!enabled) {
    await plugin.cancel({
      notifications: cappedSlots.map((slot) => ({ id: slot.id })),
    });
    return { ok: true, scheduledCount: 0, message: "已取消 Android 本地闹钟。" };
  }

  const perm = await plugin.requestPermissions();
  if (perm.display !== "granted") {
    return {
      ok: false,
      scheduledCount: 0,
      message: "请先在系统设置中授予「食衡」通知与精确闹钟权限。",
    };
  }

  await plugin.cancel({
    notifications: cappedSlots.map((slot) => ({ id: slot.id })),
  });

  await plugin.schedule({
    notifications: cappedSlots.map((slot) => ({
      id: slot.id,
      title: slot.title,
      body: slot.body,
      schedule: {
        on: { hour: slot.hour, minute: slot.minute },
        repeats: true,
        allowWhileIdle: true,
      },
      extra: { mealSlot: slot.mealSlot },
    })),
  });

  return {
    ok: true,
    scheduledCount: cappedSlots.length,
    message: `已注册 ${cappedSlots.length} 个 Android 精确本地提醒。`,
  };
}

export const DEFAULT_ANDROID_REMINDER_SLOTS: LocalReminderSlot[] = [
  {
    id: 101,
    title: "食衡 · 午饭轻提醒",
    body: "午饭还没记录？拍一张 3 秒搞定。",
    hour: 12,
    minute: 30,
    mealSlot: "lunch",
  },
  {
    id: 102,
    title: "食衡 · 晚饭轻提醒",
    body: "看看今晚剩余蛋白与热量预算。",
    hour: 19,
    minute: 30,
    mealSlot: "dinner",
  },
];

export const RUNTIME_CACHE_NAMES = ["meal-meter-images-v2", "meal-meter-pages-v2"] as const;

/**
 * 取消当前浏览器的 Web Push 订阅（若存在），返回已解绑的 endpoint 供服务端清理。
 * 绝不抛出异常，也不会在无 Service Worker 环境下无限阻塞。
 */
export async function unsubscribeWebPush(): Promise<{
  endpoint: string | null;
  unsubscribed: boolean;
}> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return { endpoint: null, unsubscribed: false };
  }
  try {
    let registration: ServiceWorkerRegistration | undefined;
    if (typeof navigator.serviceWorker.getRegistration === "function") {
      registration = await navigator.serviceWorker.getRegistration();
    } else if (navigator.serviceWorker.ready) {
      registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<undefined>((resolve) => {
          setTimeout(() => resolve(undefined), 500);
        }),
      ]);
    }
    const pushManager = registration?.pushManager;
    if (!pushManager || typeof pushManager.getSubscription !== "function") {
      return { endpoint: null, unsubscribed: false };
    }
    const sub = await pushManager.getSubscription();
    if (!sub) {
      return { endpoint: null, unsubscribed: false };
    }
    const endpoint = typeof sub.endpoint === "string" && sub.endpoint ? sub.endpoint : null;
    const unsubscribed = await sub.unsubscribe().catch(() => false);
    return { endpoint, unsubscribed: Boolean(unsubscribed) };
  } catch {
    return { endpoint: null, unsubscribed: false };
  }
}

/**
 * 清理 Service Worker 运行时图片与页面缓存，避免登出后在共享设备上残留个人记录。
 */
export async function clearRuntimeCaches(): Promise<void> {
  if (typeof window === "undefined" || !("caches" in window) || !window.caches) {
    return;
  }
  try {
    await Promise.allSettled(RUNTIME_CACHE_NAMES.map((name) => window.caches.delete(name)));
  } catch {
    // ignore Cache Storage errors
  }
}
