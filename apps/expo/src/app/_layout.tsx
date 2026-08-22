import { useEffect } from "react";
import { Stack, useRouter, type Href } from "expo-router";
import { formatUserFeedbackCopy } from "@diet/domain";
import "../global.css";
import { HydrationGate } from "../components/HydrationGate";
import { useDateContext } from "../hooks/useDateContext";
import { useLogFeedback } from "../hooks/useLogFeedback";
import { useReminders } from "../hooks/useReminders";
import { useSync } from "../hooks/useSync";
import { consumeSetupPresentation } from "../setup/presentation";
import { useMealStore } from "../store/mealStore";

export default function RootLayout() {
  const hydrate = useMealStore((state) => state.hydrate);
  const hydrated = useMealStore((state) => state.hydrated);
  const setupCompleted = useMealStore((state) => state.setupCompleted);
  const router = useRouter();

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (!hydrated) return;
    // 已完成也消耗会话名额：wipe 后本会话不再自动弹（横幅仍可打开）。
    if (setupCompleted) {
      consumeSetupPresentation();
      return;
    }
    if (!consumeSetupPresentation()) return;
    router.push("/setup" as Href);
  }, [hydrated, setupCompleted, router]);

  useSync();
  useDateContext();
  useReminders();
  useLogFeedback();

  // 不挂全局 <StatusBar>：它在 hydrate/useSync 触发的重渲染中反复断言 dark，
  // 会覆盖各 tab 页 useFocusEffect 设置的样式。各页自行 setStatusBarStyle，
  // 模态页（add-food/ai-analyze/server-setup）走原生 header，由系统配深色状态栏。
  return (
    <HydrationGate>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="add-food" options={{ presentation: "modal", headerShown: true, title: "添加食物" }} />
        <Stack.Screen name="ai-analyze" options={{ presentation: "modal", headerShown: true, title: "AI 智能识餐" }} />
        <Stack.Screen name="server-setup" options={{ presentation: "modal", headerShown: true, title: "服务器配对" }} />
        <Stack.Screen name="data-rights" options={{ presentation: "modal", headerShown: true, title: "数据与隐私" }} />
        <Stack.Screen name="feedback" options={{ presentation: "modal", headerShown: true, title: formatUserFeedbackCopy().screenTitle }} />
        <Stack.Screen name="reminders" options={{ presentation: "modal", headerShown: true, title: "餐次提醒" }} />
        <Stack.Screen name="setup" options={{ presentation: "modal", headerShown: true, title: "开始使用" }} />
      </Stack>
    </HydrationGate>
  );
}
