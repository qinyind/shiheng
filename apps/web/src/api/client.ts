import { API_REQUEST_TIMEOUT_MS, buildMultipartFormData } from "../lib/imageCompress";
import type { OilTier } from "../lib/nutritionCalc";
import type { SerializedPushSubscription } from "../lib/nativeBridge";
import { demoStore } from "./mockServer";
import type {
  AiStatusResponse,
  AssistantChatCardEvent,
  AuthUser,
  DayStatus,
  DayType,
  DecideMode,
  DecideRecommendation,
  DecideResponse,
  FoodSearchItem,
  LoginResponse,
  MealItemRecord,
  MealRecord,
  MealSlot,
  MealTemplate,
  OcrLabelResponse,
  ParseMealResponse,
  ProfileResponse,
  RemediationOptionCode,
  RemediationPreviewResponse,
  RemindersResponse,
  TodayResponse,
  TrendResponse,
  UserMemory,
  UserProfileFields,
} from "./types";

export type ApiMode = "live" | "demo";

const STORAGE_TOKEN_KEY = "meal_meter_v2_token";
const STORAGE_MODE_KEY = "meal_meter_v2_mode";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.name = "ApiError";
    this.status = status;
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
  } = {}
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? API_REQUEST_TIMEOUT_MS
  );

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
      let msg = `请求失败 (${res.status})`;
      try {
        const errBody = (await res.json()) as { error?: string; message?: string };
        msg = errBody.error || errBody.message || msg;
      } catch {
        // ignore non-json error body
      }
      throw new ApiError(msg, res.status);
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
        amountLabel:
          String(obj.amountLabel || (obj.grams ? `${obj.grams}g` : "适量")),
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

