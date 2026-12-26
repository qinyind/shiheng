/// <reference types="jest" />
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import AiAnalyzeScreen from "../app/ai-analyze";
import { useMealStore } from "../store/mealStore";
import { jsonStore, tokenStore, AI_CONSENT_KEY } from "../api/persist";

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

const mockBack = jest.fn();
const mockPush = jest.fn();
let mockMealIDParam: string | undefined = "lunch";
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, back: mockBack, replace: jest.fn() }),
  useLocalSearchParams: () => (mockMealIDParam === undefined ? {} : { mealID: mockMealIDParam }),
}));

jest.mock("../api/image", () => ({
  pickPhoto: jest.fn(() => Promise.resolve(null)),
}));

jest.mock("../api/persist", () => {
  const actual = jest.requireActual("../api/persist");
  return {
    ...actual,
    jsonStore: { read: jest.fn(), write: jest.fn(), remove: jest.fn() },
    tokenStore: { read: jest.fn(), save: jest.fn(), delete: jest.fn() },
  };
});

jest.mock("../api/serverClient", () => {
  class ServerAPIError extends Error {
    code: string;
    constructor(message: string, code = "server") {
      super(message);
      this.code = code;
    }
    static notPaired() {
      return new ServerAPIError("请先使用服务器配对码连接。", "notPaired");
    }
    static server(message: string) {
      return new ServerAPIError(message, "server");
    }
    static aborted() {
      return new ServerAPIError("已取消", "aborted");
    }
  }
  return {
    ServerAPIError,
    analyze: jest.fn(),
    aiStatus: jest.fn(() => Promise.resolve({ configured: true, remaining: 7, dailyLimit: 8 })),
  };
});

const { analyze, ServerAPIError } = require("../api/serverClient") as {
  analyze: jest.Mock;
  ServerAPIError: { aborted: () => Error };
};
const mockJsonStore = jsonStore as unknown as { read: jest.Mock; write: jest.Mock; remove: jest.Mock };
const mockTokenStore = tokenStore as unknown as { read: jest.Mock; save: jest.Mock; delete: jest.Mock };

const SERVER = "https://server.test";
const SAFE_AREA_METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

function renderAi() {
  return render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <AiAnalyzeScreen />
    </SafeAreaProvider>,
  );
}

