import { useLocalSearchParams, useRouter } from "expo-router";
import { useContext, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { aiQuotaHint, applyIngredientEdit, asWholeEstimate, effectiveMealIdFor, estimateFromWholeIngredient, fillKcal, formatAiQuotaCopy, formatAiResultModeCopy, matchingFood, parseDecimalInput, round, todayString, wholeIngredientFromEstimate, type AiEstimate, type AiIngredient, type AiIngredientKey, type AiResultMode } from "@diet/domain";
import { formatDate } from "../components/DayToolbar";
import { pickPhoto, type PickedImage } from "../api/image";
import { AI_CONSENT_KEY, jsonStore } from "../api/persist";
import * as ServerAPI from "../api/serverClient";
import { availableFoods, mealsFor, useMealStore } from "../store/mealStore";
import type { Colors } from "../theme/palettes";
import { font, radius, spacing } from "../theme/tokens";
import { useColors, useThemedStyles } from "../theme/useThemedStyles";

const INGREDIENT_KEYS = ["carbs", "protein", "fat", "kcal"] as const;
type NumericKey = "grams" | (typeof INGREDIENT_KEYS)[number];
type ConsentStatus = "loading" | "needed" | "dismissed" | "granted";
type MacroBasis = { carbs: number; protein: number; fat: number; kcal: number };
type AnalysisState = {
  estimate: AiEstimate;
  basisPer100: MacroBasis[];
  wholeBasisPer100: MacroBasis;
};

function cloneEstimate(estimate: AiEstimate): AiEstimate {
  return { ...estimate, ingredients: estimate.ingredients.map((ingredient) => ({ ...ingredient })) };
}

function macroBasisFrom(item: { grams: number; carbs: number; protein: number; fat: number; kcal: number }): MacroBasis {
  if (!(item.grams > 0)) return { carbs: 0, protein: 0, fat: 0, kcal: 0 };
  const scale = 100 / item.grams;
  return {
    carbs: item.carbs * scale,
    protein: item.protein * scale,
    fat: item.fat * scale,
    kcal: item.kcal * scale,
  };
}

function scaleIngredientFromBasis(
  ingredient: AiIngredient,
  basis: MacroBasis | undefined,
  gramsValue: number,
): AiIngredient {
  const grams = Math.max(0, gramsValue);
  if (!basis) return applyIngredientEdit(ingredient, "grams", grams);
  const scale = grams / 100;
  const scaled: AiIngredient = {
    ...ingredient,
    grams,
    carbs: round(basis.carbs * scale, 2),
    protein: round(basis.protein * scale, 2),
    fat: round(basis.fat * scale, 2),
    kcal: round(basis.kcal * scale, 1),
  };
  return { ...scaled, kcal: fillKcal(scaled).kcal };
}

function smartDefaultMealId(mealParam: string, mealIds: readonly string[]): string {
  if (mealParam !== "") return effectiveMealIdFor(mealParam, mealIds);
  const hour = new Date().getHours();
  const preferred = hour < 10 ? "breakfast" : hour <= 14 ? "lunch" : hour <= 20 ? "dinner" : "snack";
  return effectiveMealIdFor(preferred, mealIds);
}

function numericDraftKey(index: number, key: NumericKey): string {
  return `${index}:${key}`;
}

export default function AiAnalyzeScreen() {
  const colors = useColors();
  const styles = useThemedStyles(aiAnalyzeStyles);
  const router = useRouter();
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const { mealID } = useLocalSearchParams<{ mealID: string }>();
  const mealParam = typeof mealID === "string" ? mealID : "";

  const serverURL = useMealStore((state) => state.serverURL);
  const addEstimate = useMealStore((state) => state.addEstimate);
  // availableFoods/mealsFor 每次返回新引用，不能当 selector；订阅整 store 后以普通函数派生。
  const store = useMealStore();
  const foods = availableFoods(store);
  const meals = mealsFor(store);
  const isToday = store.selectedDate === todayString();

  // F0-07：mealID 既要合法又在当前方案餐次集合里，否则净化到当前方案第一餐（展示=写入一致）。
  const mealIds = meals.map((meal) => meal.id);
  const [selectedMealId, setSelectedMealId] = useState(() => smartDefaultMealId(mealParam, mealIds));
  const activeMealId = effectiveMealIdFor(selectedMealId, mealIds);

  const [description, setDescription] = useState("");
  const [image, setImage] = useState<PickedImage | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisState | null>(null);
  const estimate = analysis?.estimate ?? null;
  const [original, setOriginal] = useState<AiEstimate | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [saveFlags, setSaveFlags] = useState<boolean[]>([]);
  const [resultMode, setResultMode] = useState<AiResultMode>("parts");
  const [saveWhole, setSaveWhole] = useState(false);
  const [saved, setSaved] = useState(false);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [dailyLimit, setDailyLimit] = useState<number | null>(null);
  const [configured, setConfigured] = useState(true);
  const analyzeGen = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const shouldScrollToResultRef = useRef(false);
  const [consentStatus, setConsentStatus] = useState<ConsentStatus>("loading");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const consented = consentStatus === "granted";
  const consentOpen = consentStatus === "needed";

  useEffect(() => {
    return () => {
      analyzeGen.current++;
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const stored = await jsonStore.read(AI_CONSENT_KEY);
        if (!active) return;
        setConsentStatus(stored === "1" ? "granted" : "needed");
      } catch {
        if (!active) return;
        setConsentStatus("needed");
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!serverURL) return;
    let active = true;
    ServerAPI.aiStatus(serverURL)
      .then((status) => {
        if (!active) return;
        setConfigured(status.configured);
        setRemaining(status.remaining);
        setDailyLimit(status.dailyLimit);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [serverURL]);

  function cancelAnalyze() {
    abortRef.current?.abort();
  }

  function acceptConsent() {
    setConsentStatus("granted");
    void Promise.resolve(jsonStore.write(AI_CONSENT_KEY, "1")).catch(() => undefined);
  }

  function clearError() {
    setError("");
    setSaved(false);
  }

  async function choosePhoto(fromCamera: boolean) {
    clearError();
    try {
      const picked = await pickPhoto(fromCamera);
      if (picked) setImage(picked);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "无法读取图片，请重试。");
    }
  }

  function updateIngredient(index: number, key: keyof AiIngredient, value: string | number) {
    setAnalysis((current) => {
      if (!current) return current;
      const nextBasis = [...current.basisPer100];
      const ingredients = current.estimate.ingredients.map((ingredient, itemIndex) => {
        if (itemIndex !== index) return ingredient;
        if (key === "grams") {
          const gramsValue = Math.max(0, Number(value) || 0);
          return scaleIngredientFromBasis(ingredient, current.basisPer100[itemIndex], gramsValue);
        }
        const updated = applyIngredientEdit(ingredient, key, value);
        if (key !== "name") {
          nextBasis[itemIndex] = macroBasisFrom(updated);
        }
        return updated;
      });
      const validIngredients = ingredients.filter((ingredient) => ingredient.grams > 0 && ingredient.name.trim().length > 0);
      const sum = (macro: keyof AiIngredient | "grams") =>
        validIngredients.reduce((total, ingredient) => total + Number(ingredient[macro] || 0), 0);
      const nextEstimate: AiEstimate = {
        ...current.estimate,
        ingredients,
        grams: sum("grams"),
        carbs: sum("carbs"),
        protein: sum("protein"),
        fat: sum("fat"),
        kcal: sum("kcal"),
      };
      return {
        estimate: nextEstimate,
        basisPer100: nextBasis,
        wholeBasisPer100: key !== "name" && nextEstimate.grams > 0 ? macroBasisFrom(nextEstimate) : current.wholeBasisPer100,
      };
    });
    setSaveFlags((flags) => flags.map((flag, flagIndex) => (flagIndex === index ? true : flag)));
    setSaved(false);
  }

  function removeIngredient(index: number) {
    setAnalysis((current) => {
      if (!current) return current;
      const ingredients = current.estimate.ingredients.filter((_, itemIndex) => itemIndex !== index);
      const basisPer100 = current.basisPer100.filter((_, itemIndex) => itemIndex !== index);
      const validIngredients = ingredients.filter((ingredient) => ingredient.grams > 0 && ingredient.name.trim().length > 0);
      const sum = (macro: keyof AiIngredient | "grams") =>
        validIngredients.reduce((total, ingredient) => total + Number(ingredient[macro] || 0), 0);
      const nextEstimate: AiEstimate = {
        ...current.estimate,
        ingredients,
        grams: sum("grams"),
        carbs: sum("carbs"),
        protein: sum("protein"),
        fat: sum("fat"),
        kcal: sum("kcal"),
      };
      return {
        estimate: nextEstimate,
        basisPer100,
        wholeBasisPer100: nextEstimate.grams > 0 ? macroBasisFrom(nextEstimate) : current.wholeBasisPer100,
      };
    });
    setOriginal((current) =>
      current ? { ...current, ingredients: current.ingredients.filter((_, itemIndex) => itemIndex !== index) } : current,
    );
    setSaveFlags((flags) => flags.filter((_, flagIndex) => flagIndex !== index));
    setDrafts({});
    setSaved(false);
  }

  function numericFieldValue(index: number, key: NumericKey, numeric: number): string {
    const draft = drafts[numericDraftKey(index, key)];
    if (draft != null) return draft;
    return String(round(numeric, 1));
  }

  function changeNumericField(index: number, key: NumericKey, text: string) {
    const normalized = text.replace(",", ".");
    const parsed = parseDecimalInput(normalized);
    setDrafts((current) => {
      const next = { ...current, [numericDraftKey(index, key)]: normalized };
      if (parsed != null) {
        if (key === "grams") {
          for (const macroKey of INGREDIENT_KEYS) {
            delete next[numericDraftKey(index, macroKey)];
          }
        } else if (key !== "kcal") {
          delete next[numericDraftKey(index, "kcal")];
        }
      }
      return next;
    });
    if (parsed == null) return;
    updateIngredient(index, key, parsed);
  }

  function blurNumericField(index: number, key: NumericKey) {
    setDrafts((current) => {
      const next = { ...current };
      delete next[numericDraftKey(index, key)];
      return next;
    });
  }

  function wholeDraftKey(key: NumericKey): string {
    return `whole:${key}`;
  }

  function wholeFieldValue(key: NumericKey, numeric: number): string {
    const draft = drafts[wholeDraftKey(key)];
    if (draft != null) return draft;
    return String(round(numeric, 1));
  }

  function updateWhole(key: AiIngredientKey, value: string | number) {
    setAnalysis((current) => {
      if (!current) return current;
      if (key === "grams") {
        const gramsValue = Math.max(0, Number(value) || 0);
        const scaledWhole = scaleIngredientFromBasis(
          wholeIngredientFromEstimate(current.estimate),
          current.wholeBasisPer100,
          gramsValue,
        );
        return {
          ...current,
          estimate: estimateFromWholeIngredient(current.estimate, scaledWhole),
        };
      }
      const updatedWhole = applyIngredientEdit(wholeIngredientFromEstimate(current.estimate), key, value);
      return {
        ...current,
        estimate: estimateFromWholeIngredient(current.estimate, updatedWhole),
        wholeBasisPer100: key === "name" ? current.wholeBasisPer100 : macroBasisFrom(updatedWhole),
      };
    });
    setSaved(false);
  }

  function changeWholeField(key: NumericKey, text: string) {
    const normalized = text.replace(",", ".");
    const parsed = parseDecimalInput(normalized);
    setDrafts((current) => {
      const next = { ...current, [wholeDraftKey(key)]: normalized };
      if (parsed != null) {
        if (key === "grams") {
          for (const macroKey of INGREDIENT_KEYS) {
            delete next[wholeDraftKey(macroKey)];
          }
        } else if (key !== "kcal") {
          delete next[wholeDraftKey("kcal")];
        }
      }
      return next;
    });
    if (parsed == null) return;
    updateWhole(key, parsed);
  }

  function blurWholeField(key: NumericKey) {
    setDrafts((current) => {
      const next = { ...current };
      delete next[wholeDraftKey(key)];
      return next;
    });
  }

  function switchResultMode(mode: AiResultMode) {
    setResultMode(mode);
    setDrafts({});
  }

  async function analyze() {
    if (consentStatus === "loading") {
      const stored = await jsonStore.read(AI_CONSENT_KEY);
      if (stored === "1") {
        setConsentStatus("granted");
      } else {
        setConsentStatus("needed");
        return;
      }
    } else if (!consented) {
      setConsentStatus("needed");
      return;
    }
    if (!description.trim() && !image) {
      setError("请先写下食物和份量，或拍一张照片。");
      return;
    }
    if (!serverURL) {
      setError("请先在「我的」中配对服务器后使用 AI 识餐。");
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const gen = ++analyzeGen.current;
    setLoading(true);
    setError("");
    setSaved(false);
    setAnalysis(null);
    setOriginal(null);
    setDrafts({});
    try {
      const result = await ServerAPI.analyze(serverURL, description.trim(), image?.dataURL, controller.signal);
      if (gen !== analyzeGen.current) return;
      shouldScrollToResultRef.current = true;
      setAnalysis({
        estimate: cloneEstimate(result.estimate),
        basisPer100: result.estimate.ingredients.map(macroBasisFrom),
        wholeBasisPer100: macroBasisFrom(result.estimate),
      });
      setOriginal(cloneEstimate(result.estimate));
      if (result.remaining != null) setRemaining(result.remaining);
      setSaveFlags(result.estimate.ingredients.map((ingredient) => !matchingFood(ingredient.name, foods)));
      setResultMode("parts");
      setSaveWhole(!matchingFood(result.estimate.name, foods));
    } catch (reason) {
      if (gen !== analyzeGen.current) return;
      if (reason instanceof ServerAPI.ServerAPIError && reason.code === "aborted") {
        setError("");
        setAnalysis(null);
        setOriginal(null);
        setDrafts({});
        return;
      }
      setError(reason instanceof Error ? reason.message : "暂时无法完成识别，请稍后重试。");
    } finally {
      if (gen === analyzeGen.current) setLoading(false);
    }
  }

  function addToMeal() {
    if (!estimate) return;
    if (resultMode === "whole") {
      if (estimate.grams <= 0 || !estimate.name.trim()) return;
      addEstimate(asWholeEstimate(estimate), activeMealId, [saveWhole], original ? asWholeEstimate(original) : original);
    } else {
      if (!estimate.ingredients.some((ingredient) => ingredient.grams > 0 && ingredient.name.trim())) return;
      addEstimate(estimate, activeMealId, saveFlags, original);
    }
    setSaved(true);
    router.back();
  }

  const confidenceLabel = estimate?.confidence === "high" ? "较高" : estimate?.confidence === "medium" ? "中等" : "较低";
  const modeCopy = formatAiResultModeCopy();
  const validParts = estimate ? estimate.ingredients.filter((ingredient) => ingredient.grams > 0 && ingredient.name.trim().length > 0) : [];
  const displayedTotal =
    estimate && resultMode === "parts"
      ? {
          grams: validParts.reduce((sum, item) => sum + item.grams, 0),
          carbs: validParts.reduce((sum, item) => sum + item.carbs, 0),
          protein: validParts.reduce((sum, item) => sum + item.protein, 0),
          fat: validParts.reduce((sum, item) => sum + item.fat, 0),
          kcal: validParts.reduce((sum, item) => sum + item.kcal, 0),
        }
      : estimate;
  const canSaveEstimate = Boolean(
    estimate &&
      (resultMode === "whole"
        ? estimate.grams > 0 && estimate.name.trim().length > 0
        : validParts.length > 0),
  );
  const saveCount =
    estimate?.ingredients.filter((ingredient, index) => saveFlags[index] && ingredient.grams > 0 && ingredient.name.trim()).length || 0;
  const wholeMatched = estimate ? matchingFood(estimate.name, foods) : undefined;
  const saveBtnLabel = saved
    ? "已加入记录"
    : resultMode === "whole"
      ? saveWhole
        ? modeCopy.addWholeAndSave
        : modeCopy.addWhole
      : saveCount
        ? `保存 ${saveCount} 种食材并加入记录`
        : "加入记录";

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <ScrollView ref={scrollRef} style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={[styles.dateBanner, !isToday && styles.dateBannerHistory]}>
        <Text style={[styles.dateBannerText, !isToday && styles.dateBannerTextHistory]}>记录到 {formatDate(store.selectedDate)}</Text>
      </View>
      <View style={styles.copy}>
        <Text style={styles.eyebrow}>04 · AI 智能识餐</Text>
        <Text style={styles.title}>说出来，或拍下来</Text>
        <Text style={styles.body}>描述食物、重量和烹饪方式，或拍摄餐盘 / 营养标签。AI 会拆成基础食材，逐项估算后相加；保存前可以手动校正。</Text>
        <View style={styles.tips}>
          <Text style={styles.tip}>写清生重 / 熟重</Text>
          <Text style={styles.tip}>带上油与酱料</Text>
          <Text style={styles.tip}>照片尽量俯拍</Text>
        </View>
      </View>

      <View>
        <Text style={styles.mealPickerLabel}>加入餐次</Text>
        <View style={styles.mealPicker}>
          {meals.map((meal) => {
            const selected = activeMealId === meal.id;
            return (
              <Pressable key={meal.id} style={[styles.mealChip, selected && styles.mealChipSelected]} onPress={() => setSelectedMealId(meal.id)}>
                <Text style={[styles.mealChipText, selected && styles.mealChipTextSelected]}>{meal.name}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <TextInput
        style={styles.textArea}
        multiline
        placeholder="例如：熟米饭 200g，煎鸡胸肉 150g，用了约 8g 油；或输入包装营养成分表"
        placeholderTextColor={colors.muted}
        value={description}
        onChangeText={setDescription}
      />

      <View style={styles.photoRow}>
        <Pressable style={styles.photoBtn} onPress={() => choosePhoto(true)}>
          <Text style={styles.photoBtnText}>拍照</Text>
        </Pressable>
        <Pressable style={styles.photoBtn} onPress={() => choosePhoto(false)}>
          <Text style={styles.photoBtnText}>{image ? "更换照片" : "选图"}</Text>
        </Pressable>
        {image && (
          <Pressable style={styles.photoRemove} onPress={() => setImage(null)} accessibilityLabel="移除照片">
            <Text style={styles.photoRemoveText}>×</Text>
          </Pressable>
        )}
      </View>
      {image ? (
        <Image source={{ uri: image.dataURL }} style={styles.preview} resizeMode="cover" accessibilityLabel="待识别食物预览" />
      ) : (
        <Text style={styles.photoHint}>支持餐盘、外卖、包装标签</Text>
      )}

      {configured === false ? (
        <Text style={styles.error} role="alert">
          服务器尚未配置 AI_API_KEY
        </Text>
      ) : remaining === 0 ? (
        <Text style={styles.error} role="alert">
          {formatAiQuotaCopy().exhaustedA11y}
        </Text>
      ) : remaining != null && dailyLimit != null ? (
        <Text style={styles.photoHint}>{aiQuotaHint(remaining, dailyLimit)}</Text>
      ) : null}

      <Pressable
        style={styles.analyzeBtn}
        onPress={loading ? cancelAnalyze : () => { void analyze(); }}
        accessibilityLabel={loading ? "取消 AI 分析" : undefined}
      >
        <Text style={styles.analyzeBtnText}>{loading ? "取消分析" : "开始 AI 计算"} ✦</Text>
      </Pressable>
      {loading ? (
        <View style={styles.loadingHintRow}>
          <ActivityIndicator size="small" color={colors.green} />
          <Text style={styles.loadingHintText}>正在识别食材并估算热量，通常需要 5–15 秒…</Text>
        </View>
      ) : null}
      {error ? (
        <Text style={styles.error} role="alert">
          {error}
        </Text>
      ) : null}

      {estimate && (
        <View
          style={styles.result}
          onLayout={(event) => {
            if (shouldScrollToResultRef.current) {
              shouldScrollToResultRef.current = false;
              scrollRef.current?.scrollTo?.({ y: Math.max(0, event.nativeEvent.layout.y - spacing.sm), animated: true });
            }
          }}
        >
          <View style={styles.resultHead}>
            <Text style={styles.resultName}>
              {resultMode === "whole" ? estimate.name : `${estimate.name} · ${estimate.ingredients.length} 种基础食材`}
            </Text>
            <Text style={styles.resultConfidence}>置信度{confidenceLabel}</Text>
            <Text style={styles.resultNote}>{estimate.note}</Text>
          </View>
          <View style={styles.modeRow}>
            {(["parts", "whole"] as const).map((mode) => {
              const selected = resultMode === mode;
              return (
                <Pressable
                  key={mode}
                  style={[styles.modeBtn, selected && styles.modeBtnOn]}
                  onPress={() => switchResultMode(mode)}
                  accessibilityRole="button"
                  accessibilityLabel={mode === "parts" ? modeCopy.partsA11y : modeCopy.wholeA11y}
                  accessibilityState={{ selected }}
                >
                  <Text style={[styles.modeText, selected && styles.modeTextOn]}>{mode === "parts" ? modeCopy.parts : modeCopy.whole}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.editTip}>{resultMode === "whole" ? modeCopy.wholeTip : modeCopy.partsTip}</Text>
          {resultMode === "whole" ? (
            <View style={styles.ingredientCard}>
              <Pressable style={styles.saveToggle} onPress={() => setSaveWhole((value) => !value)}>
                <View style={[styles.checkbox, saveWhole && styles.checkboxOn]}>
                  {saveWhole ? <Text style={styles.checkboxMark}>✓</Text> : null}
                </View>
                <Text style={styles.saveToggleText}>
                  {wholeMatched ? `已匹配：${wholeMatched.name}；勾选可保存更正` : "未收录，保存到食材库"}
                </Text>
              </Pressable>
              <View style={styles.fields}>
                <TextInput
                  style={styles.input}
                  value={estimate.name}
                  onChangeText={(value) => updateWhole("name", value)}
                  accessibilityLabel="整项名称"
                />
                <View style={styles.fieldRow}>
                  <Text style={styles.fieldLabel}>重量</Text>
                  <TextInput
                    style={styles.inputSmall}
                    keyboardType="decimal-pad"
                    value={wholeFieldValue("grams", estimate.grams)}
                    onChangeText={(value) => changeWholeField("grams", value)}
                    onBlur={() => blurWholeField("grams")}
                    accessibilityLabel="整项重量"
                  />
                  <Text style={styles.unit}>g</Text>
                </View>
                {INGREDIENT_KEYS.map((key) => (
                  <View style={styles.fieldRow} key={key}>
                    <Text style={styles.fieldLabel}>
                      {key === "carbs" ? "碳水" : key === "protein" ? "蛋白质" : key === "fat" ? "脂肪" : "热量"}
                    </Text>
                    <TextInput
                      style={styles.inputSmall}
                      keyboardType="decimal-pad"
                      value={wholeFieldValue(key, estimate[key])}
                      onChangeText={(value) => changeWholeField(key, value)}
                      onBlur={() => blurWholeField(key)}
                      accessibilityLabel={key === "carbs" ? "整项碳水" : key === "protein" ? "整项蛋白质" : key === "fat" ? "整项脂肪" : "整项热量"}
                    />
                    <Text style={styles.unit}>{key === "kcal" ? "kcal" : "g"}</Text>
                  </View>
                ))}
              </View>
            </View>
          ) : estimate.ingredients.map((ingredient, index) => {
            const matched = matchingFood(ingredient.name, foods);
            return (
              <View style={styles.ingredientCard} key={index}>
                <View style={styles.ingredientHead}>
                  <Pressable
                    style={styles.saveToggle}
                    onPress={() => setSaveFlags((flags) => flags.map((flag, flagIndex) => (flagIndex === index ? !flag : flag)))}
                  >
                    <View style={[styles.checkbox, saveFlags[index] && styles.checkboxOn]}>
                      {saveFlags[index] ? <Text style={styles.checkboxMark}>✓</Text> : null}
                    </View>
                    <Text style={styles.saveToggleText}>
                      {matched ? `已匹配：${matched.name}；勾选可保存更正` : "未收录，保存到食材库"}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => removeIngredient(index)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`移除${ingredient.name || "食材"}`}
                  >
                    <Text style={styles.removeIngredient}>移除</Text>
                  </Pressable>
                </View>
                <View style={styles.fields}>
                  <TextInput
                    style={styles.input}
                    value={ingredient.name}
                    onChangeText={(value) => updateIngredient(index, "name", value)}
                    accessibilityLabel="基础食材"
                  />
                  <View style={styles.fieldRow}>
                    <Text style={styles.fieldLabel}>重量</Text>
                    <TextInput
                      style={styles.inputSmall}
                      keyboardType="decimal-pad"
                      value={numericFieldValue(index, "grams", ingredient.grams)}
                      onChangeText={(value) => changeNumericField(index, "grams", value)}
                      onBlur={() => blurNumericField(index, "grams")}
                      accessibilityLabel="重量"
                    />
                    <Text style={styles.unit}>g</Text>
                  </View>
                  {INGREDIENT_KEYS.map((key) => (
                    <View style={styles.fieldRow} key={key}>
                      <Text style={styles.fieldLabel}>
                        {key === "carbs" ? "碳水" : key === "protein" ? "蛋白质" : key === "fat" ? "脂肪" : "热量"}
                      </Text>
                      <TextInput
                        style={styles.inputSmall}
                        keyboardType="decimal-pad"
                        value={numericFieldValue(index, key, ingredient[key])}
                        onChangeText={(value) => changeNumericField(index, key, value)}
                        onBlur={() => blurNumericField(index, key)}
                        accessibilityLabel={key === "carbs" ? "碳水" : key === "protein" ? "蛋白质" : key === "fat" ? "脂肪" : "热量"}
                      />
                      <Text style={styles.unit}>{key === "kcal" ? "kcal" : "g"}</Text>
                    </View>
                  ))}
                </View>
              </View>
            );
          })}
          <Text style={styles.saveHint}>保存时按每 100g 换算；同名食材将以你的更正值为准。0 克或未命名食材不会加入记录。</Text>
        </View>
      )}

    </ScrollView>
      {estimate && (
        <View style={[styles.stickyFooter, { paddingBottom: Math.max(spacing.md, insets.bottom) }]}>
          <View style={styles.total}>
            <Text style={styles.totalLabel}>
              {resultMode === "whole" ? "整项合计" : `按 ${estimate.ingredients.length} 种食材之和计算`}
            </Text>
            <Text style={styles.totalValue}>
              {round(displayedTotal?.grams ?? 0, 1)}g · 碳水 {round(displayedTotal?.carbs ?? 0, 1)}g · 蛋白质 {round(displayedTotal?.protein ?? 0, 1)}g · 脂肪 {round(displayedTotal?.fat ?? 0, 1)}g · {round(displayedTotal?.kcal ?? 0)} kcal
            </Text>
          </View>
          <Pressable style={[styles.saveBtn, (saved || !canSaveEstimate) && styles.saveBtnOff]} onPress={addToMeal} disabled={saved || !canSaveEstimate}>
            <Text style={styles.saveBtnText}>{saveBtnLabel}</Text>
          </Pressable>
        </View>
      )}
      {consentOpen ? (
        <Modal visible transparent animationType="fade" onRequestClose={() => setConsentStatus("dismissed")}>
          <View style={styles.backdrop}>
            <View style={styles.consentCard}>
              <Text style={styles.consentTitle}>使用 AI 识餐前，请确认</Text>
              <ScrollView style={styles.consentScroll}>
                <Text style={styles.consentBody}>
                  你提交的文字/照片仅用于本次识别，识别完成后即被丢弃；服务器只保存去标识化的营养估算结果用于去重缓存，可随时在「数据与隐私」中清除。
                  {"\n\n"}
                  是否同意使用 AI 识餐？
                </Text>
              </ScrollView>
              <View style={styles.consentActions}>
                <Pressable style={[styles.consentBtn, styles.consentLater]} onPress={() => setConsentStatus("dismissed")} accessibilityRole="button">
                  <Text style={styles.consentLaterText}>暂不</Text>
                </Pressable>
                <Pressable style={[styles.consentBtn, styles.consentOk]} onPress={acceptConsent} accessibilityRole="button" accessibilityLabel="同意并继续">
                  <Text style={styles.consentOkText}>同意并继续</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
    </KeyboardAvoidingView>
  );
}

function aiAnalyzeStyles(colors: Colors) {
  return {
  screen: { flex: 1, backgroundColor: colors.paper },
  scroll: { flex: 1 },
  content: { padding: spacing.lg, paddingBottom: 40, gap: spacing.md },
  dateBanner: { backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, paddingHorizontal: spacing.md, paddingVertical: 10 },
  dateBannerHistory: { backgroundColor: colors.dangerBg, borderColor: colors.red },
  dateBannerText: { fontSize: 13, fontWeight: "700", color: colors.ink },
  dateBannerTextHistory: { color: colors.red },
  copy: { gap: 6 },
  eyebrow: { fontSize: font.eyebrow, fontWeight: "800", letterSpacing: 1, color: colors.green, textTransform: "uppercase" },
  title: { fontSize: font.h2, fontWeight: "800", color: colors.ink, letterSpacing: -0.3 },
  body: { fontSize: 13, lineHeight: 20, color: colors.muted },
  tips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  tip: { backgroundColor: colors.formula, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 5, fontSize: 11, fontWeight: "700", color: colors.green },
  textArea: { minHeight: 88, backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: 12, fontSize: 14, color: colors.ink, textAlignVertical: "top" },
  photoRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  photoBtn: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 10 },
  photoBtnText: { fontSize: 13, fontWeight: "700", color: colors.green },
  photoRemove: { width: 30, height: 30, borderRadius: radius.pill, backgroundColor: colors.dangerBg, alignItems: "center", justifyContent: "center" },
  photoRemoveText: { fontSize: 15, color: colors.red, fontWeight: "700" },
  preview: { width: "100%", height: 180, borderRadius: radius.md, backgroundColor: colors.card },
  photoHint: { fontSize: 12, color: colors.muted },
  mealPickerLabel: { fontSize: font.eyebrow, fontWeight: "800", letterSpacing: 1, color: colors.muted, textTransform: "uppercase" },
  mealPicker: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 },
  mealChip: { borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card, paddingHorizontal: 12, paddingVertical: 8 },
  mealChipSelected: { backgroundColor: colors.green, borderColor: colors.green },
  mealChipText: { fontSize: 13, fontWeight: "700", color: colors.ink },
  mealChipTextSelected: { color: colors.white },
  analyzeBtn: { backgroundColor: colors.green, borderRadius: radius.md, paddingVertical: 14, alignItems: "center" },
  analyzeBtnText: { color: colors.white, fontSize: 16, fontWeight: "800" },
  loadingHintRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 },
  loadingHintText: { flex: 1, fontSize: 12, color: colors.muted },
  error: { color: colors.red, fontSize: 13, lineHeight: 19 },
  result: { gap: spacing.md },
  resultHead: { gap: 4 },
  modeRow: { flexDirection: "row", backgroundColor: colors.toggle, borderRadius: radius.pill, padding: 3, gap: 2 },
  modeBtn: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 8, borderRadius: radius.pill },
  modeBtnOn: { backgroundColor: colors.green },
  modeText: { fontSize: 13, fontWeight: "700", color: colors.muted },
  modeTextOn: { color: colors.white },
  resultName: { fontSize: 15, fontWeight: "800", color: colors.ink },
  resultConfidence: { fontSize: 12, color: colors.muted },
  resultNote: { fontSize: 13, lineHeight: 19, color: colors.ink },
  editTip: { fontSize: 12, color: colors.muted, lineHeight: 18 },
  ingredientCard: { backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: spacing.md, gap: 10 },
  ingredientHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  saveToggle: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8 },
  removeIngredient: { fontSize: 12, fontWeight: "700", color: colors.red, paddingHorizontal: 4, paddingVertical: 2 },
  checkbox: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  checkboxOn: { backgroundColor: colors.green, borderColor: colors.green },
  checkboxMark: { color: colors.white, fontSize: 13, fontWeight: "800" },
  saveToggleText: { flex: 1, fontSize: 12, color: colors.ink, lineHeight: 17 },
  fields: { gap: 8 },
  input: { backgroundColor: colors.field, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, color: colors.ink },
  fieldRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  fieldLabel: { fontSize: 12, color: colors.muted, width: 48 },
  inputSmall: { flex: 1, backgroundColor: colors.field, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 10, paddingVertical: 7, fontSize: 14, color: colors.ink },
  unit: { fontSize: 12, color: colors.muted, width: 32 },
  stickyFooter: { backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.sm },
  total: { backgroundColor: colors.field, borderRadius: radius.md, padding: 12, gap: 4 },
  totalLabel: { fontSize: 11, color: colors.muted },
  totalValue: { fontSize: 13, fontWeight: "700", color: colors.ink },
  saveBtn: { backgroundColor: colors.ink, borderRadius: radius.md, paddingVertical: 14, alignItems: "center" },
  saveBtnOff: { opacity: 0.45 },
  saveBtnText: { color: colors.white, fontSize: 15, fontWeight: "800" },
  saveHint: { fontSize: 12, color: colors.muted, lineHeight: 18 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "center", alignItems: "center", padding: spacing.xl },
  consentCard: { backgroundColor: colors.card, borderRadius: radius.panel, borderWidth: 1, borderColor: colors.line, padding: spacing.xl, maxWidth: 360, width: "100%", gap: spacing.md },
  consentTitle: { fontSize: font.body, fontWeight: "800", color: colors.ink },
  consentScroll: { maxHeight: 220 },
  consentBody: { fontSize: font.small, color: colors.muted, lineHeight: 19 },
  consentActions: { flexDirection: "row", gap: spacing.md, marginTop: spacing.sm },
  consentBtn: { flex: 1, borderRadius: radius.md, paddingVertical: 12, alignItems: "center" },
  consentLater: { backgroundColor: colors.field, borderWidth: 1, borderColor: colors.line },
  consentLaterText: { color: colors.ink, fontSize: 14, fontWeight: "700" },
  consentOk: { backgroundColor: colors.green },
  consentOkText: { color: colors.white, fontSize: 14, fontWeight: "800" },
  };
}
