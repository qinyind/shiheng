/// <reference types="jest" />
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import AddFoodScreen from "../app/add-food";
import { useMealStore } from "../store/mealStore";
import { isValidMealID } from "@diet/domain";

// ---- 原生存储/路由打桩 ----
// store 的持久化中间件在 hydrate 前不写盘，但 persist.ts 顶层 import 了这些原生模块，
// 显式 mock 避免加载/调用时抛 "NativeModule is null"。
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
const mockBack = jest.fn();
// F0-07：可变 params，测试间改 mealID 以覆盖非法入参净化。
const mockParams: { mealID?: string } = { mealID: "breakfast" };
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, back: mockBack, replace: jest.fn() }),
  useLocalSearchParams: () => mockParams,
}));

// 模块级单例 store：每个用例前恢复初始状态（actions 一并恢复，replace=true）。
const initialMealState = useMealStore.getState();
function resetStore() {
  useMealStore.getState().clearLogFeedback();
  useMealStore.setState(initialMealState, true);
}

describe("AddFoodScreen", () => {
  beforeEach(() => {
    resetStore();
    mockPush.mockClear();
    mockBack.mockClear();
    mockParams.mealID = "breakfast";
  });

  test("渲染不触发无限重渲染（React #185 回归守卫）", async () => {
    // 若 mealsFor/dailyTarget/availableFoods 被直接当作 Zustand selector 用，
    // getSnapshot 每次返回新引用 → useSyncExternalStore 判定快照变化 → 无限重渲染，
    // render 会抛 "Maximum update depth exceeded"。整 store 订阅再派生的修复下不应抛错。
    await expect(render(<AddFoodScreen />)).resolves.toBeDefined();
    // 关键派生数据渲染出来：餐名 + 食物选择区 + 内置食物 chip。
    expect(screen.getByText("早饭")).toBeTruthy();
    expect(screen.getByText("选择食物")).toBeTruthy();
    // F0-06：顶部日期上下文条常年显示。
    expect(screen.getByText(/记录到 \d+月\d+日/)).toBeTruthy();
    expect(screen.getByText("熟米饭")).toBeTruthy();
    expect(screen.getByText("熟鸡胸肉")).toBeTruthy();
    expect(screen.queryByText("查看指南")).toBeNull();
  });

  test("加餐交互：选中食物后添加 → store 出现新条目并返回", async () => {
    await render(<AddFoodScreen />);

    // 选中"熟米饭"chip，保持默认克数，点"添加 1 项"。
    await fireEvent.press(screen.getByText("熟米饭"));
    await fireEvent.press(screen.getByLabelText("添加1项到早饭"));

    // 交互后 store 派生数据（整 store 订阅）应带着新条目稳定重渲染，不抛错。
    const entries = useMealStore.getState().entries;
    expect(entries).toHaveLength(1);
    expect(entries[0].foodName).toBe("熟米饭");
    expect(entries[0].mealID).toBe("breakfast");
    expect(entries[0].grams).toBeGreaterThan(0);
    expect(entries[0].source).toBe("manual");

    // 加餐完成后回退上一屏。
    expect(mockBack).toHaveBeenCalled();
  });

  test("store 动作触发重渲染不进入重渲染循环", async () => {
    await render(<AddFoodScreen />);
    // 在已挂载组件外派发 store 动作，验证整 store 订阅的派生模式重渲染稳定。
    await act(async () => {
      useMealStore.getState().addFood(
        { id: "rice", name: "熟米饭", category: "主食", per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } },
        100,
        "breakfast",
      );
    });
    const entries = useMealStore.getState().entries;
    expect(entries).toHaveLength(1);
    expect(entries[0].foodName).toBe("熟米饭");
  });
});

describe("AddFoodScreen F0-07 记录一致性", () => {
  beforeEach(() => {
    resetStore();
    mockPush.mockClear();
    mockBack.mockClear();
    mockParams.mealID = "breakfast";
  });

  test("同名自定义食物覆盖内置后，点「本餐推荐」仍能添加（不静默 no-op）", async () => {
    // 内置「全蛋」被同名自定义食物覆盖（availableFoods 去重后只剩自定义版）
    useMealStore.setState({
      hydrated: true,
      customFoods: [{ id: "custom-egg", name: "全蛋", category: "我的食材", per100: { carbs: 0.5, protein: 13, fat: 9, kcal: 120 } }],
    });
    await render(<AddFoodScreen />);

    // 点「本餐推荐：」→ 清单加入自定义版 → 添加不 no-op
    await fireEvent.press(screen.getByText(/本餐推荐/));
    await fireEvent.press(screen.getByLabelText("添加1项到早饭"));

    const entries = useMealStore.getState().entries;
    expect(entries).toHaveLength(1);
    expect(entries[0].foodName).toBe("全蛋");
    expect(entries[0].per100.kcal).toBe(120); // 用的是自定义值，不是内置 143
    expect(mockBack).toHaveBeenCalled();
  });

  test("非法 mealID → 展示回退第一餐、写入也写第一餐（展示=写入一致）", async () => {
    mockParams.mealID = "garbage";
    await render(<AddFoodScreen />);
    expect(isValidMealID("garbage")).toBe(false);
    // 展示用当前方案第一餐「早饭」
    expect(screen.getByText("早饭")).toBeTruthy();

    await fireEvent.press(screen.getByText("熟米饭"));
    await fireEvent.press(screen.getByLabelText("添加1项到早饭"));

    const entries = useMealStore.getState().entries;
    expect(entries).toHaveLength(1);
    expect(entries[0].mealID).toBe("breakfast");
  });

  test("切换食物重置为合理克数并显示营养预览", async () => {
    useMealStore.setState({ hydrated: true });
    await render(<AddFoodScreen />);

    // 选「西兰花」（蔬菜类 → 150g）→ 清单克数重置、合计出现
    await fireEvent.press(screen.getByText("西兰花"));
    const gramsInput = screen.getByLabelText("西兰花克数");
    expect(gramsInput.props.value).toBe("150");
    // 150g 西兰花 = 34 kcal/100g × 1.5 = 51 kcal
    expect(screen.getByText(/合计 1 项 · 51 kcal/)).toBeTruthy();
  });
});

