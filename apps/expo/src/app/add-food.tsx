import { useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { effectiveMealIdFor, foodNameKey, getRecommendation, gramsForFood, isFavorite, resolveFoodId, round, scaleMacro, sumMacros, targetForMeal, todayString, type Food, type Macro, type RecentFood } from "@diet/domain";
import { formatDate } from "../components/DayToolbar";
import { availableFoods, dailyTarget, favoriteFoods, mealsFor, recentsForMeal, sumSaved, useMealStore } from "../store/mealStore";
import type { Colors } from "../theme/palettes";
import { font, radius, spacing } from "../theme/tokens";
import { useColors, useThemedStyles } from "../theme/useThemedStyles";

type CustomDraft = { name: string; carbs: string; protein: string; fat: string; kcal: string; grams: string };
type BasketItem = { key: string; foodName: string; grams: string; per100: Macro };

const CUSTOM_ID = "__custom__";

type FoodChipProps = {
  food: Food;
  selected: boolean;
  favorited: boolean;
  caption?: string;
  onSelect: () => void;
  onToggleFavorite: () => void;
};

function FoodChip({ food, selected, favorited, caption, onSelect, onToggleFavorite }: FoodChipProps) {
  const colors = useColors();
  const styles = useThemedStyles(addFoodStyles);
  const starColor = selected ? colors.white : favorited ? colors.green : colors.muted;
  return (
    <Pressable
      style={[styles.chip, selected && styles.chipSelected]}
      onPress={onSelect}
      accessibilityLabel={food.name}
    >
      <View style={styles.chipHeader}>
        <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{food.name}</Text>
        <Pressable
          onPress={onToggleFavorite}
          hitSlop={8}
          accessibilityLabel={favorited ? `取消收藏${food.name}` : `收藏${food.name}`}
        >
          <Text style={[styles.chipStar, { color: starColor }]}>{favorited ? "★" : "☆"}</Text>
        </Pressable>
      </View>
      <Text style={[styles.chipMacro, selected && styles.chipMacroSelected]}>
        {caption ?? `${round(food.kcal)} kcal/100g`}
      </Text>
    </Pressable>
  );
}

function per100Of(food: Food): Macro {
  return { carbs: food.carbs, protein: food.protein, fat: food.fat, kcal: food.kcal };
}

function parsedGrams(value: string): number {
  const grams = Number(value);
  return Number.isFinite(grams) && grams > 0 ? grams : 0;
}

export default function AddFoodScreen() {
  const colors = useColors();
  const styles = useThemedStyles(addFoodStyles);
  const router = useRouter();
  const { mealID } = useLocalSearchParams<{ mealID: string }>();
  const mealId = typeof mealID === "string" ? mealID : "";

  const store = useMealStore();
  const meals = mealsFor(store);
  const target = dailyTarget(store);
  const foods = availableFoods(store);
  const starred = favoriteFoods(store);

  const effectiveMealId = effectiveMealIdFor(mealId, meals.map((meal) => meal.id));
  const entries = store.entries.filter((entry) => entry.dateKey === store.selectedDate && entry.mealID === effectiveMealId);

  const meal = meals.find((item) => item.id === effectiveMealId) ?? meals[0];
  const mealTarget = targetForMeal(target, meal);
  const recommendation = getRecommendation(mealTarget, sumSaved(entries), meal);
  const recents = recentsForMeal(store, effectiveMealId);

  function foodFromRecent(recent: RecentFood): Food {
    const match = foods.find((food) => foodNameKey(food.name) === recent.key);
    if (match) return match;
    return { id: `snapshot-${recent.key}`, name: recent.foodName, category: "我的食材", ...recent.per100 };
  }

  const recentFoods = recents.map(foodFromRecent);
  const isToday = store.selectedDate === todayString();

  const [basket, setBasket] = useState<BasketItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [custom, setCustom] = useState<CustomDraft>({ name: "", carbs: "0", protein: "0", fat: "0", kcal: "", grams: "100" });

  const categories = useMemo(() => {
    const map = new Map<string, Food[]>();
    for (const food of foods) {
      if (!map.has(food.category)) map.set(food.category, []);
      map.get(food.category)!.push(food);
    }
    return [...map.entries()];
  }, [foods]);

  function inBasket(name: string): boolean {
    return basket.some((item) => item.key === foodNameKey(name));
  }

  function upsertFood(food: Food, grams: number) {
    const key = foodNameKey(food.name);
    const nextGrams = String(Math.max(1, Math.round(grams)));
    setSelectedId(food.id);
    setBasket((current) => {
      if (current.some((item) => item.key === key)) return current;
      return [...current, { key, foodName: food.name, grams: nextGrams, per100: per100Of(food) }];
    });
  }

  function selectFood(food: Food) {
    upsertFood(food, gramsForFood(food.name, store.defaultPortions, food));
  }

  function applyRecommendation() {
    const food = resolveFoodId(foods, recommendation.foodId);
    if (!food) return;
    const grams = Math.max(1, recommendation.grams);
    const key = foodNameKey(food.name);
    setSelectedId(food.id);
    setBasket((current) => {
      const existing = current.find((item) => item.key === key);
      if (existing) {
        return current.map((item) => (item.key === key ? { ...item, grams: String(grams), per100: per100Of(food) } : item));
      }
      return [...current, { key, foodName: food.name, grams: String(grams), per100: per100Of(food) }];
    });
  }

  function customPer100(): Macro {
    const carbs = Number(custom.carbs) || 0;
    const protein = Number(custom.protein) || 0;
    const fat = Number(custom.fat) || 0;
    return {
      carbs,
      protein,
      fat,
      kcal: Number(custom.kcal) || carbs * 4 + protein * 4 + fat * 9,
    };
  }

  function addCustom() {
    const name = custom.name.trim() || "自定义食物";
    const grams = parsedGrams(custom.grams);
    if (grams <= 0) return;
    const key = foodNameKey(name);
    const per100 = customPer100();
    setBasket((current) => {
      if (current.some((item) => item.key === key)) {
        return current.map((item) => (item.key === key ? { ...item, foodName: name, grams: String(grams), per100 } : item));
      }
      return [...current, { key, foodName: name, grams: String(grams), per100 }];
    });
    setSelectedId(null);
  }

  function setItemGrams(key: string, grams: string) {
    setBasket((current) => current.map((item) => (item.key === key ? { ...item, grams } : item)));
  }

  function removeItem(key: string) {
    setBasket((current) => current.filter((item) => item.key !== key));
  }

  const ready = basket
    .map((item) => ({ foodName: item.foodName, grams: parsedGrams(item.grams), per100: item.per100, key: item.key }))
    .filter((item) => item.grams > 0 && item.foodName.trim());
  const count = ready.length;
  const preview = sumMacros(
    ready.map((item) => ({ id: item.key, foodId: item.key, name: item.foodName, grams: item.grams, per100: item.per100 })),
  );

  function add() {
    if (count === 0) return;
    store.copyMealEntries(
      effectiveMealId,
      ready.map((item) => ({ foodName: item.foodName, grams: item.grams, per100: item.per100 })),
      "manual",
    );
    router.back();
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={[styles.dateBanner, !isToday && styles.dateBannerHistory]}>
        <Text style={[styles.dateBannerText, !isToday && styles.dateBannerTextHistory]}>记录到 {formatDate(store.selectedDate)}</Text>
      </View>
      <Text style={styles.mealName}>{meal.name}</Text>
      <Text style={styles.mealNote}>{meal.note}</Text>

      <Pressable style={styles.recRow} onPress={applyRecommendation}>
        <Text style={styles.recSpark}>✦</Text>
        <Text style={styles.recText}>
          <Text style={styles.recTitle}>本餐推荐：</Text>
          {recommendation.text}
        </Text>
        <Text style={styles.recArrow}>↗</Text>
      </Pressable>

      {recentFoods.length > 0 && (
        <View>
          <Text style={styles.groupLabel}>最近</Text>
          <View style={styles.chipWrap}>
            {recentFoods.map((food, index) => (
              <FoodChip
                key={`recent-${food.id}`}
                food={food}
                selected={inBasket(food.name)}
                favorited={isFavorite(food.name, store.favorites)}
                caption={`${Math.round(recents[index].grams)}g`}
                onSelect={() => upsertFood(food, recents[index].grams)}
                onToggleFavorite={() => store.toggleFavorite(food.name)}
              />
            ))}
          </View>
        </View>
      )}

      {starred.length > 0 && (
        <View>
          <Text style={styles.groupLabel}>收藏</Text>
          <View style={styles.chipWrap}>
            {starred.map((food) => (
              <FoodChip
                key={`fav-${food.id}`}
                food={food}
                selected={inBasket(food.name)}
                favorited
                onSelect={() => selectFood(food)}
                onToggleFavorite={() => store.toggleFavorite(food.name)}
              />
            ))}
          </View>
        </View>
      )}

      <Text style={styles.groupLabel}>选择食物</Text>
      {categories.map(([category, items]) => (
        <View key={category}>
          <Text style={styles.categoryTitle}>{category}</Text>
          <View style={styles.chipWrap}>
            {items.map((food) => (
              <FoodChip
                key={food.id}
                food={food}
                selected={inBasket(food.name)}
                favorited={isFavorite(food.name, store.favorites)}
                onSelect={() => selectFood(food)}
                onToggleFavorite={() => store.toggleFavorite(food.name)}
              />
            ))}
          </View>
        </View>
      ))}

      <View style={styles.chipWrap}>
        <Pressable
          style={[styles.chip, selectedId === CUSTOM_ID && styles.chipSelected]}
          onPress={() => setSelectedId(CUSTOM_ID)}
        >
          <Text style={[styles.chipText, selectedId === CUSTOM_ID && styles.chipTextSelected]}>＋ 自定义食物</Text>
        </Pressable>
      </View>

      {selectedId === CUSTOM_ID && (
        <View style={styles.customCard}>
          <TextInput
            style={styles.input}
            placeholder="食物名称"
            placeholderTextColor={colors.muted}
            value={custom.name}
            onChangeText={(name) => setCustom((current) => ({ ...current, name }))}
          />
          {(["carbs", "protein", "fat", "kcal"] as const).map((key) => (
            <View style={styles.customField} key={key}>
              <Text style={styles.customLabel}>
                {key === "carbs" ? "碳水" : key === "protein" ? "蛋白质" : key === "fat" ? "脂肪" : "热量"}/100g
              </Text>
              <TextInput
                style={styles.input}
                keyboardType="decimal-pad"
                value={custom[key]}
                onChangeText={(value) => setCustom((current) => ({ ...current, [key]: value }))}
              />
            </View>
          ))}
          <View style={styles.customField}>
            <Text style={styles.customLabel}>克数</Text>
            <TextInput
              style={styles.input}
              keyboardType="decimal-pad"
              value={custom.grams}
              onChangeText={(grams) => setCustom((current) => ({ ...current, grams }))}
              accessibilityLabel="自定义克数"
            />
          </View>
          <Pressable style={styles.customAdd} onPress={addCustom} accessibilityRole="button" accessibilityLabel="加入本次">
            <Text style={styles.customAddText}>加入本次</Text>
          </Pressable>
        </View>
      )}

      <View>
        <Text style={styles.groupLabel}>本次添加</Text>
        {basket.length === 0 ? (
          <Text style={styles.emptyBasket}>点选食物加入本次。</Text>
        ) : (
          basket.map((item) => {
            const grams = parsedGrams(item.grams);
            const macro = scaleMacro(item.per100, grams);
            return (
              <View style={styles.row} key={item.key}>
                <View style={styles.rowBody}>
                  <Text style={styles.rowName}>{item.foodName}</Text>
                  <Text style={styles.rowMacro}>
                    {round(macro.kcal)} kcal · C{round(macro.carbs)} P{round(macro.protein)} F{round(macro.fat)}
                  </Text>
                </View>
                <View style={styles.gramsWrap}>
                  <TextInput
                    style={styles.grams}
                    value={item.grams}
                    onChangeText={(value) => setItemGrams(item.key, value)}
                    keyboardType="decimal-pad"
                    accessibilityLabel={`${item.foodName}克数`}
                  />
                  <Text style={styles.gramUnit}>克</Text>
                </View>
                <Pressable onPress={() => removeItem(item.key)} accessibilityRole="button" accessibilityLabel={`去掉${item.foodName}`}>
                  <Text style={styles.remove}>×</Text>
                </Pressable>
              </View>
            );
          })
        )}
      </View>

      {count > 0 && (
        <View style={styles.previewCard}>
          <Text style={styles.previewValue}>
            合计 {count} 项 · {round(preview.kcal)} kcal · C{round(preview.carbs)} P{round(preview.protein)} F{round(preview.fat)}
          </Text>
        </View>
      )}

      <Pressable
        style={[styles.addBtn, count === 0 && styles.addBtnOff]}
        onPress={add}
        disabled={count === 0}
        accessibilityRole="button"
        accessibilityLabel={`添加${count}项到${meal.name}`}
      >
        <Text style={styles.addBtnText}>添加 {count} 项</Text>
      </Pressable>
    </ScrollView>
  );
}

function addFoodStyles(colors: Colors) {
  return {
  screen: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.lg, paddingBottom: 40, gap: spacing.md },
  dateBanner: { backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, paddingHorizontal: spacing.md, paddingVertical: 10 },
  dateBannerHistory: { backgroundColor: colors.dangerBg, borderColor: colors.red },
  dateBannerText: { fontSize: 13, fontWeight: "700", color: colors.ink },
  dateBannerTextHistory: { color: colors.red },
  mealName: { fontSize: 24, fontWeight: "800", color: colors.ink, letterSpacing: -0.4 },
  mealNote: { fontSize: 13, color: colors.muted, marginTop: 2 },
  recRow: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: 12 },
  recSpark: { color: colors.green, fontSize: 16 },
  recText: { flex: 1, fontSize: 13, lineHeight: 19, color: colors.ink },
  recTitle: { fontWeight: "800", color: colors.green },
  recArrow: { color: colors.green, fontSize: 16, fontWeight: "800" },
  groupLabel: { fontSize: font.eyebrow, fontWeight: "800", letterSpacing: 1, color: colors.muted, textTransform: "uppercase" },
  categoryTitle: { fontSize: 13, fontWeight: "800", color: colors.ink, marginTop: 8 },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 },
  chip: { borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card, paddingHorizontal: 12, paddingVertical: 8 },
  chipSelected: { backgroundColor: colors.green, borderColor: colors.green },
  chipHeader: { flexDirection: "row", alignItems: "center", gap: 6 },
  chipText: { fontSize: 14, fontWeight: "700", color: colors.ink },
  chipTextSelected: { color: colors.white },
  chipStar: { fontSize: 14, fontWeight: "700" },
  chipMacro: { fontSize: 11, color: colors.muted, marginTop: 1 },
  chipMacroSelected: { color: colors.heroTextSoft },
  customCard: { backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: spacing.md, gap: 10 },
  customField: { flexDirection: "row", alignItems: "center", gap: 10 },
  customLabel: { fontSize: 13, color: colors.muted, width: 90 },
  input: { flex: 1, backgroundColor: colors.field, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15, color: colors.ink },
  customAdd: { backgroundColor: colors.field, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, paddingVertical: 10, alignItems: "center" },
  customAddText: { color: colors.ink, fontSize: 14, fontWeight: "700" },
  emptyBasket: { fontSize: 13, color: colors.muted, marginTop: 8 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: 8 },
  rowBody: { flex: 1, gap: 2 },
  rowName: { fontSize: 14, fontWeight: "600", color: colors.ink },
  rowMacro: { fontSize: 11, color: colors.muted, fontVariant: ["tabular-nums"] },
  gramsWrap: { flexDirection: "row", alignItems: "center", gap: 4 },
  grams: { width: 56, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 8, paddingVertical: 6, fontSize: 14, color: colors.ink, backgroundColor: colors.field, textAlign: "right" },
  gramUnit: { fontSize: 13, color: colors.muted },
  remove: { fontSize: 18, color: colors.red, paddingHorizontal: 4, fontWeight: "700" },
  previewCard: { backgroundColor: colors.field, borderRadius: radius.md, padding: 12 },
  previewValue: { fontSize: 14, fontWeight: "800", color: colors.ink, fontVariant: ["tabular-nums"] },
  addBtn: { backgroundColor: colors.green, borderRadius: radius.md, paddingVertical: 14, alignItems: "center", marginTop: 8 },
  addBtnOff: { opacity: 0.45 },
  addBtnText: { color: colors.white, fontSize: 16, fontWeight: "800" },
  };
}
