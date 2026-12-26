/// <reference types="jest" />
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import TodayScreen from "../app/(tabs)/index";
import { useMealStore } from "../store/mealStore";
import { DEFAULT_PROFILE, freezeDayTarget, targetsFor } from "@diet/domain";

jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(() => Promise.resolve(null)),
    setItem: jest.fn(() => Promise.resolve()),
    removeItem: jest.fn(() => Promise.resolve()),
  },
}));
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
  deleteItemAsync: jest.fn(() => Promise.resolve()),
}));

const mockPush = jest.fn();
jest.mock("expo-router", () => {
  const { useEffect } = require("react") as typeof import("react");
  return {
    useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn() }),
    useFocusEffect: (effect: () => void | (() => void)) => {
      useEffect(() => {
        const cleanup = effect();
        return typeof cleanup === "function" ? cleanup : undefined;
      }, [effect]);
    },
  };
});

jest.mock("../api/serverClient", () => {
  const actual = jest.requireActual("../api/serverClient") as typeof import("../api/serverClient");
  return {
    ...actual,
    aiStatus: jest.fn(() => Promise.resolve({ configured: true, remaining: 7, dailyLimit: 8 })),
  };
});

const SAFE_AREA_METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};
function renderTodayScreen() {
  return render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <TodayScreen />
    </SafeAreaProvider>,
  );
}

const initialMealState = useMealStore.getState();
function resetStore() {
  useMealStore.getState().clearLogFeedback();
  useMealStore.setState(initialMealState, true);
}

const RICE = { id: "rice", name: "熟米饭", category: "主食", per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } };

describe("F0-06 今日页日期上下文与破坏性操作保护", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-16T10:00:00"));
    resetStore();
    mockPush.mockClear();
  });

  afterEach(async () => {
    await act(async () => {
      useMealStore.getState().clearLogFeedback();
      useMealStore.getState().clearUndo();
    });
    jest.useRealTimers();
  });

  const today = "2026-08-16";

  test("历史日期显示横幅，点「回到今天」后横幅消失", async () => {
    useMealStore.setState({ hydrated: true, selectedDate: "2026-08-10", baselineToday: today });
    await renderTodayScreen();

    expect(screen.getByText(/正在查看 8月10日 的历史/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("回到今天"));
    expect(screen.queryByText(/正在查看/)).toBeNull();
  });

  test("清空当天：取消保留，确认后清空", async () => {
    useMealStore.setState({ hydrated: true, selectedDate: today, baselineToday: today });
    await renderTodayScreen();
    await act(async () => {
      useMealStore.getState().addFood(RICE, 100, "lunch");
    });
    expect(screen.getByText("熟米饭")).toBeTruthy();

    // 点「清空当天」→ 确认弹窗出现（正文带条数）→ 取消保留
    await fireEvent.press(screen.getByText("清空当天"));
    expect(screen.getByText(/将删除这一天的 1 条记录/)).toBeTruthy();
    await fireEvent.press(screen.getByText("取消"));
    expect(screen.getByText("熟米饭")).toBeTruthy();

    // 再次点清空 → 确认「清空」(exact) → 条目消失
    await fireEvent.press(screen.getByText("清空当天"));
    await fireEvent.press(screen.getByText("清空", { exact: true }));
    expect(screen.queryByText("熟米饭")).toBeNull();
  });

  test("删除条目后出现撤销条，撤销后条目恢复", async () => {
    useMealStore.setState({ hydrated: true, selectedDate: today, baselineToday: today });
    await renderTodayScreen();
    await act(async () => {
      useMealStore.getState().addFood(RICE, 100, "lunch");
    });
    expect(screen.getByText("熟米饭")).toBeTruthy();

    await fireEvent.press(screen.getByLabelText("删除熟米饭"));
    expect(screen.getByText(/已删除 熟米饭/)).toBeTruthy();

    await fireEvent.press(screen.getByLabelText("撤销删除"));
    expect(screen.getByText("熟米饭")).toBeTruthy();
    expect(screen.queryByLabelText("撤销删除")).toBeNull();
  });
});

