import { API_REQUEST_TIMEOUT_MS } from "../lib/apiTimeout";
import type { OilTier } from "../lib/nutritionCalc";
import type { SerializedPushSubscription } from "../lib/nativeBridge";
import { loadDemoStore } from "./demoStoreLoader";
import type {
  AiStatusResponse,
  AssistantChatCardEvent,
  AssistantHistoryItem,
  AuthUser,
  CookingMode,
  DayStatus,
  DayType,
  DecideMode,
  DecideRecommendation,
  DecideResponse,
  FoodSearchItem,
  GenerateRecipesResponse,
  GroceryItem,
  LoginResponse,
  MealItemRecord,
  MealPlanPreferences,
  MealPlanRecord,
  MealRecord,
  MealSlot,
  MealTemplate,
  NearbyPlaceRecord,
  NearbyPlacesResponse,
  OcrLabelResponse,
  ParseAudioResponse,
  ParseMealResponse,
  PlaceDishRecord,
  PlanCommandPreviewResponse,
  ProfileResponse,
  RecipeDayPlan,
  RemediationOptionCode,
  RemediationPreviewResponse,
  RemindersResponse,
  SafetyFloors,
  ScheduleEventType,
  TodayResponse,
  TodayHandoffAction,
  TranscribeAudioResponse,
  TrendResponse,
  UserMemory,
  UserProfileFields,
  WeeklyInsightsResponse,
  WeeklyPlanResponse,
  WeeklyScheduleDay,
} from "./types";

export type ApiMode = "live" | "demo";

const STORAGE_TOKEN_KEY = "meal_meter_v2_token";
const STORAGE_MODE_KEY = "meal_meter_v2_mode";

export class ApiError extends Error {
  status: number;
  fallback?: string;
  code?: string;
  constructor(message: string, status = 500, fallback?: string, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fallback = fallback;
    this.code = code;
  }
}

export function getStoredAuth(): { token: string | null; mode: ApiMode } {
  if (typeof window === "undefined") {
    return { token: null, mode: "live" };
  }
  const token = window.localStorage.getItem(STORAGE_TOKEN_KEY);
  const mode = window.localStorage.getItem(STORAGE_MODE_KEY) === "demo" ? "demo" : "live";
  return { token, mode };
}

export function persistAuth(token: string | null, mode: ApiMode): void {
  if (typeof window === "undefined") return;
  if (token) {
    window.localStorage.setItem(STORAGE_TOKEN_KEY, token);
  } else {
    window.localStorage.removeItem(STORAGE_TOKEN_KEY);
  }
  window.localStorage.setItem(STORAGE_MODE_KEY, mode);
}

async function requestJson<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    formData?: FormData;
    token?: string | null;
    timeoutMs?: number;
    onUnauthorized?: () => void;
    skipUnauthorizedCallback?: boolean;
  } = {},
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? API_REQUEST_TIMEOUT_MS);

  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (options.token) headers.Authorization = `Bearer ${options.token}`;

    let body: BodyInit | undefined;
    if (options.formData) {
      body = options.formData;
    } else if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(options.body);
    }

    const res = await fetch(`/api/v1${path}`, {
      method: options.method ?? "GET",
      headers,
      body,
      signal: controller.signal,
    });

    if (!res.ok) {
      if (res.status === 401 && options.token && !options.skipUnauthorizedCallback) {
        options.onUnauthorized?.();
      }
      let msg = `请求失败 (${res.status})`;
      let fallback: string | undefined;
      let code: string | undefined;
      try {
        const errBody = (await res.json()) as {
          error?: string;
          message?: string;
          fallback?: string;
          code?: string;
        };
        msg = errBody.error || errBody.message || msg;
        if (typeof errBody.fallback === "string") {
          fallback = errBody.fallback;
        }
        if (typeof errBody.code === "string") {
          code = errBody.code;
        }
      } catch {
        // ignore non-json error body
      }
      throw new ApiError(msg, res.status, fallback, code);
    }

    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiError("请求超时（超过 65 秒），请稍后重试", 408);
    }
    throw new ApiError("无法连接服务，请检查网络或使用演示数据预览", 0);
  } finally {
    clearTimeout(timeout);
  }
}

function normalizeDecideRecommendations(recs: unknown[]): DecideRecommendation[] {
  return recs.map((raw, idx) => {
    const r = raw as Record<string, unknown>;
    const rawItems = Array.isArray(r.items) ? r.items : [];
    const items = rawItems.map((it) => {
      if (typeof it === "string") {
        const [name, amount] = it.split(/\s+/);
        return { name: name || it, amountLabel: amount || "适量" };
      }
      const obj = it as Record<string, unknown>;
      return {
        name: String(obj.name || ""),
        amountLabel: String(obj.amountLabel || (obj.grams ? `${obj.grams}g` : "适量")),
        grams: typeof obj.grams === "number" ? obj.grams : undefined,
        highlight: Boolean(obj.highlight),
      };
    });
    return {
      id: String(r.id || `rec-${idx}`),
      title: String(r.title || "推荐方案"),
      subtitle: typeof r.subtitle === "string" ? r.subtitle : undefined,
      kcal: Number(r.kcal ?? 0),
      proteinG: Number(r.proteinG ?? 0),
      carbsG: Number(r.carbsG ?? 0),
      fatG: Number(r.fatG ?? 0),
      tags: Array.isArray(r.tags) ? r.tags.map(String) : undefined,
      items,
      reason: String(r.reason || r.subtitle || "贴合当前剩余预算与蛋白目标。"),
    };
  });
}

