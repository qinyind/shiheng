/// <reference types="jest" />
import { fireEvent, render, screen } from "@testing-library/react-native";
import type { CopySource } from "@diet/domain";
import { CopyMealModal } from "../components/CopyMealModal";

const PER100 = { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 };
const CHICKEN = { carbs: 0, protein: 25, fat: 4, kcal: 136 };

const yesterday: CopySource = {
  kind: "yesterday",
  dateKey: "2026-08-15",
  entries: [
    { id: "y-rice", dateKey: "2026-08-15", mealID: "lunch", foodName: "熟米饭", grams: 100, per100: PER100 },
    { id: "y-chicken", dateKey: "2026-08-15", mealID: "lunch", foodName: "熟鸡胸肉", grams: 150, per100: CHICKEN },
  ],
};

const lastTraining: CopySource = {
  kind: "lastSameType",
  dateKey: "2026-08-13",
  entries: [{ id: "t-rice", dateKey: "2026-08-13", mealID: "lunch", foodName: "馒头 / 花卷", grams: 80, per100: { carbs: 50, protein: 7, fat: 1, kcal: 237 } }],
};

describe("CopyMealModal", () => {
  test("两源显示 tab，默认昨天，切换后重置列表", async () => {
    await render(
      <CopyMealModal
        visible
        mealName="午饭"
        selectedDate="2026-08-16"
        dayType="training"
        sources={[yesterday, lastTraining]}
        onCancel={jest.fn()}
        onConfirm={jest.fn()}
      />,
    );
    expect(screen.getByText("复制到午饭")).toBeTruthy();
    expect(screen.getByText("熟米饭")).toBeTruthy();
    expect(screen.getByText("熟鸡胸肉")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("上次训练日"));
    expect(screen.getByText("馒头 / 花卷")).toBeTruthy();
    expect(screen.queryByText("熟鸡胸肉")).toBeNull();
  });

  test("单源不显示 tab，说明含昨天", async () => {
    await render(
      <CopyMealModal
        visible
        mealName="午饭"
        selectedDate="2026-08-16"
        dayType="training"
        sources={[yesterday]}
        onCancel={jest.fn()}
        onConfirm={jest.fn()}
      />,
    );
    expect(screen.getByText(/昨天 · /)).toBeTruthy();
    expect(screen.queryByLabelText("上次训练日")).toBeNull();
  });

  test("取消一条后确认只提交其余", async () => {
    const onConfirm = jest.fn();
    await render(
      <CopyMealModal
        visible
        mealName="午饭"
        selectedDate="2026-08-16"
        dayType="training"
        sources={[yesterday]}
        onCancel={jest.fn()}
        onConfirm={onConfirm}
      />,
    );
    await fireEvent.press(screen.getByLabelText("选择熟鸡胸肉"));
    expect(screen.getByText("复制 1 项")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("复制1项到午饭"));
    expect(onConfirm).toHaveBeenCalledWith([{ foodName: "熟米饭", grams: 100, per100: PER100 }]);
  });

  test("改克数提交新克数且 per100 不变", async () => {
    const onConfirm = jest.fn();
    await render(
      <CopyMealModal
        visible
        mealName="午饭"
        selectedDate="2026-08-16"
        dayType="training"
        sources={[yesterday]}
        onCancel={jest.fn()}
        onConfirm={onConfirm}
      />,
    );
    await fireEvent.changeText(screen.getByLabelText("熟米饭克数"), "150");
    await fireEvent.press(screen.getByLabelText("选择熟鸡胸肉"));
    await fireEvent.press(screen.getByLabelText("复制1项到午饭"));
    expect(onConfirm).toHaveBeenCalledWith([{ foodName: "熟米饭", grams: 150, per100: PER100 }]);
  });

  test("已选行清空克数或输入 0 时提示将跳过，克数框支持全选", async () => {
    await render(
      <CopyMealModal
        visible
        mealName="午饭"
        selectedDate="2026-08-16"
        dayType="training"
        sources={[yesterday]}
        onCancel={jest.fn()}
        onConfirm={jest.fn()}
      />,
    );
    const gramsInput = screen.getByLabelText("熟米饭克数");
    expect(gramsInput.props.selectTextOnFocus).toBe(true);
    await fireEvent.changeText(gramsInput, "");
    expect(screen.getByText("克数需大于 0，当前将跳过")).toBeTruthy();
    expect(screen.getByText("复制 1 项")).toBeTruthy();

    await fireEvent.press(screen.getByLabelText("选择熟米饭"));
    expect(screen.queryByText("克数需大于 0，当前将跳过")).toBeNull();
  });

  test("全取消后确认禁用", async () => {
    const onConfirm = jest.fn();
    await render(
      <CopyMealModal
        visible
        mealName="午饭"
        selectedDate="2026-08-16"
        dayType="training"
        sources={[yesterday]}
        onCancel={jest.fn()}
        onConfirm={onConfirm}
      />,
    );
    await fireEvent.press(screen.getByLabelText("选择熟米饭"));
    await fireEvent.press(screen.getByLabelText("选择熟鸡胸肉"));
    expect(screen.getByText("复制 0 项")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("复制0项到午饭"));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  test("取消不提交", async () => {
    const onConfirm = jest.fn();
    const onCancel = jest.fn();
    await render(
      <CopyMealModal
        visible
        mealName="午饭"
        selectedDate="2026-08-16"
        dayType="training"
        sources={[yesterday]}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />,
    );
    await fireEvent.press(screen.getByText("取消"));
    expect(onCancel).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
