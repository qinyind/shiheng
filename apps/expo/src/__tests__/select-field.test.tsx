/// <reference types="jest" />
// SelectField 仅依赖 @expo/vector-icons / react-native / theme tokens，无需原生存储 mock。

import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import { SelectField } from "../components/SelectField";
import { useMealStore } from "../store/mealStore";
import type { Colors } from "../theme/palettes";
import { useThemedStyles } from "../theme/useThemedStyles";

const OPTIONS = [
  { label: "减脂", value: "cut" },
  { label: "增肌", value: "gain" },
  { label: "维持", value: "maintain" },
];

describe("SelectField", () => {
  test("显示当前选中项的标签", async () => {
    await render(<SelectField value="gain" options={OPTIONS} onChange={jest.fn()} />);
    expect(screen.getByText("增肌")).toBeTruthy();
  });

  test("value 无匹配选项时显示未选择", async () => {
    await render(<SelectField value="missing" options={OPTIONS} onChange={jest.fn()} />);
    expect(screen.getByText("未选择")).toBeTruthy();
  });

  test("点按展开选项列表，选择后回调 onChange 并关闭", async () => {
    const onChange = jest.fn();
    await render(<SelectField value="cut" options={OPTIONS} onChange={onChange} />);

    await fireEvent.press(screen.getByText("减脂"));
    // 展开后全部选项可见（含当前选中项）。
    expect(screen.getByText("增肌")).toBeTruthy();
    expect(screen.getByText("维持")).toBeTruthy();

    await fireEvent.press(screen.getByText("维持"));
    expect(onChange).toHaveBeenCalledWith("maintain");
    // 选择后 Modal 关闭：其余选项不再可见。
    expect(screen.queryByText("增肌")).toBeNull();
  });

  test("enabled=false 时置灰且不可展开", async () => {
    await render(<SelectField value="cut" options={OPTIONS} onChange={jest.fn()} enabled={false} />);
    await fireEvent.press(screen.getByText("减脂"));
    expect(screen.queryByText("增肌")).toBeNull();
  });

  test("遮罩与 sheet 为兄弟节点：点遮罩关闭，sheet 不在遮罩 Pressable 内部", async () => {
    await render(<SelectField value="cut" options={OPTIONS} onChange={jest.fn()} />);
    await fireEvent.press(screen.getByText("减脂"));

    const backdrop = screen.getByLabelText("关闭选择");
    // 遮罩自身是空兄弟层，不包含选项节点（点 sheet 空白/滚动条不会冒泡触发关闭）。
    expect(backdrop.children).toEqual([]);

    await fireEvent.press(backdrop);
    expect(screen.queryByText("增肌")).toBeNull();
  });
});

describe("useThemedStyles", () => {
  const initialThemeId = useMealStore.getState().themeId;
  afterEach(() => {
    useMealStore.setState({ themeId: initialThemeId });
  });

  test("稳定工厂函数按 (factory, themeId) 缓存样式引用，内联闭包安全重算", async () => {
    const stableSpy = jest.fn((c: Colors) => ({ box: { backgroundColor: c.card } }));
    const seen: Record<string, object>[] = [];
    const inlineSeen: Record<string, object>[] = [];

    function Probe({ tick }: { tick: number }) {
      const stableStyles = useThemedStyles(stableSpy);
      const inlineStyles = useThemedStyles((c) => ({ label: { color: c.ink, opacity: tick > 0 ? 1 : 0.9 } }));
      seen.push(stableStyles);
      inlineSeen.push(inlineStyles);
      return <Text>{tick}</Text>;
    }

    const { rerender } = await render(<Probe tick={0} />);
    await rerender(<Probe tick={1} />);
    expect(stableSpy).toHaveBeenCalledTimes(1);
    expect(seen[0]).toBe(seen[1]);
    expect(inlineSeen[0]).not.toBe(inlineSeen[1]);

    await act(async () => {
      useMealStore.setState({ themeId: "navy" });
    });
    expect(stableSpy).toHaveBeenCalledTimes(2);
    expect(seen[2]).not.toBe(seen[0]);

    await act(async () => {
      useMealStore.setState({ themeId: initialThemeId });
    });
    expect(stableSpy).toHaveBeenCalledTimes(2);
    expect(seen[3]).toBe(seen[0]);
  });
});