describe("F0-07 方案切换后不可见条目可见可删", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-16T10:00:00"));
    resetStore();
    mockPush.mockClear();
  });

  afterEach(async () => {
    await act(async () => {
      useMealStore.getState().clearLogFeedback();
      useMealStore.getState().clearUndo();
    });
    jest.useRealTimers();
  });

  const today = "2026-08-16";

  test("afterDinner 方案下今日含 pre 条目 → 显示「未匹配餐次的记录」并可删除", async () => {
    // afterDinner 方案没有 pre 餐次（meals: breakfast/lunch/dinner/post/snack），旧 pre 条目成为孤儿。
    useMealStore.setState({
      hydrated: true,
      selectedDate: today,
      baselineToday: today,
      profile: { ...DEFAULT_PROFILE, timing: "afterDinner" },
      entries: [
        { id: "e-pre", dateKey: today, mealID: "pre", foodName: "香蕉", grams: 100, per100: { carbs: 22, protein: 1.1, fat: 0.3, kcal: 89 } },
      ],
    });
    await renderTodayScreen();

    expect(screen.getByText("未匹配餐次的记录")).toBeTruthy();
    expect(screen.getByText("香蕉")).toBeTruthy();

    await fireEvent.press(screen.getByLabelText("删除香蕉"));
    expect(screen.queryByText("香蕉")).toBeNull();
  });

  test("当前方案含所有条目 mealID 时无「未匹配餐次的记录」", async () => {
    useMealStore.setState({
      hydrated: true,
      selectedDate: today,
      baselineToday: today,
      profile: { ...DEFAULT_PROFILE, timing: "beforeDinner" },
      entries: [
        { id: "e-pre", dateKey: today, mealID: "pre", foodName: "香蕉", grams: 100, per100: { carbs: 22, protein: 1.1, fat: 0.3, kcal: 89 } },
      ],
    });
    await renderTodayScreen();
    expect(screen.queryByText("未匹配餐次的记录")).toBeNull();
  });
});

describe("F1-01 今日页示例标记", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-16T10:00:00"));
    resetStore();
    mockPush.mockClear();
  });

  afterEach(async () => {
    await act(async () => {
      useMealStore.getState().clearLogFeedback();
      useMealStore.getState().clearUndo();
    });
    jest.useRealTimers();
  });

  test("未完成设置时显示示例横幅与方案前缀", async () => {
    useMealStore.setState({ hydrated: true, setupCompleted: false, selectedDate: "2026-08-16", baselineToday: "2026-08-16" });
    await renderTodayScreen();
    expect(screen.getByLabelText("示例方案 · 点此用真实资料计算目标")).toBeTruthy();
    expect(screen.getByText("示例方案 · 5 减脂 · 晚饭前训练")).toBeTruthy();
    expect(screen.getByText("示例 · 力训日 · 减脂配额")).toBeTruthy();
  });

  test("完成后示例标记消失", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      selectedDate: "2026-08-16",
      baselineToday: "2026-08-16",
      dayTypes: { "2026-08-16": "training" },
    });
    await renderTodayScreen();
    expect(screen.queryByLabelText("示例方案 · 点此用真实资料计算目标")).toBeNull();
    expect(screen.getByText("力训日 · 减脂配额")).toBeTruthy();
  });
});

