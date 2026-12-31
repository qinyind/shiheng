import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { persistAuth } from "../api/client";
import { FormattedAssistantText } from "../components/FormattedAssistantText";
import { AssistantActionCards, type ActionCardEntry } from "../components/AssistantActionCards";
import { AppProvider } from "../state/AppContext";
import { App } from "../App";

function renderApp() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>,
  );
}

describe("Meal Meter v2 Phase 2 Flows", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.location.hash = "";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("supports PlanPage 7-day schedule, IOC-capped pre-feast buffer, NL command preview/apply, and AI recipe + grocery checklist", async () => {
    const user = userEvent.setup();
    renderApp();

    await user.click(screen.getByRole("button", { name: "演示数据快速预览" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());

    // Enter 周计划 from Today top pill while bottom nav remains strictly 3 tabs
    expect(screen.getAllByRole("button", { name: /^(今日|助手|趋势)$/ })).toHaveLength(3);
    await user.click(screen.getByRole("button", { name: "周计划" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "周计划" })).toBeInTheDocument(),
    );

    // 7-day strip renders 7 day options
    const dayOptions = await screen.findAllByRole("option");
    expect(dayOptions).toHaveLength(7);

    // Select Friday (index 4, feast day in demo) and verify IOC safety cap on 600 kcal request
    await user.click(dayOptions[4]);
    await waitFor(() => {
      expect(screen.getByText(/实际预留 350 kcal/)).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: /查看安全底线守护说明/ }));
    expect(screen.getByText(/绝不极端空腹/)).toBeInTheDocument();

    // Natural-language weekly schedule command -> preview card -> Apply
    const cmdInput = screen.getByPlaceholderText(/一句话改排班/);
    await user.type(cmdInput, "周三出差挪到周四，周五晚聚餐留 600 大卡");
    await user.click(screen.getByRole("button", { name: "解析排班指令" }));

    await waitFor(() => {
      expect(screen.getByTestId("plan-command-preview")).toBeInTheDocument();
      expect(screen.getByText("确认本周排班调整")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "应用排班" }));
    await waitFor(() => {
      expect(screen.queryByTestId("plan-command-preview")).not.toBeInTheDocument();
    });

    // Switch to 食谱与采买 tab -> generate -> save -> toggle grocery item
    await user.click(screen.getByRole("tab", { name: "食谱与采买" }));
    await user.click(screen.getByRole("button", { name: "生成本周食谱" }));

    await waitFor(() => {
      expect(screen.getByText(/本周高蛋白轻备餐/)).toBeInTheDocument();
      expect(screen.getByText("采买清单")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "保存本周食谱与清单" }));
    await waitFor(() => expect(screen.getByText("已保存")).toBeInTheDocument());

    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes.length).toBeGreaterThanOrEqual(5);
    expect(checkboxes[0]).toHaveAttribute("aria-checked", "false");
    await user.click(checkboxes[0]);
    await waitFor(() => {
      expect(screen.getAllByRole("checkbox")[0]).toHaveAttribute("aria-checked", "true");
    });
  });

  it("supports Nearby Places 4th Decide tab, recording verified dish to poi_id, and SavedPlacesSheet management", async () => {
    const user = userEvent.setup();
    renderApp();

    await user.click(screen.getByRole("button", { name: "演示数据快速预览" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "助手" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "助手" })).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "吃什么" }));
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(4));

    await user.click(screen.getByRole("tab", { name: "附近找店" }));
    await waitFor(() => {
      expect(screen.getByText("去过的好店")).toBeInTheDocument();
      expect(screen.getByText(/潮味鲜牛肉火锅/)).toBeInTheDocument();
      expect(screen.getByText("附近发现")).toBeInTheDocument();
      expect(screen.getByText(/麦当劳/)).toBeInTheDocument();
    });

    // Record a verified dish for a discovered place -> opens Vaul drawer -> saves to poi_id
    const recordBtns = screen.getAllByRole("button", { name: /去过了 · 记录实测菜/ });
    await user.click(recordBtns[0]);
    await waitFor(() => expect(screen.getByText("记录实测菜品")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "绑定至该门店白名单" }));
    await waitFor(() => {
      expect(screen.queryByText("记录实测菜品")).not.toBeInTheDocument();
    });

    // Navigate to Trend -> open 好店白名单 drawer
    await user.click(screen.getByRole("button", { name: "返回今日" }));
    await user.click(screen.getByRole("button", { name: "趋势" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "趋势" })).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: /好店白名单/ }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "好店白名单" })).toBeInTheDocument();
      expect(screen.getAllByRole("button", { name: "一键记今日" }).length).toBeGreaterThanOrEqual(
        1,
      );
    });
  });

  it("renders Weekly Flexible Adherence & Hidden Insights on TrendPage and supports dismissing", async () => {
    const user = userEvent.setup();
    renderApp();

    await user.click(screen.getByRole("button", { name: "演示数据快速预览" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "趋势" }));
    await waitFor(() => {
      expect(screen.getByTestId("weekly-insights-card")).toBeInTheDocument();
      expect(screen.getByText(/本周达标 5\/7 天/)).toBeInTheDocument();
      expect(screen.getByText(/周末两天多吃抵消了工作日缺口/)).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "忽略本周复盘" }));
    await waitFor(() => {
      expect(screen.queryByTestId("weekly-insights-card")).not.toBeInTheDocument();
    });
  });

  it("handles hold-to-talk audio recording with editable transcript and dictation fallback", async () => {
    const user = userEvent.setup();
    renderApp();

    await user.click(screen.getByRole("button", { name: "演示数据快速预览" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "助手" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "助手" })).toBeInTheDocument());

    // 1. When MediaRecorder is unsupported -> graceful dictation fallback banner
    vi.stubGlobal("MediaRecorder", undefined);
    await user.click(screen.getByRole("button", { name: "按住或点击说话记餐" }));
    await waitFor(() => {
      expect(screen.getByTestId("dictation-fallback-banner")).toHaveTextContent(
        "已切换文字输入，可直接用键盘语音听写",
      );
    });

    // 2. When MediaRecorder IS supported -> recording bar -> stop -> editable transcript
    class MockMediaRecorder {
      state = "inactive";
      mimeType = "audio/webm";
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      static isTypeSupported(mime: string) {
        return mime === "audio/webm";
      }
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["audio-bytes"], { type: "audio/webm" }) });
        this.onstop?.();
      }
    }

    vi.stubGlobal("MediaRecorder", MockMediaRecorder);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: vi.fn() }],
        }),
      },
    });

    await user.click(screen.getByRole("button", { name: "按住或点击说话记餐" }));
    await waitFor(() => expect(screen.getByTestId("audio-recording-bar")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "完成录音并识别" }));
    await waitFor(() => {
      expect(screen.getByTestId("audio-transcript-box")).toBeInTheDocument();
      expect(screen.getByTestId("assistant-plan-command-preview")).toBeInTheDocument();
      expect(screen.getByLabelText("语音听写排班原文")).toHaveValue(
        "周三出差挪到周四，周五聚餐留 350 大卡",
      );
    });
  });

  it("shows live-mode <14d unlock progress, amapConfigured=false graceful notice, and 422 audio fallback without fake data", async () => {
    window.localStorage.setItem("meal_meter_v2_token", "live_token_phase2");
    window.localStorage.setItem("meal_meter_v2_mode", "live");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/profile")) {
        return new Response(
          JSON.stringify({
            profile: {
              displayName: "林夕",
              sex: "male",
              age: 27,
              heightCm: 178,
              weightKg: 70,
              bodyFatPct: null,
              activityLevel: "moderate",
              goal: "cut",
              goalRatePct: -15,
              bmrFormula: "mifflin_st_jeor",
              trainingDayCarbSplit: false,
              proteinGPerKg: 2.0,
              fatGPerKg: 0.65,
            },
            safetyFloors: { minKcal: 1650, minProteinG: 140, minFatRegularG: 45 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/v1/today")) {
        return new Response(
          JSON.stringify({
            date: "2026-12-27",
            dayType: "training",
            dayStatus: "complete",
            targets: { kcal: 2100, proteinG: 150, carbsG: 230, fatG: 60 },
            consumed: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
            remaining: { kcal: 2100, proteinG: 150, carbsG: 230, fatG: 60 },
            progress: { kcalPct: 0, proteinPct: 0, carbsPct: 0, fatPct: 0 },
            weekBudget: {
              startDate: "2026-12-21",
              endDate: "2026-12-27",
              targetKcal: 14700,
              consumedKcal: 0,
              remainingKcal: 14700,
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
      if (url.includes("/api/v1/insights/weekly")) {
        return new Response(
          JSON.stringify({
            weekKey: "2026-W52",
            weekStartDate: "2026-12-21",
            weekEndDate: "2026-12-27",
            dismissed: false,
            adherence: {
              targetDays: 5,
              totalDays: 7,
              greenDays: 2,
              feastDays: 0,
              loggedDays: 2,
              achieved: false,
              headline: "本周已达标 2/5 天",
              days: [
                { date: "2026-12-21", weekday: 1, status: "green" },
                { date: "2026-12-22", weekday: 2, status: "green" },
                { date: "2026-12-23", weekday: 3, status: "unlogged" },
                { date: "2026-12-24", weekday: 4, status: "unlogged" },
                { date: "2026-12-25", weekday: 5, status: "unlogged" },
                { date: "2026-12-26", weekday: 6, status: "unlogged" },
                { date: "2026-12-27", weekday: 7, status: "upcoming" },
              ],
            },
            patternAnalysis: {
              status: "insufficient_data",
              daysTracked: 5,
              minRequiredDays: 14,
              daysRemaining: 9,
              patterns: [],
            },
            summaryLines: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/v1/places/saved")) {
        return new Response(JSON.stringify({ places: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/api/v1/places/nearby")) {
        return new Response(
          JSON.stringify({
            amapConfigured: false,
            cacheHit: false,
            coordSystem: "wgs84",
            remainingBudget: { kcal: 2100, proteinG: 150, carbsG: 230, fatG: 60 },
            savedPlaces: [],
            discoveredPlaces: [],
            places: [],
            notice: "服务端未配置高德地图 Key，当前仅显示已存好店。",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (
        url.includes("/api/v1/assistant/parse-audio") ||
        url.includes("/api/v1/assistant/transcribe-audio")
      ) {
        return new Response(
          JSON.stringify({ error: "当前模型不支持语音输入", fallback: "dictation" }),
          { status: 422, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/v1/trend")) {
        return new Response(
          JSON.stringify({
            days: 20,
            series: [],
            latestWeightKg: null,
            latestEmaKg: null,
            weeklyDeltaKg: null,
            syncedToday: false,
            fluctuation: null,
            calibration: {
              status: "cold_start",
              statusNote: "冷启动中",
              nextAdjustLabel: "冷启动锁定",
              estimatedTdeeKcal: 2300,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/v1/memory")) {
        return new Response(JSON.stringify({ summaryText: "", updatedAt: "" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/api/v1/templates")) {
        return new Response(JSON.stringify({ templates: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/api/v1/foods/search")) {
        return new Response(JSON.stringify({ foods: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/api/v1/profile")) {
        return new Response(
          JSON.stringify({
            profile: {
              displayName: "林夕",
              sex: "male",
              age: 27,
              heightCm: 178,
              weightKg: 70,
              bodyFatPct: null,
              activityLevel: "moderate",
              goal: "cut",
              goalRatePct: -15,
              bmrFormula: "mifflin_st_jeor",
              trainingDayCarbSplit: false,
              proteinGPerKg: 2.0,
              fatGPerKg: 0.65,
            },
            safetyFloors: { minKcal: 1650, minProteinG: 140, minFatRegularG: 45 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const user = userEvent.setup();
    renderApp();

    // 1. Live TrendPage <14 days shows real unlock progress (zero fake demo patterns!)
    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "趋势" }));
    await waitFor(() => {
      expect(screen.getByText(/已累计 5\/14 天，满两周自动开启/)).toBeInTheDocument();
      expect(screen.getByText("0 家好店")).toBeInTheDocument();
    });
    expect(screen.queryByText(/周末两天多吃抵消了工作日缺口/)).not.toBeInTheDocument();

    // 2. Live Nearby with amapConfigured=false shows calm notice & ZERO fake Amap stores
    await user.click(screen.getByRole("button", { name: "助手" }));
    await user.click(screen.getByRole("button", { name: "吃什么" }));
    await user.click(screen.getByRole("tab", { name: "附近找店" }));

    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition: (
          ok: (p: { coords: { latitude: number; longitude: number } }) => void,
        ) => ok({ coords: { latitude: 31.23, longitude: 121.47 } }),
      },
    });
    await user.click(screen.getByRole("button", { name: "使用当前定位" }));
    await waitFor(() => {
      expect(screen.getByText(/服务端未配置高德地图 Key/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/麦当劳/)).not.toBeInTheDocument();
    expect(screen.queryByText(/潮味鲜/)).not.toBeInTheDocument();

    // 3. Live 422 fallback='dictation' on parse-audio triggers friendly notice
    await user.click(screen.getByRole("button", { name: "记账" }));
    class LiveMockRecorder {
      state = "inactive";
      mimeType = "audio/webm";
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      static isTypeSupported(mime: string) {
        return mime === "audio/webm";
      }
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["bytes"], { type: "audio/webm" }) });
        this.onstop?.();
      }
    }
    vi.stubGlobal("MediaRecorder", LiveMockRecorder);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: vi.fn() }],
        }),
      },
    });

    await user.click(screen.getByRole("button", { name: "按住或点击说话记餐" }));
    await waitFor(() => expect(screen.getByTestId("audio-recording-bar")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "完成录音并识别" }));
    await waitFor(() => {
      expect(screen.getByTestId("dictation-fallback-banner")).toHaveTextContent(
        "已切换文字输入，可直接用键盘语音听写",
      );
    });
  });

  it("guards live-mode PlanPage empty dislikes, summary persistence, empty plan-command changes, and AssistantPage non-fake loading budget", async () => {
    window.localStorage.setItem("meal_meter_v2_token", "live_token_phase2_guard");
    window.localStorage.setItem("meal_meter_v2_mode", "live");
    window.location.hash = "#/plan";

    let savedSummary: unknown = undefined;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/v1/plan/week")) {
        return new Response(
          JSON.stringify({
            weekStartDate: "2026-12-21",
            weekEndDate: "2026-12-27",
            days: [
              {
                planDate: "2026-12-21",
                weekday: 1,
                dayType: "training",
                eventType: "normal",
                bufferKcal: 0,
                note: null,
                baseTargetKcal: 2100,
                effectiveTargetKcal: 2100,
                targetProteinG: 150,
                targetCarbsG: 230,
                targetFatG: 60,
                preFeastBuffer: null,
              },
            ],
            safetyFloors: { minKcal: 1650, minProteinG: 140, minFatRegularG: 45 },
            mealPlan: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/v1/assistant/plan-command")) {
        return new Response(
          JSON.stringify({
            preview: {
              weekStartDate: "2026-12-21",
              summary: "未识别出需要调整的日期。",
              changes: [],
              warnings: [],
            },
            quota: { dailyLimit: 100, remaining: 99 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/v1/plan/generate-recipes")) {
        return new Response(
          JSON.stringify({
            preview: {
              weekStartDate: "2026-12-21",
              title: "实测高蛋白周食谱",
              summary: "已严格避开全部忌口并平衡蛋白分配。",
              preferences: {
                daysCount: 3,
                budgetCny: 320,
                cookingMode: "mixed",
                dislikes: [],
                includeStaples: true,
              },
              days: [
                {
                  planDate: "2026-12-21",
                  weekday: 1,
                  dayType: "training",
                  eventType: "normal",
                  targetKcal: 2100,
                  meals: [
                    {
                      mealSlot: "lunch",
                      title: "鸡胸杂粮碗",
                      kcal: 550,
                      proteinG: 46,
                      carbsG: 60,
                      fatG: 12,
                      ingredients: [
                        { name: "鸡胸肉", edibleGrams: 180, ediblePct: 100, category: "protein" },
                      ],
                    },
                  ],
                },
              ],
              groceryList: [],
            },
            quota: { dailyLimit: 100, remaining: 98 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/v1/plan/recipes/save")) {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        savedSummary = body.summary;
        return new Response(
          JSON.stringify({
            mealPlan: {
              id: "mp-live-1",
              ...body,
            },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/v1/profile")) {
        return new Response(
          JSON.stringify({
            profile: {
              displayName: "林夕",
              sex: "male",
              age: 27,
              heightCm: 178,
              weightKg: 70,
              bodyFatPct: null,
              activityLevel: "moderate",
              goal: "cut",
              goalRatePct: -15,
              bmrFormula: "mifflin_st_jeor",
              trainingDayCarbSplit: false,
              proteinGPerKg: 2.0,
              fatGPerKg: 0.65,
            },
            safetyFloors: { minKcal: 1650, minProteinG: 140, minFatRegularG: 45 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/v1/today")) {
        // Keep pending slightly to ensure live AssistantPage never flashes fake 580 kcal
        return new Promise(() => {});
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const user = userEvent.setup();
    renderApp();

    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "周计划" })).toBeInTheDocument(),
    );

    // 1. Empty changes disables 应用排班
    await user.type(screen.getByPlaceholderText(/一句话改排班/), "不用改了");
    await user.click(screen.getByRole("button", { name: "解析排班指令" }));
    await waitFor(() => expect(screen.getByTestId("plan-command-preview")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "应用排班" })).toBeDisabled();

    // 2. Live mode dislikesInput starts empty (NO "香菜") & saveMealPlan forwards summary
    await user.click(screen.getByRole("tab", { name: "食谱与采买" }));
    expect(screen.getByPlaceholderText(/忌口食材/)).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "生成本周食谱" }));
    await waitFor(() => expect(screen.getByText("实测高蛋白周食谱")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "保存本周食谱与清单" }));
    await waitFor(() => expect(savedSummary).toBe("已严格避开全部忌口并平衡蛋白分配。"));

    // 3. Live mode AssistantPage never flashes fake 580 kcal while today is still loading
    await user.click(screen.getByRole("button", { name: "返回今日" }));
    await user.click(screen.getByRole("button", { name: "助手" }));
    await user.click(screen.getByRole("button", { name: "吃什么" }));
    expect(screen.getByText("正在读取今日剩余额度…")).toBeInTheDocument();
    expect(screen.queryByText(/580 kcal/)).not.toBeInTheDocument();
  });

  it("refetches nearby on identical live coordinates, avoids duplicate chain_db presets, and truncates long Toast cleanly", async () => {
    window.localStorage.setItem("meal_meter_v2_token", "live_token_nearby_fix");
    window.localStorage.setItem("meal_meter_v2_mode", "live");
    window.location.hash = "#/assistant";

    let nearbyCallCount = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/today")) {
        return new Response(
          JSON.stringify({
            date: "2026-12-27",
            dayType: "training",
            dayStatus: "complete",
            targets: { kcal: 2100, proteinG: 150, carbsG: 230, fatG: 60 },
            consumed: { kcal: 1200, proteinG: 90, carbsG: 140, fatG: 30 },
            remaining: { kcal: 900, proteinG: 60, carbsG: 90, fatG: 30 },
            progress: { kcalPct: 57, proteinPct: 60, carbsPct: 61, fatPct: 50 },
            weekBudget: {
              startDate: "2026-12-21",
              endDate: "2026-12-27",
              targetKcal: 14700,
              consumedKcal: 1200,
              remainingKcal: 13500,
              excessKcal: 0,
              weeklyImpactPct: 0,
              daysLogged: 1,
              avgDailyKcal: 1200,
            },
            meals: [],
            yesterdayLunch: null,
            suggestion: null,
            activeRemediation: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/v1/places/saved")) {
        return new Response(JSON.stringify({ places: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/api/v1/places/nearby")) {
        nearbyCallCount += 1;
        return new Response(
          JSON.stringify({
            amapConfigured: true,
            cacheHit: false,
            coordSystem: "gcj02",
            remainingBudget: { kcal: 900, proteinG: 60, carbsG: 90, fatG: 30 },
            savedPlaces: [],
            discoveredPlaces: [
              {
                poiId: "B0CHAIN01",
                placeId: null,
                name: "麦当劳（中心城餐厅）",
                category: "快餐连锁",
                address: "中心广场 1 号",
                lat: 31.2304,
                lng: 121.4737,
                distanceM: 250,
                avgCostCny: 36,
                businessHours: null,
                visited: false,
                visitCount: 0,
                lastVisitedAt: null,
                fitnessScore: 85,
                fitScore: 88,
                oilRating: null,
                note: null,
                dishes: [],
                chainMatches: [
                  {
                    id: "c-1",
                    brand: "麦当劳",
                    name: "板烧鸡腿堡（去酱）",
                    category: "快餐连锁",
                    grams: 220,
                    kcal: 365,
                    proteinG: 28,
                    carbsG: 32,
                    fatG: 13,
                    tip: "去沙拉酱控油",
                  },
                ],
                aiSuggestion: {
                  summary: "命中长青连锁单品。",
                  recommendedDishes: ["板烧鸡腿堡（去酱）", "玉米杯"],
                  avoidTips: ["避开炸薯条"],
                  source: "chain_db",
                },
              },
            ],
            places: [],
            notice: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/v1/places/B0CHAIN01/dishes")) {
        return new Response(
          JSON.stringify({
            place: {
              poiId: "B0CHAIN01",
              placeId: "sp-1",
              name: "麦当劳（中心城餐厅）",
              visited: true,
              visitCount: 1,
              dishes: [],
            },
            dish: {
              id: "d-1",
              poiId: "B0CHAIN01",
              name: "超长测试菜品名称潮味鲜牛肉火锅吊龙匙仁清汤涮配生菜双人份",
              kcal: 365,
              proteinG: 28,
              carbsG: 32,
              fatG: 13,
            },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition: (
          ok: (p: { coords: { latitude: number; longitude: number } }) => void,
        ) => ok({ coords: { latitude: 31.2304, longitude: 121.4737 } }),
      },
    });

    const user = userEvent.setup();
    renderApp();

    await waitFor(() => expect(screen.getByRole("heading", { name: "助手" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "吃什么" }));
    await user.click(screen.getByRole("tab", { name: "附近找店" }));

    // 1. Click 使用当前定位 -> first fetch; click 重新定位 with SAME coords -> second fetch!
    await user.click(screen.getByRole("button", { name: "使用当前定位" }));
    await waitFor(() => expect(nearbyCallCount).toBe(1));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "重新定位" })).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "重新定位" }));
    await waitFor(() => expect(nearbyCallCount).toBe(2));

    // 2. Open PlaceDishDrawer on chain_db place -> NO duplicate preset chip from recommendedDishes
    await user.click(screen.getByRole("button", { name: /去过了 · 记录实测菜/ }));
    await waitFor(() => expect(screen.getByText("记录实测菜品")).toBeInTheDocument());
    expect(screen.getAllByRole("button", { name: "板烧鸡腿堡（去酱）" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "玉米杯" })).not.toBeInTheDocument();

    // 3. Submit dish -> Toast pill container has max-w-full min-w-0 overflow-hidden
    await user.click(screen.getByRole("button", { name: "绑定至该门店白名单" }));
    await waitFor(() => expect(screen.getByRole("status")).toBeInTheDocument());
    const toastPill = screen.getByRole("status").firstElementChild;
    expect(toastPill?.className).toContain("max-w-full");
    expect(toastPill?.className).toContain("min-w-0");
    expect(toastPill?.className).toContain("overflow-hidden");
  });
});

describe("UX Continuity Fixes (10-item batch)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.location.hash = "";
    persistAuth("demo-token", "demo");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps assistant conversation and preview state across Today <-> Assistant tab switches", async () => {
    const user = userEvent.setup();
    renderApp();

    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "助手" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "助手" })).toBeInTheDocument());

    const input = screen.getByPlaceholderText(/记餐、记体重、改计划/);
    await user.type(input, "早起喝黑咖啡算热量吗？");
    await user.click(screen.getByRole("button", { name: "发送" }));

    await waitFor(() =>
      expect(screen.getByText(/一杯纯黑咖啡只有约 2–5 kcal/)).toBeInTheDocument(),
    );

    // Switch away to Today and back to Assistant
    await user.click(screen.getByRole("button", { name: "返回今日" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "助手" }));

    await waitFor(() => expect(screen.getByText("早起喝黑咖啡算热量吗？")).toBeInTheDocument());
    expect(screen.getByText(/一杯纯黑咖啡只有约 2–5 kcal/)).toBeInTheDocument();
  });

  it("switches Today date backwards to 昨天 and jumps back via 回今天", async () => {
    const user = userEvent.setup();
    renderApp();

    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());
    const nextBtn = screen.getByRole("button", { name: "后一天" });
    expect(nextBtn).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "前一天" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "昨天" })).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "回今天" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "回今天" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());
  });

  it("recalculates MealDetailSheet kcal live when oil tier changes and exposes 存为常吃模板", async () => {
    const user = userEvent.setup();
    renderApp();

    await waitFor(() => expect(screen.getByText("青椒肉丝饭")).toBeInTheDocument());
    await user.click(screen.getByText("青椒肉丝饭"));

    await waitFor(() => expect(screen.getByTestId("meal-detail-total-kcal")).toBeInTheDocument());
    const initialKcal = Number(
      screen.getByTestId("meal-detail-total-kcal").textContent?.replace(/,/g, ""),
    );

    await user.click(screen.getByRole("button", { name: "少油" }));
    const lightKcal = Number(
      screen.getByTestId("meal-detail-total-kcal").textContent?.replace(/,/g, ""),
    );
    expect(lightKcal).toBeLessThan(initialKcal);
    expect(screen.getByRole("button", { name: "存为常吃模板" })).toBeInTheDocument();
  });

  it("strips literal 未填写 when editing empty memory in TrendPage and hides removed webhook sync in ProfilePage", async () => {
    window.localStorage.clear();
    persistAuth("live-token", "live");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/v1/memory")) {
        return new Response(JSON.stringify({ summaryText: "", updatedAt: "" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/api/v1/profile")) {
        return new Response(
          JSON.stringify({
            profile: {
              displayName: "测试用户",
              sex: "male",
              age: 28,
              heightCm: 180,
              weightKg: 72,
              bodyFatPct: null,
              activityLevel: "moderate",
              goal: "cut",
              goalRatePct: -15,
              bmrFormula: "mifflin_st_jeor",
              trainingDayCarbSplit: true,
              proteinGPerKg: 2.0,
              fatGPerKg: 0.7,
            },
            safetyFloors: { minKcal: 1600, minProteinG: 120, minFatRegularG: 45 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/v1/trend")) {
        return new Response(
          JSON.stringify({
            days: 20,
            series: [],
            latestWeightKg: 72,
            latestEmaKg: null,
            weeklyDeltaKg: null,
            syncedToday: false,
            fluctuation: null,
            calibration: {
              status: "cold_start",
              statusNote: "观察中",
              nextAdjustLabel: "待累计",
              estimatedTdeeKcal: null,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/v1/reminders")) {
        return new Response(
          JSON.stringify({
            rule: {
              enabled: false,
              maxPerDay: 2,
              lunchTime: "12:30",
              dinnerTime: "19:30",
              skipIfLogged: true,
            },
            vapidPublicKey: "",
            pushSubscribed: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/v1/ai/status")) {
        return new Response(JSON.stringify({ configured: true, dailyLimit: 100, remaining: 99 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const user = userEvent.setup();
    window.location.hash = "#/trend";
    renderApp();

    await waitFor(() => expect(screen.getByRole("heading", { name: "趋势" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "编辑" }));
    const inputs = screen.getAllByRole("textbox");
    inputs.forEach((el) => {
      expect((el as HTMLInputElement).value).toBe("");
    });

    // Navigate to Profile via avatar button
    await user.click(screen.getByRole("button", { name: "个人主页" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "我的" })).toBeInTheDocument());
    expect(screen.queryByText("体重自动同步")).not.toBeInTheDocument();
  });
});

describe("Systemic 12-item Upgrade Flows (P0 + P1 + P2)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.location.hash = "";
    persistAuth("demo-token", "demo");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("supports browsing next week, 回本周, and 沿用上周排班 in PlanPage", async () => {
    const user = userEvent.setup();
    window.location.hash = "#/plan";
    renderApp();

    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "周计划" })).toBeInTheDocument(),
    );
    expect(screen.getByText(/本周 ·/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "沿用上周排班" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "下一周" }));
    await waitFor(() => expect(screen.getByText(/下周 ·/)).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "回本周" })).toBeInTheDocument();
    expect(screen.getAllByRole("option")).toHaveLength(7);

    await user.click(screen.getByRole("button", { name: "回本周" }));
    await waitFor(() => expect(screen.getByText(/本周 ·/)).toBeInTheDocument());
  });

  it("allows changing meal slot & date inside Assistant draft card and clears card after confirming", async () => {
    const user = userEvent.setup();
    renderApp();

    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "助手" }));
    await waitFor(() => expect(screen.getByTestId("draft-total-kcal")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "晚饭" }));
    await user.click(screen.getByRole("button", { name: "昨天" }));
    expect(screen.getByRole("button", { name: "确认记入昨天晚饭" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "确认记入昨天晚饭" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "昨天" })).toBeInTheDocument());

    // Returning to Assistant after confirming shows draft cleared and confirmation message (welcome card stays hidden mid-conversation)
    await user.click(screen.getByRole("button", { name: "助手" }));
    await waitFor(() => expect(screen.getByText(/已记入晚饭/)).toBeInTheDocument());
    expect(screen.queryByTestId("draft-total-kcal")).not.toBeInTheDocument();
    expect(screen.queryByText("一句话或几张图搞定全站")).not.toBeInTheDocument();
  });

  it("combines multiple ingredients in FoodSearchSheet basket into a single meal", async () => {
    const user = userEvent.setup();
    renderApp();

    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "记一笔" }));
    await user.click(await screen.findByText("搜索食物库"));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "搜索食物库" })).toBeInTheDocument(),
    );

    const matches = await screen.findAllByText(/熟米饭|鸡胸肉|牛肉|鸡蛋/);
    await user.click(matches[0]);
    await user.click(screen.getByRole("button", { name: /加入本餐（继续加菜）/ }));

    await waitFor(() => expect(screen.getByTestId("food-search-basket")).toBeInTheDocument());
    expect(screen.getByText("本餐已选（1 项）")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /合并记入/ }));
    await waitFor(() => expect(screen.getByRole("status")).toBeInTheDocument());
  });

  it("redirects back to LoginPage automatically on 401 and displays OnboardingSheet when onboardingCompleted=false", async () => {
    window.localStorage.clear();
    persistAuth("expired-token", "live");
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "未登录" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      }),
    );
    renderApp();
    await waitFor(() => expect(screen.getByRole("button", { name: "登录" })).toBeInTheDocument());

    // OnboardingSheet test
    vi.restoreAllMocks();
    window.localStorage.clear();
    persistAuth("new-user-token", "live");
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/v1/profile")) {
        return new Response(
          JSON.stringify({
            profile: {
              displayName: "新人",
              sex: "male",
              age: 26,
              heightCm: 178,
              weightKg: 70,
              bodyFatPct: null,
              activityLevel: "moderate",
              goal: "cut",
              goalRatePct: -15,
              bmrFormula: "mifflin_st_jeor",
              trainingDayCarbSplit: true,
              proteinGPerKg: 2.0,
              fatGPerKg: 0.7,
              onboardingCompleted: false,
            },
            safetyFloors: { minKcal: 1600, minProteinG: 120, minFatRegularG: 45 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          meals: [],
          consumed: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
          remaining: { kcal: 2000, proteinG: 140, carbsG: 200, fatG: 60 },
          targets: { kcal: 2000, proteinG: 140, carbsG: 200, fatG: 60 },
          progress: { kcalPct: 0, proteinPct: 0, carbsPct: 0, fatPct: 0 },
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      );
    });
    renderApp();
    await waitFor(() => expect(screen.getByText("30 秒设定基础档案")).toBeInTheDocument());
  });
});

describe("AI Deep Hub Components & Flows", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.location.hash = "";
    persistAuth("demo-token", "demo");
  });

  it("renders bold markdown and bullet lists without raw asterisks via FormattedAssistantText", () => {
    const { container } = render(
      <FormattedAssistantText text={"这顿约 **440 kcal**\n- 蛋白 25g\n- 碳水 34g"} />,
    );
    const strong = container.querySelector("strong");
    expect(strong).not.toBeNull();
    expect(strong?.textContent).toBe("440 kcal");
    expect(container.textContent).not.toContain("**");
    expect(container.textContent).toContain("蛋白 25g");
    expect(container.textContent).toContain("碳水 34g");
  });

  it("renders multiple action cards simultaneously without overwriting each other", () => {
    const entries: ActionCardEntry[] = [
      {
        id: "label-1",
        status: "pending",
        card: {
          type: "food_label_preview",
          payload: {
            name: "低脂鲜牛奶",
            brand: "光明",
            basis: "per_100g",
            servingSizeG: 100,
            originalUnit: "kJ",
            convertedFromKj: true,
            netContentG: 250,
            per100g: { kcal: 42, proteinG: 3.4, carbsG: 4.9, fatG: 1.0 },
            atwaterCheck: { declaredKcal: 42, calculatedKcal: 42, deviationPct: 0, passed: true },
            blocked: false,
            warnings: [],
          },
        },
      },
      {
        id: "weight-1",
        status: "pending",
        card: {
          type: "weight_log_preview",
          payload: {
            weightKg: 71.5,
            date: "2026-12-27",
            deltaFromLastKg: -0.3,
            latestEmaKg: 71.8,
          },
        },
      },
    ];
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <AppProvider>
          <AssistantActionCards entries={entries} onDismiss={vi.fn()} onMarkApplied={vi.fn()} />
        </AppProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("food-label-card")).toBeInTheDocument();
    expect(screen.getByText("低脂鲜牛奶")).toBeInTheDocument();
    expect(screen.getByTestId("weight-log-card")).toBeInTheDocument();
    expect(screen.getByText("71.5")).toBeInTheDocument();
  });

  it("renders inline weight-log-card from demo Assistant prompt", async () => {
    const user = userEvent.setup();
    renderApp();

    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "助手" }));
    await waitFor(() => expect(screen.getByLabelText("发送")).toBeInTheDocument());

    const input = screen.getByPlaceholderText(/记餐、记体重、改计划/);
    await user.type(input, "今早空腹称了 71.5 公斤");
    await user.click(screen.getByLabelText("发送"));

    await waitFor(() => expect(screen.getByTestId("weight-log-card")).toBeInTheDocument());
    expect(screen.getByText("71.5")).toBeInTheDocument();
  });

  it("shows target logDate on saved_meal edit confirmation card", () => {
    const entries: ActionCardEntry[] = [
      {
        id: "edit-saved-1",
        historyId: "hist-edit-1",
        status: "pending",
        card: {
          type: "meal_edit_preview",
          payload: {
            mode: "saved_meal",
            mealId: "meal-123",
            logDate: "2026-12-28",
            before: { title: "早餐：吐司+苹果", kcal: 538, proteinG: 30 },
            after: { title: "早餐：吐司", kcal: 460, proteinG: 29.6 },
            patchPayload: { title: "早餐：吐司" },
          },
        },
      },
    ];
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <AppProvider>
          <AssistantActionCards entries={entries} onDismiss={vi.fn()} onMarkApplied={vi.fn()} />
        </AppProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByText("确认修改已记餐食")).toBeInTheDocument();
    expect(screen.getByText("2026-12-28")).toBeInTheDocument();
    expect(screen.getByText(/早餐：吐司 · 460 kcal/)).toBeInTheDocument();
  });
});
