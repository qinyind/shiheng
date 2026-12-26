import { beforeEach, describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "../App";

function renderApp() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  );
}

describe("Meal Meter v2 Web PWA Core Flows", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.location.hash = "";
  });

  it("renders Login without server URL input, enters Demo mode, and toggles 力训日/休息日", async () => {
    const user = userEvent.setup();
    renderApp();

    expect(screen.getByText("食衡")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/服务器|URL/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "演示数据快速预览" }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument();
    });

    // Strict 3-tab bottom nav naming (NEVER "副驾驶")
    expect(screen.getByRole("button", { name: "今日" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "助手" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "趋势" })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("副驾驶");

    // Toggle day type: 力训日 -> 休息日
    const dayToggle = screen.getByRole("button", { name: "切换力训日或休息日" });
    expect(dayToggle).toHaveTextContent("力训日");
    await user.click(dayToggle);
    await waitFor(() => {
      expect(dayToggle).toHaveTextContent("休息日");
    });
  });

  it("supports Assistant oil recalculation, provenance disclosure, and dual-flow Decide mode", async () => {
    const user = userEvent.setup();
    renderApp();
    await user.click(screen.getByRole("button", { name: "演示数据快速预览" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "助手" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "助手" })).toBeInTheDocument());

    // Verify zero double bottom bar (no main nav tabs on assistant view)
    expect(screen.queryByRole("navigation", { name: "主导航" })).not.toBeInTheDocument();

    // Oil toggle recalculates live kcal & fat
    const heavyKcal = Number(screen.getByTestId("draft-total-kcal").textContent?.replace(/,/g, ""));
    await user.click(screen.getByRole("button", { name: "过水" }));
    const rinsedKcal = Number(screen.getByTestId("draft-total-kcal").textContent?.replace(/,/g, ""));
    expect(rinsedKcal).toBeLessThan(heavyKcal);
    expect(screen.getByTestId("oil-note")).toHaveTextContent("已过水去油");

    // Provenance disclosure hidden by default, expands on click
    expect(screen.queryByText(/蒸煮得率 2.35/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /查看生熟折算与成分依据/ }));
    expect(screen.getAllByText(/蒸煮得率 2.35/).length).toBeGreaterThanOrEqual(1);

    // Switch to 此刻吃什么 mode
    await user.click(screen.getByRole("button", { name: "吃什么" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "此刻吃什么" })).toBeInTheDocument());
    expect(screen.getByRole("tab", { name: "冰箱凑一顿" })).toHaveAttribute("aria-selected", "true");
    await user.click(screen.getByRole("tab", { name: "拍菜单" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /白灼基围虾/ })).toBeInTheDocument();
    });
  });

  it("supports Recovery A/B/C radio selection and safety floor disclosure", async () => {
    const user = userEvent.setup();
    renderApp();
    await user.click(screen.getByRole("button", { name: "演示数据快速预览" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());

    // Open QuickLogSheet -> 聚餐恢复
    await user.click(screen.getByRole("button", { name: "记一笔" }));
    await waitFor(() => expect(screen.getByText("聚餐吃超了？去恢复")).toBeInTheDocument());
    await user.click(screen.getByText("聚餐吃超了？去恢复"));

    await waitFor(() => expect(screen.getByRole("heading", { name: "聚餐恢复" })).toBeInTheDocument());
    expect(screen.getByText(/全周预算仅多出/)).toBeInTheDocument();

    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(3);
    expect(radios[0]).toHaveAttribute("aria-checked", "true");

    await user.click(radios[1]);
    expect(radios[1]).toHaveAttribute("aria-checked", "true");

    await user.click(screen.getByRole("button", { name: /查看安全底线与折算说明/ }));
    expect(screen.getByText(/单日扣减封顶/)).toBeInTheDocument();
  });

  it("supports Trend memory editing and Profile settings without any 邀请码管理", async () => {
    const user = userEvent.setup();
    renderApp();
    await user.click(screen.getByRole("button", { name: "演示数据快速预览" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "今天" })).toBeInTheDocument());

    // Trend page
    await user.click(screen.getByRole("button", { name: "趋势" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "趋势" })).toBeInTheDocument());
    expect(screen.getByRole("img", { name: "20日平滑趋势体重曲线" })).toBeInTheDocument();
    expect(screen.getByText("饮食记忆")).toBeInTheDocument();

    // Edit memory
    await user.click(screen.getByRole("button", { name: "编辑" }));
    await user.click(screen.getByRole("button", { name: "保存记忆" }));
    await waitFor(() => expect(screen.getByText(/饮食记忆已更新/)).toBeInTheDocument());

    // Profile page
    await user.click(screen.getByRole("button", { name: "个人主页" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "我的" })).toBeInTheDocument());
    expect(screen.getByText("安全与数据")).toBeInTheDocument();
    expect(screen.getByText("恢复安全底线")).toBeInTheDocument();
    expect(screen.getByText("今日 AI 额度")).toBeInTheDocument();
    expect(screen.getByText("导出与隐私")).toBeInTheDocument();

    // Strictly zero 邀请码 or 副驾驶
    expect(document.body.textContent).not.toContain("邀请码");
    expect(document.body.textContent).not.toContain("副驾驶");

    // Open iOS Shortcuts Webhook modal
    await user.click(screen.getByText("体重自动同步"));
    await waitFor(() => {
      expect(screen.getByText("iOS 快捷指令 3 步配置")).toBeInTheDocument();
      expect(screen.getByText(/\/api\/v1\/webhooks\/weight\//)).toBeInTheDocument();
    });
  });
});
