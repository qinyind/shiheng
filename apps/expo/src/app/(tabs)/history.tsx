import { useRouter, useFocusEffect } from "expo-router";
import { useCallback, useMemo } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { setStatusBarStyle } from "expo-status-bar";
import { round, todayString } from "@diet/domain";
import { formatDate } from "../../components/DayToolbar";
import { WeekSummaryCard } from "../../components/WeekSummaryCard";
import { WeightHistorySection } from "../../components/WeightHistorySection";
import { buildHistoryRows, useMealStore, weekSummaryFor, type HistoryRow } from "../../store/mealStore";
import type { Colors } from "../../theme/palettes";
import { radius, spacing } from "../../theme/tokens";
import { useThemedStyles } from "../../theme/useThemedStyles";

export default function HistoryScreen() {
  const styles = useThemedStyles(historyStyles);
  const router = useRouter();
  const entries = useMealStore((state) => state.entries);
  const dayTypes = useMealStore((state) => state.dayTypes);
  const dayTargets = useMealStore((state) => state.dayTargets);
  const profile = useMealStore((state) => state.profile);
  const setupCompleted = useMealStore((state) => state.setupCompleted);
  const trainingDaysPerWeek = useMealStore((state) => state.trainingDaysPerWeek);
  const setDate = useMealStore((state) => state.setDate);
  const weightLogs = useMealStore((state) => state.weightLogs);
  const upsertWeightLog = useMealStore((state) => state.upsertWeightLog);
  const removeWeightLog = useMealStore((state) => state.removeWeightLog);
  const insets = useSafeAreaInsets();

  useFocusEffect(
    useCallback(() => {
      setStatusBarStyle("dark");
    }, []),
  );

  // F0-05：冻结天用快照 target/planLabel；无快照的旧数据天标 recomputed（「按当前方案重算」）。
  const rows = useMemo<HistoryRow[]>(
    () => buildHistoryRows(entries, dayTypes, dayTargets, profile, { setupCompleted, trainingDaysPerWeek }),
    [entries, dayTypes, dayTargets, profile, setupCompleted, trainingDaysPerWeek],
  );

  const week = useMemo(
    () =>
      weekSummaryFor({
        entries,
        dayTypes,
        dayTargets,
        profile,
        setupCompleted,
        trainingDaysPerWeek,
        weightLogs,
      }),
    [entries, dayTypes, dayTargets, profile, setupCompleted, trainingDaysPerWeek, weightLogs],
  );

  function openRecord(dateKey: string) {
    setDate(dateKey);
    router.navigate("/");
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + 49 + spacing.lg }]}
      keyboardShouldPersistTaps="handled"
    >
      {setupCompleted ? <WeekSummaryCard summary={week} /> : null}
      <WeightHistorySection
        logs={weightLogs}
        today={todayString()}
        initialKg={profile.weight}
        onSave={(dateKey, kg) => upsertWeightLog({ dateKey, kg })}
        onRemove={removeWeightLog}
      />

      {rows.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyIcon}>○</Text>
          <Text style={styles.emptyTitle}>还没有历史记录</Text>
          <Text style={styles.emptyBody}>在任意一餐添加食物后，当天记录会自动保存在这里。</Text>
        </View>
      ) : (
        <View style={styles.list}>
          {rows.map((row) => {
            const proteinMet = row.target.protein > 0 && row.total.protein >= row.target.protein;
            return (
              <Pressable style={styles.row} key={row.dateKey} onPress={() => openRecord(row.dateKey)}>
                <View style={styles.rowLeft}>
                  <Text style={styles.rowDate}>{formatDate(row.dateKey).split(" ")[0]}</Text>
                  <Text style={styles.rowMeta}>{row.pending ? "待确认" : row.dayType === "training" ? "力训日" : "休息日"}</Text>
                  {row.recomputed ? (
                    <Text style={styles.rowTag}>按当前方案重算</Text>
                  ) : (
                    <Text style={styles.rowPlan} numberOfLines={1}>{row.planLabel}</Text>
                  )}
                </View>
                <View style={styles.rowMacros}>
                  <Text style={styles.rowMacro}>C {round(row.total.carbs)}g</Text>
                  <Text style={styles.rowMacro}>P {round(row.total.protein)}g</Text>
                  <Text style={styles.rowMacro}>F {round(row.total.fat)}g</Text>
                </View>
                <View style={styles.rowScore}>
                  <Text
                    style={[
                      styles.rowPct,
                      row.completion < 85 && styles.rowUnder,
                      row.completion > 110 && styles.rowOver,
                    ]}
                  >
                    {row.completion}%
                  </Text>
                  <Text style={styles.rowKcal}>{round(row.total.kcal)} kcal</Text>
                  {proteinMet ? (
                    <View style={styles.proteinBadge}>
                      <Text style={styles.proteinBadgeText}>蛋白达标</Text>
                    </View>
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
}

function historyStyles(colors: Colors) {
  return {
  screen: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.lg, gap: spacing.md },
  empty: { alignItems: "center", paddingVertical: 48, gap: 8 },
  emptyIcon: { fontSize: 34, color: colors.line },
  emptyTitle: { fontSize: 16, fontWeight: "800", color: colors.ink },
  emptyBody: { fontSize: 13, color: colors.muted, textAlign: "center" },
  list: { gap: 10 },
  row: { flexDirection: "row", alignItems: "center", backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: 14, gap: 10 },
  rowLeft: { flex: 1, gap: 2 },
  rowDate: { fontSize: 15, fontWeight: "800", color: colors.ink },
  rowMeta: { fontSize: 11, color: colors.muted },
  rowPlan: { fontSize: 11, color: colors.muted, marginTop: 1 },
  rowTag: {
    alignSelf: "flex-start",
    fontSize: 10,
    color: colors.muted,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    paddingVertical: 1,
    marginTop: 2,
  },
  rowMacros: { gap: 1, alignItems: "flex-end" },
  rowMacro: { fontSize: 12, color: colors.muted, fontVariant: ["tabular-nums"] },
  rowScore: { alignItems: "flex-end", gap: 1 },
  rowPct: { fontSize: 16, fontWeight: "800", color: colors.green },
  rowUnder: { color: colors.orange },
  rowOver: { color: colors.red },
  rowKcal: { fontSize: 11, color: colors.muted },
  proteinBadge: {
    backgroundColor: colors.successBg,
    borderWidth: 1,
    borderColor: colors.successBorder,
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    paddingVertical: 1,
    marginTop: 2,
  },
  proteinBadgeText: { fontSize: 10, fontWeight: "700", color: colors.green },
  };
}
