/// <reference types="jest" />
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { DEFAULT_PROFILE, planLabelFor } from "@diet/domain";
import ProfileScreen from "../app/(tabs)/profile";
import { useMealStore } from "../store/mealStore";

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

// mock 前缀变量允许被 jest.mock 工厂引用（TDZ 安全）。
// usePathname 由 mockPathname 控制：测试改它 + rerender 模拟 tab 切换/打开模态页。
const mockReplace = jest.fn();
let mockPathname = "/profile";
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: mockReplace }),
  useFocusEffect: (effect: () => void) => effect(),
  usePathname: () => mockPathname,
}));

const SAFE_AREA_METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};
function renderProfile() {
  return render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <ProfileScreen />
    </SafeAreaProvider>,
  );
}

const initialMealState = useMealStore.getState();
function resetStore() {
  useMealStore.setState(initialMealState, true);
}

describe("ProfileScreen 草稿表单", () => {
  beforeEach(() => {
    resetStore();
    mockReplace.mockClear();
    mockPathname = "/profile";
  });

  test("餐次提醒入口可见", async () => {
    await renderProfile();
    expect(screen.getByLabelText("餐次提醒")).toBeTruthy();
    expect(screen.getByText("按餐开启，练前练后跟训练时间走")).toBeTruthy();
  });

  test("初始：无「未保存」、保存禁用、数值显示 String(profile)", async () => {
    await renderProfile();
    expect(screen.queryByLabelText("未保存")).toBeNull();
    expect(screen.getByLabelText("保存修改")).toBeDisabled();
    expect(screen.getByLabelText("年龄").props.value).toBe("27");
    expect(screen.getByLabelText("体重").props.value).toBe("73");
  });

  test("改体重 →「未保存」出现、保存可用、store 未变（中间态不落盘）", async () => {
    await renderProfile();
    await fireEvent.changeText(screen.getByLabelText("体重"), "75");

    expect(screen.getByLabelText("未保存")).toBeTruthy();
    expect(screen.getByLabelText("保存修改")).toBeEnabled();
    // 草稿在内存，store 仍为默认 73
    expect(useMealStore.getState().profile.weight).toBe(73);
  });

  test("体重改为越界值 5 → 错误红字可见、保存禁用、store 未变", async () => {
    await renderProfile();
    await fireEvent.changeText(screen.getByLabelText("体重"), "5");

    expect(screen.getByText("有效范围 30–300kg")).toBeTruthy();
    expect(screen.getByLabelText("保存修改")).toBeDisabled();
    expect(useMealStore.getState().profile.weight).toBe(73);
  });

  test("清空年龄 →「该项不能为空」、保存禁用", async () => {
    await renderProfile();
    await fireEvent.changeText(screen.getByLabelText("年龄"), "");

    expect(screen.getByText("该项不能为空")).toBeTruthy();
    expect(screen.getByLabelText("保存修改")).toBeDisabled();
  });

  test("有效草稿点保存 → store 更新、「未保存」消失", async () => {
    await renderProfile();
    await fireEvent.changeText(screen.getByLabelText("体重"), "75");
    await fireEvent.press(screen.getByLabelText("保存修改"));

    expect(useMealStore.getState().profile.weight).toBe(75);
    expect(screen.queryByLabelText("未保存")).toBeNull();
  });

  test("脏草稿切 tab → 确认弹窗；点「放弃修改」→ 跳目标 tab、草稿回滚", async () => {
    const { rerender } = await renderProfile();
    await fireEvent.changeText(screen.getByLabelText("体重"), "75");

    // 模拟用户点「历史」tab：pathname 变更 + 重渲染
    mockPathname = "/history";
    await act(async () => {
      rerender(
        <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
          <ProfileScreen />
        </SafeAreaProvider>,
      );
    });

    // 守卫立即跳回 profile 并弹确认
    expect(mockReplace).toHaveBeenCalledWith("/profile");
    expect(screen.getByText("未保存的修改")).toBeTruthy();

    await fireEvent.press(screen.getByText("放弃修改"));

    expect(mockReplace).toHaveBeenCalledWith("/history");
    // 草稿回滚：输入回到已提交值 73
    expect(screen.getByLabelText("体重").props.value).toBe("73");
    expect(screen.queryByLabelText("未保存")).toBeNull();
    expect(screen.queryByText("未保存的修改")).toBeNull();
  });

  test("脏草稿切 tab → 点「取消」留在本页、草稿保留", async () => {
    const { rerender } = await renderProfile();
    await fireEvent.changeText(screen.getByLabelText("体重"), "75");
    mockPathname = "/history";
    await act(async () => {
      rerender(
        <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
          <ProfileScreen />
        </SafeAreaProvider>,
      );
    });
    expect(screen.getByText("未保存的修改")).toBeTruthy();

    await fireEvent.press(screen.getByText("取消"));

    expect(screen.queryByText("未保存的修改")).toBeNull();
    expect(screen.getByLabelText("体重").props.value).toBe("75");
    expect(mockReplace).toHaveBeenCalledTimes(1); // 仅 bounce 回 profile
  });

  test("干净草稿切 tab → 不弹窗（dirty 早退）", async () => {
    const { rerender } = await renderProfile();
    mockPathname = "/history";
    await act(async () => {
      rerender(
        <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
          <ProfileScreen />
        </SafeAreaProvider>,
      );
    });
    expect(screen.queryByText("未保存的修改")).toBeNull();
  });

  test("脏草稿打开模态页（server-setup）→ 不弹窗、草稿保留", async () => {
    const { rerender } = await renderProfile();
    await fireEvent.changeText(screen.getByLabelText("体重"), "75");
    mockPathname = "/server-setup";
    await act(async () => {
      rerender(
        <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
          <ProfileScreen />
        </SafeAreaProvider>,
      );
    });
    expect(screen.queryByText("未保存的修改")).toBeNull();
    expect(screen.getByLabelText("体重").props.value).toBe("75");
  });

  test("改每周训练几天脏保存，profile 8 字段重建后频率还在、日型不动", async () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      trainingDaysPerWeek: 4,
      dayTypes: { "2026-08-16": "training" },
    });
    await renderProfile();
    expect(screen.getByLabelText("4 天").props.accessibilityState).toEqual({ selected: true });
    await fireEvent.press(screen.getByLabelText("5 天"));
    expect(screen.getByLabelText("未保存")).toBeTruthy();
    expect(useMealStore.getState().trainingDaysPerWeek).toBe(4);

    await fireEvent.press(screen.getByLabelText("保存修改"));
    expect(useMealStore.getState().trainingDaysPerWeek).toBe(5);
    expect(useMealStore.getState().profile).toEqual(DEFAULT_PROFILE);
    expect(useMealStore.getState().dayTypes).toEqual({ "2026-08-16": "training" });
  });

  test("外观主题默认暖绿，点选靛蓝写入 store 且不脏草稿", async () => {
    await renderProfile();
    expect(screen.getByText("外观")).toBeTruthy();
    expect(useMealStore.getState().themeId).toBe("warm-green");
    await fireEvent.press(screen.getByLabelText("冷灰 + 靛蓝"));
    expect(useMealStore.getState().themeId).toBe("navy");
    expect(screen.queryByLabelText("未保存")).toBeNull();
  });

  test("触感开关默认开，关掉写入 store 且不脏草稿", async () => {
    await renderProfile();
    expect(screen.getByText("触感反馈")).toBeTruthy();
    expect(screen.getByText("记餐成功时轻震一下")).toBeTruthy();
    expect(screen.getByLabelText("关闭触感反馈")).toBeTruthy();
    expect(useMealStore.getState().hapticEnabled).toBe(true);
    await act(async () => {
      fireEvent(screen.getByLabelText("关闭触感反馈"), "valueChange", false);
    });
    expect(useMealStore.getState().hapticEnabled).toBe(false);
    expect(screen.getByLabelText("开启触感反馈")).toBeTruthy();
    expect(screen.queryByLabelText("未保存")).toBeNull();
  });

  test("资料页改体重不写称重记录", async () => {
    await renderProfile();
    await fireEvent.changeText(screen.getByLabelText("体重"), "80");
    await fireEvent.press(screen.getByLabelText("保存修改"));
    expect(useMealStore.getState().profile.weight).toBe(80);
    expect(useMealStore.getState().weightLogs).toEqual([]);
  });

  test("空时间线显示还没有方案调整记录", async () => {
    await renderProfile();
    expect(screen.getByText("方案调整")).toBeTruthy();
    expect(screen.getByText("还没有方案调整记录")).toBeTruthy();
  });

  test("改方案点保存出确认；取消不写 store", async () => {
    await renderProfile();
    await fireEvent.press(screen.getByLabelText("5 减脂 · 晚饭前练"));
    await fireEvent.press(screen.getByText("8 减脂 · 无力训者"));
    await fireEvent.press(screen.getByLabelText("保存修改"));
    expect(screen.getByText("确认调整方案？")).toBeTruthy();
    expect(screen.getByText(/当前：5 减脂 · 晚饭前训练/)).toBeTruthy();
    expect(useMealStore.getState().profile.timing).toBe("beforeDinner");
    expect(useMealStore.getState().planVersions).toEqual([]);
    await fireEvent.press(screen.getByText("取消"));
    expect(screen.queryByText("确认调整方案？")).toBeNull();
    expect(useMealStore.getState().profile.timing).toBe("beforeDinner");
    expect(screen.getByLabelText("未保存")).toBeTruthy();
  });

  test("确认调整后写入版本和时间线", async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-22T10:00:00"));
    await renderProfile();
    await fireEvent.press(screen.getByLabelText("5 减脂 · 晚饭前练"));
    await fireEvent.press(screen.getByText("8 减脂 · 无力训者"));
    await fireEvent.press(screen.getByLabelText("保存修改"));
    await act(async () => {
      fireEvent.press(screen.getByLabelText("确认调整"));
    });
    const next = { ...DEFAULT_PROFILE, timing: "none" as const };
    expect(useMealStore.getState().profile.timing).toBe("none");
    expect(useMealStore.getState().planVersions).toHaveLength(1);
    expect(screen.getByText("2026年8月22日")).toBeTruthy();
    expect(screen.getAllByText(planLabelFor(next)).length).toBeGreaterThan(0);
    expect(screen.getByText("手动调整方案")).toBeTruthy();
    expect(screen.queryByText("还没有方案调整记录")).toBeNull();
    jest.useRealTimers();
  });

  test("只改体重不弹方案确认", async () => {
    await renderProfile();
    await fireEvent.changeText(screen.getByLabelText("体重"), "75");
    await fireEvent.press(screen.getByLabelText("保存修改"));
    expect(screen.queryByText("确认调整方案？")).toBeNull();
    expect(useMealStore.getState().profile.weight).toBe(75);
    expect(useMealStore.getState().planVersions).toEqual([]);
  });

  test("日均有氧为 0 时清空输入框仍视为脏草稿并显示未保存", async () => {
    useMealStore.setState({ profile: { ...DEFAULT_PROFILE, cardioDaily: 0 } });
    await renderProfile();
    expect(screen.queryByLabelText("未保存")).toBeNull();
    await fireEvent.changeText(screen.getByLabelText("日均有氧消耗"), "");
    expect(screen.getByLabelText("未保存")).toBeTruthy();
    expect(screen.getByText("该项不能为空")).toBeTruthy();
    expect(screen.getByLabelText("保存修改")).toBeDisabled();
  });

  test("点 0 天联动到无力训者，再点 4 天恢复有训练方案", async () => {
    await renderProfile();
    await fireEvent.press(screen.getByLabelText("0 天"));
    expect(screen.getByText("8 减脂 · 无力训者")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("4 天"));
    expect(screen.getByText("5 减脂 · 晚饭前练")).toBeTruthy();
  });

  test("脏草稿出现粘性底栏（唯一保存按钮 + 重置草稿），数字输入全选", async () => {
    await renderProfile();
    expect(screen.getByLabelText("体重").props.selectTextOnFocus).toBe(true);
    expect(screen.queryByText("未保存更改")).toBeNull();
    expect(screen.getAllByLabelText("保存修改")).toHaveLength(1);
    expect(screen.getAllByText("保存")).toHaveLength(1);

    await fireEvent.changeText(screen.getByLabelText("体重"), "76");
    expect(screen.getByText("未保存更改")).toBeTruthy();
    expect(screen.getAllByLabelText("保存修改")).toHaveLength(1);
    expect(screen.getAllByText("保存")).toHaveLength(1);

    await fireEvent.press(screen.getByLabelText("重置草稿"));
    expect(screen.queryByText("未保存更改")).toBeNull();
    expect(screen.queryByLabelText("未保存")).toBeNull();
    expect(screen.getByLabelText("体重").props.value).toBe("73");
    expect(useMealStore.getState().profile.weight).toBe(73);
  });
});


