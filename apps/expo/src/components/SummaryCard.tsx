import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { round, type DayType, type Goal, type Macro } from "@diet/domain";
import { CalorieRing } from "./CalorieRing";
import { Progress } from "./Progress";
import { font, radius, spacing } from "../theme/tokens";
import { useColors, useThemedStyles } from "../theme/useThemedStyles";

type Props = {
  dayType: DayType;
  goal: Goal;
  consumed: Macro;
  target: Macro;
  footer?: ReactNode;
  example?: boolean;
  pending?: boolean;
};

// 配额汇总卡：左环 + 右进度条（并排压缩高度），底部可挂主操作（AI 识餐）。
export function SummaryCard({ dayType, goal, consumed, target, footer, example = false, pending = false }: Props) {
  const colors = useColors();
  const styles = useThemedStyles((c) => ({
    card: {
      backgroundColor: c.card,
      borderRadius: radius.panel,
      borderWidth: 1.5,
      borderColor: c.sumBorder,
      marginHorizontal: spacing.lg,
      padding: spacing.md,
      gap: spacing.sm,
    },
    head: { flexDirection: "row" as const, justifyContent: "space-between" as const, alignItems: "baseline" as const },
    title: { color: c.green, fontSize: font.body, fontWeight: "800" as const },
    subtitle: { color: c.muted, fontSize: font.eyebrow },
    body: { flexDirection: "row" as const, alignItems: "center" as const, gap: spacing.md },
    progressList: { flex: 1, gap: spacing.sm },
    footer: {
      borderTopWidth: 1,
      borderTopColor: c.line,
      paddingTop: spacing.sm,
    },
  }));
  const progress = target.kcal > 0 ? consumed.kcal / target.kcal : 0;
  const quota = goal === "cut" ? "减脂配额" : "增肌配额";
  const baseTitle = pending ? `待确认 · ${quota}` : `${dayType === "training" ? "力训日" : "休息日"} · ${quota}`;
  const title = example ? `示例 · ${baseTitle}` : baseTitle;
  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.subtitle}>{round(target.kcal)} kcal 全天目标</Text>
      </View>
      <View style={styles.body}>
        <CalorieRing kcal={consumed.kcal} target={target.kcal} progress={progress} size={110} />
        <View style={styles.progressList}>
          <Progress label="碳水" value={consumed.carbs} target={target.carbs} color={colors.carb} />
          <Progress label="蛋白质" value={consumed.protein} target={target.protein} color={colors.protein} />
          <Progress label="脂肪" value={consumed.fat} target={target.fat} color={colors.fat} />
        </View>
      </View>
      {footer && <View style={styles.footer}>{footer}</View>}
    </View>
  );
}