export function createApiClient(
  getSession: () => { token: string | null; mode: ApiMode },
  hooks?: { onUnauthorized?: () => void },
) {
  const isDemo = () => getSession().mode === "demo";
  const token = () => getSession().token;
  const onUnauthorized = () => hooks?.onUnauthorized?.();
  const req = <T>(
    path: string,
    opts: Omit<Parameters<typeof requestJson<T>>[1], "onUnauthorized"> = {},
  ) => requestJson<T>(path, { ...opts, onUnauthorized });

  return {
    async login(payload: {
      username: string;
      password: string;
      deviceName?: string;
    }): Promise<LoginResponse> {
      return req<LoginResponse>("/auth/login", { method: "POST", body: payload });
    },

    async logout(endpoint?: string | null): Promise<void> {
      if (isDemo()) return;
      const currentToken = token();
      if (!currentToken) return;
      try {
        await req("/auth/logout", {
          method: "POST",
          token: currentToken,
          body: endpoint ? { endpoint } : {},
          timeoutMs: 5_000,
          skipUnauthorizedCallback: true,
        });
      } catch {
        // ignore network error or timeout on logout so local cleanup always completes
      }
    },

    async logoutAll(): Promise<void> {
      if (isDemo()) return;
      const currentToken = token();
      if (!currentToken) return;
      try {
        await req("/auth/logout-all", {
          method: "POST",
          token: currentToken,
          body: {},
          timeoutMs: 5_000,
          skipUnauthorizedCallback: true,
        });
      } catch {
        // ignore network error or timeout on logout-all so local cleanup always completes
      }
    },

    async me(): Promise<{ user: AuthUser }> {
      if (isDemo()) return (await loadDemoStore()).me();
      return req<{ user: AuthUser }>("/auth/me", { token: token() });
    },

    async getToday(date: string): Promise<TodayResponse> {
      if (isDemo()) return (await loadDemoStore()).getToday(date);
      return req<TodayResponse>(`/today?date=${encodeURIComponent(date)}`, {
        token: token(),
      });
    },

    async updateDayStatus(
      date: string,
      payload: { dayType?: DayType; dayStatus?: DayStatus; note?: string },
    ): Promise<TodayResponse> {
      if (isDemo()) return (await loadDemoStore()).setDayStatus(payload);
      return req<TodayResponse>(`/days/${encodeURIComponent(date)}/status`, {
        method: "POST",
        body: payload,
        token: token(),
      });
    },

    async resolveTodayHandoff(payload: {
      date?: string;
      action: TodayHandoffAction;
    }): Promise<TodayResponse> {
      if (isDemo()) return (await loadDemoStore()).resolveTodayHandoff(payload);
      return req<TodayResponse>("/today/handoff", {
        method: "POST",
        body: payload,
        token: token(),
      });
    },

    async createMeal(payload: {
      date: string;
      mealSlot: MealSlot;
      title: string;
      oilTier: OilTier;
      rinsed: boolean;
      photoUrl?: string | null;
      items: MealItemRecord[];
    }): Promise<MealRecord> {
      if (isDemo()) return (await loadDemoStore()).createMeal(payload);
      const res = await req<{ meal?: MealRecord } | MealRecord>("/meals", {
        method: "POST",
        body: { ...payload, logDate: payload.date },
        token: token(),
      });
      return "meal" in res && res.meal ? res.meal : (res as MealRecord);
    },

    async updateMeal(
      id: string,
      patch: {
        title?: string;
        mealSlot?: MealSlot;
        oilTier?: OilTier;
        rinsed?: boolean;
        items?: MealItemRecord[];
      },
    ): Promise<MealRecord> {
      if (isDemo()) return (await loadDemoStore()).updateMeal(id, patch);
      const res = await req<{ meal?: MealRecord } | MealRecord>(
        `/meals/${encodeURIComponent(id)}`,
        {
          method: "PATCH",
          body: patch,
          token: token(),
        },
      );
      return "meal" in res && res.meal ? res.meal : (res as MealRecord);
    },

    async deleteMeal(id: string): Promise<{ ok: boolean }> {
      if (isDemo()) return (await loadDemoStore()).deleteMeal(id);
      return req<{ ok: boolean }>(`/meals/${encodeURIComponent(id)}`, {
        method: "DELETE",
        token: token(),
      });
    },

    async repeatYesterday(payload?: { date?: string; mealSlot?: MealSlot }): Promise<MealRecord> {
      if (isDemo()) return (await loadDemoStore()).repeatYesterday(payload);
      const res = await req<{ meals?: MealRecord[]; meal?: MealRecord } | MealRecord>(
        "/meals/repeat-yesterday",
        {
          method: "POST",
          body: payload ?? {},
          token: token(),
        },
      );
      if ("meals" in res && Array.isArray(res.meals) && res.meals[0]) return res.meals[0];
      if ("meal" in res && res.meal) return res.meal;
      return res as MealRecord;
    },

    async searchFoods(q: string, state?: string): Promise<FoodSearchItem[]> {
      if (isDemo()) return (await loadDemoStore()).searchFoods(q, state);
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      if (state && state !== "all") params.set("state", state);
      const res = await req<
        { foods?: FoodSearchItem[]; items?: FoodSearchItem[] } | FoodSearchItem[]
      >(`/foods/search?${params.toString()}`, { token: token() });
      if (Array.isArray(res)) return res;
      return res.foods ?? res.items ?? [];
    },

    async getFoodByBarcode(code: string): Promise<FoodSearchItem | null> {
      if (isDemo()) return (await loadDemoStore()).findByBarcode(code);
      try {
        const res = await req<{ food?: FoodSearchItem; item?: FoodSearchItem } | FoodSearchItem>(
          `/foods/barcode/${encodeURIComponent(code.trim())}`,
          { token: token() },
        );
        if ("food" in res) return res.food ?? null;
        if ("item" in res) return res.item ?? null;
        return res as FoodSearchItem;
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return null;
        throw err;
      }
    },

    async addTeamFood(
      input: Omit<FoodSearchItem, "id" | "tier" | "source">,
    ): Promise<FoodSearchItem> {
      if (isDemo()) return (await loadDemoStore()).addTeamFood(input);
      const res = await req<{ food?: FoodSearchItem } | FoodSearchItem>("/foods/team", {
        method: "POST",
        body: input,
        token: token(),
      });
      return "food" in res && res.food ? res.food : (res as FoodSearchItem);
    },

    async updateTeamFood(
      id: string,
      patch: Partial<
        Pick<
          FoodSearchItem,
          | "name"
          | "brand"
          | "barcode"
          | "servingSizeG"
          | "servingUnit"
          | "packageNetG"
          | "servingNote"
          | "kcalPer100g"
          | "proteinPer100g"
          | "carbsPer100g"
          | "fatPer100g"
        >
      >,
    ): Promise<FoodSearchItem> {
      if (isDemo()) return (await loadDemoStore()).updateTeamFood(id, patch);
      const res = await req<{ food?: FoodSearchItem } | FoodSearchItem>(
        `/foods/team/${encodeURIComponent(id)}`,
        {
          method: "PATCH",
          body: patch,
          token: token(),
        },
      );
      return "food" in res && res.food ? res.food : (res as FoodSearchItem);
    },

    async deleteTeamFood(id: string): Promise<{ ok: boolean; id?: string }> {
      if (isDemo()) return (await loadDemoStore()).deleteTeamFood(id);
      return req<{ ok: boolean; id?: string }>(`/foods/team/${encodeURIComponent(id)}`, {
        method: "DELETE",
        token: token(),
      });
    },

    async getTemplates(): Promise<MealTemplate[]> {
      if (isDemo()) return (await loadDemoStore()).getTemplates();
      const res = await req<{ templates?: MealTemplate[] } | MealTemplate[]>("/templates", {
        token: token(),
      });
      return Array.isArray(res) ? res : (res.templates ?? []);
    },

    async createTemplate(input: Omit<MealTemplate, "id">): Promise<MealTemplate> {
      if (isDemo()) return (await loadDemoStore()).createTemplate(input);
      const res = await req<{ template?: MealTemplate } | MealTemplate>("/templates", {
        method: "POST",
        body: input,
        token: token(),
      });
      return "template" in res && res.template ? res.template : (res as MealTemplate);
    },

    async applyTemplate(id: string, date?: string): Promise<MealRecord> {
      if (isDemo()) return (await loadDemoStore()).applyTemplate(id);
      const res = await req<{ meal?: MealRecord } | MealRecord>(
        `/templates/${encodeURIComponent(id)}/apply`,
        {
          method: "POST",
          body: { date, logDate: date },
          token: token(),
        },
      );
      return "meal" in res && res.meal ? res.meal : (res as MealRecord);
    },

    async getTrend(days = 20): Promise<TrendResponse> {
      if (isDemo()) return (await loadDemoStore()).getTrend(days);
      return req<TrendResponse>(`/trend?days=${days}`, { token: token() });
    },

    async applyTrendCalibration(payload?: { tdeeKcal?: number }): Promise<{
      profile: UserProfileFields;
      targets: { kcal: number; proteinG: number; carbsG: number; fatG: number; tdeeKcal: number };
      calibration: TrendResponse["calibration"];
    }> {
      if (isDemo()) return (await loadDemoStore()).applyTrendCalibration(payload?.tdeeKcal);
      return req("/trend/calibration/apply", {
        method: "POST",
        body: payload ?? {},
        token: token(),
      });
    },

    async logWeight(payload: {
      weightKg: number;
      date?: string;
      bodyFatPct?: number;
    }): Promise<TrendResponse> {
      if (isDemo()) return (await loadDemoStore()).logWeight(payload.weightKg, payload.date);
      await req("/weights", {
        method: "POST",
        body: { ...payload, logDate: payload.date },
        token: token(),
      });
      return this.getTrend(20);
    },

    async getMemory(): Promise<UserMemory> {
      if (isDemo()) return (await loadDemoStore()).getMemory();
      return req<UserMemory>("/memory", { token: token() });
    },

    async updateMemory(patch: { summaryText: string }): Promise<UserMemory> {
      if (isDemo()) return (await loadDemoStore()).updateMemory(patch);
      return req<UserMemory>("/memory", {
        method: "PUT",
        body: patch,
        token: token(),
      });
    },

    async getProfile(): Promise<ProfileResponse> {
      if (isDemo()) return (await loadDemoStore()).getProfile();
      return req<ProfileResponse>("/profile", { token: token() });
    },

    async updateProfile(patch: Partial<UserProfileFields>): Promise<ProfileResponse> {
      if (isDemo()) return (await loadDemoStore()).updateProfile(patch);
      return req<ProfileResponse>("/profile", {
        method: "PUT",
        body: patch,
        token: token(),
      });
    },

    async getReminders(): Promise<RemindersResponse> {
      if (isDemo()) return (await loadDemoStore()).getReminders();
      return req<RemindersResponse>("/reminders", { token: token() });
    },

    async updateReminders(patch: {
      enabled?: boolean;
      maxPerDay?: number;
      lunchTime?: string;
      dinnerTime?: string;
      skipIfLogged?: boolean;
    }): Promise<RemindersResponse> {
      if (isDemo()) return (await loadDemoStore()).updateReminders(patch);
      const res = await req<{ rule?: RemindersResponse["rule"] } & Partial<RemindersResponse>>(
        "/reminders",
        {
          method: "PUT",
          body: patch,
          token: token(),
        },
      );
      return {
        rule: res.rule ?? {
          enabled: Boolean(patch.enabled),
          maxPerDay: patch.maxPerDay ?? 2,
          lunchTime: patch.lunchTime ?? "12:30",
          dinnerTime: patch.dinnerTime ?? "19:30",
          skipIfLogged: patch.skipIfLogged ?? true,
        },
        vapidPublicKey: res.vapidPublicKey ?? "",
        pushSubscribed: Boolean(res.pushSubscribed),
        subscriptionCount: res.subscriptionCount,
      };
    },

    async subscribePush(subscription: SerializedPushSubscription): Promise<{ ok: boolean }> {
      if (isDemo()) return (await loadDemoStore()).subscribePush();
      return req<{ ok: boolean }>("/push/subscribe", {
        method: "POST",
        body: { subscription },
        token: token(),
      });
    },

    async getAiStatus(): Promise<AiStatusResponse> {
      if (isDemo()) return (await loadDemoStore()).getAiStatus();
      return req<AiStatusResponse>("/ai/status", { token: token() });
    },

    async clearAiCache(): Promise<{ ok: boolean; analysesCleared?: number }> {
      if (isDemo()) return (await loadDemoStore()).clearAiCache();
      return req<{ ok: boolean; analysesCleared?: number }>("/ai/cache", {
        method: "DELETE",
        token: token(),
      });
    },

    async exportData(): Promise<unknown> {
      if (isDemo()) return (await loadDemoStore()).exportData();
      return req<unknown>("/export", { token: token() });
    },

    async previewRemediation(payload?: {
      date?: string;
      excessKcal?: number;
      proteinDeficitG?: number;
      spreadDays?: number;
    }): Promise<RemediationPreviewResponse> {
      if (isDemo())
        return (await loadDemoStore()).previewRemediation(payload?.excessKcal, payload?.spreadDays);
      return req<RemediationPreviewResponse>("/remediation/preview", {
        method: "POST",
        body: payload ?? {},
        token: token(),
      });
    },

    async applyRemediation(payload: {
      date?: string;
      optionCode: RemediationOptionCode;
      excessKcal?: number;
      spreadDays?: number;
    }): Promise<{ ok?: boolean; plan?: unknown }> {
      if (isDemo())
        return (await loadDemoStore()).applyRemediation(
          payload.optionCode,
          payload.excessKcal,
          payload.spreadDays,
        );
      return req<{ plan?: unknown }>("/remediation/apply", {
        method: "POST",
        body: payload,
        token: token(),
      });
    },

    async parseMeal(input: {
      image?: File | null;
      description?: string;
      mealSlot?: MealSlot;
      oilTier?: OilTier;
      rinsed?: boolean;
    }): Promise<ParseMealResponse> {
      if (isDemo()) {
        return (await loadDemoStore()).parseMeal(
          input.description ?? "",
          input.oilTier,
          input.rinsed,
        );
      }
      if (input.image) {
        const { buildMultipartFormData } = await import("../lib/imageCompress");
        const formData = buildMultipartFormData({
          image: input.image,
          description: input.description,
          mealSlot: input.mealSlot,
          oilTier: input.oilTier,
          rinsed: input.rinsed,
        });
        return req<ParseMealResponse>("/assistant/parse-meal", {
          method: "POST",
          formData,
          token: token(),
          timeoutMs: API_REQUEST_TIMEOUT_MS,
        });
      }
      return req<ParseMealResponse>("/assistant/parse-meal", {
        method: "POST",
        body: {
          description: input.description,
          mealSlot: input.mealSlot,
          oilTier: input.oilTier,
          rinsed: input.rinsed,
        },
        token: token(),
        timeoutMs: API_REQUEST_TIMEOUT_MS,
      });
    },

    async ocrLabel(input: {
      image?: File | null;
      barcode?: string;
      productName?: string;
    }): Promise<OcrLabelResponse> {
      if (isDemo()) return (await loadDemoStore()).ocrLabel(input.productName, input.barcode);
      if (input.image) {
        const { buildMultipartFormData } = await import("../lib/imageCompress");
        const formData = buildMultipartFormData({
          image: input.image,
          barcode: input.barcode,
          productName: input.productName,
        });
        return req<OcrLabelResponse>("/assistant/ocr-label", {
          method: "POST",
          formData,
          token: token(),
          timeoutMs: API_REQUEST_TIMEOUT_MS,
        });
      }
      return req<OcrLabelResponse>("/assistant/ocr-label", {
        method: "POST",
        body: { barcode: input.barcode, productName: input.productName },
        token: token(),
        timeoutMs: API_REQUEST_TIMEOUT_MS,
      });
    },

    async decide(input: {
      mode: DecideMode;
      prompt?: string;
      date?: string;
      image?: File | null;
    }): Promise<DecideResponse> {
      if (isDemo()) return (await loadDemoStore()).decide(input.mode, input.prompt);
      let raw: DecideResponse;
      if (input.image) {
        const { buildMultipartFormData } = await import("../lib/imageCompress");
        raw = await req<DecideResponse>("/assistant/decide", {
          method: "POST",
          formData: buildMultipartFormData({
            image: input.image,
            mode: input.mode,
            prompt: input.prompt,
            date: input.date,
          }),
          token: token(),
          timeoutMs: API_REQUEST_TIMEOUT_MS,
        });
      } else {
        raw = await req<DecideResponse>("/assistant/decide", {
          method: "POST",
          body: { mode: input.mode, prompt: input.prompt, date: input.date },
          token: token(),
          timeoutMs: API_REQUEST_TIMEOUT_MS,
        });
      }
      return {
        ...raw,
        recommendations: normalizeDecideRecommendations(raw.recommendations ?? []),
      };
    },

    // ============================================================
    // Phase 2 API Methods (Aligned with #45 /api/v1 Contract)
    // ============================================================

    async getWeeklyPlan(startDate?: string): Promise<WeeklyPlanResponse> {
      if (isDemo()) return (await loadDemoStore()).getWeeklyPlan(startDate);
      const query = startDate ? `?startDate=${encodeURIComponent(startDate)}` : "";
      return req<WeeklyPlanResponse>(`/plan/week${query}`, { token: token() });
    },

    async updateWeeklyPlanDay(payload: {
      planDate: string;
      dayType?: DayType;
      eventType?: ScheduleEventType;
      bufferKcal?: number;
      note?: string | null;
    }): Promise<{ day: WeeklyScheduleDay; safetyFloors: SafetyFloors; today?: TodayResponse }> {
      if (isDemo()) return (await loadDemoStore()).updateWeeklyPlanDay(payload);
      return req<{ day: WeeklyScheduleDay; safetyFloors: SafetyFloors; today?: TodayResponse }>(
        "/plan/week/day",
        {
          method: "PUT",
          body: payload,
          token: token(),
        },
      );
    },

    async batchUpdateWeeklyPlan(payload: {
      startDate?: string;
      days: Array<{
        planDate: string;
        dayType?: DayType;
        eventType?: ScheduleEventType;
        bufferKcal?: number;
        note?: string | null;
      }>;
    }): Promise<{ updatedDays: WeeklyScheduleDay[]; week: WeeklyPlanResponse }> {
      if (isDemo()) return (await loadDemoStore()).batchUpdateWeeklyPlan(payload);
      return req<{ updatedDays: WeeklyScheduleDay[]; week: WeeklyPlanResponse }>(
        "/plan/week/batch",
        {
          method: "PUT",
          body: payload,
          token: token(),
        },
      );
    },

    async parsePlanCommand(payload: {
      command: string;
      startDate?: string;
    }): Promise<PlanCommandPreviewResponse> {
      if (isDemo())
        return (await loadDemoStore()).parsePlanCommand(payload.command, payload.startDate);
      return req<PlanCommandPreviewResponse>("/assistant/plan-command", {
        method: "POST",
        body: payload,
        token: token(),
        timeoutMs: API_REQUEST_TIMEOUT_MS,
      });
    },

    async generateRecipes(payload: {
      startDate?: string;
      daysCount?: number;
      budgetCny?: number;
      cookingMode?: CookingMode;
      dislikes?: string[];
      includeStaples?: boolean;
    }): Promise<GenerateRecipesResponse> {
      if (isDemo()) return (await loadDemoStore()).generateRecipes(payload);
      return req<GenerateRecipesResponse>("/plan/generate-recipes", {
        method: "POST",
        body: payload,
        token: token(),
        timeoutMs: API_REQUEST_TIMEOUT_MS,
      });
    },

    async saveMealPlan(payload: {
      weekStartDate: string;
      title: string;
      summary?: string | null;
      preferences?: MealPlanPreferences;
      days: RecipeDayPlan[];
      groceryList?: GroceryItem[];
    }): Promise<{ mealPlan: MealPlanRecord }> {
      if (isDemo()) return (await loadDemoStore()).saveMealPlan(payload);
      return req<{ mealPlan: MealPlanRecord }>("/plan/recipes/save", {
        method: "POST",
        body: payload,
        token: token(),
      });
    },

    async getSavedMealPlans(weekStartDate?: string): Promise<MealPlanRecord[]> {
      if (isDemo()) return (await loadDemoStore()).getSavedMealPlans(weekStartDate);
      const query = weekStartDate ? `?weekStartDate=${encodeURIComponent(weekStartDate)}` : "";
      const res = await req<{ mealPlans?: MealPlanRecord[] } | MealPlanRecord[]>(
        `/plan/recipes${query}`,
        { token: token() },
      );
      return Array.isArray(res) ? res : (res.mealPlans ?? []);
    },

    async toggleGroceryItem(
      planId: string,
      payload: { itemId: string; checked: boolean },
    ): Promise<{ mealPlan: MealPlanRecord }> {
      if (isDemo())
        return (await loadDemoStore()).toggleGroceryItem(planId, payload.itemId, payload.checked);
      return req<{ mealPlan: MealPlanRecord }>(
        `/plan/recipes/${encodeURIComponent(planId)}/grocery`,
        {
          method: "PATCH",
          body: payload,
          token: token(),
        },
      );
    },

    async searchNearbyPlaces(payload: {
      lat: number;
      lng: number;
      radiusM?: number;
      types?: string;
      budgetCny?: number;
      mealSlot?: MealSlot;
      date?: string;
    }): Promise<NearbyPlacesResponse> {
      if (isDemo()) return (await loadDemoStore()).searchNearbyPlaces(payload);
      return req<NearbyPlacesResponse>("/places/nearby", {
        method: "POST",
        body: payload,
        token: token(),
        timeoutMs: API_REQUEST_TIMEOUT_MS,
      });
    },

    async getSavedPlaces(): Promise<NearbyPlaceRecord[]> {
      if (isDemo()) return (await loadDemoStore()).getSavedPlaces();
      const res = await req<{ places?: NearbyPlaceRecord[] } | NearbyPlaceRecord[]>(
        "/places/saved",
        { token: token() },
      );
      return Array.isArray(res) ? res : (res.places ?? []);
    },

    async savePlace(payload: {
      poiId: string;
      name: string;
      category?: string;
      address?: string;
      lat?: number;
      lng?: number;
      avgCostCny?: number;
      businessHours?: string;
      fitnessScore?: number;
      oilRating?: OilTier;
      note?: string;
    }): Promise<{ place: NearbyPlaceRecord }> {
      if (isDemo()) return (await loadDemoStore()).savePlace(payload);
      return req<{ place: NearbyPlaceRecord }>("/places/saved", {
        method: "POST",
        body: payload,
        token: token(),
      });
    },

    async deleteSavedPlace(poiId: string): Promise<{ ok: boolean; poiId?: string }> {
      if (isDemo()) return (await loadDemoStore()).deleteSavedPlace(poiId);
      return req<{ ok: boolean; poiId?: string }>(`/places/saved/${encodeURIComponent(poiId)}`, {
        method: "DELETE",
        token: token(),
      });
    },

    async addPlaceDish(
      poiId: string,
      payload: {
        name: string;
        grams?: number;
        kcal: number;
        proteinG: number;
        carbsG: number;
        fatG: number;
        oilNote?: string;
        source?: string;
        place?: Partial<NearbyPlaceRecord>;
      },
    ): Promise<{ place: NearbyPlaceRecord; dish: PlaceDishRecord }> {
      if (isDemo()) return (await loadDemoStore()).addPlaceDish(poiId, payload);
      return req<{ place: NearbyPlaceRecord; dish: PlaceDishRecord }>(
        `/places/${encodeURIComponent(poiId)}/dishes`,
        {
          method: "POST",
          body: payload,
          token: token(),
        },
      );
    },

    async deletePlaceDish(poiId: string, dishId: string): Promise<{ ok: boolean; id?: string }> {
      if (isDemo()) return (await loadDemoStore()).deletePlaceDish(poiId, dishId);
      return req<{ ok: boolean; id?: string }>(
        `/places/${encodeURIComponent(poiId)}/dishes/${encodeURIComponent(dishId)}`,
        {
          method: "DELETE",
          token: token(),
        },
      );
    },

    async logPlaceDish(
      poiId: string,
      dishId: string,
      payload?: {
        logDate?: string;
        mealSlot?: MealSlot;
        scale?: number;
        oilTier?: OilTier;
        rinsed?: boolean;
        note?: string;
      },
    ): Promise<{ meal: MealRecord; place?: NearbyPlaceRecord }> {
      if (isDemo()) return (await loadDemoStore()).logPlaceDish(poiId, dishId, payload);
      return req<{ meal: MealRecord; place?: NearbyPlaceRecord }>(
        `/places/${encodeURIComponent(poiId)}/dishes/${encodeURIComponent(dishId)}/log`,
        {
          method: "POST",
          body: payload ?? {},
          token: token(),
        },
      );
    },

    async getWeeklyInsights(date?: string): Promise<WeeklyInsightsResponse> {
      if (isDemo()) return (await loadDemoStore()).getWeeklyInsights(date);
      const query = date ? `?date=${encodeURIComponent(date)}` : "";
      return req<WeeklyInsightsResponse>(`/insights/weekly${query}`, {
        token: token(),
      });
    },

    async dismissWeeklyInsights(payload: {
      weekKey?: string;
      date?: string;
    }): Promise<{ ok: boolean; weekKey: string; dismissed: boolean }> {
      if (isDemo()) return (await loadDemoStore()).dismissWeeklyInsights(payload.weekKey);
      return req<{ ok: boolean; weekKey: string; dismissed: boolean }>("/insights/dismiss", {
        method: "POST",
        body: payload,
        token: token(),
      });
    },

    async parseAudio(input: {
      blob: Blob;
      mimeType?: string;
      durationSec: number;
      mealSlot?: MealSlot;
      oilTier?: OilTier;
      rinsed?: boolean;
    }): Promise<ParseAudioResponse> {
      if (isDemo()) return (await loadDemoStore()).parseAudio(input.durationSec, input.mealSlot);
      const { buildAudioFormData } = await import("../lib/audioRecorder");
      const formData = buildAudioFormData({
        blob: input.blob,
        mimeType: input.mimeType,
        durationSec: input.durationSec,
        mealSlot: input.mealSlot,
      });
      if (input.oilTier) formData.append("oilTier", input.oilTier);
      if (typeof input.rinsed === "boolean") formData.append("rinsed", String(input.rinsed));
      return req<ParseAudioResponse>("/assistant/parse-audio", {
        method: "POST",
        formData,
        token: token(),
        timeoutMs: API_REQUEST_TIMEOUT_MS,
      });
    },

    async transcribeAudio(input: {
      blob: Blob;
      mimeType?: string;
      durationSec: number;
    }): Promise<TranscribeAudioResponse> {
      if (isDemo()) return (await loadDemoStore()).transcribeAudio(input.durationSec);
      const { buildAudioFormData } = await import("../lib/audioRecorder");
      const formData = buildAudioFormData({
        blob: input.blob,
        mimeType: input.mimeType,
        durationSec: input.durationSec,
      });
      return req<TranscribeAudioResponse>("/assistant/transcribe-audio", {
        method: "POST",
        formData,
        token: token(),
        timeoutMs: API_REQUEST_TIMEOUT_MS,
      });
    },

    async streamAssistantChat(
      input: { message: string; date?: string; mealId?: string },
      handlers: {
        onDelta: (text: string) => void;
        onCard?: (card: AssistantChatCardEvent) => void;
        onDone?: (meta?: { messageId?: string }) => void;
      },
    ): Promise<void> {
      if (isDemo()) {
        await (await loadDemoStore()).streamChat(input.message, handlers);
        return;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), API_REQUEST_TIMEOUT_MS);
      try {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        };
        const currentToken = token();
        if (currentToken) headers.Authorization = `Bearer ${currentToken}`;

        const res = await fetch("/api/v1/assistant/chat", {
          method: "POST",
          headers,
          body: JSON.stringify({ ...input, stream: true }),
          signal: controller.signal,
        });

        if (!res.ok) {
          if (res.status === 401 && currentToken) onUnauthorized();
          throw new ApiError(`助手对话请求失败 (${res.status})`, res.status);
        }

        const contentType = res.headers.get("content-type") || "";
        if (!contentType.includes("text/event-stream") || !res.body) {
          const json = (await res.json()) as { text?: string; reply?: string };
          handlers.onDelta(json.text || json.reply || "");
          handlers.onDone?.();
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";

          for (const frame of frames) {
            const lines = frame.split("\n");
            let dataStr = "";
            let currentEvent = "delta";
            for (const line of lines) {
              if (line.startsWith("event:")) {
                currentEvent = line.slice(6).trim();
              } else if (line.startsWith("data:")) {
                dataStr += line.slice(5).trim();
              }
            }
            if (!dataStr) continue;
            try {
              const parsed = JSON.parse(dataStr) as Record<string, unknown>;
              if (currentEvent === "delta" && typeof parsed.text === "string") {
                handlers.onDelta(parsed.text);
              } else if (currentEvent === "card" && handlers.onCard) {
                handlers.onCard(parsed as unknown as AssistantChatCardEvent);
              } else if (currentEvent === "error") {
                throw new ApiError(String(parsed.error || "助手服务异常"), 502);
              } else if (currentEvent === "done") {
                handlers.onDone?.();
              }
            } catch (e) {
              if (e instanceof ApiError) throw e;
            }
          }
        }
        handlers.onDone?.();
      } finally {
        clearTimeout(timer);
      }
    },

    async getAssistantHistory(limit = 20): Promise<AssistantHistoryItem[]> {
      if (isDemo()) return (await loadDemoStore()).getAssistantHistory(limit);
      const res = await req<{ messages?: AssistantHistoryItem[] } | AssistantHistoryItem[]>(
        `/assistant/history?limit=${encodeURIComponent(String(limit))}`,
        {
          token: token(),
        },
      );
      return Array.isArray(res) ? res : (res.messages ?? []);
    },

    async clearAssistantHistory(): Promise<{ ok: boolean; deleted?: number }> {
      if (isDemo()) return (await loadDemoStore()).clearAssistantHistory();
      return req<{ ok: boolean; deleted?: number }>("/assistant/history", {
        method: "DELETE",
        token: token(),
      });
    },

    async streamAssistantAgent(
      input: {
        message?: string;
        image?: File | null;
        images?: File[];
        lat?: number | null;
        lng?: number | null;
        date?: string;
        viewingDate?: string;
        mealSlot?: MealSlot;
        oilTier?: OilTier;
        rinsed?: boolean;
        mealId?: string;
        draftSummary?: string;
        deepThink?: boolean;
      },
      handlers: {
        onStatus?: (text: string) => void;
        onDelta: (text: string) => void;
        onCard?: (card: AssistantChatCardEvent) => void;
        onDone?: (meta?: { messageId?: string; deepThinkUsed?: boolean }) => void;
      },
    ): Promise<void> {
      if (isDemo()) {
        await (await loadDemoStore()).runAssistantAgent(input, handlers);
        return;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), API_REQUEST_TIMEOUT_MS);
      try {
        const headers: Record<string, string> = {
          Accept: "text/event-stream",
        };
        const currentToken = token();
        if (currentToken) headers.Authorization = `Bearer ${currentToken}`;

        const filesToSend =
          Array.isArray(input.images) && input.images.length > 0
            ? input.images.slice(0, 4)
            : input.image
              ? [input.image]
              : [];

        let body: BodyInit;
        if (filesToSend.length > 0) {
          const form = new FormData();
          for (const file of filesToSend) {
            form.append("image", file, file.name || "meal.jpg");
          }
          if (input.message) form.append("message", input.message);
          if (input.date) form.append("date", input.date);
          if (input.viewingDate) form.append("viewingDate", input.viewingDate);
          if (input.mealSlot) form.append("mealSlot", input.mealSlot);
          if (input.oilTier) form.append("oilTier", input.oilTier);
          if (typeof input.rinsed === "boolean") form.append("rinsed", String(input.rinsed));
          if (input.mealId) form.append("mealId", input.mealId);
          if (input.draftSummary) form.append("draftSummary", input.draftSummary);
          if (typeof input.deepThink === "boolean") {
            form.append("deepThink", String(input.deepThink));
          }
          if (typeof input.lat === "number" && Number.isFinite(input.lat)) {
            form.append("lat", String(input.lat));
          }
          if (typeof input.lng === "number" && Number.isFinite(input.lng)) {
            form.append("lng", String(input.lng));
          }
          form.append("stream", "true");
          body = form;
        } else {
          headers["Content-Type"] = "application/json";
          body = JSON.stringify({
            message: input.message ?? "",
            date: input.date,
            viewingDate: input.viewingDate,
            mealSlot: input.mealSlot,
            oilTier: input.oilTier,
            rinsed: input.rinsed,
            mealId: input.mealId,
            draftSummary: input.draftSummary,
            deepThink: typeof input.deepThink === "boolean" ? input.deepThink : undefined,
            lat:
              typeof input.lat === "number" && Number.isFinite(input.lat) ? input.lat : undefined,
            lng:
              typeof input.lng === "number" && Number.isFinite(input.lng) ? input.lng : undefined,
            stream: true,
          });
        }

        const res = await fetch("/api/v1/assistant/agent", {
          method: "POST",
          headers,
          body,
          signal: controller.signal,
        });

        if (!res.ok) {
          if (res.status === 401 && currentToken) onUnauthorized();
          let errMsg = `助手请求失败 (${res.status})`;
          let errCode: string | undefined;
          try {
            const errBody = (await res.json()) as {
              error?: string;
              message?: string;
              code?: string;
            };
            errMsg = errBody.error || errBody.message || errMsg;
            if (typeof errBody.code === "string") errCode = errBody.code;
          } catch {
            // ignore non-json error body
          }
          throw new ApiError(errMsg, res.status, undefined, errCode);
        }

        const contentType = res.headers.get("content-type") || "";
        if (!contentType.includes("text/event-stream") || !res.body) {
          const json = (await res.json()) as {
            messageId?: string;
            deepThinkUsed?: boolean;
            reply?: string;
            card?: AssistantChatCardEvent | null;
            cards?: AssistantChatCardEvent[];
          };
          if (json.reply) handlers.onDelta(json.reply);
          if (Array.isArray(json.cards) && json.cards.length > 0 && handlers.onCard) {
            for (const c of json.cards) handlers.onCard(c);
          } else if (json.card && handlers.onCard) {
            handlers.onCard(json.card);
          }
          handlers.onDone?.({
            messageId: typeof json.messageId === "string" ? json.messageId : undefined,
            deepThinkUsed: typeof json.deepThinkUsed === "boolean" ? json.deepThinkUsed : undefined,
          });
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let doneCalled = false;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";

          for (const frame of frames) {
            const lines = frame.split("\n");
            let dataStr = "";
            let currentEvent = "delta";
            for (const line of lines) {
              if (line.startsWith("event:")) {
                currentEvent = line.slice(6).trim();
              } else if (line.startsWith("data:")) {
                dataStr += line.slice(5).trim();
              }
            }
            if (!dataStr) continue;
            try {
              const parsed = JSON.parse(dataStr) as Record<string, unknown>;
              if (currentEvent === "status" && typeof parsed.text === "string") {
                handlers.onStatus?.(parsed.text);
              } else if (currentEvent === "delta" && typeof parsed.text === "string") {
                handlers.onDelta(parsed.text);
              } else if (currentEvent === "card" && handlers.onCard) {
                handlers.onCard(parsed as unknown as AssistantChatCardEvent);
              } else if (currentEvent === "error") {
                throw new ApiError(String(parsed.error || "助手服务异常"), 502);
              } else if (currentEvent === "done") {
                doneCalled = true;
                handlers.onDone?.({
                  messageId: typeof parsed.messageId === "string" ? parsed.messageId : undefined,
                  deepThinkUsed:
                    typeof parsed.deepThinkUsed === "boolean" ? parsed.deepThinkUsed : undefined,
                });
              }
            } catch (e) {
              if (e instanceof ApiError) throw e;
            }
          }
        }
        if (!doneCalled) handlers.onDone?.();
      } catch (err) {
        if (err instanceof ApiError) throw err;
        if (err instanceof DOMException && err.name === "AbortError") {
          throw new ApiError("请求超时（超过 65 秒），请稍后重试", 408);
        }
        throw new ApiError("无法连接服务，请检查网络后重试", 0);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export type MealMeterApi = ReturnType<typeof createApiClient>;
