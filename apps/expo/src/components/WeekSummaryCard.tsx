import { formatWeekSummary, type WeekSummary } from "@diet/domain";
import { StyleSheet, Text, View } from "react-native";
import { colors, font, radius, spacing } from "../theme/tokens";

type Props = { summary: WeekSummary };

export function WeekSummaryCard({ summary }: Props) {
  const copy = formatWeekSummary(summary);
  return (
    <View style={styles.card}>
      <Text style={styles.title}>{copy.title}</Text>
      <Text style={styles.range}>{copy.range}</Text>
      <Text style={styles.line}>{copy.logged}</Text>
      <Text style={styles.line}>{copy.active}</Text>
      <Text style={styles.line}>{copy.kcal}</Text>
      <Text style={styles.line}>{copy.protein}</Text>
      <Text style={styles.line}>{copy.mix}</Text>
      <Text style={styles.line}>{copy.trend}</Text>
      <Text style={styles.actionLabel}>{copy.actionLabel}</Text>
      <Text style={styles.action}>{copy.action}</Text>
      <Text style={styles.why}>{copy.why}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.panel,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  title: { fontSize: font.body, fontWeight: "800", color: colors.ink },
  range: { fontSize: font.small, color: colors.muted },
  line: { fontSize: font.small, color: colors.ink, lineHeight: 20 },
  actionLabel: {
    fontSize: font.eyebrow,
    fontWeight: "800",
    letterSpacing: 1,
    color: colors.muted,
    textTransform: "uppercase",
    marginTop: spacing.xs,
  },
  action: { fontSize: font.body, fontWeight: "800", color: colors.ink },
  why: { fontSize: font.small, color: colors.muted, lineHeight: 20 },
});