describe("AddFoodScreen F1-03 最近收藏与份量", () => {
  const RICE_PER100 = { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 };
  const today = "2026-08-16";

  beforeEach(() => {
    resetStore();
    mockPush.mockClear();
    mockBack.mockClear();
    mockParams.mealID = "lunch";
    useMealStore.setState({ hydrated: true, selectedDate: today });
  });

  test("午饭有 180g 米饭才出最近条，点 chip 填 180", async () => {
    useMealStore.setState({
      entries: [{ id: "e1", dateKey: today, mealID: "lunch", foodName: "熟米饭", grams: 180, per100: RICE_PER100 }],
    });
    await render(<AddFoodScreen />);
    expect(screen.getByText("最近")).toBeTruthy();
    expect(screen.getByText("180g")).toBeTruthy();
    await fireEvent.press(screen.getAllByLabelText("熟米饭")[0]);
    expect(screen.getByLabelText("熟米饭克数").props.value).toBe("180");
  });

  test("新店无最近，空清单不写", async () => {
    mockParams.mealID = "breakfast";
    await render(<AddFoodScreen />);
    expect(screen.queryByText("最近")).toBeNull();
    expect(screen.getByText("添加 0 项")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("添加0项到早饭"));
    expect(useMealStore.getState().entries).toHaveLength(0);
    expect(mockBack).not.toHaveBeenCalled();
  });

  test("星标进出收藏条，点星不改克数", async () => {
    await render(<AddFoodScreen />);
    await fireEvent.press(screen.getByLabelText("熟米饭"));
    const before = screen.getByLabelText("熟米饭克数").props.value;
    await fireEvent.press(screen.getByLabelText("收藏熟米饭"));
    expect(useMealStore.getState().favorites["米饭"]).toBe(true);
    expect(screen.getByText("收藏")).toBeTruthy();
    expect(screen.getAllByLabelText("取消收藏熟米饭").length).toBeGreaterThan(0);
    expect(screen.getByLabelText("熟米饭克数").props.value).toBe(before);
    await fireEvent.press(screen.getAllByLabelText("取消收藏熟米饭")[0]);
    expect(useMealStore.getState().favorites["米饭"]).toBe(false);
    expect(screen.queryByText("收藏")).toBeNull();
    expect(screen.getByLabelText("收藏熟米饭")).toBeTruthy();
  });

  test("chip 有食物名 a11y", async () => {
    await render(<AddFoodScreen />);
    expect(screen.getByLabelText("熟米饭")).toBeTruthy();
  });

  test("本餐推荐仍用推荐克数，不被默认份量覆盖", async () => {
    useMealStore.setState({ defaultPortions: { 米饭: 180 } });
    await render(<AddFoodScreen />);
    await fireEvent.press(screen.getByText(/本餐推荐/));
    const recInput = screen.getByLabelText(/克数/);
    expect(recInput.props.value).not.toBe("180");
    expect(Number(recInput.props.value)).toBeGreaterThan(0);
  });
});

describe("AddFoodScreen F1-05 一次多项", () => {
  beforeEach(() => {
    resetStore();
    mockPush.mockClear();
    mockBack.mockClear();
    mockParams.mealID = "lunch";
    useMealStore.setState({ hydrated: true });
  });

  test("两样食物一次提交，预览合计", async () => {
    await render(<AddFoodScreen />);
    await fireEvent.press(screen.getByLabelText("熟米饭"));
    await fireEvent.press(screen.getByLabelText("熟鸡胸肉"));
    expect(screen.getByText(/合计 2 项/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("添加2项到午饭"));
    const entries = useMealStore.getState().entries;
    expect(entries).toHaveLength(2);
    expect(entries.map((entry) => entry.foodName)).toEqual(["熟米饭", "熟鸡胸肉"]);
    expect(entries.every((entry) => entry.mealID === "lunch")).toBe(true);
    expect(mockBack).toHaveBeenCalled();
  });
});


