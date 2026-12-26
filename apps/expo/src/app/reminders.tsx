import { useCallback, useEffect, useState } from "react";
import { Platform, Pressable, ScrollView, Switch, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  MEAL_IDS,
  formatClock,
  formatReminderCopy,
  postClockFromTraining,
  preClockFromTraining,
  reminderEnableLabel,
  reminderTimeLabel,
  type ClockHM,
  type MealID,
  type ReminderPrefs,
} from "@diet/domain";
import { getReminderPermission, requestReminderPermission, syncScheduledReminders, type ReminderPermission } from "../api/notifications";
import { SelectField } from "../components/SelectField";
import { upcomingFiresFromStore, useMealStore } from "../store/mealStore";
import type { Colors } from "../theme/palettes";
import { font, radius, spacing } from "../theme/tokens";
import { useColors, useThemedStyles } from "../theme/useThemedStyles";

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => ({
  label: String(hour).padStart(2, "0"),
  value: String(hour),
}));
const MINUTE_OPTIONS = Array.from({ length: 60 }, (_, minute) => ({
  label: String(minute).padStart(2, "0"),
  value: String(minute),
}));
const QUICK_MINUTES = [0, 15, 30, 45] as const;
type ClockMealID = "breakfast" | "lunch" | "dinner" | "snack";
const CLOCK_MEALS: readonly ClockMealID[] = ["breakfast", "lunch", "dinner", "snack"];

function isClockMeal(id: MealID): id is ClockMealID {
  return (CLOCK_MEALS as readonly string[]).includes(id);
}

