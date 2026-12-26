import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, Text, TextInput, View } from "react-native";
import type { MealPreset } from "@diet/domain";
import type { Colors } from "../theme/palettes";
import { font, radius, spacing } from "../theme/tokens";
import { useThemedStyles } from "../theme/useThemedStyles";
import { formatDate } from "./DayToolbar";

type Props = {
  visible: boolean;
  foodName: string;
  selectedDate: string;
  meals: MealPreset[];
  defaultGrams?: number;
  onCancel: () => void;
  onConfirm: (mealID: string, grams?: number) => void;
};

const GRAM_STEPS = [-50, -10, 10, 50] as const;

function parsedGrams(value: string): number {
  const grams = Number(value.trim().replace(",", "."));
  return Number.isFinite(grams) && grams > 0 ? grams : 0;
}

export function RecordToMealModal({ visible, foodName, selectedDate, meals, defaultGrams, onCancel, onConfirm }: Props) {
  const styles = useThemedStyles(recordToMealStyles);
  const [gramsText, setGramsText] = useState(() => String(defaultGrams ?? 100));

  useEffect(() => {
    if (visible) setGramsText(String(defaultGrams ?? 100));
  }, [visible, foodName, defaultGrams]);

  const gramsValue = parsedGrams(gramsText);
  const validGrams = defaultGrams === undefined || gramsValue > 0;
  const keyboardBehavior = Platform.OS === "ios" ? "padding" : Platform.OS === "android" ? "height" : undefined;

  function stepGrams(delta: number) {
    const next = Math.max(1, Math.round((gramsValue + delta) * 10) / 10);
    setGramsText(String(next));
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={keyboardBehavior}>
        <View style={styles.card}>
          <Text style={styles.title}>记录{foodName}</Text>
          <Text style={styles.banner}>将添加到 {formatDate(selectedDate)}</Text>
          {defaultGrams !== undefined ? (
            <>
              <View style={styles.gramRow}>
                <Text style={styles.gramLabel}>重量</Text>
                <View style={styles.gramsWrap}>
                  <TextInput
                    style={styles.gramsInput}
                    keyboardType="decimal-pad"
                    value={gramsText}
                    onChangeText={setGramsText}
                    selectTextOnFocus
                    accessibilityLabel="克数"
                  />
                  <Text style={styles.gramUnit}>克</Text>
                </View>
              </View>
              <View style={styles.stepRow}>
                {GRAM_STEPS.map((delta) => {
                  const label = `${delta > 0 ? `+${delta}` : delta}g`;
                  return (
                    <Pressable
                      key={delta}
                      style={styles.stepBtn}
                      onPress={() => stepGrams(delta)}
                      accessibilityRole="button"
                      accessibilityLabel={delta > 0 ? `增加${delta}克` : `减少${Math.abs(delta)}克`}
                    >
                      <Text style={styles.stepBtnText}>{label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : null}
          <View style={styles.meals}>
            {meals.map((meal) => (
              <Pressable
                key={meal.id}
                style={[styles.mealBtn, !validGrams && styles.mealBtnDisabled]}
                disabled={!validGrams}
                onPress={() => {
                  if (!validGrams) return;
                  if (defaultGrams !== undefined) onConfirm(meal.id, gramsValue);
                  else onConfirm(meal.id);
                }}
                accessibilityRole="button"
                accessibilityLabel={`添加到${meal.name}`}
              >
                <Text style={styles.mealBtnText}>添加到{meal.name}</Text>
              </Pressable>
            ))}
          </View>
          <Pressable style={styles.cancel} onPress={onCancel} accessibilityRole="button">
            <Text style={styles.cancelText}>取消</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function recordToMealStyles(colors: Colors) {
  return {
    backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "center", alignItems: "center", padding: spacing.xl },
    card: { backgroundColor: colors.card, borderRadius: radius.panel, borderWidth: 1, borderColor: colors.line, padding: spacing.xl, maxWidth: 400, width: "100%", gap: spacing.md },
    title: { fontSize: font.body, fontWeight: "800", color: colors.ink },
    banner: { fontSize: font.small, color: colors.muted, lineHeight: 19 },
    gramRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    gramLabel: { fontSize: font.eyebrow, fontWeight: "800", letterSpacing: 1, color: colors.muted, textTransform: "uppercase" },
    gramsWrap: { flexDirection: "row", alignItems: "center", gap: 4 },
    gramsInput: { width: 76, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 8, paddingVertical: 6, fontSize: 16, fontWeight: "700", color: colors.ink, backgroundColor: colors.field, textAlign: "center" },
    gramUnit: { fontSize: 12, color: colors.muted },
    stepRow: { flexDirection: "row", gap: 8 },
    stepBtn: { flex: 1, borderWidth: 1, borderColor: colors.line, borderRadius: radius.pill, backgroundColor: colors.field, paddingVertical: 6, alignItems: "center" },
    stepBtnText: { fontSize: 12, fontWeight: "700", color: colors.ink, fontVariant: ["tabular-nums"] },
    meals: { gap: 8 },
    mealBtn: { backgroundColor: colors.green, borderRadius: radius.md, paddingVertical: 12, alignItems: "center" },
    mealBtnDisabled: { opacity: 0.45 },
    mealBtnText: { color: colors.white, fontSize: 14, fontWeight: "800" },
    cancel: { backgroundColor: colors.field, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingVertical: 12, alignItems: "center" },
    cancelText: { color: colors.ink, fontSize: 14, fontWeight: "700" },
  };
}
