/// <reference types="jest" />
import { fireEvent, render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import FoodsScreen from "../app/(tabs)/foods";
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
jest.mock("expo-status-bar", () => ({ setStatusBarStyle: jest.fn() }));
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn() }),
  useFocusEffect: (effect: () => void) => effect(),
}));

const SAFE_AREA_METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

function renderFoods() {
  return render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <FoodsScreen />
    </SafeAreaProvider>,
  );
}

const initialMealState = useMealStore.getState();
function resetStore() {
  useMealStore.setState(initialMealState, true);
}

describe("FoodsScreen F1-03", () => {
  beforeEach(() => {
    resetStore();
    useMealStore.setState({ hydrated: true, selectedDate: "2026-08-16" });
  });

  test("整 store 订阅渲染不抛 #185", async () => {
    await expect(renderFoods()).resolves.toBeDefined();
    expect(screen.getByText(/记录到 /)).toBeTruthy();
  });

  test("空自定义 + 收藏米饭只出收藏区，不出烹调油", async () => {
    useMealStore.setState({ favorites: { 米饭: true } });
    await renderFoods();
    expect(screen.getByText("收藏")).toBeTruthy();
    expect(screen.getByText("熟米饭")).toBeTruthy();
    expect(screen.queryByText("烹调油")).toBeNull();
    expect(screen.queryByText("混合坚果")).toBeNull();
    expect(screen.queryByText("还没有自定义食材")).toBeNull();
  });

  test("记录熟米饭到午饭，不离开食物页", async () => {
    useMealStore.setState({ favorites: { 米饭: true } });
    await renderFoods();
    await fireEvent.press(screen.getByLabelText("记录熟米饭"));
    expect(screen.getByLabelText("添加到午饭")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("添加到午饭"));
    const entries = useMealStore.getState().entries;
    expect(entries).toHaveLength(1);
    expect(entries[0].mealID).toBe("lunch");
    expect(entries[0].foodName).toBe("熟米饭");
    expect(entries[0].grams).toBe(100);
    expect(screen.getByText("我的食材")).toBeTruthy();
  });

  test("有默认份量时记录用 180", async () => {
    useMealStore.setState({ favorites: { 米饭: true }, defaultPortions: { 米饭: 180 } });
    await renderFoods();
    await fireEvent.press(screen.getByLabelText("记录熟米饭"));
    await fireEvent.press(screen.getByLabelText("添加到午饭"));
    expect(useMealStore.getState().entries[0].grams).toBe(180);
  });

  test("自定义行可星标", async () => {
    useMealStore.setState({
      customFoods: [{ id: "c1", name: "燕麦碗", category: "我的食材", per100: { carbs: 60, protein: 13, fat: 7, kcal: 379 } }],
    });
    await renderFoods();
    await fireEvent.press(screen.getByLabelText("收藏燕麦碗"));
    expect(useMealStore.getState().favorites["燕麦碗"]).toBe(true);
    expect(screen.getAllByLabelText("取消收藏燕麦碗").length).toBeGreaterThan(0);
  });

  test("无收藏无自定义仍空态", async () => {
    await renderFoods();
    expect(screen.getByText("还没有自定义食材")).toBeTruthy();
  });

  test("点行打开编辑，保存覆盖同 id，收起不写", async () => {
    useMealStore.setState({
      customFoods: [{ id: "c1", name: "燕麦碗", category: "我的食材", per100: { carbs: 60, protein: 13, fat: 7, kcal: 379 } }],
    });
    await renderFoods();
    await fireEvent.press(screen.getByLabelText("编辑燕麦碗"));
    expect(screen.getByText("保存修改")).toBeTruthy();
    expect(screen.getByDisplayValue("燕麦碗")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("蛋白质/100g"), "15");
    await fireEvent.press(screen.getByText("收起"));
    expect(useMealStore.getState().customFoods[0].per100.protein).toBe(13);

    await fireEvent.press(screen.getByLabelText("编辑燕麦碗"));
    await fireEvent.changeText(screen.getByLabelText("蛋白质/100g"), "15");
    await fireEvent.press(screen.getByText("保存修改"));
    expect(useMealStore.getState().customFoods[0]).toEqual({
      id: "c1",
      name: "燕麦碗",
      category: "我的食材",
      per100: { carbs: 60, protein: 15, fat: 7, kcal: 379 },
    });
    expect(screen.queryByText("保存修改")).toBeNull();
  });
});