describe("F2-01 每日训练情境确认", () => {
  const today = "2026-08-16";

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-16T10:00:00"));
    resetStore();
    mockPush.mockClear();
  });

  afterEach(async () => {
    await act(async () => {
      useMealStore.getState().clearLogFeedback();
      useMealStore.getState().clearUndo();
    });
    jest.useRealTimers();
  });

  test("已完成+pending 出询问；选休息日后配额变休息、频率不变", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      trainingDaysPerWeek: 4,
      selectedDate: today,
      baselineToday: today,
      dayTypes: {},
    });
    await renderTodayScreen();
    expect(screen.getByText("今天训练还是休息？")).toBeTruthy();
    expect(screen.getByText("按本周计划，今天是力训日")).toBeTruthy();
    expect(screen.getByText("待确认今天是力训还是休息")).toBeTruthy();
    expect(screen.getByText("待确认 · 减脂配额")).toBeTruthy();

    await fireEvent.press(screen.getByLabelText("确认今天为休息日"));
    expect(screen.queryByText("今天训练还是休息？")).toBeNull();
    expect(screen.getByText("休息日 · 减脂配额")).toBeTruthy();
    expect(useMealStore.getState().dayTypes[today]).toBe("rest");
    expect(useMealStore.getState().trainingDaysPerWeek).toBe(4);
  });

  test("稍后再说关闭询问，横幅仍待确认", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      trainingDaysPerWeek: 4,
      selectedDate: today,
      baselineToday: today,
      dayTypes: {},
    });
    await renderTodayScreen();
    await fireEvent.press(screen.getByLabelText("稍后再说"));
    expect(screen.queryByText("今天训练还是休息？")).toBeNull();
    expect(screen.getByText("待确认今天是力训还是休息")).toBeTruthy();
    expect(useMealStore.getState().dayTypes[today]).toBeUndefined();
  });
});

describe("F2-02 日终总结", () => {
  const today = "2026-08-16";

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-16T10:00:00"));
    resetStore();
    mockPush.mockClear();
  });

  afterEach(async () => {
    await act(async () => {
      useMealStore.getState().clearLogFeedback();
      useMealStore.getState().clearUndo();
    });
    jest.useRealTimers();
  });

  test("无快照不显示今日总结", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      selectedDate: today,
      baselineToday: today,
      dayTypes: { [today]: "training" },
    });
    await renderTodayScreen();
    expect(screen.queryByLabelText("今日总结")).toBeNull();
  });

  test("有快照且摄入偏低显示热量偏低", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      selectedDate: today,
      baselineToday: today,
      dayTypes: { [today]: "training" },
      dayTargets: { [today]: freezeDayTarget(DEFAULT_PROFILE, "training") },
      entries: [{ id: "e1", dateKey: today, mealID: "lunch", foodName: "熟米饭", grams: 100, per100: RICE.per100 }],
    });
    await renderTodayScreen();
    expect(screen.getByText("今日总结")).toBeTruthy();
    expect(screen.getByText("热量偏低")).toBeTruthy();
    expect(screen.getByText("补记早饭")).toBeTruthy();
    expect(screen.getByText("明天的一件事")).toBeTruthy();
  });
});

describe("F1-02 复制餐次", () => {
  const today = "2026-08-16";
  const yesterday = "2026-08-15";

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-16T10:00:00"));
    resetStore();
    mockPush.mockClear();
    useMealStore.setState({ dayTypes: { [today]: "training" } });
  });

  afterEach(async () => {
    await act(async () => {
      useMealStore.getState().clearLogFeedback();
      useMealStore.getState().clearUndo();
    });
    jest.useRealTimers();
  });

  test("有昨天午饭时复制进今日，昨天不动", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      selectedDate: today,
      baselineToday: today,
      entries: [
        { id: "e-y", dateKey: yesterday, mealID: "lunch", foodName: "熟米饭", grams: 100, per100: RICE.per100 },
      ],
    });
    await renderTodayScreen();
    expect(screen.getByLabelText("复制到午饭")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("复制到午饭"));
    expect(screen.getByText("复制到午饭")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("复制1项到午饭"));
    const state = useMealStore.getState();
    const todayLunch = state.entries.filter((entry) => entry.dateKey === today && entry.mealID === "lunch");
    expect(todayLunch).toHaveLength(1);
    expect(todayLunch[0].foodName).toBe("熟米饭");
    expect(todayLunch[0].id).not.toBe("e-y");
    expect(state.entries.find((entry) => entry.id === "e-y")?.grams).toBe(100);
    expect(screen.getAllByText("熟米饭").length).toBeGreaterThan(0);
  });

  test("无历史不显示复制", async () => {
    useMealStore.setState({ hydrated: true, setupCompleted: true, selectedDate: today, baselineToday: today });
    await renderTodayScreen();
    expect(screen.queryByLabelText("复制到午饭")).toBeNull();
  });

  test("今日已有条目则 append", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      selectedDate: today,
      baselineToday: today,
      entries: [
        { id: "e-y", dateKey: yesterday, mealID: "lunch", foodName: "熟米饭", grams: 100, per100: RICE.per100 },
        { id: "e-t", dateKey: today, mealID: "lunch", foodName: "香蕉（可食部）", grams: 80, per100: { carbs: 22, protein: 1.1, fat: 0.3, kcal: 89 } },
      ],
    });
    await renderTodayScreen();
    await fireEvent.press(screen.getByLabelText("复制到午饭"));
    await fireEvent.press(screen.getByLabelText("复制1项到午饭"));
    expect(screen.getByText("香蕉（可食部）")).toBeTruthy();
    expect(screen.getByText("熟米饭")).toBeTruthy();
  });
});

