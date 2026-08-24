import { Text, View } from "react-native";
import { formatDaySummary, type DaySummary } from "@diet/domain";
import { font, radius, spacing } from "../theme/tokens";
import { useColors, useThemedStyles } from "../theme/useThemedStyles";

type Props = { summary: DaySummary };

export function DaySummaryCard({ summary }: Props) {
  const colors = useColors();
  const styles = useThemedStyles((c) => ({
    card: {
      backgroundColor: c.card,
      borderRadius: radius.panel,
      borderWidth: 1,
      borderColor: c.line,
      marginHorizontal: spacing.lg,
      padding: spacing.lg,
      gap: spacing.sm,
    },
    title: { fontSize: font.body, fontWeight: "800" as const, color: c.ink },
    line: { fontSize: font.small, color: c.ink, lineHeight: 20 },
    emphasis: { fontWeight: "800" as const },
    actionLabel: { fontSize: font.eyebrow, fontWeight: "800" as const, letterSpacing: 1, color: c.muted, textTransform: "uppercase" as const, marginTop: spacing.xs },
    action: { fontSize: font.body, fontWeight: "800" as const, color: c.ink },
  }));
  const copy = formatDaySummary(summary);
  const kcalTint = summary.kcalBand === "high" ? colors.red : summary.kcalBand === "low" ? colors.orange : colors.green;
  return (
    <View style={styles.card} accessible accessibilityLabel="今日总结">
      <Text style={styles.title}>{copy.title}</Text>
      <Text style={styles.line}>{copy.meals}</Text>
      <Text style={styles.line}>{copy.unrecorded}</Text>
      <Text style={[styles.line, styles.emphasis, { color: kcalTint }]}>{copy.kcal}</Text>
      <Text style={styles.line}>{copy.protein}</Text>
      <Text style={styles.line}>{copy.gap}</Text>
      <Text style={styles.actionLabel}>{copy.actionLabel}</Text>
      <Text style={styles.action}>{copy.action}</Text>
    </View>
  );
}