export function createApiClient(getSession: () => { token: string | null; mode: ApiMode }) {
  const isDemo = () => getSession().mode === "demo";
  const token = () => getSession().token;

  return {
    async login(payload: { username: string; password: string; deviceName?: string }): Promise<LoginResponse> {
      return requestJson<LoginResponse>("/auth/login", { method: "POST", body: payload });
    },

    async logout(): Promise<void> {
      if (isDemo()) return;
      try {
        await requestJson("/auth/logout", { method: "POST", token: token() });
      } catch {
        // ignore network error on logout
      }
    },

    async me(): Promise<{ user: AuthUser }> {
      if (isDemo()) return demoStore.me();
      return requestJson<{ user: AuthUser }>("/auth/me", { token: token() });
    },

    async getToday(date: string): Promise<TodayResponse> {
      if (isDemo()) return demoStore.getToday(date);
      return requestJson<TodayResponse>(`/today?date=${encodeURIComponent(date)}`, {
        token: token(),
      });
    },

    async updateDayStatus(
      date: string,
      payload: { dayType?: DayType; dayStatus?: DayStatus; note?: string }
    ): Promise<TodayResponse> {
      if (isDemo()) return demoStore.setDayStatus(payload);
      return requestJson<TodayResponse>(`/days/${encodeURIComponent(date)}/status`, {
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
      if (isDemo()) return demoStore.createMeal(payload);
      const res = await requestJson<{ meal?: MealRecord } | MealRecord>("/meals", {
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
      }
    ): Promise<MealRecord> {
      if (isDemo()) return demoStore.updateMeal(id, patch);
      const res = await requestJson<{ meal?: MealRecord } | MealRecord>(
        `/meals/${encodeURIComponent(id)}`,
        {
          method: "PATCH",
          body: patch,
          token: token(),
        }
      );
      return "meal" in res && res.meal ? res.meal : (res as MealRecord);
    },

    async deleteMeal(id: string): Promise<{ ok: boolean }> {
      if (isDemo()) return demoStore.deleteMeal(id);
      return requestJson<{ ok: boolean }>(`/meals/${encodeURIComponent(id)}`, {
        method: "DELETE",
        token: token(),
      });
    },

    async repeatYesterday(payload?: { date?: string; mealSlot?: MealSlot }): Promise<MealRecord> {
      if (isDemo()) return demoStore.repeatYesterday();
      const res = await requestJson<{ meals?: MealRecord[]; meal?: MealRecord } | MealRecord>(
        "/meals/repeat-yesterday",
        {
          method: "POST",
          body: payload ?? {},
          token: token(),
        }
      );
      if ("meals" in res && Array.isArray(res.meals) && res.meals[0]) return res.meals[0];
      if ("meal" in res && res.meal) return res.meal;
      return res as MealRecord;
    },

    async searchFoods(q: string, state?: string): Promise<FoodSearchItem[]> {
      if (isDemo()) return demoStore.searchFoods(q, state);
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      if (state && state !== "all") params.set("state", state);
      const res = await requestJson<{ foods?: FoodSearchItem[]; items?: FoodSearchItem[] } | FoodSearchItem[]>(
        `/foods/search?${params.toString()}`,
        { token: token() }
      );
      if (Array.isArray(res)) return res;
      return res.foods ?? res.items ?? [];
    },

    async getFoodByBarcode(code: string): Promise<FoodSearchItem | null> {
      if (isDemo()) return demoStore.findByBarcode(code);
      try {
        const res = await requestJson<{ food?: FoodSearchItem; item?: FoodSearchItem } | FoodSearchItem>(
          `/foods/barcode/${encodeURIComponent(code.trim())}`,
          { token: token() }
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
      input: Omit<FoodSearchItem, "id" | "tier" | "source">
    ): Promise<FoodSearchItem> {
      if (isDemo()) return demoStore.addTeamFood(input);
      const res = await requestJson<{ food?: FoodSearchItem } | FoodSearchItem>("/foods/team", {
        method: "POST",
        body: input,
        token: token(),
      });
      return "food" in res && res.food ? res.food : (res as FoodSearchItem);
    },

    async getTemplates(): Promise<MealTemplate[]> {
      if (isDemo()) return demoStore.getTemplates();
      const res = await requestJson<{ templates?: MealTemplate[] } | MealTemplate[]>("/templates", {
        token: token(),
      });
      return Array.isArray(res) ? res : res.templates ?? [];
    },

    async createTemplate(input: Omit<MealTemplate, "id">): Promise<MealTemplate> {
      if (isDemo()) return demoStore.createTemplate(input);
      const res = await requestJson<{ template?: MealTemplate } | MealTemplate>("/templates", {
        method: "POST",
        body: input,
        token: token(),
      });
      return "template" in res && res.template ? res.template : (res as MealTemplate);
    },

    async applyTemplate(id: string, date?: string): Promise<MealRecord> {
      if (isDemo()) return demoStore.applyTemplate(id);
      const res = await requestJson<{ meal?: MealRecord } | MealRecord>(
        `/templates/${encodeURIComponent(id)}/apply`,
        {
          method: "POST",
          body: { date, logDate: date },
          token: token(),
        }
      );
      return "meal" in res && res.meal ? res.meal : (res as MealRecord);
    },

    async getTrend(days = 20): Promise<TrendResponse> {
      if (isDemo()) return demoStore.getTrend(days);
      return requestJson<TrendResponse>(`/trend?days=${days}`, { token: token() });
    },

    async logWeight(payload: { weightKg: number; date?: string; bodyFatPct?: number }): Promise<TrendResponse> {
      if (isDemo()) return demoStore.logWeight(payload.weightKg, payload.date);
      await requestJson("/weights", {
        method: "POST",
        body: { ...payload, logDate: payload.date },
        token: token(),
      });
      return this.getTrend(20);
    },

    async getMemory(): Promise<UserMemory> {
      if (isDemo()) return demoStore.getMemory();
      return requestJson<UserMemory>("/memory", { token: token() });
    },

    async updateMemory(patch: { summaryText: string }): Promise<UserMemory> {
      if (isDemo()) return demoStore.updateMemory(patch);
      return requestJson<UserMemory>("/memory", {
        method: "PUT",
        body: patch,
        token: token(),
      });
    },

    async getProfile(): Promise<ProfileResponse> {
      if (isDemo()) return demoStore.getProfile();
      return requestJson<ProfileResponse>("/profile", { token: token() });
    },

    async updateProfile(patch: Partial<UserProfileFields>): Promise<ProfileResponse> {
      if (isDemo()) return demoStore.updateProfile(patch);
      return requestJson<ProfileResponse>("/profile", {
        method: "PUT",
        body: patch,
        token: token(),
      });
    },

    async rotateWebhookToken(): Promise<{ webhookToken: string }> {
      if (isDemo()) return demoStore.rotateWebhookToken();
      return requestJson<{ webhookToken: string }>("/profile/webhook-token/rotate", {
        method: "POST",
        token: token(),
      });
    },

    async getReminders(): Promise<RemindersResponse> {
      if (isDemo()) return demoStore.getReminders();
      return requestJson<RemindersResponse>("/reminders", { token: token() });
    },

    async updateReminders(patch: {
      enabled?: boolean;
      maxPerDay?: number;
      lunchTime?: string;
      dinnerTime?: string;
      skipIfLogged?: boolean;
    }): Promise<RemindersResponse> {
      if (isDemo()) return demoStore.updateReminders(patch);
      const res = await requestJson<{ rule?: RemindersResponse["rule"] } & Partial<RemindersResponse>>(
        "/reminders",
        {
          method: "PUT",
          body: patch,
          token: token(),
        }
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
      if (isDemo()) return demoStore.subscribePush();
      return requestJson<{ ok: boolean }>("/push/subscribe", {
        method: "POST",
        body: { subscription },
        token: token(),
      });
    },

    async getAiStatus(): Promise<AiStatusResponse> {
      if (isDemo()) return demoStore.getAiStatus();
      return requestJson<AiStatusResponse>("/ai/status", { token: token() });
    },

    async clearAiCache(): Promise<{ ok: boolean; analysesCleared?: number }> {
      if (isDemo()) return demoStore.clearAiCache();
      return requestJson<{ ok: boolean; analysesCleared?: number }>("/ai/cache", {
        method: "DELETE",
        token: token(),
      });
    },

    async exportData(): Promise<unknown> {
      if (isDemo()) return demoStore.exportData();
      return requestJson<unknown>("/export", { token: token() });
    },

    async previewRemediation(payload?: {
      date?: string;
      excessKcal?: number;
      proteinDeficitG?: number;
      spreadDays?: number;
    }): Promise<RemediationPreviewResponse> {
      if (isDemo()) return demoStore.previewRemediation(payload?.excessKcal, payload?.spreadDays);
      return requestJson<RemediationPreviewResponse>("/remediation/preview", {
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
      if (isDemo()) return demoStore.applyRemediation(payload.optionCode, payload.excessKcal, payload.spreadDays);
      return requestJson<{ plan?: unknown }>("/remediation/apply", {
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
        return demoStore.parseMeal(input.description ?? "", input.oilTier, input.rinsed);
      }
      if (input.image) {
        const formData = buildMultipartFormData({
          image: input.image,
          description: input.description,
          mealSlot: input.mealSlot,
          oilTier: input.oilTier,
          rinsed: input.rinsed,
        });
        return requestJson<ParseMealResponse>("/assistant/parse-meal", {
          method: "POST",
          formData,
          token: token(),
          timeoutMs: API_REQUEST_TIMEOUT_MS,
        });
      }
      return requestJson<ParseMealResponse>("/assistant/parse-meal", {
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
      if (isDemo()) return demoStore.ocrLabel(input.productName, input.barcode);
      if (input.image) {
        const formData = buildMultipartFormData({
          image: input.image,
          barcode: input.barcode,
          productName: input.productName,
        });
        return requestJson<OcrLabelResponse>("/assistant/ocr-label", {
          method: "POST",
          formData,
          token: token(),
          timeoutMs: API_REQUEST_TIMEOUT_MS,
        });
      }
      return requestJson<OcrLabelResponse>("/assistant/ocr-label", {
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
      if (isDemo()) return demoStore.decide(input.mode, input.prompt);
      const raw = input.image
        ? await requestJson<DecideResponse>("/assistant/decide", {
            method: "POST",
            formData: buildMultipartFormData({
              image: input.image,
              mode: input.mode,
              prompt: input.prompt,
              date: input.date,
            }),
            token: token(),
            timeoutMs: API_REQUEST_TIMEOUT_MS,
          })
        : await requestJson<DecideResponse>("/assistant/decide", {
            method: "POST",
            body: { mode: input.mode, prompt: input.prompt, date: input.date },
            token: token(),
            timeoutMs: API_REQUEST_TIMEOUT_MS,
          });
      return {
        ...raw,
        recommendations: normalizeDecideRecommendations(raw.recommendations ?? []),
      };
    },

    async streamAssistantChat(
      input: { message: string; date?: string; mealId?: string },
      handlers: {
        onDelta: (text: string) => void;
        onCard?: (card: AssistantChatCardEvent) => void;
        onDone?: () => void;
      }
    ): Promise<void> {
      if (isDemo()) {
        await demoStore.streamChat(input.message, handlers);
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

        if (!res.ok) throw new ApiError(`助手对话请求失败 (${res.status})`, res.status);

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
  };
}

export type MealMeterApi = ReturnType<typeof createApiClient>;