describe("F1-04 整餐模板", () => {
  const today = "2026-08-16";

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-16T10:00:00"));
    resetStore();
    mockPush.mockClear();
    useMealStore.setState({ dayTypes: { [today]: "training" } });
  });

  afterEach(async () => {
    await act(async () => {
      useMealStore.getState().clearLogFeedback();
      useMealStore.getState().clearUndo();
    });
    jest.useRealTimers();
  });

  test("有条目才出模板按钮", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      selectedDate: today,
      baselineToday: today,
      entries: [{ id: "e1", dateKey: today, mealID: "lunch", foodName: "熟米饭", grams: 100, per100: RICE.per100 }],
    });
    await renderTodayScreen();
    expect(screen.getByLabelText("打开午饭模板")).toBeTruthy();
  });

  test("无条目但已有模板也出按钮", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      selectedDate: today,
      baselineToday: today,
      templates: [{ id: "t1", name: "训练午饭", dayType: "training", items: [{ foodName: "熟米饭", grams: 100, per100: RICE.per100 }] }],
    });
    await renderTodayScreen();
    expect(screen.getByLabelText("打开午饭模板")).toBeTruthy();
  });

  test("空且无模板不出按钮", async () => {
    useMealStore.setState({ hydrated: true, setupCompleted: true, selectedDate: today, baselineToday: today });
    await renderTodayScreen();
    expect(screen.queryByLabelText("打开午饭模板")).toBeNull();
  });

  test("UnmatchedEntries 无模板按钮", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      selectedDate: today,
      baselineToday: today,
      profile: { ...DEFAULT_PROFILE, timing: "afterDinner" },
      entries: [
        { id: "e-pre", dateKey: today, mealID: "pre", foodName: "香蕉", grams: 100, per100: { carbs: 22, protein: 1.1, fat: 0.3, kcal: 89 } },
      ],
    });
    await renderTodayScreen();
    expect(screen.getByText("未匹配餐次的记录")).toBeTruthy();
    expect(screen.queryByLabelText("打开未匹配餐次的记录模板")).toBeNull();
    expect(screen.queryByText("模板")).toBeNull();
  });
});

