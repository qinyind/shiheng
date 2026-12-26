/// <reference types="jest" />
import { fireEvent, render, screen } from "@testing-library/react-native";
import { RecordToMealModal } from "../components/RecordToMealModal";

const MEALS = [
  { id: "breakfast", name: "早饭", note: "", carbShare: 0.2, proteinShare: 0.2 },
  { id: "lunch", name: "午饭", note: "", carbShare: 0.35, proteinShare: 0.3 },
];

describe("RecordToMealModal", () => {
  test("标题横幅取消与确认（无 defaultGrams 不出步进器）", async () => {
    const onConfirm = jest.fn();
    const onCancel = jest.fn();
    await render(
      <RecordToMealModal
        visible
        foodName="熟米饭"
        selectedDate="2026-08-16"
        meals={MEALS}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />,
    );
    expect(screen.getByText("记录熟米饭")).toBeTruthy();
    expect(screen.getByText("将添加到 8月16日 周日")).toBeTruthy();
    expect(screen.queryByLabelText("增加50克")).toBeNull();
    await fireEvent.press(screen.getByText("取消"));
    expect(onCancel).toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText("添加到早饭"));
    expect(onConfirm).toHaveBeenCalledWith("breakfast");
  });

  test("传入 defaultGrams 时支持修改克数、快捷步进并回传", async () => {
    const onConfirm = jest.fn();
    await render(
      <RecordToMealModal
        visible
        foodName="全蛋"
        selectedDate="2026-08-16"
        meals={MEALS}
        defaultGrams={100}
        onCancel={jest.fn()}
        onConfirm={onConfirm}
      />,
    );
    const gramsInput = screen.getByLabelText("克数");
    expect(gramsInput.props.selectTextOnFocus).toBe(true);
    await fireEvent.press(screen.getByLabelText("增加50克"));
    expect(screen.getByLabelText("克数").props.value).toBe("150");
    await fireEvent.press(screen.getByLabelText("减少10克"));
    expect(screen.getByLabelText("克数").props.value).toBe("140");
    await fireEvent.changeText(gramsInput, "160");
    await fireEvent.press(screen.getByLabelText("添加到早饭"));
    expect(onConfirm).toHaveBeenCalledWith("breakfast", 160);
  });
});