const initialMealState = useMealStore.getState();
function resetStore() {
  useMealStore.setState(initialMealState, true);
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("AI 知情同意", () => {
  beforeEach(() => {
    // store 的 setState 触发 subscribe 写盘，需在 resetStore 前让 jsonStore.write 可 resolve。
    mockMealIDParam = "lunch";
    mockJsonStore.read.mockResolvedValue(null);
    mockJsonStore.write.mockResolvedValue(undefined);
    mockTokenStore.read.mockResolvedValue(null);
    resetStore();
    jest.clearAllMocks();
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced" });
    analyze.mockResolvedValue({
      estimate: {
        name: "蛋",
        grams: 100,
        carbs: 1,
        protein: 12.6,
        fat: 10.6,
        kcal: 143,
        confidence: "high",
        note: "",
        ingredients: [{ name: "鸡蛋", grams: 100, carbs: 1, protein: 12.6, fat: 10.6, kcal: 143 }],
      },
      remaining: 6,
    });
  });

  afterEach(async () => {
    await flush();
  });

  test("未同意：点开始显示同意 Modal，不调 analyze", async () => {
    // jsonStore.read 返回 null → 未同意 → Modal 弹出
    await renderAi();
    await flush();
    expect(screen.getByText("使用 AI 识餐前，请确认")).toBeTruthy();
    // 填写文字再点开始，仍不发 AI 请求
    await fireEvent.changeText(screen.getByPlaceholderText(/例如：熟米饭/), "熟米饭 200g");
    await fireEvent.press(screen.getByText(/开始 AI 计算/));
    await flush();
    expect(analyze).not.toHaveBeenCalled();
  });

  test("同意后点击开始才调 analyze，并持久化 AI_CONSENT_KEY", async () => {
    await renderAi();
    await flush();
    await fireEvent.press(screen.getByText("同意并继续"));
    await flush();
    expect(mockJsonStore.write).toHaveBeenCalledWith(AI_CONSENT_KEY, "1");
    expect(screen.queryByText("使用 AI 识餐前，请确认")).toBeNull();
    // 填写文字 + 点开始 → 调 analyze
    await fireEvent.changeText(screen.getByPlaceholderText(/例如：熟米饭/), "熟米饭 200g");
    await fireEvent.press(screen.getByText(/开始 AI 计算/));
    await flush();
    expect(analyze).toHaveBeenCalledWith(SERVER, "熟米饭 200g", undefined, expect.any(AbortSignal));
  });

  test("已同意（读键=1）：不弹 Modal，直接可分析", async () => {
    mockJsonStore.read.mockResolvedValue("1");
    await renderAi();
    await flush();
    expect(screen.queryByText("使用 AI 识餐前，请确认")).toBeNull();
    await fireEvent.changeText(screen.getByPlaceholderText(/例如：熟米饭/), "熟米饭 200g");
    await fireEvent.press(screen.getByText(/开始 AI 计算/));
    await flush();
    expect(analyze).toHaveBeenCalledTimes(1);
  });

  test("F4-04 识餐页 hint 写出每日上限", async () => {
    mockJsonStore.read.mockResolvedValue("1");
    await renderAi();
    await flush();
    expect(screen.getByText("今日剩余 7 / 8 次")).toBeTruthy();
  });

  test("storage 未返回前不弹同意窗，拍照仍可点", async () => {
    let resolveRead: (value: unknown) => void = () => undefined;
    const pending = new Promise((resolve) => {
      resolveRead = resolve;
    });
    mockJsonStore.read.mockReturnValue(pending);
    await renderAi();
    expect(screen.queryByText("使用 AI 识餐前，请确认")).toBeNull();
    expect(screen.getByText("拍照")).toBeTruthy();
    await fireEvent.press(screen.getByText("拍照"));
    await act(async () => {
      resolveRead("1");
    });
    expect(screen.queryByText("使用 AI 识餐前，请确认")).toBeNull();
  });

  test("未同意：storage 返回前不弹，返回后才弹", async () => {
    let resolveRead: (value: unknown) => void = () => undefined;
    const pending = new Promise((resolve) => {
      resolveRead = resolve;
    });
    mockJsonStore.read.mockReturnValue(pending);
    await renderAi();
    expect(screen.queryByText("使用 AI 识餐前，请确认")).toBeNull();
    await act(async () => {
      resolveRead(null);
    });
    expect(screen.getByText("使用 AI 识餐前，请确认")).toBeTruthy();
  });

  test("点暂不关闭同意窗后按钮可点", async () => {
    await renderAi();
    await flush();
    await fireEvent.press(screen.getByText("暂不"));
    expect(screen.queryByText("使用 AI 识餐前，请确认")).toBeNull();
    await fireEvent.press(screen.getByText("拍照"));
    expect(screen.getByText(/开始 AI 计算/)).toBeTruthy();
  });
});

describe("F1-06 取消分析不保留旧结果", () => {
  beforeEach(() => {
    mockJsonStore.read.mockResolvedValue("1");
    mockJsonStore.write.mockResolvedValue(undefined);
    mockTokenStore.read.mockResolvedValue("token");
    resetStore();
    analyze.mockReset();
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced" });
  });

  test("在途取消后不展示结果", async () => {
    analyze.mockImplementation((_url: string, _desc: string, _img: string | undefined, signal: AbortSignal) => {
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(ServerAPIError.aborted()));
      });
    });

    await renderAi();
    await flush();
    const agree = screen.queryByText("同意并继续");
    if (agree) {
      await fireEvent.press(agree);
      await flush();
    }
    await fireEvent.changeText(screen.getByPlaceholderText(/例如：熟米饭/), "鸡蛋 100g");
    await fireEvent.press(screen.getByText(/开始 AI 计算/));
    expect(screen.getByLabelText("取消 AI 分析")).toBeTruthy();

    await fireEvent.press(screen.getByLabelText("取消 AI 分析"));
    expect(screen.getByText(/开始 AI 计算/)).toBeTruthy();
    expect(screen.queryByText(/种基础食材/)).toBeNull();
    expect(screen.queryByText("已取消")).toBeNull();
  });
});

