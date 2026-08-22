import { StyleSheet, Text, View } from "react-native";
import { colors, font, radius, spacing } from "../theme/tokens";

type Props = {
  label: string;
};

export function LogFeedbackBar({ label }: Props) {
  return (
    <View style={styles.bar} pointerEvents="none" accessibilityLiveRegion="polite">
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    backgroundColor: colors.ink,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
    alignItems: "center",
  },
  label: { fontSize: font.small, fontWeight: "800", color: colors.heroText },
});
