import { type ReactNode, useEffect } from "react";
import { ActivityIndicator, Platform, Text, View } from "react-native";
import { useMealStore } from "../store/mealStore";
import { font, radius, spacing } from "../theme/tokens";
import { useColors, useThemedStyles } from "../theme/useThemedStyles";

function WebThemeSync() {
  const colors = useColors();
  useEffect(() => {
    if (Platform.OS !== "web" || typeof document === "undefined") return;
    document.body.style.background = colors.paper;
    document.body.style.color = colors.ink;
  }, [colors]);
  return null;
}

// hydration 门控：store 未从磁盘恢复前不渲染业务内容，避免首屏闪默认空态、窗口内编辑被覆盖。
// 加载视图刻意不含「食衡」品牌字，避免 E2E 首页就绪断言（等「食衡」）提前命中加载态。
export function HydrationGate({ children }: { children: ReactNode }) {
  const hydrated = useMealStore((state) => state.hydrated);
  const colors = useColors();
  const styles = useThemedStyles((c) => ({
    screen: {
      flex: 1,
      backgroundColor: c.paper,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      gap: spacing.md,
    },
    brandMark: {
      width: 40,
      height: 40,
      borderRadius: radius.md,
      backgroundColor: c.lime,
      marginBottom: spacing.xs,
    },
    text: { fontSize: font.small, color: c.muted },
  }));

  if (!hydrated) {
    return (
      <View style={styles.screen} accessibilityLabel="加载中">
        <View style={styles.brandMark} />
        <ActivityIndicator color={colors.green} />
        <Text style={styles.text}>正在加载…</Text>
      </View>
    );
  }
  return (
    <>
      <WebThemeSync />
      {children}
    </>
  );
}
