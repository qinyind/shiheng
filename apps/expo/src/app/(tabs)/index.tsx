import { useCallback, useMemo, useState } from "react";
import { useFocusEffect, useRouter, type Href } from "expo-router";
import * as ServerAPI from "../../api/serverClient";
import { ServerAPIError } from "../../api/serverClient";
import { setStatusBarStyle } from "expo-status-bar";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { aiQuotaRemainingA11y, aiQuotaRemainingLabel, examplePlanLabel, formatAiQuotaCopy, logFeedbackLabel, round, shouldAskWeighIn, suggestedDayType, targetForMeal, todayString, type Goal, type Profile } from "@diet/domain";
import { CopyMealModal } from "../../components/CopyMealModal";
import { DayTypeConfirmModal } from "../../components/DayTypeConfirmModal";
import { EditEntryModal } from "../../components/EditEntryModal";
import { MealTemplateModal } from "../../components/MealTemplateModal";
import { DayToolbar, formatDate } from "../../components/DayToolbar";
import { DaySummaryCard } from "../../components/DaySummaryCard";
import { MealCard } from "../../components/MealCard";
import { PlanGuidance } from "../../components/PlanGuidance";
import { SummaryCard } from "../../components/SummaryCard";
import { LogFeedbackBar } from "../../components/LogFeedbackBar";
import { WeighInCard } from "../../components/WeighInCard";
import { UndoBar } from "../../components/UndoBar";
import { UnmatchedEntries } from "../../components/UnmatchedEntries";
import {
  activePlanLabel,
  availableFoods,
  copySourcesFor,
  dailyTarget,
  daySummaryFor,
  effectiveDayType,
  effectiveSituation,
  mealsFor,
  sumSaved,
  templatesFor,
  useMealStore,
  type PersistState,
  type SyncState,
} from "../../store/mealStore";
import type { Colors } from "../../theme/palettes";
import { font, radius, spacing } from "../../theme/tokens";
import { useThemedStyles, useThemeInfo } from "../../theme/useThemedStyles";

// 状态区推导：本地保存（saving/saved/error）与远端同步（dirty/syncing/synced/error）两维度合一。
// 保存失败优先级最高（数据落盘失败是最高信任风险）；dirty 需 serverURL 才显示「待同步」。
type AiAvail =
  | { kind: "unpaired" }
  | { kind: "loading" }
  | { kind: "ready"; remaining: number; dailyLimit: number }
  | { kind: "exhausted" }
  | { kind: "unconfigured" }
  | { kind: "unknown" };

function aiCta(avail: AiAvail): { label: string; accessibilityLabel: string; href: "/server-setup" | "/ai-analyze" } {
  const quotaCopy = formatAiQuotaCopy();
  switch (avail.kind) {
    case "unpaired":
      return { label: "去配对后使用 AI", accessibilityLabel: "去配对后使用 AI", href: "/server-setup" };
    case "unconfigured":
      return { label: quotaCopy.unconfigured, accessibilityLabel: quotaCopy.unconfigured, href: "/ai-analyze" };
    case "exhausted":
      return { label: quotaCopy.exhausted, accessibilityLabel: quotaCopy.exhaustedA11y, href: "/ai-analyze" };
    case "ready":
      return {
        label: `AI 识餐 ✦ · ${aiQuotaRemainingLabel(avail.remaining, avail.dailyLimit)}`,
        accessibilityLabel: aiQuotaRemainingA11y(avail.remaining, avail.dailyLimit),
        href: "/ai-analyze",
      };
    default:
      return { label: "AI 识餐 ✦", accessibilityLabel: "AI 识餐", href: "/ai-analyze" };
  }
}

