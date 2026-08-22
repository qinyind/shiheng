import { StyleSheet, Text, View } from "react-native";
import { formatDaySummary, type DaySummary } from "@diet/domain";
import { colors, font, radius, spacing } from "../theme/tokens";

type Props = { summary: DaySummary };

function kcalColor(summary: DaySummary): string {
  if (summary.kcalBand === "high") return colors.red;
  if (summary.kcalBand === "low") return colors.orange;
  return colors.green;
}

export function DaySummaryCard({ summary }: Props) {
  const copy = formatDaySummary(summary);
  return (
    <View style={styles.card} accessible accessibilityLabel="今日总结">
      <Text style={styles.title}>{copy.title}</Text>
      <Text style={styles.line}>{copy.meals}</Text>
      <Text style={styles.line}>{copy.unrecorded}</Text>
      <Text style={[styles.line, styles.emphasis, { color: kcalColor(summary) }]}>{copy.kcal}</Text>
      <Text style={styles.line}>{copy.protein}</Text>
      <Text style={styles.line}>{copy.gap}</Text>
      <Text style={styles.actionLabel}>{copy.actionLabel}</Text>
      <Text style={styles.action}>{copy.action}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.panel,
    borderWidth: 1,
    borderColor: colors.line,
    marginHorizontal: spacing.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  title: { fontSize: font.body, fontWeight: "800", color: colors.ink },
  line: { fontSize: font.small, color: colors.ink, lineHeight: 20 },
  emphasis: { fontWeight: "800" },
  actionLabel: { fontSize: font.eyebrow, fontWeight: "800", letterSpacing: 1, color: colors.muted, textTransform: "uppercase", marginTop: spacing.xs },
  action: { fontSize: font.body, fontWeight: "800", color: colors.ink },
});