describe("F1-05 今日页编辑条目", () => {
  const today = "2026-08-16";

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-16T10:00:00"));
    resetStore();
    mockPush.mockClear();
    useMealStore.setState({ dayTypes: { [today]: "training" } });
  });

  afterEach(async () => {
    await act(async () => {
      useMealStore.getState().clearLogFeedback();
      useMealStore.getState().clearUndo();
    });
    jest.useRealTimers();
  });

  test("点条目改克数，取消不写", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      selectedDate: today,
      baselineToday: today,
      persistState: "saved",
      entries: [{ id: "e1", dateKey: today, mealID: "lunch", foodName: "熟米饭", grams: 100, per100: RICE.per100 }],
    });
    await renderTodayScreen();
    await fireEvent.press(screen.getByLabelText("编辑熟米饭"));
    expect(screen.getByText("编辑条目")).toBeTruthy();
    await fireEvent.press(screen.getByText("取消"));
    expect(useMealStore.getState().entries[0].grams).toBe(100);
    await fireEvent.press(screen.getByLabelText("编辑熟米饭"));
    await fireEvent.changeText(screen.getByLabelText("克数"), "150");
    await fireEvent.press(screen.getByLabelText("保存熟米饭"));
    expect(useMealStore.getState().entries[0].id).toBe("e1");
    expect(useMealStore.getState().entries[0].grams).toBe(150);
  });

  test("UnmatchedEntries 能改餐次", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      selectedDate: today,
      baselineToday: today,
      profile: { ...DEFAULT_PROFILE, timing: "afterDinner" },
      entries: [
        { id: "e-pre", dateKey: today, mealID: "pre", foodName: "香蕉", grams: 100, per100: { carbs: 22, protein: 1.1, fat: 0.3, kcal: 89 } },
      ],
    });
    await renderTodayScreen();
    await fireEvent.press(screen.getByLabelText("编辑香蕉"));
    await fireEvent.press(screen.getByLabelText("午饭"));
    await fireEvent.press(screen.getByLabelText("保存香蕉"));
    expect(useMealStore.getState().entries[0].mealID).toBe("lunch");
  });
});

describe("F1-06 首页 AI 可用性", () => {
  const today = "2026-08-16";

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-16T10:00:00"));
    resetStore();
    mockPush.mockClear();
    useMealStore.setState({ dayTypes: { [today]: "training" } });
  });

  afterEach(async () => {
    await act(async () => {
      useMealStore.getState().clearLogFeedback();
      useMealStore.getState().clearUndo();
    });
    jest.useRealTimers();
  });

  test("未配对点 CTA 去配对屏，不进识餐", async () => {
    useMealStore.setState({ hydrated: true, setupCompleted: true, selectedDate: today, baselineToday: today, serverURL: "" });
    await renderTodayScreen();
    await fireEvent.press(screen.getByLabelText("去配对后使用 AI"));
    expect(mockPush).toHaveBeenCalledWith("/server-setup");
    expect(mockPush).not.toHaveBeenCalledWith("/ai-analyze");
  });

  test("已配对显示剩余次数", async () => {
    const { aiStatus } = require("../api/serverClient") as { aiStatus: jest.Mock };
    aiStatus.mockResolvedValue({ configured: true, remaining: 7, dailyLimit: 8 });
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      selectedDate: today,
      baselineToday: today,
      serverURL: "https://server.test",
    });
    await renderTodayScreen();
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByLabelText("AI 识餐，今日剩余 7 次，上限 8 次")).toBeTruthy();
    expect(screen.getByText("AI 识餐 ✦ · 剩 7/8 次")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("AI 识餐，今日剩余 7 次，上限 8 次"));
    expect(mockPush).toHaveBeenCalledWith("/ai-analyze");
  });
});

describe("F2-05 记录后的轻量反馈", () => {
  const today = "2026-08-16";

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-16T10:00:00"));
    resetStore();
    mockPush.mockClear();
  });

  afterEach(async () => {
    await act(async () => {
      useMealStore.getState().clearLogFeedback();
    });
    jest.useRealTimers();
  });

  test("加餐后出现已记下", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      selectedDate: today,
      baselineToday: today,
      dayTypes: { [today]: "training" },
    });
    await renderTodayScreen();
    await act(async () => {
      useMealStore.getState().addFood(RICE, 100, "lunch");
    });
    expect(screen.getByText("已记下")).toBeTruthy();
  });

  test("保存失败时不显示成功句", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      selectedDate: today,
      baselineToday: today,
      persistState: "saved",
      lastFeedback: { kind: "logged", atMs: 1 },
    });
    await renderTodayScreen();
    expect(screen.getByText("已记下")).toBeTruthy();
    await act(async () => {
      useMealStore.setState({ persistState: "error", persistMessage: "disk full" });
    });
    expect(screen.queryByText("已记下")).toBeNull();
    expect(screen.getByText("保存失败，点按重试")).toBeTruthy();
    expect(screen.getByText("disk full")).toBeTruthy();
  });

  test("撤销条优先于成功句", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      selectedDate: today,
      baselineToday: today,
      lastFeedback: { kind: "logged", atMs: 1 },
      lastRemoved: {
        entry: {
          id: "e1",
          dateKey: today,
          mealID: "lunch",
          foodName: "熟米饭",
          grams: 100,
          per100: RICE.per100,
        },
      },
    });
    await renderTodayScreen();
    expect(screen.queryByText("已记下")).toBeNull();
    expect(screen.getByText(/已删除 熟米饭/)).toBeTruthy();
  });
});

