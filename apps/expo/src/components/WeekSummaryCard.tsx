import { formatWeekSummary, type WeekSummary } from "@diet/domain";
import { Text, View } from "react-native";
import type { Colors } from "../theme/palettes";
import { font, radius, spacing } from "../theme/tokens";
import { useThemedStyles } from "../theme/useThemedStyles";

type Props = { summary: WeekSummary };

function dayBarPct(days: number): `${number}%` {
  const clamped = Math.max(0, Math.min(7, days));
  return `${Math.round((clamped / 7) * 100)}%`;
}

function weekSummaryStyles(colors: Colors) {
  return {
    card: {
      backgroundColor: colors.card,
      borderRadius: radius.panel,
      borderWidth: 1,
      borderColor: colors.line,
      padding: spacing.lg,
      gap: spacing.md,
    },
    header: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      justifyContent: "space-between" as const,
      gap: spacing.sm,
    },
    title: { fontSize: font.body, fontWeight: "800" as const, color: colors.ink },
    rangePill: {
      backgroundColor: colors.field,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: colors.line,
      paddingHorizontal: 10,
      paddingVertical: 3,
    },
    range: { fontSize: 12, fontWeight: "700" as const, color: colors.muted, fontVariant: ["tabular-nums"] as const },
    grid: { gap: spacing.sm },
    metricRow: { flexDirection: "row" as const, gap: spacing.sm },
    metricCard: {
      flex: 1,
      backgroundColor: colors.field,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.line,
      paddingHorizontal: spacing.md,
      paddingVertical: 10,
      gap: 6,
    },
    metricText: { fontSize: font.small, fontWeight: "700" as const, color: colors.ink, fontVariant: ["tabular-nums"] as const },
    track: {
      height: 3,
      borderRadius: radius.pill,
      backgroundColor: colors.line,
      overflow: "hidden" as const,
    },
    fill: {
      height: 3,
      borderRadius: radius.pill,
      backgroundColor: colors.green,
    },
    meta: { gap: 4 },
    metaText: { fontSize: font.small, color: colors.muted, lineHeight: 19, fontVariant: ["tabular-nums"] as const },
    callout: {
      backgroundColor: colors.successBg,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.successBorder,
      padding: spacing.md,
      gap: 4,
    },
    actionLabel: {
      fontSize: font.eyebrow,
      fontWeight: "800" as const,
      letterSpacing: 1,
      color: colors.green,
      textTransform: "uppercase" as const,
    },
    action: { fontSize: font.body, fontWeight: "800" as const, color: colors.ink },
    why: { fontSize: font.small, color: colors.muted, lineHeight: 20 },
  };
}

export function WeekSummaryCard({ summary }: Props) {
  const copy = formatWeekSummary(summary);
  const styles = useThemedStyles(weekSummaryStyles);
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title}>{copy.title}</Text>
        <View style={styles.rangePill}>
          <Text style={styles.range}>{copy.range}</Text>
        </View>
      </View>

      <View style={styles.grid}>
        <View style={styles.metricRow}>
          <View style={styles.metricCard}>
            <Text style={styles.metricText}>{copy.logged}</Text>
            <View style={styles.track}>
              <View style={[styles.fill, { width: dayBarPct(summary.loggedDays) }]} />
            </View>
          </View>
          <View style={styles.metricCard}>
            <Text style={styles.metricText}>{copy.active}</Text>
            <View style={styles.track}>
              <View style={[styles.fill, { width: dayBarPct(summary.activeDays) }]} />
            </View>
          </View>
        </View>
        <View style={styles.metricRow}>
          <View style={styles.metricCard}>
            <Text style={styles.metricText}>{copy.kcal}</Text>
            <View style={styles.track}>
              <View style={[styles.fill, { width: dayBarPct(summary.kcalInRangeDays) }]} />
            </View>
          </View>
          <View style={styles.metricCard}>
            <Text style={styles.metricText}>{copy.protein}</Text>
            <View style={styles.track}>
              <View style={[styles.fill, { width: dayBarPct(summary.proteinMetDays) }]} />
            </View>
          </View>
        </View>
      </View>

      <View style={styles.meta}>
        <Text style={styles.metaText}>{copy.mix}</Text>
        <Text style={styles.metaText}>{copy.trend}</Text>
      </View>

      <View style={styles.callout}>
        <Text style={styles.actionLabel}>{copy.actionLabel}</Text>
        <Text style={styles.action}>{copy.action}</Text>
        <Text style={styles.why}>{copy.why}</Text>
      </View>
    </View>
  );
}
