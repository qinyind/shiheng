import { Pressable, Text, View } from "react-native";
import { formatEntrySourceLabel, getRecommendation, guideForMeal, resolveEntrySource, round, type DayType, type Goal, type Macro, type MealPreset, type SavedEntry } from "@diet/domain";
import { MealGuidePanel } from "./MealGuidePanel";
import { macroForSaved, sumSaved } from "../store/mealStore";
import { font, radius, spacing } from "../theme/tokens";
import { useThemedStyles } from "../theme/useThemedStyles";

type Props = {
  meal: MealPreset;
  target: Macro;
  entries: SavedEntry[];
  goal: Goal;
  dayType: DayType;
  onAddFood: (mealID: string) => void;
  onRemove: (entryID: string) => void;
  onEdit?: (entryID: string) => void;
  onCopy?: (mealID: string) => void;
  onTemplates?: (mealID: string) => void;
  onQuickRecommend?: (mealID: string, foodId: string, grams: number) => void;
};

// 逐餐卡片：指南摘要 + 已记录食物 + 本餐目标余量 + 下一口建议（对应 Web 版 MealCard）。
export function MealCard({ meal, target, entries, goal, dayType, onAddFood, onRemove, onEdit, onCopy, onTemplates, onQuickRecommend }: Props) {
  const styles = useThemedStyles((colors) => ({
    card: {
      backgroundColor: colors.card,
      borderRadius: radius.panel,
      borderWidth: 1,
      borderColor: colors.line,
      marginHorizontal: spacing.lg,
      padding: spacing.lg,
      gap: spacing.md,
    },
    head: { flexDirection: "row" as const, alignItems: "flex-start" as const, justifyContent: "space-between" as const, gap: spacing.md },
    headText: { flex: 1, minWidth: 88, gap: 2 },
    mealName: { fontSize: font.body, fontWeight: "800" as const, color: colors.ink },
    mealNote: { fontSize: font.eyebrow, color: colors.muted },
    headActions: { flexDirection: "row" as const, flexWrap: "wrap" as const, justifyContent: "flex-end" as const, alignItems: "center" as const, gap: 8, flexShrink: 1 },
    copyBtn: { backgroundColor: colors.field, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 14, paddingVertical: 8 },
    copyBtnText: { color: colors.ink, fontSize: 13, fontWeight: "700" as const },
    addBtn: { backgroundColor: colors.green, borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 8 },
    addBtnText: { color: colors.white, fontSize: 13, fontWeight: "700" as const },
    guide: { fontSize: font.small, lineHeight: 20, color: colors.ink },
    entries: { gap: 8 },
    entry: { flexDirection: "row" as const, alignItems: "center" as const, gap: spacing.sm, backgroundColor: colors.field, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: 10 },
    entryBody: { flex: 1, flexDirection: "row" as const, alignItems: "center" as const, gap: spacing.sm },
    entryLeft: { flex: 1, gap: 1 },
    entryName: { fontSize: 14, fontWeight: "600" as const, color: colors.ink },
    entryGrams: { fontSize: 11, color: colors.muted },
    entryMacro: { fontSize: 11, color: colors.muted, fontVariant: ["tabular-nums"] as const },
    entryRemove: { fontSize: 18, color: colors.red, paddingHorizontal: 4, fontWeight: "700" as const },
    footer: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.md, gap: spacing.sm },
    remainRow: { flexDirection: "row" as const, justifyContent: "space-between" as const, alignItems: "baseline" as const },
    remainLabel: { fontSize: font.eyebrow, color: colors.muted, fontWeight: "600" as const },
    remainValue: { fontSize: font.eyebrow, color: colors.ink, fontWeight: "700" as const, fontVariant: ["tabular-nums"] as const },
    recommendation: { fontSize: 12, lineHeight: 18, color: colors.muted },
    recommendBtn: { flexDirection: "row" as const, alignItems: "center" as const, justifyContent: "space-between" as const, gap: spacing.sm },
    recommendBody: { flex: 1 },
    recommendCue: { fontSize: 12, fontWeight: "700" as const, color: colors.green },
  }));
  const guide = guideForMeal(meal, goal, dayType);
  const total = sumSaved(entries);
  const recommendation = getRecommendation(target, total, meal);
  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <View style={styles.headText}>
          <Text style={styles.mealName}>{meal.name}</Text>
          <Text style={styles.mealNote}>{meal.note}</Text>
        </View>
        <View style={styles.headActions}>
          {onTemplates ? (
            <Pressable style={styles.copyBtn} onPress={() => onTemplates(meal.id)} accessibilityLabel={`打开${meal.name}模板`}>
              <Text style={styles.copyBtnText}>模板</Text>
            </Pressable>
          ) : null}
          {onCopy ? (
            <Pressable style={styles.copyBtn} onPress={() => onCopy(meal.id)} accessibilityLabel={`复制到${meal.name}`}>
              <Text style={styles.copyBtnText}>复制</Text>
            </Pressable>
          ) : null}
          <Pressable style={styles.addBtn} onPress={() => onAddFood(meal.id)} accessibilityLabel={`在${meal.name}添加食物`}>
            <Text style={styles.addBtnText}>+ 添加</Text>
          </Pressable>
        </View>
      </View>

      <Text style={styles.guide}>{guide.summary}</Text>
      <MealGuidePanel mealName={meal.name} guide={guide} />

      {entries.length > 0 && (
        <View style={styles.entries}>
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
      )}

      <View style={styles.footer}>
        <View style={styles.remainRow}>
          <Text style={styles.remainLabel}>本餐余量</Text>
          <Text style={styles.remainValue}>
            C{round(target.carbs - total.carbs)} · P{round(target.protein - total.protein)} · F{round(target.fat - total.fat)}
          </Text>
        </View>
        {recommendation.foodId && recommendation.grams > 0 && onQuickRecommend ? (
          <Pressable
            style={styles.recommendBtn}
            onPress={() => onQuickRecommend(meal.id, recommendation.foodId, recommendation.grams)}
            accessibilityRole="button"
            accessibilityLabel={`按建议在${meal.name}添加`}
          >
            <Text style={[styles.recommendation, styles.recommendBody]}>{recommendation.text}</Text>
            <Text style={styles.recommendCue}>去添加 ↗</Text>
          </Pressable>
        ) : (
          <Text style={styles.recommendation}>{recommendation.text}</Text>
        )}
      </View>
    </View>
  );
}
