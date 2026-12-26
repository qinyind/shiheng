import { useState } from "react";
import { useRouter } from "expo-router";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import {
  PLAN_OPTIONS,
  REST_MEALS,
  TRAINING_DAYS_OPTIONS,
  effectiveMealIdFor,
  planLabelFor,
  targetsFor,
  trainingMeals,
  validateProfileNumber,
  type Goal,
  type Profile,
  type ProfileNumberKey,
  type Sex,
  type Timing,
} from "@diet/domain";
import { SelectField, type SelectOption } from "../components/SelectField";
import { useMealStore } from "../store/mealStore";
import type { Colors } from "../theme/palettes";
import { font, radius, spacing } from "../theme/tokens";
import { useThemedStyles } from "../theme/useThemedStyles";

const BODY_FIELDS: Array<{ key: ProfileNumberKey; label: string; unit: string }> = [
  { key: "age", label: "年龄", unit: "岁" },
  { key: "height", label: "身高", unit: "cm" },
  { key: "weight", label: "体重", unit: "kg" },
];

export default function SetupScreen() {
  const styles = useThemedStyles(setupStyles);
  const router = useRouter();
  const store = useMealStore();
  const [goal, setGoal] = useState<Goal>(store.profile.goal);
  const [sex, setSex] = useState<Sex>(store.profile.sex);
  const [age, setAge] = useState(String(store.profile.age));
  const [height, setHeight] = useState(String(store.profile.height));
  const [weight, setWeight] = useState(String(store.profile.weight));
  const [days, setDays] = useState(store.trainingDaysPerWeek ?? 4);
  const [timing, setTiming] = useState<Timing>(store.profile.timing === "none" ? "beforeDinner" : store.profile.timing);

  const effectiveDays = goal === "gain" && days === 0 ? 4 : days;
  const effectiveTiming: Timing = effectiveDays === 0 ? "none" : timing;
  const draftValues: Record<ProfileNumberKey, string> = { age, height, weight, cardioDaily: String(store.profile.cardioDaily) };
  const errors = Object.fromEntries(BODY_FIELDS.map(({ key }) => [key, validateProfileNumber(key, draftValues[key])])) as Record<(typeof BODY_FIELDS)[number]["key"], string | null>;
  const canComplete = BODY_FIELDS.every(({ key }) => errors[key] === null);

  const preview: Profile = {
    ...store.profile,
    sex,
    age: Number(age.trim().replace(",", ".")),
    height: Number(height.trim().replace(",", ".")),
    weight: Number(weight.trim().replace(",", ".")),
    goal,
    timing: effectiveTiming,
  };
  const label = planLabelFor(preview);
  const trainTarget = targetsFor(preview, effectiveTiming === "none" ? "rest" : "training");
  const restTarget = targetsFor(preview, "rest");

  const planOptions: SelectOption[] = PLAN_OPTIONS.filter((option) => option.goal === goal && option.timing !== "none").map((option) => ({
    label: option.label,
    value: option.timing,
  }));
  const sexOptions: SelectOption[] = [
    { label: "男", value: "male" },
    { label: "女", value: "female" },
  ];

  function handleSkip() {
    store.skipSetup();
    router.back();
  }

  function handleComplete() {
    if (!canComplete) return;
    store.completeSetup({ profile: preview, trainingDaysPerWeek: effectiveDays });
    const meals = effectiveTiming === "none" ? REST_MEALS : trainingMeals(effectiveTiming);
    const mealID = effectiveMealIdFor(meals[0]?.id ?? "breakfast", meals.map((meal) => meal.id));
    router.replace({ pathname: "/add-food", params: { mealID } });
  }

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.kicker}>大约 60 秒</Text>
      <Text style={styles.title}>用真实资料计算目标</Text>
      <Text style={styles.lead}>先记下目标和身体数据。训练水平和日均有氧可稍后在「我的」页改。</Text>

      <Text style={styles.label}>目标</Text>
      <View style={styles.row}>
        <Chip label="减脂" selected={goal === "cut"} onPress={() => setGoal("cut")} />
        <Chip
          label="增肌"
          selected={goal === "gain"}
          onPress={() => {
            setGoal("gain");
            if (days === 0) setDays(4);
          }}
        />
      </View>

      <Text style={styles.label}>性别</Text>
      <SelectField value={sex} options={sexOptions} onChange={(value) => setSex(value as Sex)} />

      {BODY_FIELDS.map(({ key, label: fieldLabel, unit }) => {
        const error = errors[key];
        const value = key === "age" ? age : key === "height" ? height : weight;
        const setValue = key === "age" ? setAge : key === "height" ? setHeight : setWeight;
        return (
          <View key={key}>
            <Text style={styles.label}>{fieldLabel}</Text>
            <View style={[styles.numberBox, error && styles.numberBoxError]}>
              <TextInput
                style={styles.numberInput}
                keyboardType="decimal-pad"
                value={value}
                onChangeText={setValue}
                accessibilityLabel={fieldLabel}
              />
              <Text style={styles.unit}>{unit}</Text>
            </View>
            {error && <Text style={styles.fieldError}>{error}</Text>}
          </View>
        );
      })}

      <Text style={styles.label}>每周训练几天</Text>
      <View style={styles.row}>
        {TRAINING_DAYS_OPTIONS.filter((freq) => goal !== "gain" || freq > 0).map((freq) => (
          <Chip key={freq} label={freq === 0 ? "0 天" : `${freq} 天`} selected={effectiveDays === freq} onPress={() => setDays(freq)} />
        ))}
      </View>

      <Text style={styles.label}>通常训练时间</Text>
      {effectiveDays === 0 ? (
        <Text style={styles.locked}>无力训 → 按休息日分配三餐</Text>
      ) : (
        <SelectField value={effectiveTiming} options={planOptions} onChange={(value) => setTiming(value as Timing)} />
      )}

      <View style={styles.preview}>
        <Text style={styles.previewTitle}>{label}</Text>
        <Text style={styles.previewBody}>
          力训日 {Math.round(trainTarget.kcal)} kcal / 蛋白 {Math.round(trainTarget.protein)} g
          {"\n"}
          休息日 {Math.round(restTarget.kcal)} kcal / 蛋白 {Math.round(restTarget.protein)} g
        </Text>
        <Text style={styles.previewHint}>按目标和训练时间分配各餐，高级参数可稍后在我的页改。</Text>
      </View>

      <Pressable
        style={[styles.primary, !canComplete && styles.primaryDisabled]}
        onPress={handleComplete}
        disabled={!canComplete}
        accessibilityRole="button"
        accessibilityLabel="开始记录"
        accessibilityState={{ disabled: !canComplete }}
      >
        <Text style={styles.primaryText}>开始记录</Text>
      </Pressable>
      <Pressable style={styles.secondary} onPress={handleSkip} accessibilityRole="button" accessibilityLabel="先看看示例方案">
        <Text style={styles.secondaryText}>先看看示例方案</Text>
      </Pressable>
    </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const styles = useThemedStyles(setupStyles);
  return (
    <Pressable
      style={[styles.chip, selected && styles.chipOn]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
    >
      <Text style={[styles.chipText, selected && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

function setupStyles(colors: Colors) {
  return {
  screen: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.lg, gap: spacing.sm, paddingBottom: spacing.xl * 2 },
  kicker: { fontSize: font.eyebrow, color: colors.muted, fontWeight: "700" },
  title: { fontSize: font.h2, fontWeight: "800", color: colors.ink, letterSpacing: -0.3 },
  lead: { fontSize: font.small, color: colors.muted, lineHeight: 20, marginBottom: spacing.sm },
  label: { fontSize: font.small, fontWeight: "700", color: colors.ink, marginTop: spacing.sm },
  row: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: {
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  chipOn: { backgroundColor: colors.green, borderColor: colors.green },
  chipText: { fontSize: 13, fontWeight: "700", color: colors.ink },
  chipTextOn: { color: colors.white },
  numberBox: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.field,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: spacing.md,
  },
  numberBoxError: { borderColor: colors.red },
  numberInput: { flex: 1, height: 46, fontSize: 16, color: colors.ink },
  unit: { fontSize: 13, color: colors.muted, fontWeight: "600" },
  fieldError: { fontSize: 12, color: colors.red, marginTop: 4 },
  locked: { fontSize: font.small, color: colors.muted, lineHeight: 20 },
  preview: {
    backgroundColor: colors.formula,
    borderRadius: radius.panel,
    padding: spacing.md,
    gap: 6,
    marginTop: spacing.md,
  },
  previewTitle: { fontSize: font.body, fontWeight: "800", color: colors.ink },
  previewBody: { fontSize: font.small, color: colors.ink, lineHeight: 20 },
  previewHint: { fontSize: 12, color: colors.muted, lineHeight: 18 },
  primary: { backgroundColor: colors.green, borderRadius: radius.md, paddingVertical: 14, alignItems: "center", marginTop: spacing.md },
  primaryDisabled: { opacity: 0.45 },
  primaryText: { color: colors.white, fontSize: 15, fontWeight: "800" },
  secondary: { paddingVertical: 12, alignItems: "center" },
  secondaryText: { color: colors.muted, fontSize: 14, fontWeight: "700" },
  };
}