describe("F3-01 每周称重询问", () => {
  const today = "2026-08-16";

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-16T10:00:00"));
    resetStore();
    mockPush.mockClear();
  });

  afterEach(async () => {
    await act(async () => {
      useMealStore.getState().clearLogFeedback();
      useMealStore.getState().clearUndo();
    });
    jest.useRealTimers();
  });

  function completedToday() {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      selectedDate: today,
      baselineToday: today,
      dayTypes: { [today]: "training" },
    });
  }

  test("本周无称出记一下体重", async () => {
    completedToday();
    await renderTodayScreen();
    expect(screen.getByText("记一下体重")).toBeTruthy();
    expect(screen.getByText("本周还没称体重")).toBeTruthy();
    expect(screen.getByLabelText("在午饭添加食物")).toBeTruthy();
  });

  test("稍后再说后询问消失", async () => {
    completedToday();
    await renderTodayScreen();
    await fireEvent.press(screen.getByLabelText("稍后再说记体重"));
    expect(screen.queryByText("记一下体重")).toBeNull();
  });

  test("记下体重后询问消失且写入 logs", async () => {
    completedToday();
    await renderTodayScreen();
    await fireEvent.changeText(screen.getByLabelText("本次体重"), "74.2");
    await fireEvent.press(screen.getByLabelText("记下体重"));
    expect(screen.queryByText("记一下体重")).toBeNull();
    expect(useMealStore.getState().weightLogs).toEqual([{ dateKey: today, kg: 74.2, source: "manual" }]);
    expect(useMealStore.getState().profile.weight).toBe(74.2);
  });

  test("未完成设置或在看历史日不出询问", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: false,
      selectedDate: today,
      baselineToday: today,
      dayTypes: { [today]: "training" },
    });
    await renderTodayScreen();
    expect(screen.queryByText("记一下体重")).toBeNull();

    await act(async () => {
      useMealStore.setState({
        setupCompleted: true,
        selectedDate: "2026-08-10",
        baselineToday: today,
        dayTypes: { [today]: "training" },
      });
    });
    expect(screen.queryByText("记一下体重")).toBeNull();
  });
});

