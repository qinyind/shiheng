import { Pressable, Text, View } from "react-native";
import { shiftDate, type DayType } from "@diet/domain";
import { font, radius, spacing } from "../theme/tokens";
import { useThemedStyles } from "../theme/useThemedStyles";

// 供 history.tsx 复用：key "2026-08-06" → "8月6日 周四"。
export function formatDate(dateKey: string): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const weekdays = ["日", "一", "二", "三", "四", "五", "六"];
  const weekday = weekdays[new Date(year, month - 1, day).getDay()];
  return `${month}月${day}日 周${weekday}`;
}

type Props = {
  date: string;
  today: string;
  dayType: DayType;
  pending?: boolean;
  timingNone: boolean;
  canClear?: boolean;
  onDateChange: (date: string) => void;
  onDayTypeChange: (type: DayType) => void;
  onClear: () => void;
};

export function DayToolbar({ date, today, dayType, pending = false, timingNone, canClear = true, onDateChange, onDayTypeChange, onClear }: Props) {
  const styles = useThemedStyles((colors) => ({
    wrap: {
      backgroundColor: colors.card,
      borderRadius: radius.panel,
      borderWidth: 1,
      borderColor: colors.line,
      marginHorizontal: spacing.lg,
      padding: spacing.md,
      gap: spacing.sm,
    },
    dateRow: { flexDirection: "row" as const, alignItems: "center" as const, gap: spacing.md },
    step: { width: 34, height: 34, borderRadius: radius.sm, backgroundColor: colors.field, alignItems: "center" as const, justifyContent: "center" as const },
    stepText: { fontSize: 20, color: colors.ink, fontWeight: "700" as const, marginTop: -2 },
    dateLabelWrap: { flex: 1, alignItems: "center" as const, gap: 2 },
    dateLabel: { fontSize: font.body, fontWeight: "800" as const, color: colors.ink },
    dateMeta: { fontSize: font.eyebrow, color: colors.muted },
    today: { backgroundColor: colors.green, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 6 },
    todayText: { color: colors.white, fontSize: 12, fontWeight: "800" as const },
    controls: { flexDirection: "row" as const, alignItems: "center" as const, gap: spacing.sm },
    seg: { flex: 1, flexDirection: "row" as const, backgroundColor: colors.toggle, borderRadius: radius.pill, padding: 3, gap: 2 },
    segBtn: { flex: 1, alignItems: "center" as const, justifyContent: "center" as const, paddingVertical: 7, borderRadius: radius.pill },
    segBtnActive: { backgroundColor: colors.green },
    segText: { fontSize: 13, fontWeight: "700" as const, color: colors.muted },
    segTextActive: { color: colors.white },
    clear: { paddingHorizontal: 12, paddingVertical: 8 },
    clearText: { fontSize: 13, color: colors.red, fontWeight: "600" as const },
  }));
  const isToday = date === today;
  return (
    <View style={styles.wrap}>
      <View style={styles.dateRow}>
        <Pressable style={styles.step} onPress={() => onDateChange(shiftDate(date, -1))} accessibilityLabel="前一天">
          <Text style={styles.stepText}>‹</Text>
        </Pressable>
        <View style={styles.dateLabelWrap}>
          <Text style={styles.dateLabel} accessibilityLabel="当前日期">
            {formatDate(date)}
          </Text>
          {/* 有训练安排时日型已由下方切换段表达，避免「力训日」重复；无训练时才在此提示 */}
          {timingNone && <Text style={styles.dateMeta}>无训练安排</Text>}
        </View>
        <Pressable style={styles.step} onPress={() => onDateChange(shiftDate(date, 1))} accessibilityLabel="后一天">
          <Text style={styles.stepText}>›</Text>
        </Pressable>
        {/* F0-06：不在今天时提供一键回真实今天，翻历史后不必再点多次「后一天」 */}
        {!isToday && (
          <Pressable style={styles.today} onPress={() => onDateChange(today)} accessibilityLabel="回到今天">
            <Text style={styles.todayText}>今天</Text>
          </Pressable>
        )}
      </View>
      {(!timingNone || canClear) && (
        <View style={styles.controls}>
          {!timingNone && (
            <View style={styles.seg}>
              {(["training", "rest"] as DayType[]).map((type) => {
                const selected = !pending && dayType === type;
                return (
                  <Pressable
                    key={type}
                    style={[styles.segBtn, selected && styles.segBtnActive]}
                    onPress={() => onDayTypeChange(type)}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                  >
                    <Text style={[styles.segText, selected && styles.segTextActive]}>{type === "training" ? "力训日" : "休息日"}</Text>
                  </Pressable>
                );
              })}
            </View>
          )}
          {canClear && (
            <Pressable style={styles.clear} onPress={onClear}>
              <Text style={styles.clearText}>清空当天</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}
