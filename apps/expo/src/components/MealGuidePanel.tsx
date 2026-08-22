import { useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { formatMealGuide, mealGuideToggleLabel, type MealGuide } from "@diet/domain";
import { colors, font, radius, spacing } from "../theme/tokens";

type Props = { mealName: string; guide: MealGuide };

export function MealGuidePanel({ mealName, guide }: Props) {
  const [expanded, setExpanded] = useState(false);
  const copy = formatMealGuide(guide);
  const label = mealGuideToggleLabel(mealName, expanded);

  function toggle() {
    setExpanded((current) => !current);
  }

  const webKeys =
    Platform.OS === "web"
      ? {
          onKeyDown: (event: { key: string; preventDefault: () => void }) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              toggle();
            }
          },
        }
      : {};

  return (
    <View>
      <Pressable
        style={styles.toggle}
        onPress={toggle}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={label}
        {...webKeys}
      >
        <Text style={styles.toggleText}>{expanded ? copy.toggleExpanded : copy.toggleCollapsed}</Text>
      </Pressable>
      {expanded ? (
        <View style={styles.body}>
          <Text style={styles.heading}>{copy.choicesLabel}</Text>
          {copy.choices.map((line) => (
            <Text key={line} style={styles.line}>
              {line}
            </Text>
          ))}
          <View style={styles.cautions}>
            <Text style={styles.heading}>{copy.cautionsLabel}</Text>
            {copy.cautions.map((line) => (
              <Text key={line} style={styles.line}>
                {line}
              </Text>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  toggle: {
    alignSelf: "flex-start",
    backgroundColor: colors.field,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  toggleText: { color: colors.ink, fontSize: 13, fontWeight: "700" },
  body: { gap: spacing.sm, marginTop: spacing.sm },
  heading: { fontSize: font.eyebrow, fontWeight: "800", letterSpacing: 1, color: colors.muted, textTransform: "uppercase" },
  line: { fontSize: font.small, lineHeight: 20, color: colors.ink },
  cautions: {
    backgroundColor: colors.dangerBg,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
});
