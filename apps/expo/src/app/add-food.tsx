import { useLocalSearchParams, useRouter } from "expo-router";
import { memo, useContext, useEffect, useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { useShallow } from "zustand/react/shallow";
import {
  effectiveMealIdFor,
  foodNameKey,
  getRecommendation,
  gramsForFood,
  isFavorite,
  resolveFoodId,
  round,
  scaleMacro,
  sumMacros,
  targetForMeal,
  todayString,
  type Food,
  type Macro,
  type RecentFood,
} from "@diet/domain";
import { formatDate } from "../components/DayToolbar";
import { availableFoods, dailyTarget, favoriteFoods, mealsFor, recentsForMeal, sumSaved, useMealStore } from "../store/mealStore";
import type { Colors } from "../theme/palettes";
import { font, radius, spacing } from "../theme/tokens";
import { useColors, useThemedStyles } from "../theme/useThemedStyles";

type CustomDraft = { name: string; carbs: string; protein: string; fat: string; kcal: string; grams: string };
type BasketItem = { key: string; foodName: string; grams: string; per100: Macro };

const CUSTOM_ID = "__custom__";
const EMPTY_CUSTOM: CustomDraft = { name: "", carbs: "", protein: "", fat: "", kcal: "", grams: "100" };
const CUSTOM_MACRO_KEYS = ["carbs", "protein", "fat", "kcal"] as const;

type FoodChipProps = {
  food: Food;
  selected: boolean;
  selectedGrams?: string;
  favorited: boolean;
  caption?: string;
  styles: Record<string, object>;
  colors: Colors;
  onSelect: () => void;
  onToggleFavorite: () => void;
};

const FoodChip = memo(function FoodChip({
  food,
  selected,
  selectedGrams,
  favorited,
  caption,
  styles,
  colors,
  onSelect,
  onToggleFavorite,
}: FoodChipProps) {
  const starColor = selected ? colors.white : favorited ? colors.green : colors.muted;
  const subLabel = selected && selectedGrams ? `✓ ${selectedGrams}g` : caption ?? `${round(food.kcal)} kcal/100g`;
  return (
    <Pressable
      style={[styles.chip, selected && styles.chipSelected]}
      onPress={onSelect}
      accessibilityLabel={food.name}
    >
      <View style={styles.chipHeader}>
        <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{food.name}</Text>
        <Pressable
          onPress={(event) => {
            event.stopPropagation?.();
            onToggleFavorite();
          }}
          hitSlop={8}
          accessibilityLabel={favorited ? `取消收藏${food.name}` : `收藏${food.name}`}
        >
          <Text style={[styles.chipStar, { color: starColor }]}>{favorited ? "★" : "☆"}</Text>
        </Pressable>
      </View>
      <Text style={[styles.chipMacro, selected && styles.chipMacroSelected]}>{subLabel}</Text>
    </Pressable>
  );
});

function per100Of(food: Food): Macro {
  return { carbs: food.carbs, protein: food.protein, fat: food.fat, kcal: food.kcal };
}

function parsedGrams(value: string): number {
  const grams = Number(value.trim().replace(",", "."));
  return Number.isFinite(grams) && grams > 0 ? grams : 0;
}

function nonNegativeMacro(value: string): number {
  const num = Number(value.trim().replace(",", "."));
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function basketKeyFor(name: string): string {
  return foodNameKey(name) || name.trim().toLowerCase();
}

export default function AddFoodScreen() {
  const colors = useColors();
  const styles = useThemedStyles(addFoodStyles);
  const router = useRouter();
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const { mealID, prefillFoodId, prefillGrams } = useLocalSearchParams<{
    mealID?: string;
    prefillFoodId?: string;
    prefillGrams?: string;
  }>();
  const mealId = typeof mealID === "string" ? mealID : "";

  const slice = useMealStore(
    useShallow((state) => ({
      profile: state.profile,
      entries: state.entries,
      customFoods: state.customFoods,
      dayTypes: state.dayTypes,
      dayTargets: state.dayTargets,
      selectedDate: state.selectedDate,
      setupCompleted: state.setupCompleted,
      trainingDaysPerWeek: state.trainingDaysPerWeek,
      favorites: state.favorites,
      defaultPortions: state.defaultPortions,
      copyMealEntries: state.copyMealEntries,
      toggleFavorite: state.toggleFavorite,
      addCustomFood: state.addCustomFood,
    })),
  );

  const storeSnapshot = useMemo(
    () => ({ ...useMealStore.getState(), ...slice }),
    [slice],
  );

  const meals = useMemo(() => mealsFor(storeSnapshot), [storeSnapshot]);
  const target = useMemo(() => dailyTarget(storeSnapshot), [storeSnapshot]);
  const foods = useMemo(() => availableFoods(storeSnapshot), [storeSnapshot]);
  const starred = useMemo(() => favoriteFoods(storeSnapshot), [storeSnapshot]);

  const effectiveMealId = effectiveMealIdFor(mealId, meals.map((meal) => meal.id));
  const entries = useMemo(
    () => slice.entries.filter((entry) => entry.dateKey === slice.selectedDate && entry.mealID === effectiveMealId),
    [slice.entries, slice.selectedDate, effectiveMealId],
  );

  const meal = meals.find((item) => item.id === effectiveMealId) ?? meals[0];
  const mealTarget = targetForMeal(target, meal);
  const recents = useMemo(() => recentsForMeal(storeSnapshot, effectiveMealId), [storeSnapshot, effectiveMealId]);

  const recentFoods = useMemo(() => {
    const foodByKey = new Map<string, Food>();
    for (const food of foods) {
      const key = foodNameKey(food.name);
      if (key && !foodByKey.has(key)) foodByKey.set(key, food);
    }
    return recents.map((recent: RecentFood): Food => {
      return foodByKey.get(recent.key) ?? {
        id: `snapshot-${recent.key}`,
        name: recent.foodName,
        category: "我的食材",
        ...recent.per100,
      };
    });
  }, [foods, recents]);

  const isToday = slice.selectedDate === todayString();
  const initialPrefill = useMemo(() => {
    if (typeof prefillFoodId !== "string" || !prefillFoodId.trim()) return null;
    const resolved = resolveFoodId(foods, prefillFoodId.trim());
    if (!resolved) return null;
    const parsed = typeof prefillGrams === "string" ? Number(prefillGrams) : NaN;
    const grams =
      Number.isFinite(parsed) && parsed > 0
        ? Math.max(1, Math.round(parsed))
        : Math.max(1, Math.round(gramsForFood(resolved.name, slice.defaultPortions, resolved)));
    return {
      item: {
        key: basketKeyFor(resolved.name),
        foodName: resolved.name,
        grams: String(grams),
        per100: per100Of(resolved),
      } satisfies BasketItem,
      id: resolved.id,
    };
  }, [foods, prefillFoodId, prefillGrams, slice.defaultPortions]);

  const prefilledRef = useRef(Boolean(initialPrefill));
  const [basket, setBasket] = useState<BasketItem[]>(() => (initialPrefill ? [initialPrefill.item] : []));
  const [selectedId, setSelectedId] = useState<string | null>(() => (initialPrefill ? initialPrefill.id : null));
  const [custom, setCustom] = useState<CustomDraft>(EMPTY_CUSTOM);
  const [saveCustomToLibrary, setSaveCustomToLibrary] = useState(false);
  const [query, setQuery] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (prefilledRef.current || !initialPrefill) return;
    prefilledRef.current = true;
    setBasket((current) => (current.length > 0 ? current : [initialPrefill.item]));
    setSelectedId((prev) => prev ?? initialPrefill.id);
  }, [initialPrefill]);

  const basketMap = useMemo(() => new Map(basket.map((item) => [item.key, item])), [basket]);

  const ready = basket
    .map((item) => ({ foodName: item.foodName, grams: parsedGrams(item.grams), per100: item.per100, key: item.key }))
    .filter((item) => item.grams > 0 && item.foodName.trim());
  const count = ready.length;
  const preview = sumMacros(
    ready.map((item) => ({ id: item.key, foodId: item.key, name: item.foodName, grams: item.grams, per100: item.per100 })),
  );
  const savedTotal = sumSaved(entries);
  const recommendation = getRecommendation(
    mealTarget,
    {
      carbs: savedTotal.carbs + preview.carbs,
      protein: savedTotal.protein + preview.protein,
      fat: savedTotal.fat + preview.fat,
      kcal: savedTotal.kcal + preview.kcal,
    },
    meal,
  );

  const categories = useMemo(() => {
    const map = new Map<string, Food[]>();
    for (const food of foods) {
      if (!map.has(food.category)) map.set(food.category, []);
      map.get(food.category)!.push(food);
    }
    return [...map.entries()];
  }, [foods]);

  const trimmedQuery = query.trim();
  const filteredFoods = useMemo(() => {
    if (!trimmedQuery) return [];
    const qLower = trimmedQuery.toLowerCase();
    const qKey = foodNameKey(trimmedQuery);
    return foods.filter((food) => {
      if (food.name.toLowerCase().includes(qLower) || food.category.toLowerCase().includes(qLower)) return true;
      return Boolean(qKey) && foodNameKey(food.name).includes(qKey);
    });
  }, [foods, trimmedQuery]);

  const showDrawer = drawerOpen && basket.length > 0;
  const keyboardBehavior = Platform.OS === "ios" ? "padding" : Platform.OS === "android" ? "height" : undefined;

  function upsertFood(food: Food, grams: number) {
    const key = basketKeyFor(food.name);
    const nextGrams = String(Math.max(1, Math.round(grams)));
    setBasket((current) => {
      if (current.some((item) => item.key === key)) {
        return current.filter((item) => item.key !== key);
      }
      return [...current, { key, foodName: food.name, grams: nextGrams, per100: per100Of(food) }];
    });
    setSelectedId((prev) => (prev === CUSTOM_ID ? null : food.id));
  }

  function selectFood(food: Food) {
    upsertFood(food, gramsForFood(food.name, slice.defaultPortions, food));
  }

  function applyRecommendation() {
    const food = resolveFoodId(foods, recommendation.foodId);
    if (!food) return;
    const grams = Math.max(1, recommendation.grams);
    const key = basketKeyFor(food.name);
    setSelectedId(food.id);
    setBasket((current) => {
      const existing = current.find((item) => item.key === key);
      if (existing) {
        const totalGrams = parsedGrams(existing.grams) + grams;
        return current.map((item) => (item.key === key ? { ...item, grams: String(Math.round(totalGrams)), per100: per100Of(food) } : item));
      }
      return [...current, { key, foodName: food.name, grams: String(grams), per100: per100Of(food) }];
    });
  }

  function customPer100(): Macro {
    const carbs = nonNegativeMacro(custom.carbs);
    const protein = nonNegativeMacro(custom.protein);
    const fat = nonNegativeMacro(custom.fat);
    const kcal = nonNegativeMacro(custom.kcal);
    return {
      carbs,
      protein,
      fat,
      kcal: kcal > 0 ? kcal : carbs * 4 + protein * 4 + fat * 9,
    };
  }

  function addCustom() {
    const name = custom.name.trim() || "自定义食物";
    const grams = parsedGrams(custom.grams);
    if (grams <= 0) return;
    const key = basketKeyFor(name);
    const per100 = customPer100();
    if (saveCustomToLibrary) {
      slice.addCustomFood(name, "我的食材", per100);
    }
    setBasket((current) => {
      if (current.some((item) => item.key === key)) {
        return current.map((item) => (item.key === key ? { ...item, foodName: name, grams: String(grams), per100 } : item));
      }
      return [...current, { key, foodName: name, grams: String(grams), per100 }];
    });
    setCustom({ ...EMPTY_CUSTOM });
    setSaveCustomToLibrary(false);
    setSelectedId(null);
  }

  function setItemGrams(key: string, grams: string) {
    setBasket((current) => current.map((item) => (item.key === key ? { ...item, grams } : item)));
  }

  function removeItem(key: string) {
    setBasket((current) => current.filter((item) => item.key !== key));
  }

  function add() {
    if (count === 0) return;
    slice.copyMealEntries(
      effectiveMealId,
      ready.map((item) => ({ foodName: item.foodName, grams: item.grams, per100: item.per100 })),
      "manual",
    );
    router.back();
  }

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={keyboardBehavior}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={[styles.dateBanner, !isToday && styles.dateBannerHistory]}>
          <Text style={[styles.dateBannerText, !isToday && styles.dateBannerTextHistory]}>记录到 {formatDate(slice.selectedDate)}</Text>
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

        <View style={basket.length > 0 ? styles.basketCard : undefined}>
          <Text style={styles.groupLabel}>本次添加</Text>
          {basket.length === 0 ? (
            <Text style={styles.emptyBasket}>点选下方食物即可加入，再次点选可取消。</Text>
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
                      selectTextOnFocus
                      accessibilityLabel={`${item.foodName}克数`}
                    />
                    <Text style={styles.gramUnit}>克</Text>
                  </View>
                  <Pressable onPress={() => removeItem(item.key)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`去掉${item.foodName}`}>
                    <Text style={styles.remove}>×</Text>
                  </Pressable>
                </View>
              );
            })
          )}
        </View>

        <View style={styles.searchBar}>
          <TextInput
            style={styles.searchInput}
            placeholder="搜索食物名称…"
            placeholderTextColor={colors.muted}
            value={query}
            onChangeText={setQuery}
            accessibilityLabel="搜索食物"
          />
          {query.length > 0 ? (
            <Pressable
              style={styles.searchClear}
              onPress={() => setQuery("")}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="清空搜索"
            >
              <Text style={styles.searchClearText}>×</Text>
            </Pressable>
          ) : null}
        </View>

        {trimmedQuery ? (
          <View>
            <Text style={styles.groupLabel}>搜索结果（{filteredFoods.length}）</Text>
            {filteredFoods.length === 0 ? (
              <Text style={styles.emptySearch}>没有找到“{trimmedQuery}”，可在下方自定义食物添加。</Text>
            ) : (
              <View style={styles.chipWrap}>
                {filteredFoods.map((food) => {
                  const selectedItem = basketMap.get(basketKeyFor(food.name));
                  return (
                    <FoodChip
                      key={`search-${food.id}`}
                      food={food}
                      selected={Boolean(selectedItem)}
                      selectedGrams={selectedItem?.grams}
                      favorited={isFavorite(food.name, slice.favorites)}
                      styles={styles}
                      colors={colors}
                      onSelect={() => selectFood(food)}
                      onToggleFavorite={() => slice.toggleFavorite(food.name)}
                    />
                  );
                })}
              </View>
            )}
          </View>
        ) : (
          <>
            {recentFoods.length > 0 && (
              <View>
                <Text style={styles.groupLabel}>最近</Text>
                <View style={styles.chipWrap}>
                  {recentFoods.map((food, index) => {
                    const selectedItem = basketMap.get(basketKeyFor(food.name));
                    return (
                      <FoodChip
                        key={`recent-${food.id}`}
                        food={food}
                        selected={Boolean(selectedItem)}
                        selectedGrams={selectedItem?.grams}
                        favorited={isFavorite(food.name, slice.favorites)}
                        caption={`${Math.round(recents[index].grams)}g`}
                        styles={styles}
                        colors={colors}
                        onSelect={() => upsertFood(food, recents[index].grams)}
                        onToggleFavorite={() => slice.toggleFavorite(food.name)}
                      />
                    );
                  })}
                </View>
              </View>
            )}

            {starred.length > 0 && (
              <View>
                <Text style={styles.groupLabel}>收藏</Text>
                <View style={styles.chipWrap}>
                  {starred.map((food) => {
                    const selectedItem = basketMap.get(basketKeyFor(food.name));
                    return (
                      <FoodChip
                        key={`fav-${food.id}`}
                        food={food}
                        selected={Boolean(selectedItem)}
                        selectedGrams={selectedItem?.grams}
                        favorited
                        styles={styles}
                        colors={colors}
                        onSelect={() => selectFood(food)}
                        onToggleFavorite={() => slice.toggleFavorite(food.name)}
                      />
                    );
                  })}
                </View>
              </View>
            )}

            <Text style={styles.groupLabel}>选择食物</Text>
            {categories.map(([category, items]) => (
              <View key={category}>
                <Text style={styles.categoryTitle}>{category}</Text>
                <View style={styles.chipWrap}>
                  {items.map((food) => {
                    const selectedItem = basketMap.get(basketKeyFor(food.name));
                    return (
                      <FoodChip
                        key={food.id}
                        food={food}
                        selected={Boolean(selectedItem)}
                        selectedGrams={selectedItem?.grams}
                        favorited={isFavorite(food.name, slice.favorites)}
                        styles={styles}
                        colors={colors}
                        onSelect={() => selectFood(food)}
                        onToggleFavorite={() => slice.toggleFavorite(food.name)}
                      />
                    );
                  })}
                </View>
              </View>
            ))}
          </>
        )}

        <View style={styles.chipWrap}>
          <Pressable
            style={[styles.chip, selectedId === CUSTOM_ID && styles.chipSelected]}
            onPress={() => setSelectedId((prev) => (prev === CUSTOM_ID ? null : CUSTOM_ID))}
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
              accessibilityLabel="自定义食物名称"
            />
            {CUSTOM_MACRO_KEYS.map((key) => (
              <View style={styles.customField} key={key}>
                <Text style={styles.customLabel}>
                  {key === "carbs" ? "碳水" : key === "protein" ? "蛋白质" : key === "fat" ? "脂肪" : "热量"}/100g
                </Text>
                <TextInput
                  style={styles.input}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  placeholderTextColor={colors.muted}
                  value={custom[key]}
                  selectTextOnFocus
                  onChangeText={(value) => setCustom((current) => ({ ...current, [key]: value }))}
                  accessibilityLabel={`自定义${key === "carbs" ? "碳水" : key === "protein" ? "蛋白质" : key === "fat" ? "脂肪" : "热量"}`}
                />
              </View>
            ))}
            <View style={styles.customField}>
              <Text style={styles.customLabel}>克数</Text>
              <TextInput
                style={styles.input}
                keyboardType="decimal-pad"
                value={custom.grams}
                selectTextOnFocus
                onChangeText={(grams) => setCustom((current) => ({ ...current, grams }))}
                accessibilityLabel="自定义克数"
              />
            </View>
            <Pressable
              style={styles.customSaveToggle}
              onPress={() => setSaveCustomToLibrary((value) => !value)}
              accessibilityRole="checkbox"
              accessibilityLabel="同时保存到我的食材库"
              accessibilityState={{ checked: saveCustomToLibrary }}
            >
              <View style={[styles.checkbox, saveCustomToLibrary && styles.checkboxOn]}>
                {saveCustomToLibrary ? <Text style={styles.checkboxMark}>✓</Text> : null}
              </View>
              <Text style={styles.customSaveText}>同时保存到我的食材库</Text>
            </Pressable>
            <Pressable style={styles.customAdd} onPress={addCustom} accessibilityRole="button" accessibilityLabel="加入本次">
              <Text style={styles.customAddText}>加入本次</Text>
            </Pressable>
          </View>
        )}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(spacing.md, insets.bottom) }]}>
        {showDrawer ? (
          <ScrollView style={styles.drawerList} keyboardShouldPersistTaps="handled">
            {basket.map((item) => (
              <View style={styles.drawerRow} key={`drawer-${item.key}`}>
                <Text style={styles.drawerName} numberOfLines={1}>{item.foodName}</Text>
                <View style={styles.gramsWrap}>
                  <TextInput
                    style={styles.grams}
                    value={item.grams}
                    onChangeText={(value) => setItemGrams(item.key, value)}
                    keyboardType="decimal-pad"
                    selectTextOnFocus
                    accessibilityLabel={`底部${item.foodName}克数`}
                  />
                  <Text style={styles.gramUnit}>克</Text>
                </View>
                <Pressable
                  onPress={() => removeItem(item.key)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`底部去掉${item.foodName}`}
                >
                  <Text style={styles.remove}>×</Text>
                </Pressable>
              </View>
            ))}
          </ScrollView>
        ) : null}

        {count > 0 && (
          <Pressable
            style={styles.previewCard}
            onPress={() => setDrawerOpen((open) => !open)}
            accessibilityRole="button"
            accessibilityLabel={showDrawer ? "收起已选食物" : "展开已选食物"}
          >
            <Text style={styles.previewValue}>
              合计 {count} 项 · {round(preview.kcal)} kcal · C{round(preview.carbs)} P{round(preview.protein)} F{round(preview.fat)}
            </Text>
            <Text style={styles.previewToggle}>{showDrawer ? "收起 ▾" : "调克数 ▴"}</Text>
          </Pressable>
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
      </View>
    </KeyboardAvoidingView>
  );
}