describe("F3-05 original snapshot", () => {
  const riceEstimate = {
    name: "熟米饭",
    grams: 100,
    carbs: 30,
    protein: 2.6,
    fat: 0.3,
    kcal: 133,
    confidence: "high" as const,
    note: "",
    ingredients: [{ name: "熟米饭", grams: 100, carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 }],
  };

  beforeEach(() => {
    mockJsonStore.read.mockResolvedValue("1");
    mockJsonStore.write.mockResolvedValue(undefined);
    mockTokenStore.read.mockResolvedValue("token");
    resetStore();
    jest.clearAllMocks();
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced" });
    analyze.mockResolvedValue({ estimate: riceEstimate, remaining: 6 });
  });

  afterEach(async () => {
    await flush();
  });

  test("加入记录 keeps server grams on original after in-screen edit", async () => {
    await renderAi();
    await flush();
    await fireEvent.changeText(screen.getByPlaceholderText(/例如：熟米饭/), "熟米饭 100g");
    await fireEvent.press(screen.getByText(/开始 AI 计算/));
    await flush();
    expect(screen.getByText(/种基础食材/)).toBeTruthy();
    await fireEvent.changeText(screen.getByDisplayValue("100"), "150");
    await fireEvent.press(screen.getByText("保存 1 种食材并加入记录"));
    await flush();
    const entry = useMealStore.getState().entries[0];
    expect(entry.grams).toBe(150);
    expect(entry.original?.grams).toBe(100);
    expect(entry.original?.foodName).toBe("熟米饭");
  });

  test("trailing decimal point stays in the grams field and does not zero macros", async () => {
    await renderAi();
    await flush();
    await fireEvent.changeText(screen.getByPlaceholderText(/例如：熟米饭/), "熟米饭 100g");
    await fireEvent.press(screen.getByText(/开始 AI 计算/));
    await flush();
    await fireEvent.changeText(screen.getByLabelText("重量"), "100.");
    expect(screen.getByDisplayValue("100.")).toBeTruthy();
    expect(screen.getByDisplayValue("30")).toBeTruthy();
  });

  test("completing 100.5 writes 100.5 grams", async () => {
    await renderAi();
    await flush();
    await fireEvent.changeText(screen.getByPlaceholderText(/例如：熟米饭/), "熟米饭 100g");
    await fireEvent.press(screen.getByText(/开始 AI 计算/));
    await flush();
    await fireEvent.changeText(screen.getByLabelText("重量"), "100.5");
    await fireEvent.press(screen.getByText("保存 1 种食材并加入记录"));
    await flush();
    expect(useMealStore.getState().entries[0].grams).toBe(100.5);
  });

  test("renaming an ingredient does not mutate original.foodName", async () => {
    await renderAi();
    await flush();
    await fireEvent.changeText(screen.getByPlaceholderText(/例如：熟米饭/), "熟米饭 100g");
    await fireEvent.press(screen.getByText(/开始 AI 计算/));
    await flush();
    await fireEvent.changeText(screen.getByLabelText("基础食材"), "糙米");
    await fireEvent.press(screen.getByText("保存 1 种食材并加入记录"));
    await flush();
    const entry = useMealStore.getState().entries[0];
    expect(entry.foodName).toBe("糙米");
    expect(entry.original?.foodName).toBe("熟米饭");
  });
});

