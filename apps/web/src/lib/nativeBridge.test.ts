import { describe, expect, it, vi } from "vitest";
import {
  detectAndroidVendor,
  detectRuntimePlatform,
  ROM_WHITELIST_GUIDES,
  syncAndroidLocalAlarms,
  urlBase64ToUint8Array,
} from "./nativeBridge";

describe("nativeBridge", () => {
  it("detects runtime platform accurately for iOS Safari vs iOS PWA vs Web", () => {
    const iphoneUa = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15";
    expect(detectRuntimePlatform(iphoneUa, false)).toBe("ios_web");
    expect(detectRuntimePlatform(iphoneUa, true)).toBe("ios_pwa");
    expect(detectRuntimePlatform("Mozilla/5.0 (Linux; Android 15)", false)).toBe("web");
  });

  it("detects major Chinese Android ROM vendors for whitelist guidance", () => {
    expect(detectAndroidVendor("Mozilla/5.0 (Linux; Android 14; Xiaomi 14 Pro)")).toBe("xiaomi");
    expect(detectAndroidVendor("Mozilla/5.0 (Linux; Android 12; HUAWEI ALN-AL00)")).toBe("huawei");
    expect(detectAndroidVendor("Mozilla/5.0 (Linux; Android 14; HONOR Magic6)")).toBe("honor");
    expect(detectAndroidVendor("Mozilla/5.0 (Linux; Android 14; OnePlus 12)")).toBe("oppo");
    expect(detectAndroidVendor("Mozilla/5.0 (Linux; Android 14; vivo X100)")).toBe("vivo");
    expect(detectAndroidVendor("Mozilla/5.0 (Linux; Android 14; Pixel 9)")).toBe("generic");

    for (const key of ["xiaomi", "huawei", "honor", "oppo", "vivo", "generic"] as const) {
      expect(ROM_WHITELIST_GUIDES[key].steps.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("decodes Base64URL VAPID public keys to Uint8Array", () => {
    const bytes = urlBase64ToUint8Array("SGVsbG8td29ybGQ_");
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.length).toBeGreaterThan(0);
  });

  it("caps Android local alarms at max 2/day and invokes Capacitor LocalNotifications plugin", async () => {
    const schedule = vi.fn().mockResolvedValue(undefined);
    const cancel = vi.fn().mockResolvedValue(undefined);
    const requestPermissions = vi.fn().mockResolvedValue({ display: "granted" });

    (window as unknown as Record<string, unknown>).Capacitor = {
      Plugins: {
        LocalNotifications: { schedule, cancel, requestPermissions },
      },
    };

    const res = await syncAndroidLocalAlarms(true, [
      { id: 1, title: "午饭", body: "记一笔", hour: 12, minute: 30, mealSlot: "lunch" },
      { id: 2, title: "晚饭", body: "记一笔", hour: 19, minute: 30, mealSlot: "dinner" },
      { id: 3, title: "多余", body: "应被截断", hour: 21, minute: 0, mealSlot: "dinner" },
    ]);

    expect(res.ok).toBe(true);
    expect(res.scheduledCount).toBe(2);
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(schedule.mock.calls[0][0].notifications).toHaveLength(2);

    delete (window as unknown as Record<string, unknown>).Capacitor;
  });
});
