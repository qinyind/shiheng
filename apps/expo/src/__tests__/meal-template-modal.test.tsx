/// <reference types="jest" />
import { fireEvent, render, screen } from "@testing-library/react-native";
import { MealTemplateModal } from "../components/MealTemplateModal";
import type { SavedMealTemplate } from "@diet/domain";

const RICE = { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 };
const CHICKEN = { carbs: 0, protein: 25, fat: 4, kcal: 136 };
const MEAL_ENTRIES = [
  { foodName: "熟米饭", grams: 100, per100: RICE },
  { foodName: "熟鸡胸肉", grams: 150, per100: CHICKEN },
];
const TEMPLATE: SavedMealTemplate = {
  id: "t1",
  name: "训练午饭",
  dayType: "training",
  items: MEAL_ENTRIES,
};

const noop = {
  onCancel: jest.fn(),
  onSave: jest.fn(),
  onApply: jest.fn(),
  onUpdate: jest.fn(),
  onRemove: jest.fn(),
};

describe("MealTemplateModal", () => {
  test("有条目可保存这餐，空列表文案", async () => {
    const onSave = jest.fn();
    await render(
      <MealTemplateModal
        visible
        mealName="午饭"
        selectedDate="2026-08-16"
        dayType="training"
        mealEntries={MEAL_ENTRIES}
        templates={[]}
        {...noop}
        onSave={onSave}
      />,
    );
    expect(screen.getByText("保存这餐")).toBeTruthy();
    expect(screen.getByText("将保存 2 项")).toBeTruthy();
    expect(screen.getByText("还没有模板。记下这餐后可以存下来。")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("模板名称"), "训练午饭");
    await fireEvent.press(screen.getByLabelText("保存午饭模板"));
    expect(onSave).toHaveBeenCalledWith("训练午饭", "training");
  });

  test("已有模板时默认折叠保存表单，展开后可保存", async () => {
    const onSave = jest.fn();
    await render(
      <MealTemplateModal
        visible
        mealName="午饭"
        selectedDate="2026-08-16"
        dayType="training"
        mealEntries={MEAL_ENTRIES}
        templates={[TEMPLATE]}
        {...noop}
        onSave={onSave}
      />,
    );
    expect(screen.queryByText("保存这餐")).toBeNull();
    await fireEvent.press(screen.getByLabelText("保存当前这餐为模板"));
    expect(screen.getByText("保存这餐")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("模板名称"), "新午饭");
    await fireEvent.press(screen.getByLabelText("保存午饭模板"));
    expect(onSave).toHaveBeenCalledWith("新午饭", "training");
  });

  test("1-tap 直接加立即调用 onApply；匹配日型与餐名的模板排在最前", async () => {
    const onApply = jest.fn();
    const restDinner: SavedMealTemplate = {
      id: "t-rest",
      name: "休息晚饭",
      dayType: "rest",
      items: [{ foodName: "熟米饭", grams: 80, per100: RICE }],
    };
    const trainOther: SavedMealTemplate = {
      id: "t-other",
      name: "训练早饭",
      dayType: "training",
      items: [{ foodName: "熟米饭", grams: 90, per100: RICE }],
    };
    await render(
      <MealTemplateModal
        visible
        mealName="午饭"
        selectedDate="2026-08-16"
        dayType="training"
        mealEntries={[]}
        templates={[restDinner, trainOther, TEMPLATE]}
        {...noop}
        onApply={onApply}
      />,
    );
    const applyButtons = screen.getAllByText("直接加");
    expect(applyButtons).toHaveLength(3);
    const names = screen.getAllByText(/训练午饭|训练早饭|休息晚饭/).map((node) => node.props.children);
    expect(names[0]).toBe("训练午饭");
    await fireEvent.press(screen.getByLabelText("直接添加训练午饭"));
    expect(onApply).toHaveBeenCalledWith(MEAL_ENTRIES);
  });

  test("预览可去掉鸡胸、改米饭克数后加入", async () => {
    const onApply = jest.fn();
    await render(
      <MealTemplateModal
        visible
        mealName="午饭"
        selectedDate="2026-08-16"
        dayType="training"
        mealEntries={[]}
        templates={[TEMPLATE]}
        {...noop}
        onApply={onApply}
      />,
    );
    await fireEvent.press(screen.getByLabelText("加入训练午饭"));
    expect(screen.getByText("加入到午饭")).toBeTruthy();
    expect(screen.getByText("将添加到 8月16日 周日")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("选择熟鸡胸肉"));
    await fireEvent.changeText(screen.getByLabelText("熟米饭克数"), "150");
    await fireEvent.press(screen.getByLabelText("加入1项到午饭"));
    expect(onApply).toHaveBeenCalledWith([{ foodName: "熟米饭", grams: 150, per100: RICE }]);
  });

  test("预览中勾选行克数为 0 时提示将跳过，取消勾选后消失", async () => {
    await render(
      <MealTemplateModal
        visible
        mealName="午饭"
        selectedDate="2026-08-16"
        dayType="training"
        mealEntries={[]}
        templates={[TEMPLATE]}
        {...noop}
      />,
    );
    await fireEvent.press(screen.getByLabelText("加入训练午饭"));
    expect(screen.getByLabelText("熟米饭克数").props.selectTextOnFocus).toBe(true);
    await fireEvent.changeText(screen.getByLabelText("熟米饭克数"), "0");
    expect(screen.getByText("克数需大于 0，当前将跳过")).toBeTruthy();
    expect(screen.getByText("加入 1 项")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("选择熟米饭"));
    expect(screen.queryByText("克数需大于 0，当前将跳过")).toBeNull();
  });

  test("编辑只改名和日型", async () => {
    const onUpdate = jest.fn();
    await render(
      <MealTemplateModal
        visible
        mealName="午饭"
        selectedDate="2026-08-16"
        dayType="training"
        mealEntries={[]}
        templates={[TEMPLATE]}
        {...noop}
        onUpdate={onUpdate}
      />,
    );
    await fireEvent.press(screen.getByLabelText("编辑训练午饭"));
    await fireEvent.changeText(screen.getByLabelText("模板名称"), "休息午饭");
    await fireEvent.press(screen.getByLabelText("休息日"));
    await fireEvent.press(screen.getByLabelText("保存模板"));
    expect(onUpdate).toHaveBeenCalledWith("t1", "休息午饭", "rest");
  });

  test("删除走确认，不直接删", async () => {
    const onRemove = jest.fn();
    await render(
      <MealTemplateModal
        visible
        mealName="午饭"
        selectedDate="2026-08-16"
        dayType="training"
        mealEntries={[]}
        templates={[TEMPLATE]}
        {...noop}
        onRemove={onRemove}
      />,
    );
    await fireEvent.press(screen.getByLabelText("删除训练午饭"));
    expect(screen.getByText("删除模板？")).toBeTruthy();
    expect(screen.getByText("只删模板，已记录的餐食不会被删。")).toBeTruthy();
    expect(onRemove).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText("删除"));
    expect(onRemove).toHaveBeenCalledWith("t1");
  });
});
