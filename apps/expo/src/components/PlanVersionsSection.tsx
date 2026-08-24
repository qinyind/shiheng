import { formatPlanVersionCopy, formatPlanVersionDate, type PlanVersion } from "@diet/domain";
import { Text, View } from "react-native";
import { font, radius, spacing } from "../theme/tokens";
import { useThemedStyles } from "../theme/useThemedStyles";

type Props = { versions: PlanVersion[] };

export function PlanVersionsSection({ versions }: Props) {
  const copy = formatPlanVersionCopy();
  const rows = [...versions].reverse();
  const styles = useThemedStyles((colors) => ({
    card: {
      backgroundColor: colors.card,
      borderRadius: radius.panel,
      borderWidth: 1,
      borderColor: colors.line,
      padding: spacing.lg,
      gap: spacing.sm,
    },
    title: { fontSize: font.eyebrow, fontWeight: "800" as const, letterSpacing: 1, color: colors.muted, textTransform: "uppercase" as const },
    empty: { fontSize: font.small, color: colors.muted, lineHeight: 20 },
    row: { gap: 2, paddingVertical: spacing.xs },
    date: { fontSize: font.small, color: colors.muted },
    plan: { fontSize: font.body, fontWeight: "800" as const, color: colors.ink },
    reason: { fontSize: font.small, color: colors.muted },
  }));
  return (
    <View style={styles.card}>
      <Text style={styles.title}>{copy.title}</Text>
      {rows.length === 0 ? (
        <Text style={styles.empty}>{copy.empty}</Text>
      ) : (
        rows.map((version) => (
          <View key={version.id} style={styles.row}>
            <Text style={styles.date}>{formatPlanVersionDate(version.effectiveDate)}</Text>
            <Text style={styles.plan}>{version.planLabel}</Text>
            <Text style={styles.reason}>{version.reason}</Text>
          </View>
        ))
      )}
    </View>
  );
}