function addFoodStyles(colors: Colors) {
  return {
    screen: { flex: 1, backgroundColor: colors.paper },
    scroll: { flex: 1 },
    content: { padding: spacing.lg, paddingBottom: spacing.xl, gap: spacing.md },
    basketCard: { backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: spacing.md, gap: 6 },
    footer: { backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.sm },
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
    searchBar: { flexDirection: "row", alignItems: "center", backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 12 },
    searchInput: { flex: 1, paddingVertical: 9, fontSize: 14, color: colors.ink },
    searchClear: { paddingLeft: 8, paddingVertical: 4 },
    searchClearText: { fontSize: 18, color: colors.muted, fontWeight: "700" },
    emptySearch: { fontSize: 13, color: colors.muted, marginTop: 8 },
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
    chipMacroSelected: { color: "rgba(255,255,255,.78)" },
    customCard: { backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: spacing.md, gap: 10 },
    customField: { flexDirection: "row", alignItems: "center", gap: 10 },
    customLabel: { fontSize: 13, color: colors.muted, width: 90 },
    input: { flex: 1, backgroundColor: colors.field, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15, color: colors.ink },
    customSaveToggle: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 2 },
    checkbox: { width: 20, height: 20, borderRadius: 4, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.field, alignItems: "center", justifyContent: "center" },
    checkboxOn: { backgroundColor: colors.green, borderColor: colors.green },
    checkboxMark: { color: colors.white, fontSize: 12, fontWeight: "800" },
    customSaveText: { fontSize: 13, color: colors.ink, fontWeight: "600" },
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
    drawerList: { maxHeight: 150, borderBottomWidth: 1, borderBottomColor: colors.line, paddingBottom: 4 },
    drawerRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: 5 },
    drawerName: { flex: 1, fontSize: 13, fontWeight: "600", color: colors.ink },
    previewCard: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, backgroundColor: colors.field, borderRadius: radius.md, padding: 12 },
    previewValue: { flex: 1, fontSize: 14, fontWeight: "800", color: colors.ink, fontVariant: ["tabular-nums"] },
    previewToggle: { fontSize: 12, fontWeight: "700", color: colors.green },
    addBtn: { backgroundColor: colors.green, borderRadius: radius.md, paddingVertical: 14, alignItems: "center" },
    addBtnOff: { opacity: 0.45 },
    addBtnText: { color: colors.white, fontSize: 16, fontWeight: "800" },
  };
}
