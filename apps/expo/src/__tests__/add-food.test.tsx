/// <reference types="jest" />
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import AddFoodScreen from "../app/add-food";
import { useMealStore } from "../store/mealStore";
import { isValidMealID } from "@diet/domain";

// ---- 原生存储/路由打桩 ----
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
const mockParams: { mealID?: string; prefillFoodId?: string; prefillGrams?: string } = { mealID: "breakfast" };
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
    delete mockParams.prefillFoodId;
    delete mockParams.prefillGrams;
  });

  afterEach(() => {
    useMealStore.getState().clearLogFeedback();
  });

  test("渲染不触发无限重渲染（React #185 回归守卫）", async () => {
    await expect(render(<AddFoodScreen />)).resolves.toBeDefined();
    expect(screen.getByText("早饭")).toBeTruthy();
    expect(screen.getByText("选择食物")).toBeTruthy();
    expect(screen.getByText(/记录到 \d+月\d+日/)).toBeTruthy();
    expect(screen.getByText("熟米饭")).toBeTruthy();
    expect(screen.getByText("熟鸡胸肉")).toBeTruthy();
    expect(screen.queryByText("查看指南")).toBeNull();
  });

  test("加餐交互：选中食物后添加 → store 出现新条目并返回", async () => {
    await render(<AddFoodScreen />);

    await fireEvent.press(screen.getByText("熟米饭"));
    await fireEvent.press(screen.getByLabelText("添加1项到早饭"));

    const entries = useMealStore.getState().entries;
    expect(entries).toHaveLength(1);
    expect(entries[0].foodName).toBe("熟米饭");
    expect(entries[0].mealID).toBe("breakfast");
    expect(entries[0].grams).toBeGreaterThan(0);
    expect(entries[0].source).toBe("manual");
    expect(mockBack).toHaveBeenCalled();
  });

  test("store 动作触发重渲染不进入重渲染循环", async () => {
    await render(<AddFoodScreen />);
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
    delete mockParams.prefillFoodId;
    delete mockParams.prefillGrams;
  });

  afterEach(() => {
    useMealStore.getState().clearLogFeedback();
  });

  test("同名自定义食物覆盖内置后，点「本餐推荐」仍能添加（不静默 no-op）", async () => {
    useMealStore.setState({
      hydrated: true,
      customFoods: [{ id: "custom-egg", name: "全蛋", category: "我的食材", per100: { carbs: 0.5, protein: 13, fat: 9, kcal: 120 } }],
    });
    await render(<AddFoodScreen />);

    await fireEvent.press(screen.getByText(/本餐推荐/));
    await fireEvent.press(screen.getByLabelText("添加1项到早饭"));

    const entries = useMealStore.getState().entries;
    expect(entries).toHaveLength(1);
    expect(entries[0].foodName).toBe("全蛋");
    expect(entries[0].per100.kcal).toBe(120);
    expect(mockBack).toHaveBeenCalled();
  });

  test("非法 mealID → 展示回退第一餐、写入也写第一餐（展示=写入一致）", async () => {
    mockParams.mealID = "garbage";
    await render(<AddFoodScreen />);
    expect(isValidMealID("garbage")).toBe(false);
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

    await fireEvent.press(screen.getByText("西兰花"));
    const gramsInput = screen.getByLabelText("西兰花克数");
    expect(gramsInput.props.value).toBe("150");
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
    delete mockParams.prefillFoodId;
    delete mockParams.prefillGrams;
    useMealStore.setState({ hydrated: true, selectedDate: today });
  });

  afterEach(() => {
    useMealStore.getState().clearLogFeedback();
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
    delete mockParams.prefillFoodId;
    delete mockParams.prefillGrams;
    useMealStore.setState({ hydrated: true });
  });

  afterEach(() => {
    useMealStore.getState().clearLogFeedback();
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

  test("已选食物 chip 再次点击可反选移出清单", async () => {
    await render(<AddFoodScreen />);
    await fireEvent.press(screen.getByLabelText("熟米饭"));
    expect(screen.getByText(/合计 1 项/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("熟米饭"));
    expect(screen.queryByText(/合计 1 项/)).toBeNull();
    expect(screen.getByText("添加 0 项")).toBeTruthy();
  });
});

describe("AddFoodScreen 搜索、底部抽屉、自定义入库与预填", () => {
  beforeEach(() => {
    resetStore();
    mockPush.mockClear();
    mockBack.mockClear();
    mockParams.mealID = "lunch";
    delete mockParams.prefillFoodId;
    delete mockParams.prefillGrams;
    useMealStore.setState({ hydrated: true });
  });

  afterEach(() => {
    useMealStore.getState().clearLogFeedback();
  });

  test("关键词即时搜索与清空恢复分组", async () => {
    await render(<AddFoodScreen />);
    await fireEvent.changeText(screen.getByLabelText("搜索食物"), "鸡胸");
    expect(screen.getByText(/搜索结果/)).toBeTruthy();
    expect(screen.getByLabelText("熟鸡胸肉")).toBeTruthy();
    expect(screen.queryByLabelText("熟米饭")).toBeNull();

    await fireEvent.press(screen.getByLabelText("清空搜索"));
    expect(screen.getByText("选择食物")).toBeTruthy();
    expect(screen.getByLabelText("熟米饭")).toBeTruthy();
  });

  test("底部合计条可展开抽屉直接改克数且主列表标签保持唯一", async () => {
    await render(<AddFoodScreen />);
    await fireEvent.press(screen.getByLabelText("熟米饭"));
    await fireEvent.press(screen.getByLabelText("展开已选食物"));

    const mainInput = screen.getByLabelText("熟米饭克数");
    const drawerInput = screen.getByLabelText("底部熟米饭克数");
    expect(mainInput.props.selectTextOnFocus).toBe(true);
    expect(drawerInput.props.value).toBe("100");

    await fireEvent.changeText(drawerInput, "200");
    expect(screen.getByLabelText("熟米饭克数").props.value).toBe("200");
    expect(screen.getByText(/合计 1 项 · 266 kcal/)).toBeTruthy();
  });

  test("自定义食物宏量默认为占位 0，勾选保存到食材库后写入 customFoods", async () => {
    await render(<AddFoodScreen />);
    await fireEvent.press(screen.getByText("＋ 自定义食物"));
    expect(screen.getByLabelText("自定义碳水").props.value).toBe("");
    expect(screen.getByLabelText("自定义碳水").props.placeholder).toBe("0");

    await fireEvent.changeText(screen.getByLabelText("自定义食物名称"), "希腊酸奶");
    await fireEvent.changeText(screen.getByLabelText("自定义蛋白质"), "10");
    await fireEvent.press(screen.getByLabelText("同时保存到我的食材库"));
    await fireEvent.press(screen.getByLabelText("加入本次"));

    expect(useMealStore.getState().customFoods.some((food) => food.name === "希腊酸奶")).toBe(true);
    expect(screen.getByLabelText("希腊酸奶克数").props.value).toBe("100");
  });

  test("支持 prefillFoodId 与 prefillGrams 挂载预填一次", async () => {
    mockParams.prefillFoodId = "rice";
    mockParams.prefillGrams = "165";
    await render(<AddFoodScreen />);

    expect(screen.getByLabelText("熟米饭克数").props.value).toBe("165");
    expect(screen.getByText("添加 1 项")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("去掉熟米饭"));
    expect(screen.getByText("添加 0 项")).toBeTruthy();
  });
});
