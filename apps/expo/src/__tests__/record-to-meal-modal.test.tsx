/// <reference types="jest" />
import { fireEvent, render, screen } from "@testing-library/react-native";
import { RecordToMealModal } from "../components/RecordToMealModal";

const MEALS = [
  { id: "breakfast", name: "早饭", note: "", carbShare: 0.2, proteinShare: 0.2 },
  { id: "lunch", name: "午饭", note: "", carbShare: 0.35, proteinShare: 0.3 },
];

describe("RecordToMealModal", () => {
  test("标题横幅取消与确认", async () => {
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
    await fireEvent.press(screen.getByText("取消"));
    expect(onCancel).toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText("添加到早饭"));
    expect(onConfirm).toHaveBeenCalledWith("breakfast");
  });
});
