/// <reference types="jest" />
import { fireEvent, render, screen } from "@testing-library/react-native";
import { MealCard } from "../components/MealCard";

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

const MEAL = { id: "lunch", name: "午饭", note: "主餐", carbShare: 0.35, proteinShare: 0.3 };
const TARGET = { carbs: 80, protein: 40, fat: 20, kcal: 660 };
const ENTRY = {
  id: "e1",
  dateKey: "2026-08-16",
  mealID: "lunch",
  foodName: "熟米饭",
  grams: 100,
  per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 },
};

describe("MealCard F1-04", () => {
  test("无 onTemplates 不出模板按钮", async () => {
    await render(
      <MealCard
        meal={MEAL}
        target={TARGET}
        entries={[ENTRY]}
        goal="cut"
        dayType="training"
        onAddFood={jest.fn()}
        onRemove={jest.fn()}
      />,
    );
    expect(screen.queryByLabelText("打开午饭模板")).toBeNull();
  });

  test("有 onTemplates 才出按钮并回传 mealID", async () => {
    const onTemplates = jest.fn();
    await render(
      <MealCard
        meal={MEAL}
        target={TARGET}
        entries={[ENTRY]}
        goal="cut"
        dayType="training"
        onAddFood={jest.fn()}
        onRemove={jest.fn()}
        onTemplates={onTemplates}
      />,
    );
    expect(screen.getByText("模板")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("打开午饭模板"));
    expect(onTemplates).toHaveBeenCalledWith("lunch");
  });
});

describe("MealCard F1-05", () => {
  test("无 onEdit 不出编辑行", async () => {
    await render(
      <MealCard
        meal={MEAL}
        target={TARGET}
        entries={[ENTRY]}
        goal="cut"
        dayType="training"
        onAddFood={jest.fn()}
        onRemove={jest.fn()}
      />,
    );
    expect(screen.queryByLabelText("编辑熟米饭")).toBeNull();
  });

  test("有 onEdit 才可点行，删除仍走 ×", async () => {
    const onEdit = jest.fn();
    const onRemove = jest.fn();
    await render(
      <MealCard
        meal={MEAL}
        target={TARGET}
        entries={[ENTRY]}
        goal="cut"
        dayType="training"
        onAddFood={jest.fn()}
        onRemove={onRemove}
        onEdit={onEdit}
      />,
    );
    await fireEvent.press(screen.getByLabelText("编辑熟米饭"));
    expect(onEdit).toHaveBeenCalledWith("e1");
    await fireEvent.press(screen.getByLabelText("删除熟米饭"));
    expect(onRemove).toHaveBeenCalledWith("e1");
  });
});
