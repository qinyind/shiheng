/// <reference types="jest" />
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import TodayScreen from "../app/(tabs)/index";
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

const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn() }),
  useFocusEffect: (effect: () => void) => effect(),
}));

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

  afterEach(() => {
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
