import { useFocusEffect } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { setStatusBarStyle } from "expo-status-bar";
import { effectiveMealIdFor, fillKcal, gramsForFood, isFavorite, logFeedbackLabel, round, todayString, type Food, type Macro, type SavedCustomFood } from "@diet/domain";
import { formatDate } from "../../components/DayToolbar";
import { LogFeedbackBar } from "../../components/LogFeedbackBar";
import { RecordToMealModal } from "../../components/RecordToMealModal";
import { availableFoods, favoriteFoods, mealsFor, useMealStore } from "../../store/mealStore";
import type { Colors } from "../../theme/palettes";
import { font, radius, spacing } from "../../theme/tokens";
import { useColors, useThemedStyles } from "../../theme/useThemedStyles";


type Draft = { name: string; carbs: string; protein: string; fat: string; kcal: string };
// F0-07：跨平台删除确认（RNW 的 Alert.alert 是空实现，Web 上会静默 no-op → 改用自定义 Modal）。
type ConfirmTarget = { id: string; name: string };

const EMPTY_DRAFT: Draft = { name: "", carbs: "", protein: "", fat: "", kcal: "" };
const FIELD_LABELS = { carbs: "碳水", protein: "蛋白质", fat: "脂肪", kcal: "热量" } as const;

function nonNegativeMacro(value: string): number {
  const num = Number(value.trim().replace(",", "."));
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function draftFromFood(food: SavedCustomFood): Draft {
  const per100 = fillKcal(food.per100);
  return {
    name: food.name,
    carbs: String(per100.carbs),
    protein: String(per100.protein),
    fat: String(per100.fat),
    kcal: String(per100.kcal),
  };
}

export default function FoodsScreen() {
  const colors = useColors();
  const styles = useThemedStyles(foodsStyles);
  // 与加餐页一致：整 store 订阅，避免 mealsFor/availableFoods 当 selector 触发 #185。
  const store = useMealStore();
  const customFoods = store.customFoods;
  const starred = favoriteFoods(store);
  const meals = mealsFor(store);
  const isToday = store.selectedDate === todayString();

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget | null>(null);
  const [recordFood, setRecordFood] = useState<Food | null>(null);
  const [search, setSearch] = useState("");
  const [browseBuiltin, setBrowseBuiltin] = useState(false);
  const scrollRef = useRef<ScrollView | null>(null);
  const insets = useSafeAreaInsets();

  const query = search.trim().toLowerCase();
  const showCatalog = browseBuiltin || query.length > 0;
  const catalogFoods = availableFoods(store);
  const catalogGroups = useMemo(() => {
    if (!showCatalog) return [] as Array<[string, Food[]]>;
    const matched = query
      ? catalogFoods.filter((food) => food.name.toLowerCase().includes(query))
      : catalogFoods;
    const grouped = new Map<string, Food[]>();
    for (const food of matched) {
      const list = grouped.get(food.category) ?? [];
      list.push(food);
      grouped.set(food.category, list);
    }
    return [...grouped.entries()];
  }, [showCatalog, query, catalogFoods]);


  useFocusEffect(
    useCallback(() => {
      setStatusBarStyle("dark");
    }, []),
  );

  function closeForm() {
    setFormOpen(false);
    setEditingId(null);
    setDraft({ ...EMPTY_DRAFT });
  }

  function openAdd() {
    if (formOpen) {
      closeForm();
      return;
    }
    setEditingId(null);
    setDraft({ ...EMPTY_DRAFT });
    setFormOpen(true);
  }

  function openEdit(food: SavedCustomFood) {
    setEditingId(food.id);
    setDraft(draftFromFood(food));
    setFormOpen(true);
    scrollRef.current?.scrollTo?.({ y: 0, animated: true });
  }

  function submit() {
    const carbs = nonNegativeMacro(draft.carbs);
    const protein = nonNegativeMacro(draft.protein);
    const fat = nonNegativeMacro(draft.fat);
    const kcal = nonNegativeMacro(draft.kcal);
    const per100: Macro = {
      carbs,
      protein,
      fat,
      kcal: kcal > 0 ? kcal : carbs * 4 + protein * 4 + fat * 9,
    };
    if (!draft.name.trim()) return;
    if (editingId) store.updateCustomFood(editingId, draft.name.trim(), per100);
    else store.addCustomFood(draft.name.trim(), "我的食材", per100);
    closeForm();
  }

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <ScrollView
      ref={scrollRef}
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + 49 + spacing.lg }]}
      keyboardShouldPersistTaps="handled"
    >
      <View style={[styles.dateBanner, !isToday && styles.dateBannerHistory]}>
        <Text style={[styles.dateBannerText, !isToday && styles.dateBannerTextHistory]}>记录到 {formatDate(store.selectedDate)}</Text>
        {!isToday ? (
          <Pressable
            style={styles.backTodayBtn}
            onPress={() => store.setDate(todayString())}
            accessibilityRole="button"
            accessibilityLabel="回到今天"
          >
            <Text style={styles.backTodayText}>回到今天</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.searchControls}>
        <View style={styles.searchWrap}>
          <TextInput
            style={styles.searchInput}
            placeholder="搜索食材名称…"
            placeholderTextColor={colors.muted}
            value={search}
            onChangeText={setSearch}
            accessibilityLabel="搜索食材"
          />
          {search.length > 0 ? (
            <Pressable
              style={styles.clearSearch}
              onPress={() => setSearch("")}
              accessibilityRole="button"
              accessibilityLabel="清空搜索"
            >
              <Text style={styles.clearSearchText}>×</Text>
            </Pressable>
          ) : null}
        </View>
        <Pressable
          style={[styles.modePill, browseBuiltin && styles.modePillActive]}
          onPress={() => setBrowseBuiltin((current) => !current)}
          accessibilityRole="button"
          accessibilityLabel={browseBuiltin ? "只看我的食材" : "浏览内置食材"}
          accessibilityState={{ selected: browseBuiltin }}
        >
          <Text style={[styles.modePillText, browseBuiltin && styles.modePillTextActive]}>
            {browseBuiltin ? "只看我的食材" : "浏览内置食材"}
          </Text>
        </Pressable>
      </View>

      {showCatalog ? (
        catalogGroups.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyIcon}>○</Text>
            <Text style={styles.emptyTitle}>没有匹配的食材</Text>
            <Text style={styles.emptyBody}>换个关键词试试，或切换到我的食材手动新增。</Text>
          </View>
        ) : (
          <View style={styles.catalog}>
            {catalogGroups.map(([category, items]) => (
              <View style={styles.section} key={category}>
                <Text style={styles.categoryTitle}>{category}</Text>
                <View style={styles.list}>
                  {items.map((food) => {
                    const favorited = isFavorite(food.name, store.favorites);
                    return (
                      <View style={styles.row} key={food.id}>
                        <View style={styles.rowText}>
                          <Text style={styles.rowName}>{food.name}</Text>
                          <Text style={styles.rowMacros}>
                            每100g · 碳水 {round(food.carbs, 1)}g · 蛋白质 {round(food.protein, 1)}g · 脂肪 {round(food.fat, 1)}g · {round(food.kcal)} kcal
                          </Text>
                        </View>
                        <Pressable
                          onPress={() => store.toggleFavorite(food.name)}
                          accessibilityLabel={favorited ? `取消收藏${food.name}` : `收藏${food.name}`}
                        >
                          <Text style={favorited ? styles.starOn : styles.starOff}>{favorited ? "★" : "☆"}</Text>
                        </Pressable>
                        <Pressable style={styles.recordBtn} onPress={() => setRecordFood(food)} accessibilityLabel={`记录${food.name}`}>
                          <Text style={styles.recordBtnText}>记录</Text>
                        </Pressable>
                      </View>
                    );
                  })}
                </View>
              </View>
            ))}
          </View>
        )
      ) : (
        <>
          {starred.length > 0 && (
            <View style={styles.section}>
              <Text style={styles.eyebrow}>收藏</Text>
              <View style={styles.list}>
                {starred.map((food) => (
                  <View style={styles.row} key={`fav-${food.id}`}>
                    <View style={styles.rowText}>
                      <Text style={styles.rowName}>{food.name}</Text>
                      <Text style={styles.rowMacros}>
                        每100g · 碳水 {round(food.carbs, 1)}g · 蛋白质 {round(food.protein, 1)}g · 脂肪 {round(food.fat, 1)}g · {round(food.kcal)} kcal
                      </Text>
                    </View>
                    <Pressable onPress={() => store.toggleFavorite(food.name)} accessibilityLabel={`取消收藏${food.name}`}>
                      <Text style={styles.starOn}>★</Text>
                    </Pressable>
                    <Pressable style={styles.recordBtn} onPress={() => setRecordFood(food)} accessibilityLabel={`记录${food.name}`}>
                      <Text style={styles.recordBtnText}>记录</Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            </View>
          )}

          <View style={styles.heading}>
            <View style={styles.headingText}>
              <Text style={styles.eyebrow}>我的食材</Text>
              <Text style={styles.title}>已保存 {customFoods.length} 种</Text>
            </View>
            <Pressable style={styles.addBtn} onPress={openAdd}>
              <Text style={styles.addBtnText}>{formOpen ? "收起" : "＋ 新增"}</Text>
            </Pressable>
          </View>
          <Text style={styles.hint}>修改或删除都不会改写已经记下的餐次。</Text>

          {formOpen && (
            <View style={styles.form}>
              <TextInput
                style={styles.input}
                placeholder="食物名称"
                placeholderTextColor={colors.muted}
                value={draft.name}
                onChangeText={(name) => setDraft((current) => ({ ...current, name }))}
                accessibilityLabel="食物名称"
              />
              {(["carbs", "protein", "fat", "kcal"] as const).map((key) => (
                <View style={styles.fieldRow} key={key}>
                  <Text style={styles.fieldLabel}>{FIELD_LABELS[key]}/100g</Text>
                  <TextInput
                    style={styles.inputSmall}
                    keyboardType="decimal-pad"
                    placeholder={key === "kcal" ? "自动计算" : "0"}
                    placeholderTextColor={colors.muted}
                    selectTextOnFocus
                    value={draft[key]}
                    onChangeText={(value) => setDraft((current) => ({ ...current, [key]: value }))}
                    accessibilityLabel={`${FIELD_LABELS[key]}/100g`}
                  />
                  <Text style={styles.unit}>{key === "kcal" ? "kcal" : "g"}</Text>
                </View>
              ))}
              <Pressable style={styles.submitBtn} onPress={submit} disabled={!draft.name.trim()}>
                <Text style={styles.submitBtnText}>{editingId ? "保存修改" : "保存食材"}</Text>
              </Pressable>
            </View>
          )}

          {customFoods.length === 0 ? (
            starred.length === 0 ? (
              <View style={styles.empty}>
                <Text style={styles.emptyIcon}>○</Text>
                <Text style={styles.emptyTitle}>还没有自定义食材</Text>
                <Text style={styles.emptyBody}>用 AI 识餐勾选保存，或点「新增」手动录入。</Text>
              </View>
            ) : null
          ) : (
            <View style={styles.list}>
              {customFoods.map((food) => {
                const per100 = fillKcal(food.per100);
                const asFood: Food = { id: food.id, name: food.name, category: food.category, ...per100 };
                const favorited = isFavorite(food.name, store.favorites);
                return (
                  <View style={styles.row} key={food.id}>
                    <Pressable style={styles.rowText} onPress={() => openEdit(food)} accessibilityLabel={`编辑${food.name}`}>
                      <Text style={styles.rowName}>{food.name}</Text>
                      <Text style={styles.rowMacros}>
                        每100g · 碳水 {round(per100.carbs, 1)}g · 蛋白质 {round(per100.protein, 1)}g · 脂肪 {round(per100.fat, 1)}g · {round(per100.kcal)} kcal
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => store.toggleFavorite(food.name)}
                      accessibilityLabel={favorited ? `取消收藏${food.name}` : `收藏${food.name}`}
                    >
                      <Text style={favorited ? styles.starOn : styles.starOff}>{favorited ? "★" : "☆"}</Text>
                    </Pressable>
                    <Pressable style={styles.recordBtn} onPress={() => setRecordFood(asFood)} accessibilityLabel={`记录${food.name}`}>
                      <Text style={styles.recordBtnText}>记录</Text>
                    </Pressable>
                    <Pressable style={styles.deleteBtn} onPress={() => setConfirmTarget({ id: food.id, name: food.name })} accessibilityLabel={`删除${food.name}`}>
                      <Text style={styles.deleteBtnText}>删除</Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          )}
        </>
      )}


      {/* F0-07：跨平台删除确认（照抄 F0-06 清空确认 Modal 结构，Web/native 行为一致） */}
      <Modal visible={confirmTarget !== null} transparent animationType="fade" onRequestClose={() => setConfirmTarget(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>删除食材？</Text>
            <Text style={styles.modalBody}>确定从食材库删除“{confirmTarget?.name}”吗？已记录的历史餐次不会受影响。</Text>
            <View style={styles.modalActions}>
              <Pressable style={[styles.modalBtn, styles.modalCancel]} onPress={() => setConfirmTarget(null)} accessibilityRole="button">
                <Text style={styles.modalCancelText}>取消</Text>
              </Pressable>
              <Pressable
                style={[styles.modalBtn, styles.modalDiscard]}
                onPress={() => {
                  if (confirmTarget) {
                    if (editingId === confirmTarget.id) closeForm();
                    store.removeCustomFood(confirmTarget.id);
                  }
                  setConfirmTarget(null);
                }}
                accessibilityRole="button"
              >
                <Text style={styles.modalDiscardText}>删除</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <RecordToMealModal
        visible={recordFood !== null}
        foodName={recordFood?.name ?? ""}
        selectedDate={store.selectedDate}
        meals={meals}
        defaultGrams={recordFood ? gramsForFood(recordFood.name, store.defaultPortions, recordFood) : 100}
        onCancel={() => setRecordFood(null)}
        onConfirm={(mealID, customGrams) => {
          if (!recordFood) return;
          const safeMealID = effectiveMealIdFor(mealID, meals.map((item) => item.id));
          const grams = customGrams ?? gramsForFood(recordFood.name, store.defaultPortions, recordFood);
          store.addFood(
            {
              id: recordFood.id,
              name: recordFood.name,
              category: recordFood.category,
              per100: { carbs: recordFood.carbs, protein: recordFood.protein, fat: recordFood.fat, kcal: recordFood.kcal },
            },
            grams,
            safeMealID,
          );
          setRecordFood(null);
        }}
      />
    </ScrollView>
    {store.lastFeedback && store.persistState !== "error" ? (
      <View style={[styles.feedbackHost, { bottom: insets.bottom + 56 }]} pointerEvents="none">
        <LogFeedbackBar label={logFeedbackLabel(store.lastFeedback.kind)} />
      </View>
    ) : null}
    </KeyboardAvoidingView>
  );
}

function foodsStyles(colors: Colors) {
  return {
  screen: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.lg, gap: spacing.md },
  dateBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  dateBannerHistory: { backgroundColor: colors.dangerBg, borderColor: colors.red },
  dateBannerText: { fontSize: 13, fontWeight: "700", color: colors.ink, flex: 1 },
  dateBannerTextHistory: { color: colors.red },
  backTodayBtn: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.red,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  backTodayText: { fontSize: 12, fontWeight: "800", color: colors.red },
  searchControls: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  searchWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 12,
  },
  searchInput: { flex: 1, paddingVertical: 9, fontSize: 14, color: colors.ink },
  clearSearch: { paddingHorizontal: 4, paddingVertical: 4 },
  clearSearchText: { fontSize: 18, color: colors.muted, fontWeight: "700", lineHeight: 18 },
  modePill: {
    backgroundColor: colors.card,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  modePillActive: { backgroundColor: colors.green, borderColor: colors.green },
  modePillText: { fontSize: 12, fontWeight: "700", color: colors.ink },
  modePillTextActive: { color: colors.white },
  catalog: { gap: spacing.md },
  categoryTitle: { fontSize: 13, fontWeight: "800", color: colors.ink },
  section: { gap: spacing.sm },
  starOn: { fontSize: 18, color: colors.green, fontWeight: "700", paddingHorizontal: 4 },
  starOff: { fontSize: 18, color: colors.muted, fontWeight: "700", paddingHorizontal: 4 },
  recordBtn: { paddingHorizontal: 10, paddingVertical: 8 },
  recordBtnText: { fontSize: 13, color: colors.green, fontWeight: "800" },
  heading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  headingText: { gap: 4 },
  eyebrow: { fontSize: font.eyebrow, fontWeight: "800", letterSpacing: 1, color: colors.green, textTransform: "uppercase" },
  title: { fontSize: font.h2, fontWeight: "800", color: colors.ink, letterSpacing: -0.3 },
  addBtn: { backgroundColor: colors.green, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 10 },
  addBtnText: { color: colors.white, fontSize: 13, fontWeight: "800" },
  hint: { fontSize: 12, color: colors.muted, marginTop: -6 },
  form: { backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: spacing.md, gap: 10 },
  input: { backgroundColor: colors.field, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: colors.ink },
  fieldRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  fieldLabel: { fontSize: 12, color: colors.muted, width: 76 },
  inputSmall: { flex: 1, backgroundColor: colors.field, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 10, paddingVertical: 7, fontSize: 14, color: colors.ink },
  unit: { fontSize: 12, color: colors.muted, width: 32 },
  submitBtn: { backgroundColor: colors.ink, borderRadius: radius.md, paddingVertical: 12, alignItems: "center" },
  submitBtnText: { color: colors.white, fontSize: 14, fontWeight: "800" },
  empty: { alignItems: "center", paddingVertical: 48, gap: 8 },
  emptyIcon: { fontSize: 34, color: colors.line },
  emptyTitle: { fontSize: 16, fontWeight: "800", color: colors.ink },
  emptyBody: { fontSize: 13, color: colors.muted, textAlign: "center" },
  list: { gap: 10 },
  row: { flexDirection: "row", alignItems: "center", backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: 14, gap: 10 },
  rowText: { flex: 1, gap: 3 },
  rowName: { fontSize: 15, fontWeight: "800", color: colors.ink },
  rowMacros: { fontSize: 12, color: colors.muted, lineHeight: 17 },
  deleteBtn: { paddingHorizontal: 12, paddingVertical: 8 },
  deleteBtnText: { fontSize: 13, color: colors.red, fontWeight: "700" },
  // F0-07：删除确认 Modal（照抄今日页清空确认样式）
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "center", alignItems: "center", padding: spacing.xl },
  modalCard: { backgroundColor: colors.card, borderRadius: radius.panel, borderWidth: 1, borderColor: colors.line, padding: spacing.xl, maxWidth: 360, width: "100%", gap: spacing.md },
  modalTitle: { fontSize: font.body, fontWeight: "800", color: colors.ink },
  modalBody: { fontSize: font.small, color: colors.muted, lineHeight: 19 },
  modalActions: { flexDirection: "row", gap: spacing.md, marginTop: spacing.sm },
  modalBtn: { flex: 1, borderRadius: radius.md, paddingVertical: 12, alignItems: "center" },
  modalCancel: { backgroundColor: colors.field, borderWidth: 1, borderColor: colors.line },
  modalCancelText: { color: colors.ink, fontSize: 14, fontWeight: "700" },
  modalDiscard: { backgroundColor: colors.red },
  modalDiscardText: { color: colors.white, fontSize: 14, fontWeight: "800" },
  feedbackHost: { position: "absolute", left: spacing.lg, right: spacing.lg, alignItems: "center" },
  };
}
