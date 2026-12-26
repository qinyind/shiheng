/// <reference types="jest" />
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import ServerSetupScreen from "../app/server-setup";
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

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn() }),
}));

jest.mock("../api/serverClient", () => {
  const actual = jest.requireActual("../api/serverClient") as typeof import("../api/serverClient");
  return {
    ...actual,
    isPaired: jest.fn(() => new Promise(() => undefined)),
    pair: jest.fn(),
  };
});

const SAFE_AREA_METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const initialMealState = useMealStore.getState();
function resetStore() {
  useMealStore.setState(initialMealState, true);
}

describe("F1-06 配对字段级错误", () => {
  beforeEach(() => {
    resetStore();
    useMealStore.setState({ hydrated: true, serverURL: "", pair: jest.fn() });
  });

  async function renderSetup() {
    const view = render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <ServerSetupScreen />
      </SafeAreaProvider>,
    );
    return view;
  }

  test("非法 URL 显示字段错误且不调 pair", async () => {
    const pair = jest.fn();
    useMealStore.setState({ pair });
    const view = await renderSetup();
    await fireEvent.changeText(view.getByPlaceholderText("https://example.com"), "not-a-url");
    await fireEvent.changeText(view.getByPlaceholderText("至少 12 位配对码"), "123456");
    await fireEvent.press(view.getByText("配对并同步"));
    expect(view.getByText("服务器地址无效，请填写 https:// 开头的地址。")).toBeTruthy();
    expect(pair).not.toHaveBeenCalled();
  });

  test("空配对码显示字段错误且不调 pair", async () => {
    const pair = jest.fn();
    useMealStore.setState({ pair });
    const view = await renderSetup();
    await fireEvent.changeText(view.getByPlaceholderText("https://example.com"), "https://server.test");
    await fireEvent.press(view.getByText("配对并同步"));
    expect(view.getByText("请填写配对码")).toBeTruthy();
    expect(pair).not.toHaveBeenCalled();
  });

  test("配对码错误显示在码框下", async () => {
    const pair = jest.fn(async (): Promise<"server"> => {
      useMealStore.setState({ syncState: "error", syncMessage: "配对码错误" });
      return "server";
    });
    useMealStore.setState({ pair });
    const view = await renderSetup();
    await fireEvent.changeText(view.getByPlaceholderText("https://example.com"), "https://server.test");
    await fireEvent.changeText(view.getByPlaceholderText("至少 12 位配对码"), "000000");
    await fireEvent.press(view.getByText("配对并同步"));
    expect(view.getAllByText("配对码错误")).toHaveLength(1);
    expect(view.getByText("同步失败")).toBeTruthy();
    expect(pair).toHaveBeenCalledWith("https://server.test", "000000");
  });
});
