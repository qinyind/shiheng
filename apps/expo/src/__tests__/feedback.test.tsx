/// <reference types="jest" />
import { render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { formatUserFeedbackCopy } from "@diet/domain";
import FeedbackScreen from "../app/feedback";

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn() }),
  useFocusEffect: (effect: () => void) => effect(),
  usePathname: () => "/feedback",
}));
jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { expoConfig: { version: "1.0.0" } },
}));

const SAFE_AREA_METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

describe("FeedbackScreen", () => {
  test("说明页展示四级和禁止句，没有外链按钮", async () => {
    const copy = formatUserFeedbackCopy();
    await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <FeedbackScreen />
      </SafeAreaProvider>,
    );

    expect(screen.getByText(copy.screenTitle)).toBeTruthy();
    expect(screen.getByText(copy.intro)).toBeTruthy();
    expect(screen.getByText(copy.noPii)).toBeTruthy();
    for (const item of copy.priorities) {
      expect(screen.getByText(item.label)).toBeTruthy();
      expect(screen.getByText(item.hint)).toBeTruthy();
    }
    expect(screen.getByText(copy.diagnostic)).toBeTruthy();
    expect(screen.getByText("版本 1.0.0 · ios")).toBeTruthy();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(screen.queryByText(/mailto:/i)).toBeNull();
    expect(screen.queryByText(/https?:\/\//i)).toBeNull();
  });
});
