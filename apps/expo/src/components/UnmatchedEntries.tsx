import { Pressable, Text, View } from "react-native";
import { formatEntrySourceLabel, resolveEntrySource, round, type SavedEntry } from "@diet/domain";
import { macroForSaved } from "../store/mealStore";
import { font, radius, spacing } from "../theme/tokens";
import { useThemedStyles } from "../theme/useThemedStyles";

type Props = {
  entries: SavedEntry[];
  onRemove: (entryID: string) => void;
  onEdit?: (entryID: string) => void;
};

// F0-07：方案切换后当前餐次列表里已不存在的 pre/post 条目。
// 不静默迁移（避免重分类历史记录），而是显式列出：仍计入全天总量、可逐条删除。
export function UnmatchedEntries({ entries, onRemove, onEdit }: Props) {
  const styles = useThemedStyles((colors) => ({
    card: {
      backgroundColor: colors.card,
      borderRadius: radius.panel,
      borderWidth: 1,
      borderColor: colors.line,
      marginHorizontal: spacing.lg,
      padding: spacing.lg,
      gap: spacing.sm,
    },
    title: { fontSize: font.body, fontWeight: "800" as const, color: colors.ink },
    note: { fontSize: 12, color: colors.muted, lineHeight: 18 },
    entry: { flexDirection: "row" as const, alignItems: "center" as const, gap: spacing.sm, backgroundColor: colors.field, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: 10, marginTop: spacing.sm },
    entryBody: { flex: 1, flexDirection: "row" as const, alignItems: "center" as const, gap: spacing.sm },
    entryLeft: { flex: 1, gap: 1 },
    entryName: { fontSize: 14, fontWeight: "600" as const, color: colors.ink },
    entryGrams: { fontSize: 11, color: colors.muted },
    entryMacro: { fontSize: 11, color: colors.muted, fontVariant: ["tabular-nums"] as const },
    entryRemove: { fontSize: 18, color: colors.red, paddingHorizontal: 4, fontWeight: "700" as const },
  }));
  return (
    <View style={styles.card}>
      <Text style={styles.title}>未匹配餐次的记录</Text>
      <Text style={styles.note}>这些记录来自切换方案前的餐次，仍计入全天总量。</Text>
      {entries.map((entry) => {
        const macro = macroForSaved(entry);
        const sourceLabel = formatEntrySourceLabel(resolveEntrySource(entry.source));
        const body = (
          <>
            <View style={styles.entryLeft}>
              <Text style={styles.entryName}>{entry.foodName}</Text>
              <Text style={styles.entryGrams}>
                {round(entry.grams)}g{sourceLabel ? ` · ${sourceLabel}` : ""}
              </Text>
            </View>
            <Text style={styles.entryMacro}>
              {round(macro.kcal)} kcal · C{round(macro.carbs)} P{round(macro.protein)} F{round(macro.fat)}
            </Text>
          </>
        );
        return (
          <View style={styles.entry} key={entry.id}>
            {onEdit ? (
              <Pressable style={styles.entryBody} onPress={() => onEdit(entry.id)} accessibilityLabel={`编辑${entry.foodName}`}>
                {body}
              </Pressable>
            ) : (
              <View style={styles.entryBody}>{body}</View>
            )}
            <Pressable onPress={() => onRemove(entry.id)} accessibilityLabel={`删除${entry.foodName}`}>
              <Text style={styles.entryRemove}>×</Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}
