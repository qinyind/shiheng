import { Platform, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Constants from "expo-constants";
import { formatUserFeedbackCopy } from "@diet/domain";
import type { Colors } from "../theme/palettes";
import { font, radius, spacing } from "../theme/tokens";
import { useThemedStyles } from "../theme/useThemedStyles";

function diagnosticLine(): string {
  const version = Constants.expoConfig?.version ?? "dev";
  return `版本 ${version} · ${Platform.OS}`;
}

export default function FeedbackScreen() {
  const styles = useThemedStyles(feedbackStyles);
  const insets = useSafeAreaInsets();
  const copy = formatUserFeedbackCopy();

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + spacing.lg }]}
    >
      <Text style={styles.title}>{copy.screenTitle}</Text>
      <Text style={styles.subtitle}>{copy.intro}</Text>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>{copy.noPii}</Text>
      </View>

      {copy.priorities.map((item) => (
        <View key={item.key} style={styles.card}>
          <Text style={styles.cardTitle}>{item.label}</Text>
          <Text style={styles.cardBody}>{item.hint}</Text>
        </View>
      ))}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>{copy.diagnostic}</Text>
        <Text style={styles.diagnostic}>{diagnosticLine()}</Text>
      </View>
    </ScrollView>
  );
}

function feedbackStyles(colors: Colors) {
  return {
  screen: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.lg, gap: spacing.md },
  title: { fontSize: font.h2, fontWeight: "800", color: colors.ink, letterSpacing: -0.3 },
  subtitle: { fontSize: font.small, color: colors.muted, lineHeight: 20 },
  card: { backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: spacing.lg, gap: spacing.sm },
  cardTitle: { fontSize: 15, fontWeight: "800", color: colors.ink },
  cardBody: { fontSize: font.small, color: colors.muted, lineHeight: 18 },
  diagnostic: { fontSize: font.small, color: colors.muted, fontVariant: ["tabular-nums"] },
  };
}