describe("整项加入", () => {
  const dishEstimate = {
    name: "鸡米饭",
    grams: 350,
    carbs: 60,
    protein: 35.2,
    fat: 8.6,
    kcal: 466,
    confidence: "high" as const,
    note: "",
    ingredients: [
      { name: "熟米饭", grams: 200, carbs: 60, protein: 5.2, fat: 0.6, kcal: 266 },
      { name: "鸡胸肉", grams: 150, carbs: 0, protein: 30, fat: 8, kcal: 200 },
    ],
  };

  beforeEach(() => {
    mockJsonStore.read.mockResolvedValue("1");
    mockJsonStore.write.mockResolvedValue(undefined);
    mockTokenStore.read.mockResolvedValue("token");
    resetStore();
    jest.clearAllMocks();
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced" });
    analyze.mockResolvedValue({ estimate: dishEstimate, remaining: 6 });
  });

  afterEach(async () => {
    await flush();
  });

  async function analyzeDish() {
    await renderAi();
    await flush();
    await fireEvent.changeText(screen.getByPlaceholderText(/例如：熟米饭/), "鸡米饭");
    await fireEvent.press(screen.getByText(/开始 AI 计算/));
    await flush();
  }

  test("整项加入 writes one AI entry with dish totals", async () => {
    await analyzeDish();
    await fireEvent.press(screen.getByLabelText("作为一整项加入"));
    await fireEvent.press(screen.getByText("保存并整项加入记录"));
    await flush();
    const entries = useMealStore.getState().entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]?.foodName).toBe("鸡米饭");
    expect(entries[0]?.grams).toBe(350);
    expect(entries[0]?.source).toBe("ai");
    expect(entries[0]?.original?.foodName).toBe("鸡米饭");
    expect(entries[0]?.original?.grams).toBe(350);
  });

  test("switching to whole keeps ingredient rows when switching back", async () => {
    await analyzeDish();
    expect(screen.getByDisplayValue("熟米饭")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("作为一整项加入"));
    expect(screen.getByLabelText("整项名称")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("按食材拆开加入"));
    expect(screen.getByDisplayValue("熟米饭")).toBeTruthy();
    expect(screen.getByDisplayValue("鸡胸肉")).toBeTruthy();
  });

  test("整项改重量后切回按食材，底部合计恢复为食材真实总和", async () => {
    await analyzeDish();
    await fireEvent.press(screen.getByLabelText("作为一整项加入"));
    await fireEvent.changeText(screen.getByLabelText("整项重量"), "175");
    expect(screen.getByText(/175g ·/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("按食材拆开加入"));
    expect(screen.getByText(/350g ·/)).toBeTruthy();
  });

  test("按食材模式支持一键移除单个识别食材并更新合计", async () => {
    await analyzeDish();
    await fireEvent.press(screen.getByLabelText("移除鸡胸肉"));
    expect(screen.queryByDisplayValue("鸡胸肉")).toBeNull();
    expect(screen.getByText(/200g ·/)).toBeTruthy();
  });
});