function TimeField({
  label,
  value,
  enabled = true,
  onChange,
}: {
  label: string;
  value: ClockHM;
  enabled?: boolean;
  onChange: (clock: ClockHM) => void;
}) {
  const styles = useThemedStyles(remindersStyles);
  return (
    <View style={[styles.timeRow, !enabled && styles.timeRowDimmed]}>
      <Text style={styles.timeLabel}>{reminderTimeLabel(label)}</Text>
      <View style={styles.timeFields}>
        <View style={styles.timeField}>
          <SelectField value={String(value.hour)} options={HOUR_OPTIONS} onChange={(next) => onChange({ ...value, hour: Number(next) })} />
        </View>
        <View style={styles.timeField}>
          <SelectField value={String(value.minute)} options={MINUTE_OPTIONS} onChange={(next) => onChange({ ...value, minute: Number(next) })} />
        </View>
      </View>
      <View style={styles.minuteChips}>
        {QUICK_MINUTES.map((minute) => {
          const padded = String(minute).padStart(2, "0");
          const active = value.minute === minute;
          return (
            <Pressable
              key={minute}
              style={[styles.minuteChip, active && styles.minuteChipActive]}
              onPress={() => onChange({ ...value, minute })}
              accessibilityRole="button"
              accessibilityLabel={`设${label}分钟为${padded}`}
              accessibilityState={{ selected: active }}
            >
              <Text style={[styles.minuteChipText, active && styles.minuteChipTextActive]}>:{padded}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export default function RemindersScreen() {
  const colors = useColors();
  const styles = useThemedStyles(remindersStyles);
  const insets = useSafeAreaInsets();
  const copy = formatReminderCopy();
  const prefs = useMealStore((state) => state.reminderPrefs);
  const setReminderPrefs = useMealStore((state) => state.setReminderPrefs);
  const [permission, setPermission] = useState<ReminderPermission>(Platform.OS === "web" ? "unsupported" : "undetermined");

  const refreshPermission = useCallback(() => {
    void getReminderPermission().then(setPermission);
  }, []);

  useEffect(() => {
    refreshPermission();
  }, [refreshPermission]);

  useFocusEffect(
    useCallback(() => {
      refreshPermission();
    }, [refreshPermission]),
  );

  function updatePrefs(updater: (current: ReminderPrefs) => ReminderPrefs) {
    setReminderPrefs(updater(useMealStore.getState().reminderPrefs));
  }

  async function toggleMeal(id: MealID, enabled: boolean) {
    updatePrefs((current) => ({
      ...current,
      mealEnabled: { ...current.mealEnabled, [id]: enabled },
    }));
    if (!enabled) return;
    try {
      const nextPermission = await requestReminderPermission();
      setPermission(nextPermission);
      if (nextPermission === "granted" && typeof syncScheduledReminders === "function") {
        void syncScheduledReminders(upcomingFiresFromStore(useMealStore.getState(), Date.now())).catch(() => undefined);
      }
    } catch {
      setPermission("denied");
    }
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
      {permission === "unsupported" ? (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>{copy.webBanner}</Text>
        </View>
      ) : null}
      {permission === "denied" ? (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>{copy.deniedBanner}</Text>
        </View>
      ) : null}

      <Text style={styles.section}>{copy.mealsSection}</Text>
      {MEAL_IDS.map((id) => {
        const label = copy.mealLabels[id];
        const enabled = prefs.mealEnabled[id];
        const derived =
          id === "pre" ? formatClock(preClockFromTraining(prefs.clocks.trainingStart)) : id === "post" ? formatClock(postClockFromTraining(prefs.clocks.trainingStart)) : null;
        return (
          <View key={id} style={styles.card}>
            <View style={styles.row}>
              <Text style={styles.mealName}>{label}</Text>
              <Switch
                value={enabled}
                onValueChange={(next) => {
                  void toggleMeal(id, next);
                }}
                trackColor={{ true: colors.green, false: colors.line }}
                thumbColor={colors.white}
                accessibilityRole="switch"
                accessibilityLabel={reminderEnableLabel(label, enabled)}
                accessibilityState={{ checked: enabled }}
              />
            </View>
            {isClockMeal(id) ? (
              <TimeField
                label={label}
                value={prefs.clocks[id]}
                enabled={enabled}
                onChange={(clock) => updatePrefs((current) => ({ ...current, clocks: { ...current.clocks, [id]: clock } }))}
              />
            ) : (
              <Text style={[styles.derived, !enabled && styles.timeRowDimmed]}>{derived}</Text>
            )}
          </View>
        );
      })}

      <Text style={styles.section}>{copy.trainingSection}</Text>
      <View style={styles.card}>
        <TimeField
          label={copy.trainingStartLabel}
          value={prefs.clocks.trainingStart}
          onChange={(clock) => updatePrefs((current) => ({ ...current, clocks: { ...current.clocks, trainingStart: clock } }))}
        />
        <Text style={styles.hint}>{copy.preOffsetHint}</Text>
        <Text style={styles.hint}>{copy.postOffsetHint}</Text>
      </View>

      <Text style={styles.section}>{copy.quietSection}</Text>
      <View style={styles.card}>
        <View style={styles.row}>
          <Text style={styles.mealName}>{copy.quietSection}</Text>
          <Switch
            value={prefs.quietHours.enabled}
            onValueChange={(enabled) => updatePrefs((current) => ({ ...current, quietHours: { ...current.quietHours, enabled } }))}
            trackColor={{ true: colors.green, false: colors.line }}
            thumbColor={colors.white}
            accessibilityRole="switch"
            accessibilityLabel={reminderEnableLabel(copy.quietSection, prefs.quietHours.enabled)}
            accessibilityState={{ checked: prefs.quietHours.enabled }}
          />
        </View>
        <TimeField
          label={copy.quietStartLabel}
          value={prefs.quietHours.start}
          enabled={prefs.quietHours.enabled}
          onChange={(clock) => updatePrefs((current) => ({ ...current, quietHours: { ...current.quietHours, start: clock } }))}
        />
        <TimeField
          label={copy.quietEndLabel}
          value={prefs.quietHours.end}
          enabled={prefs.quietHours.enabled}
          onChange={(clock) => updatePrefs((current) => ({ ...current, quietHours: { ...current.quietHours, end: clock } }))}
        />
        <Text style={styles.hint}>{copy.quietHint}</Text>
      </View>
    </ScrollView>
  );
}

function remindersStyles(colors: Colors) {
  return {
  screen: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.lg, gap: spacing.md },
  banner: {
    backgroundColor: colors.successBg,
    borderWidth: 1,
    borderColor: colors.successBorder,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  bannerText: { fontSize: font.small, color: colors.ink, lineHeight: 20 },
  section: { fontSize: font.eyebrow, fontWeight: "800", letterSpacing: 1, color: colors.muted, textTransform: "uppercase", marginTop: spacing.sm },
  card: { backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: spacing.lg, gap: spacing.md },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  mealName: { fontSize: 15, fontWeight: "800", color: colors.ink },
  derived: { fontSize: font.small, color: colors.muted, fontVariant: ["tabular-nums"] },
  hint: { fontSize: 12, color: colors.muted, lineHeight: 18 },
  timeRow: { gap: spacing.sm },
  timeRowDimmed: { opacity: 0.5 },
  timeLabel: { fontSize: font.eyebrow, fontWeight: "700", color: colors.muted },
  timeFields: { flexDirection: "row", gap: spacing.sm },
  timeField: { flex: 1 },
  minuteChips: { flexDirection: "row", gap: spacing.sm },
  minuteChip: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.field,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.pill,
    paddingVertical: 6,
  },
  minuteChipActive: { backgroundColor: colors.green, borderColor: colors.green },
  minuteChipText: { fontSize: 12, fontWeight: "700", color: colors.ink, fontVariant: ["tabular-nums"] },
  minuteChipTextActive: { color: colors.white },
  };
}
