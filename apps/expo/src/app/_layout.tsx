import { useEffect } from "react";
import { Platform, Pressable, Text } from "react-native";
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
import { useColors } from "../theme/useThemedStyles";

function ModalCloseButton() {
  const router = useRouter();
  const colors = useColors();
  if (Platform.OS === "web") return null;
  return (
    <Pressable onPress={() => router.back()} hitSlop={8} accessibilityRole="button" accessibilityLabel="关闭">
      <Text style={{ color: colors.green, fontSize: 15, fontWeight: "700", paddingHorizontal: 4 }}>关闭</Text>
    </Pressable>
  );
}

export default function RootLayout() {
  const hydrate = useMealStore((state) => state.hydrate);
  const hydrated = useMealStore((state) => state.hydrated);
  const setupCompleted = useMealStore((state) => state.setupCompleted);
  const router = useRouter();
  const colors = useColors();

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
  const modalOptions = (title: string) => ({
    presentation: "modal" as const,
    headerShown: true,
    title,
    headerStyle: { backgroundColor: colors.card },
    headerTintColor: colors.ink,
    headerRight: () => <ModalCloseButton />,
  });

  return (
    <HydrationGate>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="add-food" options={modalOptions("添加食物")} />
        <Stack.Screen name="ai-analyze" options={modalOptions("AI 智能识餐")} />
        <Stack.Screen name="server-setup" options={modalOptions("服务器配对")} />
        <Stack.Screen name="data-rights" options={modalOptions("数据与隐私")} />
        <Stack.Screen name="feedback" options={modalOptions(formatUserFeedbackCopy().screenTitle)} />
        <Stack.Screen name="reminders" options={modalOptions("餐次提醒")} />
        <Stack.Screen name="setup" options={modalOptions("开始使用")} />
      </Stack>
    </HydrationGate>
  );
}
