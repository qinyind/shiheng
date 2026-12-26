/// <reference types="jest" />
import { fireEvent, render, screen } from "@testing-library/react-native";
import { REST_MEALS } from "@diet/domain";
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

describe("MealCard F3-05", () => {
  test("ai source shows muted AI tag; manual and missing do not", async () => {
    await render(
      <MealCard
        meal={MEAL}
        target={TARGET}
        entries={[
          ENTRY,
          { ...ENTRY, id: "e2", foodName: "香蕉", grams: 80, source: "manual" },
          { ...ENTRY, id: "e3", foodName: "熟鸡胸肉", grams: 120, source: "ai" },
        ]}
        goal="cut"
        dayType="training"
        onAddFood={jest.fn()}
        onRemove={jest.fn()}
      />,
    );
    expect(screen.getByText("100g")).toBeTruthy();
    expect(screen.getByText("80g")).toBeTruthy();
    expect(screen.getByText("120g · AI")).toBeTruthy();
    expect(screen.queryByText("复制")).toBeNull();
    expect(screen.queryByText("模板")).toBeNull();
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

describe("MealCard F2-03", () => {
  const breakfast = REST_MEALS[0];
  const lunch = REST_MEALS[1];

  test("默认折叠：按钮未展开，不见推荐选择", async () => {
    await render(
      <MealCard
        meal={breakfast}
        target={TARGET}
        entries={[]}
        goal="cut"
        dayType="training"
        onAddFood={jest.fn()}
        onRemove={jest.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "展开早饭指南" }).props.accessibilityState).toEqual({ expanded: false });
    expect(screen.queryByText("推荐选择")).toBeNull();
    expect(screen.queryByText("注意事项")).toBeNull();
  });

  test("展开后可见锁定列表，再点收起", async () => {
    await render(
      <MealCard
        meal={breakfast}
        target={TARGET}
        entries={[]}
        goal="cut"
        dayType="training"
        onAddFood={jest.fn()}
        onRemove={jest.fn()}
      />,
    );
    await fireEvent.press(screen.getByRole("button", { name: "展开早饭指南" }));
    expect(screen.getByText("收起指南")).toBeTruthy();
    expect(screen.getByText("推荐选择")).toBeTruthy();
    expect(screen.getByText("注意事项")).toBeTruthy();
    expect(screen.getByText("主食任选：米饭/粥、馒头、切片面包、燕麦、薯类")).toBeTruthy();
    expect(screen.getByText("鸡蛋可以水煮、做茶叶蛋或鸡蛋羹，但不能用油煎蛋替代。")).toBeTruthy();
    expect(screen.getByRole("button", { name: "收起早饭指南" }).props.accessibilityState).toEqual({ expanded: true });
    expect(screen.getByText("+ 添加")).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "收起早饭指南" }));
    expect(screen.queryByText("推荐选择")).toBeNull();
    expect(screen.getByRole("button", { name: "展开早饭指南" }).props.accessibilityState).toEqual({ expanded: false });
  });

  test("展开早饭不影响午饭", async () => {
    await render(
      <>
        <MealCard
          meal={breakfast}
          target={TARGET}
          entries={[]}
          goal="cut"
          dayType="training"
          onAddFood={jest.fn()}
          onRemove={jest.fn()}
        />
        <MealCard
          meal={lunch}
          target={TARGET}
          entries={[]}
          goal="cut"
          dayType="training"
          onAddFood={jest.fn()}
          onRemove={jest.fn()}
        />
      </>,
    );
    await fireEvent.press(screen.getByRole("button", { name: "展开早饭指南" }));
    expect(screen.getByRole("button", { name: "展开午饭指南" }).props.accessibilityState).toEqual({ expanded: false });
    expect(screen.getByText("主食任选：米饭/粥、馒头、切片面包、燕麦、薯类")).toBeTruthy();
  });
});

describe("MealCard 快捷推荐", () => {
  test("未传 onQuickRecommend 时不显示去添加按钮", async () => {
    await render(
      <MealCard
        meal={MEAL}
        target={TARGET}
        entries={[]}
        goal="cut"
        dayType="training"
        onAddFood={jest.fn()}
        onRemove={jest.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "按建议在午饭添加" })).toBeNull();
    expect(screen.queryByText("去添加 ↗")).toBeNull();
  });

  test("传入 onQuickRecommend 时推荐区可点击并回传推荐食物与克数，且不显示本餐推荐前缀", async () => {
    const onQuickRecommend = jest.fn();
    await render(
      <MealCard
        meal={MEAL}
        target={TARGET}
        entries={[]}
        goal="cut"
        dayType="training"
        onAddFood={jest.fn()}
        onRemove={jest.fn()}
        onQuickRecommend={onQuickRecommend}
      />,
    );
    expect(screen.queryByText(/本餐推荐：/)).toBeNull();
    expect(screen.getByText("去添加 ↗")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "按建议在午饭添加" }));
    expect(onQuickRecommend).toHaveBeenCalledWith("lunch", "chicken", 160);
  });
});

