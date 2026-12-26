import { useMemo, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { round, scaleMacro, type Food, type Macro, type MealPreset, type SavedEntry } from "@diet/domain";
import type { Colors } from "../theme/palettes";
import { font, radius, spacing } from "../theme/tokens";
import { useColors, useThemedStyles } from "../theme/useThemedStyles";
import { formatDate } from "./DayToolbar";

type Props = {
  visible: boolean;
  entry: SavedEntry;
  selectedDate: string;
  meals: MealPreset[];
  foods: Food[];
  onCancel: () => void;
  onSave: (patch: { foodName: string; grams: number; mealID?: string; per100: Macro }) => void;
};

const GRAM_STEPS = [-50, -10, 10, 50] as const;

function parsedGrams(value: string): number {
  const grams = Number(value.trim().replace(",", "."));
  return Number.isFinite(grams) && grams > 0 ? grams : 0;
}

export function EditEntryModal({ visible, entry, selectedDate, meals, foods, onCancel, onSave }: Props) {
  const colors = useColors();
  const styles = useThemedStyles(editEntryStyles);
  const [foodName, setFoodName] = useState(entry.foodName);
  const [per100, setPer100] = useState(entry.per100);
  const [grams, setGrams] = useState(String(entry.grams));
  const [mealID, setMealID] = useState(entry.mealID);
  const [picking, setPicking] = useState(false);
  const [foodQuery, setFoodQuery] = useState("");

  const filteredFoods = useMemo(() => {
    const q = foodQuery.trim().toLowerCase();
    if (!q) return foods;
    return foods.filter((food) => food.name.toLowerCase().includes(q) || food.category.toLowerCase().includes(q));
  }, [foods, foodQuery]);

  const gramsValue = parsedGrams(grams);
  const preview = scaleMacro(per100, gramsValue);
  const canSave = gramsValue > 0 && foodName.trim().length > 0;
  const keyboardBehavior = Platform.OS === "ios" ? "padding" : Platform.OS === "android" ? "height" : undefined;

  function stepGrams(delta: number) {
    const next = Math.max(1, Math.round((gramsValue + delta) * 10) / 10);
    setGrams(String(next));
  }

  function pickFood(food: Food) {
    setFoodName(food.name);
    setPer100({ carbs: food.carbs, protein: food.protein, fat: food.fat, kcal: food.kcal });
    setPicking(false);
    setFoodQuery("");
  }

  function save() {
    if (!canSave) return;
    const hasValidMeal = meals.some((meal) => meal.id === mealID);
    onSave({
      foodName: foodName.trim(),
      grams: gramsValue,
      ...(hasValidMeal ? { mealID } : {}),
      per100,
    });
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={keyboardBehavior}>
        <View style={styles.card}>
          <Text style={styles.title}>编辑条目</Text>
          <Text style={styles.banner}>将改到 {formatDate(selectedDate)}</Text>

          <Text style={styles.foodName}>{foodName}</Text>
          <Pressable
            style={styles.swapBtn}
            onPress={() =>
              setPicking((open) => {
                if (open) setFoodQuery("");
                return !open;
              })
            }
            accessibilityRole="button"
            accessibilityLabel="更换食物"
          >
            <Text style={styles.swapText}>更换食物</Text>
          </Pressable>

          {picking ? (
            <View style={styles.pickerWrap}>
              <TextInput
                style={styles.searchInput}
                value={foodQuery}
                onChangeText={setFoodQuery}
                placeholder="搜索食物名称…"
                placeholderTextColor={colors.muted}
                accessibilityLabel="搜索食物"
              />
              <ScrollView style={styles.foodList} keyboardShouldPersistTaps="handled">
                {filteredFoods.length === 0 ? (
                  <Text style={styles.emptySearch}>没有匹配的食物</Text>
                ) : (
                  <View style={styles.chipWrap}>
                    {filteredFoods.map((food) => {
                      const selected = food.name === foodName;
                      return (
                        <Pressable
                          key={food.id}
                          style={[styles.chip, selected && styles.chipOn]}
                          onPress={() => pickFood(food)}
                          accessibilityRole="button"
                          accessibilityLabel={food.name}
                          accessibilityState={{ selected }}
                        >
                          <Text style={[styles.chipText, selected && styles.chipTextOn]}>{food.name}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </ScrollView>
            </View>
          ) : null}

          <View style={styles.gramRow}>
            <Text style={styles.label}>重量</Text>
            <View style={styles.gramsWrap}>
              <TextInput
                style={styles.grams}
                value={grams}
                onChangeText={setGrams}
                keyboardType="decimal-pad"
                selectTextOnFocus
                accessibilityLabel="克数"
              />
              <Text style={styles.gramsUnit}>克</Text>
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

          <Text style={styles.label}>餐次</Text>
          <View style={styles.chipWrap}>
            {meals.map((meal) => {
              const selected = meal.id === mealID;
              return (
                <Pressable
                  key={meal.id}
                  style={[styles.chip, selected && styles.chipOn]}
                  onPress={() => setMealID(meal.id)}
                  accessibilityRole="button"
                  accessibilityLabel={meal.name}
                  accessibilityState={{ selected }}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextOn]}>{meal.name}</Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.previewCard}>
            <Text style={styles.previewValue}>
              {round(preview.kcal)} kcal · C{round(preview.carbs)} P{round(preview.protein)} F{round(preview.fat)}
            </Text>
          </View>

          <View style={styles.actions}>
            <Pressable style={[styles.btn, styles.cancel]} onPress={onCancel} accessibilityRole="button">
              <Text style={styles.cancelText}>取消</Text>
            </Pressable>
            <Pressable
              style={[styles.btn, styles.confirm, !canSave && styles.confirmOff]}
              onPress={save}
              disabled={!canSave}
              accessibilityRole="button"
              accessibilityLabel={`保存${foodName}`}
            >
              <Text style={styles.confirmText}>保存</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function editEntryStyles(colors: Colors) {
  return {
    backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "center", alignItems: "center", padding: spacing.xl },
    card: { backgroundColor: colors.card, borderRadius: radius.panel, borderWidth: 1, borderColor: colors.line, padding: spacing.xl, maxWidth: 400, width: "100%", gap: spacing.md },
    title: { fontSize: font.body, fontWeight: "800", color: colors.ink },
    banner: { fontSize: font.small, color: colors.muted, lineHeight: 19 },
    foodName: { fontSize: 16, fontWeight: "700", color: colors.ink },
    swapBtn: { alignSelf: "flex-start", backgroundColor: colors.field, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 12, paddingVertical: 6 },
    swapText: { fontSize: 13, fontWeight: "700", color: colors.ink },
    pickerWrap: { gap: spacing.sm },
    searchInput: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 10, paddingVertical: 7, fontSize: 14, color: colors.ink, backgroundColor: colors.field },
    emptySearch: { fontSize: font.small, color: colors.muted, paddingVertical: 8 },
    foodList: { maxHeight: 160 },
    label: { fontSize: font.eyebrow, fontWeight: "800", letterSpacing: 1, color: colors.muted, textTransform: "uppercase" },
    gramRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    gramsWrap: { flexDirection: "row", alignItems: "center", gap: 4 },
    grams: { width: 76, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 8, paddingVertical: 6, fontSize: 16, fontWeight: "700", color: colors.ink, backgroundColor: colors.field, textAlign: "center" },
    gramsUnit: { fontSize: 12, color: colors.muted },
    stepRow: { flexDirection: "row", gap: 8 },
    stepBtn: { flex: 1, borderWidth: 1, borderColor: colors.line, borderRadius: radius.pill, backgroundColor: colors.field, paddingVertical: 6, alignItems: "center" },
    stepBtnText: { fontSize: 12, fontWeight: "700", color: colors.ink, fontVariant: ["tabular-nums"] },
    chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    chip: { borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.field, paddingHorizontal: 12, paddingVertical: 8 },
    chipOn: { backgroundColor: colors.successBg, borderColor: colors.green },
    chipText: { fontSize: 13, fontWeight: "700", color: colors.muted },
    chipTextOn: { color: colors.green },
    previewCard: { backgroundColor: colors.field, borderRadius: radius.md, padding: 12 },
    previewValue: { fontSize: 14, fontWeight: "800", color: colors.ink, fontVariant: ["tabular-nums"] },
    actions: { flexDirection: "row", gap: spacing.md, marginTop: spacing.sm },
    btn: { flex: 1, borderRadius: radius.md, paddingVertical: 12, alignItems: "center" },
    cancel: { backgroundColor: colors.field, borderWidth: 1, borderColor: colors.line },
    cancelText: { color: colors.ink, fontSize: 14, fontWeight: "700" },
    confirm: { backgroundColor: colors.green },
    confirmOff: { opacity: 0.45 },
    confirmText: { color: colors.white, fontSize: 14, fontWeight: "800" },
  };
}
