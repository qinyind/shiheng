import { Text, View } from "react-native";
import { font, radius, spacing } from "../theme/tokens";
import { useThemedStyles } from "../theme/useThemedStyles";

type Props = {
  label: string;
};

export function LogFeedbackBar({ label }: Props) {
  const styles = useThemedStyles((colors) => ({
    bar: {
      backgroundColor: colors.ink,
      borderRadius: radius.pill,
      paddingHorizontal: spacing.lg,
      paddingVertical: 10,
      alignItems: "center" as const,
    },
    label: { fontSize: font.small, fontWeight: "800" as const, color: colors.heroText },
  }));
  return (
    <View style={styles.bar} pointerEvents="none" accessibilityLiveRegion="polite">
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}