describe("Round 2 AI 识餐快速修复与交互体验", () => {
  const oilEstimate = {
    name: "烹调油",
    grams: 5,
    carbs: 0,
    protein: 0,
    fat: 5,
    kcal: 45,
    confidence: "high" as const,
    note: "",
    ingredients: [{ name: "植物油", grams: 5, carbs: 0, protein: 0, fat: 5, kcal: 45 }],
  };

  beforeEach(() => {
    mockMealIDParam = "lunch";
    mockJsonStore.read.mockResolvedValue("1");
    mockJsonStore.write.mockResolvedValue(undefined);
    mockTokenStore.read.mockResolvedValue("token");
    resetStore();
    jest.clearAllMocks();
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced" });
    analyze.mockResolvedValue({ estimate: oilEstimate, remaining: 6 });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await act(async () => {
      useMealStore.getState().clearLogFeedback();
      useMealStore.getState().clearUndo();
    });
    await flush();
  });

  test("按食材改重量 5 -> 0 -> 0.5 不永久归零营养素", async () => {
    await renderAi();
    await flush();
    await fireEvent.changeText(screen.getByPlaceholderText(/例如：熟米饭/), "植物油 5g");
    await fireEvent.press(screen.getByText(/开始 AI 计算/));
    await flush();

    // DOM 中只渲染唯一一个提交按钮
    expect(screen.getAllByText("保存 1 种食材并加入记录")).toHaveLength(1);

    const gramsInput = screen.getByLabelText("重量");
    await fireEvent.changeText(gramsInput, "0");
    await fireEvent.changeText(gramsInput, "0.");
    await fireEvent.changeText(gramsInput, "0.5");

    expect(screen.getByLabelText("脂肪").props.value).toBe("0.5");
    expect(screen.getByLabelText("热量").props.value).toBe("4.5");

    await fireEvent.press(screen.getByText("保存 1 种食材并加入记录"));
    await flush();
    const entry = useMealStore.getState().entries[0];
    expect(entry?.grams).toBe(0.5);
    expect(entry?.per100.fat).toBe(100);
    expect(entry?.per100.kcal).toBe(900);
  });

  test("直接修改营养素会更新 basisPer100 并反映到后续克数缩放", async () => {
    analyze.mockResolvedValue({
      estimate: {
        name: "熟米饭",
        grams: 100,
        carbs: 30,
        protein: 2.6,
        fat: 0.3,
        kcal: 133,
        confidence: "high",
        note: "",
        ingredients: [{ name: "熟米饭", grams: 100, carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 }],
      },
      remaining: 6,
    });
    await renderAi();
    await flush();
    await fireEvent.changeText(screen.getByPlaceholderText(/例如：熟米饭/), "熟米饭 100g");
    await fireEvent.press(screen.getByText(/开始 AI 计算/));
    await flush();

    await fireEvent.changeText(screen.getByLabelText("碳水"), "40");
    const gramsInput = screen.getByLabelText("重量");
    await fireEvent.changeText(gramsInput, "0");
    await fireEvent.changeText(gramsInput, "50");

    expect(screen.getByLabelText("碳水").props.value).toBe("20");
  });

  test("整项模式改重量 5 -> 0 -> 0.5 同样保留每 100g 营养基数", async () => {
    await renderAi();
    await flush();
    await fireEvent.changeText(screen.getByPlaceholderText(/例如：熟米饭/), "植物油 5g");
    await fireEvent.press(screen.getByText(/开始 AI 计算/));
    await flush();

    await fireEvent.press(screen.getByLabelText("作为一整项加入"));
    const wholeGrams = screen.getByLabelText("整项重量");
    await fireEvent.changeText(wholeGrams, "0");
    await fireEvent.changeText(wholeGrams, "0.5");

    expect(screen.getByLabelText("整项脂肪").props.value).toBe("0.5");
    expect(screen.getByLabelText("整项热量").props.value).toBe("4.5");
  });

  test.each([
    [8, "breakfast"],
    [12, "lunch"],
    [18, "dinner"],
    [22, "snack"],
  ] as const)("无 mealID 参数时 %i 点默认选中 %s", async (hour, expectedMealId) => {
    mockMealIDParam = undefined;
    jest.spyOn(Date.prototype, "getHours").mockReturnValue(hour);
    await renderAi();
    await flush();
    await fireEvent.changeText(screen.getByPlaceholderText(/例如：熟米饭/), "植物油 5g");
    await fireEvent.press(screen.getByText(/开始 AI 计算/));
    await flush();
    await fireEvent.press(screen.getByText("保存 1 种食材并加入记录"));
    await flush();
    expect(useMealStore.getState().entries[0]?.mealID).toBe(expectedMealId);
  });

  test("有 mealID 参数时保留指定餐次而不受本地时间覆盖", async () => {
    mockMealIDParam = "dinner";
    jest.spyOn(Date.prototype, "getHours").mockReturnValue(8);
    await renderAi();
    await flush();
    await fireEvent.changeText(screen.getByPlaceholderText(/例如：熟米饭/), "植物油 5g");
    await fireEvent.press(screen.getByText(/开始 AI 计算/));
    await flush();
    await fireEvent.press(screen.getByText("保存 1 种食材并加入记录"));
    await flush();
    expect(useMealStore.getState().entries[0]?.mealID).toBe("dinner");
  });

  test("分析中展示进度提示，卸载时自动 abort 在途请求", async () => {
    let capturedSignal: AbortSignal | undefined;
    analyze.mockImplementation((_url: string, _desc: string, _img: string | undefined, signal: AbortSignal) => {
      capturedSignal = signal;
      return new Promise(() => undefined);
    });
    const view = await renderAi();
    await flush();
    await fireEvent.changeText(screen.getByPlaceholderText(/例如：熟米饭/), "鸡蛋 100g");
    await fireEvent.press(screen.getByText(/开始 AI 计算/));

    expect(screen.getByText(/正在识别食材并估算热量/)).toBeTruthy();
    expect(capturedSignal?.aborted).toBe(false);
    await view.unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });

  test("同意持久化写盘失败时不抛出未捕获异常", async () => {
    mockJsonStore.read.mockResolvedValue(null);
    mockJsonStore.write.mockRejectedValueOnce(new Error("write failed"));
    await renderAi();
    await flush();
    expect(screen.getByText("使用 AI 识餐前，请确认")).toBeTruthy();
    await fireEvent.press(screen.getByText("同意并继续"));
    await flush();
    expect(screen.queryByText("使用 AI 识餐前，请确认")).toBeNull();
  });
});
