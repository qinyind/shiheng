import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "../App";
import * as imageCompress from "../lib/imageCompress";

function renderApp() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  );
}

describe("Meal Meter v2 Web PWA Core Flows", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.location.hash = "";
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders Login without server URL input, enters Demo mode, and toggles 力训日/休息日", async () => {
    const user = userEvent.setup();
    renderApp();

    expect(screen.getByText("食衡")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/服务器|URL/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "演示数据快速预览" }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument();
    });

    // Strict 3-tab bottom nav naming (NEVER "副驾驶")
    expect(screen.getByRole("button", { name: "今日" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "助手" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "趋势" })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("副驾驶");

    // Toggle day type: 力训日 -> 休息日
    const dayToggle = screen.getByRole("button", { name: "切换力训日或休息日" });
    expect(dayToggle).toHaveTextContent("力训日");
    await user.click(dayToggle);
    await waitFor(() => {
      expect(dayToggle).toHaveTextContent("休息日");
    });
  });

  it("supports Assistant oil recalculation, provenance disclosure, and dual-flow Decide mode", async () => {
    const user = userEvent.setup();
    renderApp();
    await user.click(screen.getByRole("button", { name: "演示数据快速预览" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "助手" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "助手" })).toBeInTheDocument());

    // Verify zero double bottom bar (no main nav tabs on assistant view)
    expect(screen.queryByRole("navigation", { name: "主导航" })).not.toBeInTheDocument();

    // Oil toggle recalculates live kcal & fat
    const heavyKcal = Number(screen.getByTestId("draft-total-kcal").textContent?.replace(/,/g, ""));
    await user.click(screen.getByRole("button", { name: "过水" }));
    const rinsedKcal = Number(screen.getByTestId("draft-total-kcal").textContent?.replace(/,/g, ""));
    expect(rinsedKcal).toBeLessThan(heavyKcal);
    expect(screen.getByTestId("oil-note")).toHaveTextContent("已过水去油");

    // Provenance disclosure hidden by default, expands on click
    expect(screen.queryByText(/蒸煮得率 2.35/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /查看生熟折算与成分依据/ }));
    expect(screen.getAllByText(/蒸煮得率 2.35/).length).toBeGreaterThanOrEqual(1);

    // Switch to 此刻吃什么 mode
    await user.click(screen.getByRole("button", { name: "吃什么" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "此刻吃什么" })).toBeInTheDocument());
    expect(screen.getByRole("tab", { name: "冰箱凑一顿" })).toHaveAttribute("aria-selected", "true");
    await user.click(screen.getByRole("tab", { name: "拍菜单" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /白灼基围虾/ })).toBeInTheDocument();
    });
  });

  it("supports Recovery A/B/C radio selection and safety floor disclosure", async () => {
    const user = userEvent.setup();
    renderApp();
    await user.click(screen.getByRole("button", { name: "演示数据快速预览" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());

    // Open QuickLogSheet -> 聚餐恢复
    await user.click(screen.getByRole("button", { name: "记一笔" }));
    await waitFor(() => expect(screen.getByText("聚餐吃超了？去恢复")).toBeInTheDocument());
    await user.click(screen.getByText("聚餐吃超了？去恢复"));

    await waitFor(() => expect(screen.getByRole("heading", { name: "聚餐恢复" })).toBeInTheDocument());
    expect(await screen.findByText(/全周预算仅多出/)).toBeInTheDocument();

    const radios = await screen.findAllByRole("radio");
    expect(radios).toHaveLength(3);
    expect(radios[0]).toHaveAttribute("aria-checked", "true");

    await user.click(radios[1]);
    expect(radios[1]).toHaveAttribute("aria-checked", "true");

    await user.click(screen.getByRole("button", { name: /查看安全底线与折算说明/ }));
    expect(screen.getByText(/单日扣减封顶/)).toBeInTheDocument();
  });

  it("supports Trend memory editing and Profile settings without any 邀请码管理", async () => {
    const user = userEvent.setup();
    renderApp();
    await user.click(screen.getByRole("button", { name: "演示数据快速预览" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());

    // Trend page
    await user.click(screen.getByRole("button", { name: "趋势" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "趋势" })).toBeInTheDocument());
    expect(await screen.findByRole("img", { name: "20日平滑趋势体重曲线" })).toBeInTheDocument();
    expect(screen.getByText("饮食记忆")).toBeInTheDocument();

    // Edit memory
    await user.click(screen.getByRole("button", { name: "编辑" }));
    await user.click(screen.getByRole("button", { name: "保存记忆" }));
    await waitFor(() => expect(screen.getByText(/饮食记忆已更新/)).toBeInTheDocument());

    // Profile page
    await user.click(screen.getByRole("button", { name: "个人主页" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "我的" })).toBeInTheDocument());
    expect(screen.getByText("安全与数据")).toBeInTheDocument();
    expect(screen.getByText("恢复安全底线")).toBeInTheDocument();
    expect(screen.getByText("今日 AI 额度")).toBeInTheDocument();
    expect(screen.getByText("导出与隐私")).toBeInTheDocument();

    // Strictly zero 邀请码 or 副驾驶
    expect(document.body.textContent).not.toContain("邀请码");
    expect(document.body.textContent).not.toContain("副驾驶");

    // Open iOS Shortcuts Webhook modal
    await user.click(screen.getByText("体重自动同步"));
    await waitFor(() => {
      expect(screen.getByText("iOS 快捷指令 3 步配置")).toBeInTheDocument();
      expect(screen.getByText(/\/api\/v1\/webhooks\/weight\//)).toBeInTheDocument();
    });
  });

  it("handles live-mode new-user empty states safely without fake demo fallbacks", async () => {
    window.localStorage.setItem("meal_meter_v2_token", "live_token_new_user");
    window.localStorage.setItem("meal_meter_v2_mode", "live");

    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/v1/today")) {
        return new Response(
          JSON.stringify({
            date: "2026-12-26",
            dayType: "training",
            dayStatus: "complete",
            targets: { kcal: 2100, proteinG: 150, carbsG: 230, fatG: 60 },
            consumed: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
            remaining: { kcal: 2100, proteinG: 150, carbsG: 230, fatG: 60 },
            progress: { kcalPct: 0, proteinPct: 0, carbsPct: 0, fatPct: 0 },
            weekBudget: {
              startDate: "2026-12-20",
              endDate: "2026-12-26",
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
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/trend")) {
        return new Response(
          JSON.stringify({
            days: 20,
            series: [
              { date: "2026-12-25", rawWeightKg: null, emaWeightKg: null },
              { date: "2026-12-26", rawWeightKg: null, emaWeightKg: null },
            ],
            latestWeightKg: null,
            latestEmaKg: null,
            weeklyDeltaKg: null,
            syncedToday: false,
            fluctuation: null,
            calibration: {
              status: "cold_start",
              statusNote: "冷启动第 1/14 天，暂不调整消耗",
              nextAdjustLabel: "冷启动锁定",
              estimatedTdeeKcal: 2350,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/memory")) {
        return new Response(
          JSON.stringify({ summaryText: "", updatedAt: "2026-12-26T00:00:00Z", maxLength: 300 }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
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
      if (url.includes("/api/v1/remediation/preview")) {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        expect(body.excessKcal).toBeUndefined();
        return new Response(
          JSON.stringify({
            triggerDate: "2026-12-26",
            excessKcal: 0,
            weeklyImpactPct: 0,
            safetyFloors: { minKcal: 1650, minProteinG: 140, minFatRegularG: 45, maxDailyDeductionKcal: 300 },
            proteinRescue: null,
            options: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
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
            webhookToken: "",
            webhookConnected: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const user = userEvent.setup();
    renderApp();

    // 1. Live QuickLogSheet hides yesterdayLunch & shows real 0 templates
    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "记一笔" }));
    await waitFor(() => expect(screen.getByText("0 套")).toBeInTheDocument());
    expect(screen.queryByText("复用昨天午饭")).not.toBeInTheDocument();

    // 2. Live RecoveryPage does NOT send hardcoded excessKcal=560 and handles excessKcal=0
    await user.click(screen.getByText("聚餐吃超了？去恢复"));
    await waitFor(() => expect(screen.getByText("今日热量仍在预算内")).toBeInTheDocument());

    // 3. Live AssistantPage starts with clean empty guide (NO fake cafeteria draft)
    await user.click(screen.getAllByRole("button", { name: "返回今日" })[0]);
    await user.click(screen.getByRole("button", { name: "助手" }));
    await waitFor(() => expect(screen.getByText("一句话或几张图搞定全站")).toBeInTheDocument());
    expect(screen.queryByText("确认记入午饭")).not.toBeInTheDocument();

    // 4. Live TrendPage handles null emaWeightKg without crashing & shows real 0 counts
    await user.click(screen.getByRole("button", { name: "返回今日" }));
    await user.click(screen.getByRole("button", { name: "趋势" }));
    await waitFor(() =>
      expect(screen.getByText("记录满 2 天晨起体重后自动生成平滑曲线")).toBeInTheDocument()
    );
    expect(screen.getByText("0 项已存")).toBeInTheDocument();
    expect(screen.getByText("0 套快记")).toBeInTheDocument();
    expect(screen.queryByText("72.4")).not.toBeInTheDocument();

    expect(fetchMock).toHaveBeenCalled();
  });

  it("supports manual editing of packaged food serving specs in ScannedFoodsSheet", async () => {
    const user = userEvent.setup();
    renderApp();

    await user.click(screen.getByRole("button", { name: "演示数据快速预览" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "记一笔" }));
    await waitFor(() => expect(screen.getByText("扫码食物库")).toBeInTheDocument());
    await user.click(screen.getByText("扫码食物库"));

    await waitFor(() => expect(screen.getByText("三元极致 0 脂高钙纯牛奶")).toBeInTheDocument());
    expect(screen.getByText(/1 盒 = 250g/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "编辑山姆会员店·去皮烤鸡腿肉" }));
    await waitFor(() => expect(screen.getByText("编辑包装食品")).toBeInTheDocument());

    await user.selectOptions(screen.getByLabelText("计数单位"), "袋");
    const sizeInput = screen.getByLabelText("每份克重");
    await user.clear(sizeInput);
    await user.type(sizeInput, "150");

    expect(screen.getByText(/1 袋（150g）≈ 243 kcal/)).toBeInTheDocument();

    await user.click(screen.getByTestId("scanned-food-save-btn"));
    await waitFor(() => expect(screen.getByText(/1 袋 = 150g ≈ 243 kcal/)).toBeInTheDocument());

    const chickenCard = screen.getByText("山姆会员店·去皮烤鸡腿肉").closest(".rounded-\\[22px\\]");
    expect(chickenCard).toBeTruthy();
    const logBtn = chickenCard!.querySelector("button");
    expect(logBtn).toBeTruthy();
    await user.click(logBtn!);
    await waitFor(() => expect(screen.getByRole("button", { name: "2袋" })).toBeInTheDocument());
  });

  it("supports Profile live preview with mild recomposition deficit, Trend calibration apply, and AI calibration card nudge", async () => {
    const user = userEvent.setup();
    renderApp();

    await user.click(screen.getByRole("button", { name: "演示数据快速预览" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());

    // 1. Trend page one-tap calibration apply
    await user.click(screen.getByRole("button", { name: "趋势" }));
    await waitFor(() => expect(screen.getByTestId("trend-apply-calibration")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "采纳新基准" }));
    await waitFor(() => expect(screen.queryByTestId("trend-apply-calibration")).not.toBeInTheDocument());

    // 2. Profile page edit drawer: mild recomposition -10% + live target preview
    await user.click(screen.getByRole("button", { name: "个人主页" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "我的" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "编辑" }));
    await waitFor(() => expect(screen.getByTestId("profile-live-target-preview")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: /温和重组 -10%/ }));
    const previewEl = screen.getByTestId("profile-live-target-preview");
    expect(previewEl).toHaveTextContent("2124 kcal"); // 2360 * 0.9 = 2124

    // 3. Hand off to AI calibration card, nudge -50, and confirm
    await user.click(screen.getByRole("button", { name: "让 AI 帮我重新定标" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "助手" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(screen.getByTestId("energy-calibration-card")).toBeInTheDocument());

    const beforeKcalText = screen.getByTestId("calibration-after-kcal").textContent;
    await user.click(screen.getByRole("button", { name: "基准减50" }));
    const afterKcalText = screen.getByTestId("calibration-after-kcal").textContent;
    expect(afterKcalText).not.toBe(beforeKcalText);

    await user.click(screen.getByRole("button", { name: "确认启用新基准" }));
    await waitFor(() => expect(screen.getByText("已启用新能量基准")).toBeInTheDocument());
  });

  it("supports time-aware multi-slot yesterday repeat, slot switching, and empty-state hiding in QuickLogSheet", async () => {
    window.localStorage.setItem("meal_meter_v2_token", "live_token_multi_slot");
    window.localStorage.setItem("meal_meter_v2_mode", "live");

    // Simulate 18:30 (dinner time)
    vi.spyOn(Date.prototype, "getHours").mockReturnValue(18);

    const repeatBodies: Array<{ date?: string; mealSlot?: string }> = [];
    let currentYesterdayMeals = [
      {
        id: "ym-breakfast",
        mealSlot: "breakfast",
        title: "燕麦鸡蛋杯",
        kcal: 410,
        proteinG: 26,
        photoUrl: null,
      },
      {
        id: "ym-dinner",
        mealSlot: "dinner",
        title: "香煎鸡胸糙米碗",
        kcal: 548,
        proteinG: 48,
        photoUrl: null,
      },
    ];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/v1/today")) {
        return new Response(
          JSON.stringify({
            date: "2026-12-26",
            dayType: "training",
            dayStatus: "complete",
            targets: { kcal: 2100, proteinG: 150, carbsG: 230, fatG: 60 },
            consumed: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
            remaining: { kcal: 2100, proteinG: 150, carbsG: 230, fatG: 60 },
            progress: { kcalPct: 0, proteinPct: 0, carbsPct: 0, fatPct: 0 },
            weekBudget: {
              startDate: "2026-12-20",
              endDate: "2026-12-26",
              targetKcal: 14700,
              consumedKcal: 0,
              remainingKcal: 14700,
              excessKcal: 0,
              weeklyImpactPct: 0,
              daysLogged: 0,
              avgDailyKcal: 0,
            },
            meals: [],
            yesterdayMeals: currentYesterdayMeals,
            yesterdayLunch: currentYesterdayMeals[currentYesterdayMeals.length - 1] ?? null,
            suggestion: null,
            activeRemediation: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/meals/repeat-yesterday")) {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        repeatBodies.push(body);
        const matched =
          currentYesterdayMeals.find((m) => m.mealSlot === body.mealSlot) ??
          currentYesterdayMeals[0];
        currentYesterdayMeals = [];
        return new Response(
          JSON.stringify({
            copiedCount: 1,
            meals: [
              {
                id: "copied-meal-1",
                logDate: body.date ?? "2026-12-26",
                mealSlot: body.mealSlot,
                title: matched.title,
                loggedAt: "18:30",
                oilTier: "light",
                rinsed: false,
                kcal: matched.kcal,
                proteinG: matched.proteinG,
                carbsG: 45,
                fatG: 12,
                items: [],
              },
            ],
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/templates")) {
        return new Response(JSON.stringify({ templates: [] }), {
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
    renderApp();

    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "记一笔" }));

    // Defaults to dinner at 18:30 and renders dynamic Chinese slot label
    await waitFor(() => expect(screen.getByText("复用昨天晚饭")).toBeInTheDocument());
    expect(screen.getByText(/香煎鸡胸糙米碗 · 548 kcal/)).toBeInTheDocument();

    // Only slots logged yesterday (早饭, 晚饭) are shown as switcher pills
    expect(screen.getByRole("button", { name: "早饭" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "晚饭" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: "午饭" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "加餐" })).not.toBeInTheDocument();

    // Switch to 早饭 pill -> updates heading and preview
    await user.click(screen.getByRole("button", { name: "早饭" }));
    expect(screen.getByText("复用昨天早饭")).toBeInTheDocument();
    expect(screen.getByText(/燕麦鸡蛋杯 · 410 kcal/)).toBeInTheDocument();

    // Tap 复用 -> sends mealSlot: "breakfast" and selected date
    await user.click(screen.getByRole("button", { name: "复用" }));
    await waitFor(() => expect(repeatBodies).toHaveLength(1));
    expect(repeatBodies[0].mealSlot).toBe("breakfast");
    expect(repeatBodies[0].date).toBeTruthy();

    // When yesterdayMeals is empty, repeat card is hidden cleanly
    await user.click(screen.getByRole("button", { name: "记一笔" }));
    await waitFor(() => expect(screen.getByText("从常吃模板选")).toBeInTheDocument());
    expect(screen.queryByText(/^复用昨天(早饭|午饭|晚饭|加餐)$/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "复用" })).not.toBeInTheDocument();
  });

  it("falls back to the most recent yesterday meal when current time slot is absent and hides switcher for single slot", async () => {
    window.localStorage.setItem("meal_meter_v2_token", "live_token_fallback");
    window.localStorage.setItem("meal_meter_v2_mode", "live");

    // Simulate 12:30 (lunch time), while yesterday only had dinner
    vi.spyOn(Date.prototype, "getHours").mockReturnValue(12);

    const repeatBodies: Array<{ date?: string; mealSlot?: string }> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/v1/today")) {
        return new Response(
          JSON.stringify({
            date: "2026-12-26",
            dayType: "rest",
            dayStatus: "complete",
            targets: { kcal: 2000, proteinG: 145, carbsG: 200, fatG: 60 },
            consumed: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
            remaining: { kcal: 2000, proteinG: 145, carbsG: 200, fatG: 60 },
            progress: { kcalPct: 0, proteinPct: 0, carbsPct: 0, fatPct: 0 },
            weekBudget: {
              startDate: "2026-12-20",
              endDate: "2026-12-26",
              targetKcal: 14000,
              consumedKcal: 0,
              remainingKcal: 14000,
              excessKcal: 0,
              weeklyImpactPct: 0,
              daysLogged: 0,
              avgDailyKcal: 0,
            },
            meals: [],
            yesterdayMeals: [
              {
                id: "ym-dinner-only",
                mealSlot: "dinner",
                title: "清蒸鲈鱼配杂粮饭",
                kcal: 520,
                proteinG: 44,
                photoUrl: null,
              },
            ],
            yesterdayLunch: {
              id: "ym-dinner-only",
              mealSlot: "dinner",
              title: "清蒸鲈鱼配杂粮饭",
              kcal: 520,
              proteinG: 44,
              photoUrl: null,
            },
            suggestion: null,
            activeRemediation: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/meals/repeat-yesterday")) {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        repeatBodies.push(body);
        return new Response(
          JSON.stringify({
            copiedCount: 1,
            meals: [
              {
                id: "copied-dinner-1",
                logDate: body.date ?? "2026-12-26",
                mealSlot: "dinner",
                title: "清蒸鲈鱼配杂粮饭",
                loggedAt: "12:30",
                oilTier: "light",
                rinsed: false,
                kcal: 520,
                proteinG: 44,
                carbsG: 48,
                fatG: 12,
                items: [],
              },
            ],
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/templates")) {
        return new Response(JSON.stringify({ templates: [] }), {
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
    renderApp();

    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "记一笔" }));

    await waitFor(() => expect(screen.getByText("复用昨天晚饭")).toBeInTheDocument());
    expect(screen.getByText(/清蒸鲈鱼配杂粮饭 · 520 kcal/)).toBeInTheDocument();
    // Single slot -> no switcher group
    expect(screen.queryByRole("group", { name: "选择昨天餐次" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "复用" }));
    await waitFor(() => expect(repeatBodies).toHaveLength(1));
    expect(repeatBodies[0].mealSlot).toBe("dinner");
  });

  it("supports multi-slot yesterday repeat in demo mode with fallback when current slot is absent", async () => {
    // Simulate 08:30 (breakfast time)
    vi.spyOn(Date.prototype, "getHours").mockReturnValue(8);

    const user = userEvent.setup();
    renderApp();

    await user.click(screen.getByRole("button", { name: "演示数据快速预览" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "记一笔" }));
    await waitFor(() => expect(screen.getByText("复用昨天早饭")).toBeInTheDocument());
    expect(screen.getByText(/水煮蛋燕麦牛奶 · 420 kcal/)).toBeInTheDocument();

    // Switch to 晚饭 in demo mode and repeat it
    await user.click(screen.getByRole("button", { name: "晚饭" }));
    expect(screen.getByText("复用昨天晚饭")).toBeInTheDocument();
    expect(screen.getByText(/香煎鸡胸糙米碗 · 548 kcal/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "复用" }));
    await waitFor(() => expect(screen.getByText("已复用「香煎鸡胸糙米碗」")).toBeInTheDocument());
  });

  it("triggers shared AppShell photo input synchronously from QuickLogSheet and ScannedFoodsSheet without duplicate popover", async () => {
    const compressSpy = vi
      .spyOn(imageCompress, "compressImageFile")
      .mockImplementation(async (file, mode = "dish") => ({
        file,
        mode,
        originalBytes: file.size,
        compressedBytes: file.size,
        width: 800,
        height: 600,
        previewUrl: "blob:mock-preview",
        thumbnailDataUrl: "data:image/jpeg;base64,mockthumb",
      }));

    const user = userEvent.setup();
    renderApp();

    await user.click(screen.getByRole("button", { name: "演示数据快速预览" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());

    // Only one shared file input exists in AppShell
    expect(document.querySelectorAll('input[type="file"]')).toHaveLength(1);
    const sharedInput = screen.getByTestId("shared-photo-file-input") as HTMLInputElement;
    const clickSpy = vi.spyOn(sharedInput, "click");

    // 1. QuickLogSheet primary camera tile -> dish photo flow
    await user.click(screen.getByRole("button", { name: "记一笔" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /拍照识餐/ })).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: /拍照识餐/ }));
    expect(clickSpy).toHaveBeenCalledTimes(1);
    // Inline chooser is gone, and sheet remains open when OS picker is canceled (no file chosen yet)
    expect(screen.queryByText("自动估克重与油量")).not.toBeInTheDocument();
    expect(window.location.hash).toBe("");
    expect(screen.queryByRole("heading", { name: "助手" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /拍照识餐/ })).toBeInTheDocument();

    const dishFile = new File(["dish-bytes"], "lunch.jpg", { type: "image/jpeg" });
    fireEvent.change(sharedInput, { target: { files: [dishFile] } });

    await waitFor(() => expect(screen.getByRole("heading", { name: "助手" })).toBeInTheDocument());
    await waitFor(() =>
      expect(screen.getByText("识别这张餐食照片的克重与热量")).toBeInTheDocument()
    );
    expect(compressSpy).toHaveBeenCalledWith(dishFile, "dish");
    expect(screen.queryByTestId("assistant-photo-mode-popover")).not.toBeInTheDocument();
    // Still only one shared file input even after AssistantPage mounts
    expect(document.querySelectorAll('input[type="file"]')).toHaveLength(1);

    // 2. QuickLogSheet borderless nutrition label row -> label_ocr flow
    await user.click(screen.getByRole("button", { name: "返回今日" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "记一笔" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /拍包装营养表/ })).toBeInTheDocument()
    );

    await user.click(screen.getByRole("button", { name: /拍包装营养表/ }));
    expect(clickSpy).toHaveBeenCalledTimes(2);
    expect(window.location.hash).toBe("");
    expect(screen.getByRole("button", { name: /拍包装营养表/ })).toBeInTheDocument();

    const labelFile = new File(["label-bytes"], "label.jpg", { type: "image/jpeg" });
    fireEvent.change(sharedInput, { target: { files: [labelFile] } });

    await waitFor(() => expect(screen.getByRole("heading", { name: "助手" })).toBeInTheDocument());
    await waitFor(() =>
      expect(screen.getAllByText(/低温慢煮黑椒鸡胸肉/).length).toBeGreaterThanOrEqual(1)
    );
    expect(compressSpy).toHaveBeenCalledWith(labelFile, "label_ocr");
    expect(screen.queryByTestId("assistant-photo-mode-popover")).not.toBeInTheDocument();

    // 3. ScannedFoodsSheet header camera button -> label_ocr flow (re-selecting same file)
    await user.click(screen.getByRole("button", { name: "返回今日" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "记一笔" }));
    await waitFor(() => expect(screen.getByText("扫码食物库")).toBeInTheDocument());
    await user.click(screen.getByText("扫码食物库"));
    await waitFor(() => expect(screen.getByRole("button", { name: "拍营养表" })).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "拍营养表" }));
    expect(clickSpy).toHaveBeenCalledTimes(3);
    // ScannedFoodsSheet stays open until a file is chosen
    expect(screen.getByRole("button", { name: "拍营养表" })).toBeInTheDocument();

    fireEvent.change(sharedInput, { target: { files: [labelFile] } });

    await waitFor(() => expect(screen.getByRole("heading", { name: "助手" })).toBeInTheDocument());
    await waitFor(() => expect(compressSpy).toHaveBeenCalledTimes(3));
    expect(compressSpy).toHaveBeenLastCalledWith(labelFile, "label_ocr");
    expect(screen.queryByTestId("assistant-photo-mode-popover")).not.toBeInTheDocument();
  });
});
