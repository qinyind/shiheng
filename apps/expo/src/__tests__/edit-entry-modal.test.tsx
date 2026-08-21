/// <reference types="jest" />
import { fireEvent, render, screen } from "@testing-library/react-native";
import { EditEntryModal } from "../components/EditEntryModal";
import type { Food, MealPreset, SavedEntry } from "@diet/domain";

const RICE = { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 };
const CHICKEN = { carbs: 0, protein: 25, fat: 4, kcal: 136 };
const ENTRY: SavedEntry = {
  id: "e1",
  dateKey: "2026-08-16",
  mealID: "lunch",
  foodName: "熟米饭",
  grams: 100,
  per100: RICE,
};
const MEALS: MealPreset[] = [
  { id: "breakfast", name: "早饭", note: "常规早餐", carbShare: 0.2, proteinShare: 0.2 },
  { id: "lunch", name: "午饭", note: "其他餐", carbShare: 0.2, proteinShare: 0.3 },
  { id: "dinner", name: "晚饭 · 练后", note: "全天最大餐", carbShare: 0.35, proteinShare: 0.3 },
];
const FOODS: Food[] = [
  { id: "rice", name: "熟米饭", category: "主食", ...RICE },
  { id: "chicken", name: "熟鸡胸肉", category: "肉蛋奶", ...CHICKEN },
];

describe("EditEntryModal", () => {
  test("保存提交克数，取消不写", async () => {
    const onSave = jest.fn();
    const onCancel = jest.fn();
    await render(
      <EditEntryModal
        visible
        entry={ENTRY}
        selectedDate="2026-08-16"
        meals={MEALS}
        foods={FOODS}
        onCancel={onCancel}
        onSave={onSave}
      />,
    );
    expect(screen.getByText("编辑条目")).toBeTruthy();
    expect(screen.getByText("将改到 8月16日 周日")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("克数"), "150");
    await fireEvent.press(screen.getByLabelText("保存熟米饭"));
    expect(onSave).toHaveBeenCalledWith({ foodName: "熟米饭", grams: 150, mealID: "lunch", per100: RICE });

    onSave.mockClear();
    await fireEvent.press(screen.getByText("取消"));
    expect(onCancel).toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  test("更换食物成对带 per100", async () => {
    const onSave = jest.fn();
    await render(
      <EditEntryModal visible entry={ENTRY} selectedDate="2026-08-16" meals={MEALS} foods={FOODS} onCancel={jest.fn()} onSave={onSave} />,
    );
    await fireEvent.press(screen.getByLabelText("更换食物"));
    await fireEvent.press(screen.getByLabelText("熟鸡胸肉"));
    await fireEvent.press(screen.getByLabelText("保存熟鸡胸肉"));
    expect(onSave).toHaveBeenCalledWith({ foodName: "熟鸡胸肉", grams: 100, mealID: "lunch", per100: CHICKEN });
  });

  test("改餐次", async () => {
    const onSave = jest.fn();
    await render(
      <EditEntryModal visible entry={ENTRY} selectedDate="2026-08-16" meals={MEALS} foods={FOODS} onCancel={jest.fn()} onSave={onSave} />,
    );
    await fireEvent.press(screen.getByLabelText("晚饭 · 练后"));
    await fireEvent.press(screen.getByLabelText("保存熟米饭"));
    expect(onSave).toHaveBeenCalledWith({ foodName: "熟米饭", grams: 100, mealID: "dinner", per100: RICE });
  });

  test("0 克禁用保存", async () => {
    const onSave = jest.fn();
    await render(
      <EditEntryModal visible entry={ENTRY} selectedDate="2026-08-16" meals={MEALS} foods={FOODS} onCancel={jest.fn()} onSave={onSave} />,
    );
    await fireEvent.changeText(screen.getByLabelText("克数"), "0");
    await fireEvent.press(screen.getByLabelText("保存熟米饭"));
    expect(onSave).not.toHaveBeenCalled();
  });
});
