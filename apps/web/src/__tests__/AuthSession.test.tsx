import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "../App";
import { createApiClient, persistAuth } from "../api/client";

function renderApp() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>,
    ),
  };
}

function mockVerifiedLiveFetch(
  extraHandler?: (url: string, init?: RequestInit) => Response | null,
) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const custom = extraHandler?.(url, init);
    if (custom) return custom;

    if (url.includes("/api/v1/auth/me")) {
      return new Response(
        JSON.stringify({
          user: {
            id: "u1",
            username: "alice",
            displayName: "Alice",
            onboardingCompleted: true,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.includes("/api/v1/profile")) {
      return new Response(
        JSON.stringify({
          profile: {
            displayName: "Alice",
            sex: "female",
            age: 28,
            heightCm: 165,
            weightKg: 56,
            bodyFatPct: null,
            activityLevel: "moderate",
            goal: "cut",
            goalRatePct: -15,
            bmrFormula: "mifflin_st_jeor",
            trainingDayCarbSplit: true,
            proteinGPerKg: 2.0,
            fatGPerKg: 0.7,
            onboardingCompleted: true,
          },
          safetyFloors: { minKcal: 1300, minProteinG: 112, minFatRegularG: 39 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.includes("/api/v1/reminders")) {
      return new Response(
        JSON.stringify({
          rule: {
            enabled: true,
            maxPerDay: 2,
            lunchTime: "12:30",
            dinnerTime: "19:30",
            quietStart: "22:00",
            quietEnd: "08:00",
            skipIfLogged: true,
            timezone: "Asia/Shanghai",
            sentCountToday: 0,
            sentSlotsToday: [],
          },
          vapidPublicKey: "",
          pushSubscribed: true,
          subscriptionCount: 1,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.includes("/api/v1/ai/status")) {
      return new Response(JSON.stringify({ configured: true, dailyLimit: 100, remaining: 95 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/api/v1/today")) {
      return new Response(
        JSON.stringify({
          date: "2026-12-30",
          dayType: "rest",
          dayStatus: "complete",
          targets: { kcal: 1600, proteinG: 112, carbsG: 170, fatG: 48 },
          consumed: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
          remaining: { kcal: 1600, proteinG: 112, carbsG: 170, fatG: 48 },
          progress: { kcalPct: 0, proteinPct: 0, carbsPct: 0, fatPct: 0 },
          weekBudget: {
            startDate: "2026-12-24",
            endDate: "2026-12-30",
            targetKcal: 11200,
            consumedKcal: 0,
            remainingKcal: 11200,
            excessKcal: 0,
            weeklyImpactPct: 0,
            daysLogged: 0,
            avgDailyKcal: 0,
          },
          meals: [],
          yesterdayLunch: null,
          suggestion: null,
          activeRemediation: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

describe("Auth Session Verification, 401 Interception & Sign-Out Cleanup", () => {
  const originalServiceWorker = Object.getOwnPropertyDescriptor(navigator, "serviceWorker");
  const originalCaches = Object.getOwnPropertyDescriptor(window, "caches");
  const originalCapacitor = Object.getOwnPropertyDescriptor(window, "Capacitor");

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.location.hash = "";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalServiceWorker) {
      Object.defineProperty(navigator, "serviceWorker", originalServiceWorker);
    } else {
      delete (navigator as unknown as Record<string, unknown>).serviceWorker;
    }
    if (originalCaches) {
      Object.defineProperty(window, "caches", originalCaches);
    } else {
      delete (window as unknown as Record<string, unknown>).caches;
    }
    if (originalCapacitor) {
      Object.defineProperty(window, "Capacitor", originalCapacitor);
    } else {
      delete (window as unknown as Record<string, unknown>).Capacitor;
    }
  });

  it("verifies stored live token on startup and returns to LoginPage + clears token on HTTP 401", async () => {
    persistAuth("stale-live-token", "live");

    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "未登录或设备令牌已失效" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      }),
    );

    renderApp();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "登录" })).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/auth/me",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer stale-live-token" }),
      }),
    );
    expect(window.localStorage.getItem("meal_meter_v2_token")).toBeNull();
  });

  it("intercepts HTTP 401 across standard requests and streaming chat requests without affecting demo mode", async () => {
    const onUnauthorized = vi.fn();
    const liveClient = createApiClient(() => ({ token: "live-tok", mode: "live" }), {
      onUnauthorized,
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "令牌已过期" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(liveClient.getProfile()).rejects.toThrow();
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    await expect(
      liveClient.streamAssistantChat({ message: "hi" }, { onDelta: () => {} }),
    ).rejects.toThrow();
    expect(onUnauthorized).toHaveBeenCalledTimes(2);

    await expect(
      liveClient.streamAssistantAgent({ message: "hi" }, { onDelta: () => {} }),
    ).rejects.toThrow();
    expect(onUnauthorized).toHaveBeenCalledTimes(3);

    // Demo mode must stay local and never invoke backend 401 callback
    const demoUnauthorized = vi.fn();
    const demoClient = createApiClient(() => ({ token: "demo_tok", mode: "demo" }), {
      onUnauthorized: demoUnauthorized,
    });
    const demoMe = await demoClient.me();
    expect(demoMe.user.displayName).toBeTruthy();
    expect(demoUnauthorized).not.toHaveBeenCalled();
  });

  it("completes full device cleanup (Web Push, Android alarms, SW caches) on sign-out even when network logout fails", async () => {
    persistAuth("valid-live-token", "live");
    window.location.hash = "#/profile";

    const unsubscribe = vi.fn().mockResolvedValue(true);
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        getRegistration: vi.fn().mockResolvedValue({
          pushManager: {
            getSubscription: vi.fn().mockResolvedValue({
              endpoint: "https://fcm.googleapis.com/fcm/send/sub-to-remove",
              unsubscribe,
            }),
          },
        }),
      },
    });

    const cancelAlarms = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window, "Capacitor", {
      configurable: true,
      value: {
        isNativePlatform: () => true,
        getPlatform: () => "android",
        Plugins: {
          LocalNotifications: {
            requestPermissions: vi.fn().mockResolvedValue({ display: "granted" }),
            schedule: vi.fn().mockResolvedValue(undefined),
            cancel: cancelAlarms,
          },
        },
      },
    });

    const cacheDelete = vi.fn().mockResolvedValue(true);
    Object.defineProperty(window, "caches", {
      configurable: true,
      value: { delete: cacheDelete },
    });

    let capturedLogoutBody: string | null = null;
    mockVerifiedLiveFetch((url, init) => {
      if (url.includes("/api/v1/auth/logout")) {
        capturedLogoutBody = typeof init?.body === "string" ? init.body : null;
        throw new Error("Network offline");
      }
      return null;
    });

    const user = userEvent.setup();
    renderApp();

    const signOutBtn = await screen.findByRole("button", { name: "退出登录" });
    await user.click(signOutBtn);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "登录" })).toBeInTheDocument();
    });

    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(capturedLogoutBody).toContain("https://fcm.googleapis.com/fcm/send/sub-to-remove");
    expect(cancelAlarms).toHaveBeenCalledWith({
      notifications: [{ id: 101 }, { id: 102 }],
    });
    expect(cacheDelete).toHaveBeenCalledWith("meal-meter-images-v2");
    expect(cacheDelete).toHaveBeenCalledWith("meal-meter-pages-v2");
    expect(window.localStorage.getItem("meal_meter_v2_token")).toBeNull();
  });

  it("calls POST /api/v1/auth/logout-all and performs full local cleanup when clicking 退出所有设备", async () => {
    persistAuth("valid-live-token-2", "live");
    window.location.hash = "#/profile";

    const unsubscribe = vi.fn().mockResolvedValue(true);
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        getRegistration: vi.fn().mockResolvedValue({
          pushManager: {
            getSubscription: vi.fn().mockResolvedValue({
              endpoint: "https://fcm.googleapis.com/fcm/send/all-sub",
              unsubscribe,
            }),
          },
        }),
      },
    });

    const cancelAlarms = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window, "Capacitor", {
      configurable: true,
      value: {
        isNativePlatform: () => true,
        getPlatform: () => "android",
        Plugins: {
          LocalNotifications: {
            requestPermissions: vi.fn().mockResolvedValue({ display: "granted" }),
            schedule: vi.fn().mockResolvedValue(undefined),
            cancel: cancelAlarms,
          },
        },
      },
    });

    const cacheDelete = vi.fn().mockResolvedValue(true);
    Object.defineProperty(window, "caches", {
      configurable: true,
      value: { delete: cacheDelete },
    });

    let logoutAllCalled = false;
    mockVerifiedLiveFetch((url) => {
      if (url.includes("/api/v1/auth/logout-all")) {
        logoutAllCalled = true;
        return new Response(
          JSON.stringify({ ok: true, revokedDevices: 3, deletedPushSubscriptions: 2 }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return null;
    });

    const user = userEvent.setup();
    renderApp();

    const signOutAllBtn = await screen.findByRole("button", { name: "退出所有设备" });
    await user.click(signOutAllBtn);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "登录" })).toBeInTheDocument();
    });

    expect(logoutAllCalled).toBe(true);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(cancelAlarms).toHaveBeenCalledWith({
      notifications: [{ id: 101 }, { id: 102 }],
    });
    expect(cacheDelete).toHaveBeenCalledWith("meal-meter-images-v2");
    expect(cacheDelete).toHaveBeenCalledWith("meal-meter-pages-v2");
    expect(window.localStorage.getItem("meal_meter_v2_token")).toBeNull();
  });
});
