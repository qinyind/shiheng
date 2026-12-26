/// <reference types="jest" />
import { fireEvent, render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import SetupScreen from "../app/setup";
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

const mockReplace = jest.fn();
const mockBack = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), back: mockBack, replace: mockReplace }),
}));

const SAFE_AREA_METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const initialMealState = useMealStore.getState();
function resetStore() {
  useMealStore.setState(initialMealState, true);
}

function renderSetup() {
  return render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <SetupScreen />
    </SafeAreaProvider>,
  );
}

describe("SetupScreen", () => {
  beforeEach(() => {
    resetStore();
    mockReplace.mockClear();
    mockBack.mockClear();
    useMealStore.setState({ hydrated: true, setupCompleted: false });
  });

  test("首次设置不含训练水平和日均有氧", async () => {
    await renderSetup();
    expect(screen.queryByText("力训水平")).toBeNull();
    expect(screen.queryByText("日均有氧消耗")).toBeNull();
    expect(screen.getByLabelText("开始记录")).toBeTruthy();
    expect(screen.getByLabelText("先看看示例方案")).toBeTruthy();
  });

  test("非法体重不能完成", async () => {
    await renderSetup();
    await fireEvent.changeText(screen.getByLabelText("体重"), "10");
    expect(screen.getByLabelText("开始记录").props.accessibilityState).toEqual({ disabled: true });
    expect(useMealStore.getState().setupCompleted).toBe(false);
  });

  test("开始记录写入完成态并进入加餐", async () => {
    await renderSetup();
    await fireEvent.press(screen.getByLabelText("开始记录"));
    expect(useMealStore.getState().setupCompleted).toBe(true);
    expect(useMealStore.getState().trainingDaysPerWeek).toBe(4);
    expect(mockReplace).toHaveBeenCalledWith({ pathname: "/add-food", params: { mealID: expect.any(String) } });
  });

  test("跳过保持未完成", async () => {
    await renderSetup();
    await fireEvent.press(screen.getByLabelText("先看看示例方案"));
    expect(useMealStore.getState().setupCompleted).toBe(false);
    expect(mockBack).toHaveBeenCalled();
  });

  test("选 0 天后再切增肌自动升为有训练天数，不产出非法无力训增肌方案", async () => {
    await renderSetup();
    await fireEvent.press(screen.getByLabelText("0 天"));
    await fireEvent.press(screen.getByLabelText("增肌"));
    expect(screen.queryByLabelText("0 天")).toBeNull();
    await fireEvent.press(screen.getByLabelText("开始记录"));
    expect(useMealStore.getState().profile.goal).toBe("gain");
    expect(useMealStore.getState().profile.timing).not.toBe("none");
    expect(useMealStore.getState().trainingDaysPerWeek).toBe(4);
  });
});
