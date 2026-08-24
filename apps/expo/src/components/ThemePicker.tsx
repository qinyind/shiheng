import { Pressable, Text, View } from "react-native";
import { useMealStore } from "../store/mealStore";
import { THEME_CATALOG } from "../theme/palettes";
import { font, radius, spacing } from "../theme/tokens";
import { useColors, useThemedStyles } from "../theme/useThemedStyles";

export function ThemePicker() {
  const themeId = useMealStore((state) => state.themeId);
  const setThemeId = useMealStore((state) => state.setThemeId);
  const colors = useColors();
  const styles = useThemedStyles((c) => ({
    card: {
      backgroundColor: c.card,
      borderRadius: radius.panel,
      borderWidth: 1,
      borderColor: c.line,
      padding: spacing.md,
      gap: spacing.sm,
    },
    title: { fontSize: font.body, fontWeight: "800" as const, color: c.ink },
    body: { fontSize: font.small, color: c.muted, lineHeight: 19 },
    grid: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: spacing.sm, marginTop: spacing.sm },
    cell: { width: "23%", minWidth: 72, alignItems: "center" as const, gap: 6, paddingVertical: 4 },
    swatch: { width: 36, height: 36, borderRadius: radius.pill, borderWidth: 2 },
    name: { fontSize: 11, fontWeight: "700" as const, color: c.ink, textAlign: "center" as const },
  }));

  return (
    <View style={styles.card}>
      <Text style={styles.title}>外观</Text>
      <Text style={styles.body}>点选即时生效，保存在本机。</Text>
      <View style={styles.grid}>
        {THEME_CATALOG.map((theme) => {
          const selected = theme.id === themeId;
          return (
            <Pressable
              key={theme.id}
              style={styles.cell}
              onPress={() => setThemeId(theme.id)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={theme.name}
            >
              <View
                style={[
                  styles.swatch,
                  {
                    backgroundColor: theme.colors.green,
                    borderColor: selected ? colors.ink : theme.colors.line,
                  },
                ]}
              />
              <Text style={styles.name} numberOfLines={2}>
                {theme.name}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
