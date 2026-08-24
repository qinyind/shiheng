import { Text, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { round } from "@diet/domain";
import { useColors, useThemedStyles } from "../theme/useThemedStyles";

type Props = { kcal: number; target: number; progress: number; size?: number };

// 热量环：react-native-svg 圆环（替代 Web 版 conic-gradient）。progress ∈ [0,1]。
// size 可调：今日页配额卡并排布局用 110，默认 140。
export function CalorieRing({ kcal, target, progress, size = 140 }: Props) {
  const colors = useColors();
  const styles = useThemedStyles((c) => ({
    wrap: { alignItems: "center" as const, justifyContent: "center" as const, position: "relative" as const },
    center: { position: "absolute" as const, alignItems: "center" as const },
    kcal: { color: c.ink, fontSize: 28, fontWeight: "800" as const, letterSpacing: -1 },
    over: { color: c.red },
    suffix: { color: c.muted, fontSize: 12, marginTop: 1 },
  }));
  const strokeWidth = 12;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(1, Math.max(0, progress));
  const over = progress > 1;
  return (
    <View style={styles.wrap}>
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <Circle cx={size / 2} cy={size / 2} r={radius} stroke={colors.line} strokeWidth={strokeWidth} fill="none" />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={over ? colors.red : colors.green}
          strokeWidth={strokeWidth}
          fill="none"
          strokeDasharray={`${circumference}`}
          strokeDashoffset={circumference * (1 - clamped)}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <View style={styles.center}>
        <Text style={[styles.kcal, over && styles.over]}>{round(kcal)}</Text>
        <Text style={styles.suffix}>/ {round(target)} kcal</Text>
      </View>
    </View>
  );
}