function syncStatus(
  state: { persistState: PersistState; syncState: SyncState; serverURL: string },
  styles: { syncDotRed: object; syncDotMuted: object; syncDotGreen: object; syncDotAmber: object },
) {
  if (state.persistState === "error") return { title: "保存失败，点按重试", color: styles.syncDotRed };
  if (state.persistState === "saving") return { title: "正在保存…", color: styles.syncDotMuted };
  switch (state.syncState) {
    case "synced":
      return { title: "云端已同步", color: styles.syncDotGreen };
    case "syncing":
      return { title: "正在同步…", color: styles.syncDotMuted };
    case "error":
      return { title: "同步失败", color: styles.syncDotRed };
    case "dirty":
      return state.serverURL
        ? { title: "有更改待同步", color: styles.syncDotAmber }
        : { title: "已保存在当前设备", color: styles.syncDotMuted };
    default:
      return { title: "已保存在当前设备", color: styles.syncDotMuted };
  }
}

export default function TodayScreen() {
  const theme = useThemeInfo();
  const styles = useThemedStyles((colors) => todayStyles(colors, theme.lightHeader));
  const router = useRouter();
  const store = useMealStore();
  const insets = useSafeAreaInsets();
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [copyMealID, setCopyMealID] = useState<string | null>(null);
  const [templateMealID, setTemplateMealID] = useState<string | null>(null);
  const [editEntryID, setEditEntryID] = useState<string | null>(null);
  const [aiAvail, setAiAvail] = useState<AiAvail>(() =>
    store.serverURL ? { kind: "loading" } : { kind: "unpaired" },
  );
  const [todayFocused, setTodayFocused] = useState(false);
  const [manualAskOpen, setManualAskOpen] = useState(false);

  useFocusEffect(
    useCallback(() => {
      setTodayFocused(true);
      setStatusBarStyle(theme.lightHeader ? "dark" : "light");
      return () => setTodayFocused(false);
    }, [theme.lightHeader]),
  );

  useFocusEffect(
    useCallback(() => {
      let active = true;
      if (!store.serverURL) {
        setAiAvail({ kind: "unpaired" });
        return;
      }
      setAiAvail((prev) => (prev.kind === "unpaired" ? { kind: "loading" } : prev));
      ServerAPI.aiStatus(store.serverURL)
        .then((status) => {
          if (!active) return;
          if (!status.configured) setAiAvail({ kind: "unconfigured" });
          else if (status.remaining <= 0) setAiAvail({ kind: "exhausted" });
          else setAiAvail({ kind: "ready", remaining: status.remaining, dailyLimit: status.dailyLimit });
        })
        .catch((error) => {
          if (!active) return;
          if (
            error instanceof ServerAPIError &&
            (error.code === "notPaired" || error.message === "设备令牌无效或已撤销")
          ) {
            setAiAvail({ kind: "unpaired" });
          } else {
            setAiAvail({ kind: "unknown" });
          }
        });
      return () => {
        active = false;
      };
    }, [store.serverURL]),
  );

  const dayType = effectiveDayType(store);
  const situation = effectiveSituation(store);
  const pending = situation === "pending";
  const target = dailyTarget(store);
  const meals = mealsFor(store);
  // F0-07：方案切换后不属于当前任何餐次的条目（旧 pre/post）——仍计入总量、显式列出可删。
  const mealIDSet = new Set(meals.map((meal) => meal.id));
  const unmatched = store.entries.filter((entry) => entry.dateKey === store.selectedDate && !mealIDSet.has(entry.mealID));
  const editEntry = store.entries.find((entry) => entry.id === editEntryID);
  const mealIDs = meals.map((meal) => meal.id);
  const mealIDKey = mealIDs.join(",");
  const copySourcesByMeal = useMemo(() => {
    const map: Record<string, ReturnType<typeof copySourcesFor>> = {};
    for (const id of mealIDKey ? mealIDKey.split(",") : []) {
      map[id] = copySourcesFor(store, id);
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- copySourcesFor 仅读取选中日期、条目、快照、日型、时段与设置字段
  }, [
    mealIDKey,
    store.selectedDate,
    store.entries,
    store.dayTargets,
    store.dayTypes,
    store.profile.timing,
    store.setupCompleted,
    store.trainingDaysPerWeek,
  ]);

  const snap = store.dayTargets[store.selectedDate];
  const effectiveGoal: Goal =
    (snap as { goal?: "cut" | "gain" } | undefined)?.goal ??
    (snap ? (snap.planLabel.includes("增肌") ? "gain" : "cut") : store.profile.goal);
  const effectiveProfile: Profile = snap
    ? { ...store.profile, goal: effectiveGoal, weight: snap.weight, timing: snap.timing ?? store.profile.timing }
    : store.profile;

  // F0-05：今日标题用冻结天的方案 label（activePlanLabel），未冻结天回退当前方案。
  const label = store.setupCompleted ? activePlanLabel(store) : examplePlanLabel(activePlanLabel(store));
  const bmi = effectiveProfile.weight / (effectiveProfile.height / 100) ** 2;
  const consumed = sumSaved(store.entries.filter((entry) => entry.dateKey === store.selectedDate));
  const status = syncStatus(store, styles as { syncDotRed: object; syncDotMuted: object; syncDotGreen: object; syncDotAmber: object });
  // F0-06：真实今天与历史态（UI 每次渲染自算，即便 AppState 事件漏触发也能如实呈现历史/今天）。
  const today = todayString();
  const isToday = store.selectedDate === today;
  const suggestion = suggestedDayType(store.selectedDate, {
    dayTargets: store.dayTargets,
    dayTypes: store.dayTypes,
    timing: store.profile.timing,
    setupCompleted: store.setupCompleted,
    trainingDaysPerWeek: store.trainingDaysPerWeek,
  });
  const showAsk =
    (manualAskOpen && pending) ||
    (todayFocused &&
      isToday &&
      pending &&
      store.setupCompleted &&
      store.profile.timing !== "none" &&
      store.dismissedDayTypeAskDate !== today);
  const showWeighAsk =
    !showAsk &&
    shouldAskWeighIn({
      setupCompleted: store.setupCompleted,
      selectedDate: store.selectedDate,
      today,
      logs: store.weightLogs,
      dismissedDate: store.dismissedWeighAskDate,
    });
  const clearCount = store.entries.filter((entry) => entry.dateKey === store.selectedDate).length;
  const summary = daySummaryFor(store);

  const openAddFood = useCallback(
    (mealID: string) => {
      router.push({ pathname: "/add-food", params: { mealID } });
    },
    [router],
  );

  const quickRecommend = useCallback(
    (mealID: string, foodId: string, grams: number) => {
      router.push({
        pathname: "/add-food",
        params: { mealID, prefillFoodId: foodId, prefillGrams: String(grams) },
      });
    },
    [router],
  );

  return (
    <>
      <ScrollView style={styles.screen} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 49 + spacing.lg }]} keyboardShouldPersistTaps="handled">
        <View style={[styles.hero, { paddingTop: insets.top + spacing.sm }]}>
          <View style={styles.topbar}>
            <View style={styles.brand}>
              <View style={styles.brandMark} />
              <Text style={styles.brandText}>食衡</Text>
            </View>
            <Pressable
              onPress={() => (store.persistState === "error" ? store.retryPersist() : router.push("/server-setup"))}
              accessibilityLabel={store.persistState === "error" ? "重试保存" : "服务器配对"}
            >
              <View style={styles.syncRow}>
                <View style={[styles.syncDot, status.color]} />
                <Text style={styles.syncText}>{status.title}</Text>
              </View>
            </Pressable>
          </View>
          <View style={styles.quick}>
            <View style={styles.quickCell}>
              <Text style={styles.quickValue}>{round(Math.abs(target.kcal - consumed.kcal))}</Text>
              <Text style={styles.quickLabel}>{target.kcal >= consumed.kcal ? "还可吃 kcal" : "已超 kcal"}</Text>
            </View>
            <View style={styles.quickCell}>
              <Text style={styles.quickValue}>{round(target.kcal)}</Text>
              <Text style={styles.quickLabel}>{store.setupCompleted ? "今日目标 kcal" : "今日目标 kcal · 示例"}</Text>
            </View>
            <View style={styles.quickCell}>
              <Text style={styles.quickValue}>{round(target.protein)}</Text>
              <Text style={styles.quickLabel}>
                {consumed.protein > 0
                  ? target.protein > consumed.protein
                    ? `还差 ${round(target.protein - consumed.protein)}g 蛋白`
                    : "蛋白已达标"
                  : store.setupCompleted
                    ? "蛋白质 g"
                    : "蛋白质 g · 示例"}
              </Text>
            </View>
          </View>
        </View>

        {store.persistState === "error" && store.persistMessage ? (
          <View style={[styles.banner, styles.errorBanner]} accessibilityRole="alert">
            <Text style={styles.errorBannerText}>{store.persistMessage}</Text>
          </View>
        ) : null}

        {/* F0-06：历史日期明确提示，添加会记录到这一天 */}
        {!isToday && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>
              {store.selectedDate < today
                ? `正在查看 ${formatDate(store.selectedDate).split(" ")[0]} 的历史 · 添加会记录到这一天`
                : `正在查看 ${formatDate(store.selectedDate).split(" ")[0]}（未来日期）· 添加会记录到这一天`}
            </Text>
          </View>
        )}

        {pending && (
          <Pressable
            style={styles.banner}
            onPress={() => setManualAskOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={isToday ? "待确认今天是力训还是休息" : "待确认这一天是力训还是休息"}
          >
            <Text style={styles.bannerText}>{isToday ? "待确认今天是力训还是休息" : "待确认这一天是力训还是休息"}</Text>
          </Pressable>
        )}

        {!store.setupCompleted && (
          <Pressable
            style={styles.banner}
            onPress={() => router.push("/setup" as Href)}
            accessibilityRole="button"
            accessibilityLabel="示例方案 · 点此用真实资料计算目标"
          >
            <Text style={styles.bannerText}>示例方案 · 点此用真实资料计算目标</Text>
          </Pressable>
        )}

        {showWeighAsk ? (
          <WeighInCard
            initialKg={store.profile.weight}
            onSave={(kg) => store.upsertWeightLog({ dateKey: today, kg })}
            onLater={store.dismissWeighAsk}
          />
        ) : null}

        <DayToolbar
          date={store.selectedDate}
          today={today}
          dayType={dayType}
          pending={pending}
          timingNone={store.profile.timing === "none"}
          canClear={clearCount > 0}
          onDateChange={store.setDate}
          onDayTypeChange={store.setDayType}
          onClear={() => setConfirmClearOpen(true)}
        />

        <SummaryCard
          dayType={dayType}
          goal={effectiveGoal}
          consumed={consumed}
          target={target}
          example={!store.setupCompleted}
          pending={pending}
          footer={
            <Pressable
              style={styles.aiBtn}
              onPress={() => router.push(aiCta(aiAvail).href)}
              accessibilityRole="button"
              accessibilityLabel={aiCta(aiAvail).accessibilityLabel}
            >
              <Text style={styles.aiBtnText}>{aiCta(aiAvail).label}</Text>
            </Pressable>
          }
        />

        {meals.map((meal) => {
          const entries = store.entries.filter((entry) => entry.dateKey === store.selectedDate && entry.mealID === meal.id);
          const canCopy = (copySourcesByMeal[meal.id]?.length ?? 0) > 0;
          const canTemplates = entries.length > 0 || store.templates.length > 0;
          return (
            <MealCard
              key={meal.id}
              meal={meal}
              target={targetForMeal(target, meal)}
              entries={entries}
              goal={effectiveGoal}
              dayType={dayType}
              onAddFood={openAddFood}
              onRemove={store.removeEntry}
              onEdit={setEditEntryID}
              onCopy={canCopy ? setCopyMealID : undefined}
              onTemplates={canTemplates ? setTemplateMealID : undefined}
              onQuickRecommend={quickRecommend}
            />
          );
        })}

        {/* F0-07：方案切换后不可见条目（旧 pre/post）——不静默迁移，显式列出可逐条删除 */}
        {unmatched.length > 0 && <UnmatchedEntries entries={unmatched} onRemove={store.removeEntry} onEdit={setEditEntryID} />}

        {summary ? <DaySummaryCard summary={summary} /> : null}

        <PlanGuidance profile={effectiveProfile} dayType={dayType} bmi={bmi} planLabel={label} pending={pending} />

        <Text style={styles.footerNote}>配额会根据当前目标、训练安排和身体数据计算。智能秤体脂与软件计算均仅作趋势参考。</Text>
      </ScrollView>

      {/* F0-06：单条删除撤销条（8s 窗口），绝对定位于 tab 栏之上 */}
      {store.lastRemoved && (
        <View style={[styles.undoHost, { bottom: insets.bottom + 56 }]} pointerEvents="box-none">
          <UndoBar label={`已删除 ${store.lastRemoved.entry.foodName}`} onUndo={store.undoRemoval} />
        </View>
      )}

      {/* F2-05：记餐完成感。失败芯片 / 撤销条优先，不挡加餐与清空。 */}
      {store.lastFeedback && store.persistState !== "error" && !store.lastRemoved ? (
        <View style={[styles.undoHost, { bottom: insets.bottom + 56 }]} pointerEvents="none">
          <LogFeedbackBar label={logFeedbackLabel(store.lastFeedback.kind)} />
        </View>
      ) : null}

      {templateMealID ? (
        <MealTemplateModal
          key={templateMealID}
          visible
          mealName={meals.find((meal) => meal.id === templateMealID)?.name ?? templateMealID}
          selectedDate={store.selectedDate}
          dayType={dayType}
          mealEntries={store.entries
            .filter((entry) => entry.dateKey === store.selectedDate && entry.mealID === templateMealID)
            .map((entry) => ({ foodName: entry.foodName, grams: entry.grams, per100: entry.per100 }))}
          templates={templatesFor(store)}
          onCancel={() => setTemplateMealID(null)}
          onSave={(name, type) => store.saveMealTemplate(templateMealID, name, type)}
          onApply={(drafts) => {
            store.copyMealEntries(templateMealID, drafts, "template");
            setTemplateMealID(null);
          }}
          onUpdate={store.updateMealTemplate}
          onRemove={store.removeMealTemplate}
        />
      ) : null}

      {editEntry ? (
        <EditEntryModal
          key={editEntry.id}
          visible
          entry={editEntry}
          selectedDate={store.selectedDate}
          meals={meals}
          foods={availableFoods(store)}
          onCancel={() => setEditEntryID(null)}
          onSave={(patch) => {
            store.updateEntry(editEntry.id, patch);
            setEditEntryID(null);
          }}
        />
      ) : null}

      {copyMealID ? (
        <CopyMealModal
          key={copyMealID}
          visible
          mealName={meals.find((meal) => meal.id === copyMealID)?.name ?? copyMealID}
          selectedDate={store.selectedDate}
          dayType={dayType}
          sources={copySourcesByMeal[copyMealID] ?? copySourcesFor(store, copyMealID)}
          onCancel={() => setCopyMealID(null)}
          onConfirm={(drafts) => {
            store.copyMealEntries(copyMealID, drafts, "copy");
            setCopyMealID(null);
          }}
        />
      ) : null}

      <DayTypeConfirmModal
        visible={showAsk}
        suggestion={suggestion}
        isToday={isToday}
        onConfirm={(type) => {
          setManualAskOpen(false);
          store.setDayType(type);
        }}
        onLater={() => {
          setManualAskOpen(false);
          if (isToday) store.dismissDayTypeAsk();
        }}
      />

      {/* F0-06：清空全天二次确认（清空不可撤销，只靠确认保护） */}
      <Modal visible={confirmClearOpen} transparent animationType="fade" onRequestClose={() => setConfirmClearOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>清空这一天？</Text>
            {clearCount === 0 ? (
              <Text style={styles.modalBody}>这一天没有记录。</Text>
            ) : (
              <Text style={styles.modalBody}>将删除这一天的 {clearCount} 条记录，此操作不可撤销。</Text>
            )}
            <View style={styles.modalActions}>
              <Pressable style={[styles.modalBtn, styles.modalCancel]} onPress={() => setConfirmClearOpen(false)} accessibilityRole="button">
                <Text style={styles.modalCancelText}>取消</Text>
              </Pressable>
              <Pressable
                style={[styles.modalBtn, styles.modalDiscard]}
                disabled={clearCount === 0}
                onPress={() => {
                  store.clearDay();
                  setConfirmClearOpen(false);
                }}
                accessibilityRole="button"
              >
                <Text style={styles.modalDiscardText}>清空</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

function todayStyles(colors: Colors, lightHeader: boolean) {
  return {
  screen: { flex: 1, backgroundColor: colors.paper },
  content: { gap: spacing.md },
  hero: {
    backgroundColor: lightHeader ? colors.card : colors.green,
    borderBottomWidth: lightHeader ? 1 : 0,
    borderBottomColor: colors.line,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
    gap: spacing.sm,
  },
  topbar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  brand: { flexDirection: "row", alignItems: "center", gap: 10 },
  brandMark: { width: 28, height: 28, borderRadius: 8, backgroundColor: colors.lime },
  brandText: { color: colors.heroText, fontSize: 18, fontWeight: "800", letterSpacing: -0.3 },
  syncRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  syncDot: { width: 7, height: 7, borderRadius: radius.pill },
  syncDotGreen: { backgroundColor: colors.lime },
  syncDotRed: { backgroundColor: colors.red },
  syncDotAmber: { backgroundColor: colors.orange },
  syncDotMuted: { backgroundColor: lightHeader ? colors.muted : "rgba(255,255,255,.5)" },
  syncText: { fontSize: 12, color: colors.heroTextSoft },
  quick: { flexDirection: "row", gap: spacing.sm },
  quickCell: { flex: 1, backgroundColor: lightHeader ? colors.quick : "rgba(255,255,255,.1)", borderRadius: radius.md, paddingVertical: 6, paddingHorizontal: 4, alignItems: "center" },
  quickValue: { color: colors.heroText, fontSize: 16, fontWeight: "800", letterSpacing: -0.3, fontVariant: ["tabular-nums"] },
  quickLabel: { color: colors.heroTextSoft, fontSize: 11, marginTop: 1, textAlign: "center" },
  aiBtn: { backgroundColor: colors.green, borderRadius: radius.md, alignItems: "center", justifyContent: "center", paddingVertical: 12 },
  aiBtnText: { fontSize: 13, fontWeight: "800", color: colors.white },
  footerNote: { fontSize: 11, color: colors.muted, lineHeight: 17, paddingHorizontal: spacing.lg },
  // F0-06：历史日期横幅
  banner: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    marginHorizontal: spacing.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  bannerText: { fontSize: 12, color: colors.muted, lineHeight: 17 },
  errorBanner: {
    backgroundColor: colors.dangerBg,
    borderColor: colors.red,
  },
  errorBannerText: { fontSize: 12, color: colors.red, lineHeight: 17, fontWeight: "600" },
  // F0-06：撤销条宿主（UndoBar 自身不含定位）
  undoHost: { position: "absolute", left: spacing.lg, right: spacing.lg, alignItems: "center" },
  // F0-06：清空确认 Modal（结构照抄 profile.tsx 先例）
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
  };
}
