import { Text, View } from "react-native";
import { round } from "@diet/domain";
import { font, radius } from "../theme/tokens";
import { useColors, useThemedStyles } from "../theme/useThemedStyles";

type Props = { label: string; value: number; target: number; color: string };

// 与 Web 版 Progress（.progress-row/.progress-track）一致：超标（>110%）变红。
export function Progress({ label, value, target, color }: Props) {
  const colors = useColors();
  const styles = useThemedStyles((c) => ({
    row: { gap: 6 },
    labelRow: { flexDirection: "row" as const, justifyContent: "space-between" as const, alignItems: "baseline" as const },
    label: { fontSize: font.eyebrow, color: c.muted, fontWeight: "600" as const },
    values: { fontSize: font.small, color: c.ink, fontWeight: "700" as const },
    danger: { color: c.red },
    track: { height: 8, borderRadius: radius.pill, backgroundColor: c.line, overflow: "hidden" as const },
    fill: { height: "100%" as const, borderRadius: radius.pill },
  }));
  const pct = target > 0 ? (value / target) * 100 : value > 0 ? 120 : 0;
  const over = pct > 110;
  return (
    <View style={styles.row}>
      <View style={styles.labelRow}>
        <Text style={styles.label}>{label}</Text>
        <Text style={[styles.values, over && styles.danger]}>
          {round(value, 1)} / {round(target, 1)}g
        </Text>
      </View>
      <View style={styles.track}>
        <View
          style={[styles.fill, { width: `${Math.min(pct, 100)}%`, backgroundColor: over ? colors.red : color }]}
        />
      </View>
    </View>
  );
}