describe("Round 2 今日页升级与历史冻结", () => {
  const today = "2026-08-16";

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-16T10:00:00"));
    resetStore();
    mockPush.mockClear();
  });

  afterEach(async () => {
    await act(async () => {
      useMealStore.getState().clearLogFeedback();
      useMealStore.getState().clearUndo();
    });
    jest.useRealTimers();
  });

  test("无条目时隐藏清空当天，添加后显示、清空后再次隐藏", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      selectedDate: today,
      baselineToday: today,
      dayTypes: { [today]: "training" },
    });
    await renderTodayScreen();
    expect(screen.queryByText("清空当天")).toBeNull();

    await act(async () => {
      useMealStore.getState().addFood(RICE, 100, "lunch");
    });
    expect(screen.getByText("清空当天")).toBeTruthy();

    await fireEvent.press(screen.getByText("清空当天"));
    await fireEvent.press(screen.getByText("清空", { exact: true }));
    expect(screen.queryByText("清空当天")).toBeNull();
  });

  test("Hero 3 格动态展示还可吃/已超热量与蛋白质差值", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: false,
      selectedDate: today,
      baselineToday: today,
    });
    await renderTodayScreen();
    expect(screen.getByText("还可吃 kcal")).toBeTruthy();
    expect(screen.getByText("今日目标 kcal · 示例")).toBeTruthy();
    expect(screen.getByText("蛋白质 g · 示例")).toBeTruthy();
    expect(screen.getAllByText("1738")).toHaveLength(2);
    expect(screen.getByText("108")).toBeTruthy();

    await act(async () => {
      useMealStore.setState({ setupCompleted: true, dayTypes: { [today]: "training" } });
      useMealStore.getState().addFood(RICE, 100, "lunch");
    });
    expect(screen.getByText("1605")).toBeTruthy();
    expect(screen.getByText("今日目标 kcal")).toBeTruthy();
    expect(screen.getByText("还差 105g 蛋白")).toBeTruthy();

    await act(async () => {
      useMealStore.getState().addFood(
        { id: "whey", name: "乳清蛋白", category: "蛋白", per100: { carbs: 5, protein: 80, fat: 2, kcal: 358 } },
        500,
        "dinner",
      );
    });
    expect(screen.getByText("已超 kcal")).toBeTruthy();
    expect(screen.getByText("蛋白已达标")).toBeTruthy();
  });

  test("冻结日按快照推导减脂/增肌配额及体重/BMI，不受当前 profile 变更回溯影响", async () => {
    const frozenDate = "2026-08-10";
    const cutProfile = { ...DEFAULT_PROFILE, goal: "cut" as const, weight: 73, timing: "beforeDinner" as const };
    const snap = {
      dayType: "training" as const,
      target: targetsFor(cutProfile, "training"),
      planLabel: "5 减脂 · 晚饭前训练",
      weight: 73,
      timing: "beforeDinner" as const,
    };
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      selectedDate: frozenDate,
      baselineToday: today,
      profile: { ...DEFAULT_PROFILE, goal: "gain", weight: 90, timing: "afterDinner" },
      dayTypes: { [frozenDate]: "training" },
      dayTargets: { [frozenDate]: snap },
      entries: [{ id: "e-frozen", dateKey: frozenDate, mealID: "lunch", foodName: "熟米饭", grams: 100, per100: RICE.per100 }],
    });
    await renderTodayScreen();

    expect(screen.getByText("力训日 · 减脂配额")).toBeTruthy();
    expect(screen.queryByText("力训日 · 增肌配额")).toBeNull();
    expect(screen.getByText("73kg")).toBeTruthy();
    expect(screen.getByText("22.5")).toBeTruthy();
    expect(screen.getByText(/体重在健康区间/)).toBeTruthy();
    expect(screen.queryByText("90kg")).toBeNull();
  });

  test("点按 MealCard 快捷推荐带 prefill 参数跳转 add-food，且首页不渲染本餐推荐前缀", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      selectedDate: today,
      baselineToday: today,
      dayTypes: { [today]: "training" },
    });
    await renderTodayScreen();
    expect(screen.queryByText(/本餐推荐：/)).toBeNull();

    await fireEvent.press(screen.getByLabelText("按建议在午饭添加"));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: "/add-food",
      params: { mealID: "lunch", prefillFoodId: "chicken", prefillGrams: "129" },
    });
  });

  test("重新聚焦刷新 AI 状态时不把已有配额闪回 loading 文案", async () => {
    const { aiStatus } = require("../api/serverClient") as { aiStatus: jest.Mock };
    aiStatus.mockResolvedValueOnce({ configured: true, remaining: 7, dailyLimit: 8 });
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      selectedDate: today,
      baselineToday: today,
      serverURL: "https://server.test",
    });
    const view = await renderTodayScreen();
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText("AI 识餐 ✦ · 剩 7/8 次")).toBeTruthy();

    let resolveNext: (val: unknown) => void = () => undefined;
    aiStatus.mockReturnValueOnce(new Promise((resolve) => { resolveNext = resolve; }));
    await act(async () => {
      view.rerender(
        <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
          <TodayScreen />
        </SafeAreaProvider>,
      );
    });
    expect(screen.getByText("AI 识餐 ✦ · 剩 7/8 次")).toBeTruthy();
    await act(async () => {
      resolveNext({ configured: true, remaining: 6, dailyLimit: 8 });
      await Promise.resolve();
    });
  });
});


