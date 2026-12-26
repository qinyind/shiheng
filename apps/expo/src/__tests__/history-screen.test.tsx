/// <reference types="jest" />
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import HistoryScreen from "../app/(tabs)/history";
import { useMealStore } from "../store/mealStore";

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

const mockNavigate = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn(), navigate: mockNavigate }),
  useFocusEffect: (effect: () => void) => effect(),
}));

const SAFE_AREA_METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const initialMealState = useMealStore.getState();
function resetStore() {
  useMealStore.getState().clearLogFeedback();
  useMealStore.setState(initialMealState, true);
}

describe("F3-01 历史页体重区", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-16T10:00:00"));
    resetStore();
    mockNavigate.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test("空称显示不足均线；餐次空态仍在", async () => {
    await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <HistoryScreen />
      </SafeAreaProvider>,
    );
    expect(screen.getByText("体重")).toBeTruthy();
    expect(screen.getByText("称重不足，暂无均线")).toBeTruthy();
    expect(screen.getByText("还没有称重记录")).toBeTruthy();
    expect(screen.getByText("还没有历史记录")).toBeTruthy();
  });

  test("两点称重显示 7 日均；餐次行不含体重", async () => {
    useMealStore.setState({
      hydrated: true,
      weightLogs: [
        { dateKey: "2026-08-10", kg: 72, source: "manual" },
        { dateKey: "2026-08-16", kg: 74, source: "manual" },
      ],
      entries: [
        {
          id: "e1",
          dateKey: "2026-08-16",
          mealID: "lunch",
          foodName: "熟米饭",
          grams: 100,
          per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 },
        },
      ],
      dayTypes: { "2026-08-16": "training" },
    });
    await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <HistoryScreen />
      </SafeAreaProvider>,
    );
    expect(screen.getByText("近 7 日均 73 kg")).toBeTruthy();
    expect(screen.getByText("74 kg")).toBeTruthy();
    expect(screen.getByText("力训日")).toBeTruthy();
    expect(screen.getByText("133 kcal")).toBeTruthy();
  });

  test("删除称重走自定义确认", async () => {
    useMealStore.setState({
      hydrated: true,
      weightLogs: [{ dateKey: "2026-08-16", kg: 74, source: "manual" }],
    });
    await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <HistoryScreen />
      </SafeAreaProvider>,
    );
    await fireEvent.press(screen.getByLabelText("删除 8月16日"));
    expect(screen.getByText("删除这条称重？")).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByLabelText("删除"));
    });
    expect(useMealStore.getState().weightLogs).toEqual([]);
  });

  test("2条及以上称重展示趋势图（pointerEvents=none）与最小/最大标签；单条不显示；输入框全选", async () => {
    useMealStore.setState({
      hydrated: true,
      weightLogs: [{ dateKey: "2026-08-16", kg: 74, source: "manual" }],
    });
    await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <HistoryScreen />
      </SafeAreaProvider>,
    );
    expect(screen.queryByLabelText("体重趋势图")).toBeNull();

    await act(async () => {
      useMealStore.setState({
        weightLogs: [
          { dateKey: "2026-08-10", kg: 72, source: "manual" },
          { dateKey: "2026-08-12", kg: 73, source: "manual" },
          { dateKey: "2026-08-16", kg: 74.5, source: "manual" },
        ],
      });
    });
    const chart = screen.getByLabelText("体重趋势图");
    expect(chart.props.pointerEvents).toBe("none");
    expect(screen.getByText("最低 72 kg")).toBeTruthy();
    expect(screen.getByText("最高 74.5 kg")).toBeTruthy();

    await fireEvent.press(screen.getByLabelText("记体重"));
    expect(screen.getByLabelText("本次体重").props.selectTextOnFocus).toBe(true);
  });

  test("历史行按热量完成率分三色并展示蛋白达标徽标", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      dayTypes: {
        "2026-08-14": "training",
        "2026-08-15": "training",
        "2026-08-16": "training",
      },
      dayTargets: {
        "2026-08-14": { dayType: "training", target: { carbs: 100, protein: 100, fat: 50, kcal: 1000 }, planLabel: "减脂", weight: 73 },
        "2026-08-15": { dayType: "training", target: { carbs: 100, protein: 100, fat: 50, kcal: 1000 }, planLabel: "减脂", weight: 73 },
        "2026-08-16": { dayType: "training", target: { carbs: 100, protein: 100, fat: 50, kcal: 1000 }, planLabel: "减脂", weight: 73 },
      },
      entries: [
        { id: "e1", dateKey: "2026-08-14", mealID: "lunch", foodName: "偏低", grams: 100, per100: { carbs: 50, protein: 50, fat: 10, kcal: 500 } },
        { id: "e2", dateKey: "2026-08-15", mealID: "lunch", foodName: "适中", grams: 100, per100: { carbs: 100, protein: 100, fat: 20, kcal: 950 } },
        { id: "e3", dateKey: "2026-08-16", mealID: "lunch", foodName: "偏高", grams: 100, per100: { carbs: 150, protein: 90, fat: 40, kcal: 1200 } },
      ],
    });
    await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <HistoryScreen />
      </SafeAreaProvider>,
    );
    const lowPct = screen.getByText("50%");
    const okPct = screen.getByText("95%");
    const highPct = screen.getByText("120%");
    expect(lowPct.props.style).toEqual(expect.arrayContaining([expect.objectContaining({ color: "#e09a5a" })]));
    expect(okPct.props.style).toEqual(expect.arrayContaining([expect.objectContaining({ color: "#1b5e4a" })]));
    expect(highPct.props.style).toEqual(expect.arrayContaining([expect.objectContaining({ color: "#d6453d" })]));
    expect(screen.getAllByText("蛋白达标")).toHaveLength(1);
  });
});

describe("F3-02 历史页周报", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-16T10:00:00"));
    resetStore();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test("未完成设置不显示周报", async () => {
    await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <HistoryScreen />
      </SafeAreaProvider>,
    );
    expect(screen.queryByText("近 7 日执行")).toBeNull();
  });

  test("已完成用户空餐仍显示周报，未记录日进分母", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      trainingDaysPerWeek: 4,
    });
    await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <HistoryScreen />
      </SafeAreaProvider>,
    );
    expect(screen.getByText("近 7 日执行")).toBeTruthy();
    expect(screen.getByText("8月10日～8月16日")).toBeTruthy();
    expect(screen.getByText("实际记录 0/7 天")).toBeTruthy();
    expect(screen.getByText("核心餐记齐 0/7 天")).toBeTruthy();
    expect(screen.getByText("热量合理 0/7 天")).toBeTruthy();
    expect(screen.getByText("蛋白质达标 0/7 天")).toBeTruthy();
    expect(screen.getByText("力训 0 · 休息 0 · 未确认 7")).toBeTruthy();
    expect(screen.getByText("下一步")).toBeTruthy();
    expect(screen.getByText("先多记几天，暂不调整")).toBeTruthy();
    expect(screen.getByText("实际记录 0/7 天，还不够看执行")).toBeTruthy();
    expect(screen.getByText("还没有历史记录")).toBeTruthy();
  });
});
