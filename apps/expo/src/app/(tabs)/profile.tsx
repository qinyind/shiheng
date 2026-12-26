import { useCallback, useEffect, useRef, useState } from "react";
import { useFocusEffect, usePathname, useRouter, type Href } from "expo-router";
import { setStatusBarStyle } from "expo-status-bar";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Switch, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  PLAN_OPTIONS,
  TRAINING_DAYS_OPTIONS,
  formatLogFeedbackCopy,
  formatPlanChangeCopy,
  formatReminderCopy,
  formatUserFeedbackCopy,
  hapticEnableLabel,
  planChanged,
  previewPlanChange,
  round,
  validateProfileNumber,
  type Goal,
  type Level,
  type Profile,
  type ProfileNumberKey,
  type Sex,
  type Timing,
} from "@diet/domain";
import { ConfirmModal } from "../../components/ConfirmModal";
import { PlanVersionsSection } from "../../components/PlanVersionsSection";
import { SelectField, type SelectOption } from "../../components/SelectField";
import { ThemePicker } from "../../components/ThemePicker";
import { calcFor, effectiveDayType, planLabel, useMealStore } from "../../store/mealStore";
import type { Colors } from "../../theme/palettes";
import { font, radius, spacing } from "../../theme/tokens";
import { useColors, useThemedStyles } from "../../theme/useThemedStyles";

// F0-03 草稿表单：编辑暂存在本地 draft（数值为字符串），点「保存」才整体写入 store。
// 避免每次敲键把 Number("")=0 这类中间态直接写盘/同步。

type ProfileDraft = {
  sex: Sex;
  age: string;
  height: string;
  weight: string;
  cardioDaily: string;
  goal: Goal;
  timing: Timing;
  level: Level;
  trainingDays: number | null;
};

// 离开守卫关注的 tab 路径与当前 profile 页路径（(tabs) 组在 URL 中透明）。
const TAB_PATHS = ["/", "/history", "/foods", "/profile"];
const PROFILE_PATH = "/profile";

const NUMBER_FIELDS: Array<{ key: ProfileNumberKey; label: string; unit: string }> = [
  { key: "age", label: "年龄", unit: "岁" },
  { key: "height", label: "身高", unit: "cm" },
  { key: "weight", label: "体重", unit: "kg" },
  { key: "cardioDaily", label: "日均有氧消耗", unit: "kcal" },
];

function profileToDraft(profile: Profile, trainingDays: number | null): ProfileDraft {
  return {
    sex: profile.sex,
    age: String(profile.age),
    height: String(profile.height),
    weight: String(profile.weight),
    cardioDaily: String(profile.cardioDaily),
    goal: profile.goal,
    timing: profile.goal === "gain" && profile.timing === "none" ? "beforeDinner" : profile.timing,
    level: profile.level,
    trainingDays: profile.goal === "gain" && trainingDays === 0 ? 4 : trainingDays,
  };
}

function draftNumberEquals(raw: string, committed: number): boolean {
  const trimmed = raw.trim().replace(",", ".");
  if (trimmed === "" || !/^\d*\.?\d*$/.test(trimmed)) return false;
  return Number(trimmed) === committed;
}

// 草稿与已提交 profile / 每周训练天数是否一致（数值按 Number 语义比较：String(180) 与 180 相等）。
function draftEqualsProfile(draft: ProfileDraft, profile: Profile, trainingDays: number | null): boolean {
  return (
    draft.sex === profile.sex &&
    draft.goal === profile.goal &&
    draft.timing === profile.timing &&
    draft.level === profile.level &&
    draft.trainingDays === trainingDays &&
    draftNumberEquals(draft.age, profile.age) &&
    draftNumberEquals(draft.height, profile.height) &&
    draftNumberEquals(draft.weight, profile.weight) &&
    draftNumberEquals(draft.cardioDaily, profile.cardioDaily)
  );
}

export default function ProfileScreen() {
  const colors = useColors();
  const styles = useThemedStyles(profileStyles);
  const router = useRouter();
  const pathname = usePathname();
  const profile = useMealStore((state) => state.profile);
  const trainingDaysPerWeek = useMealStore((state) => state.trainingDaysPerWeek);
  const syncState = useMealStore((state) => state.syncState);
  const serverURL = useMealStore((state) => state.serverURL);
  const setProfile = useMealStore((state) => state.setProfile);
  const setTrainingDaysPerWeek = useMealStore((state) => state.setTrainingDaysPerWeek);
  const planVersions = useMealStore((state) => state.planVersions);
  const hapticEnabled = useMealStore((state) => state.hapticEnabled);
  const setHapticEnabled = useMealStore((state) => state.setHapticEnabled);
  const store = useMealStore();
  const hapticCopy = formatLogFeedbackCopy();
  const feedbackCopy = formatUserFeedbackCopy();
  const insets = useSafeAreaInsets();

  const [draft, setDraft] = useState<ProfileDraft>(() => profileToDraft(profile, trainingDaysPerWeek));
  // 守卫弹窗待跳转目标：非 null 时显示「未保存的修改」确认 Modal。
  const [pendingLeave, setPendingLeave] = useState<string | null>(null);
  const [pendingPlan, setPendingPlan] = useState<Profile | null>(null);
  // 记录上一次渲染的 pathname，用于「从 profile 离开」的边沿检测。
  const prevPathRef = useRef(pathname);

  const dirty = !draftEqualsProfile(draft, profile, trainingDaysPerWeek);
  const errors = NUMBER_FIELDS.reduce(
    (acc, { key }) => ({ ...acc, [key]: validateProfileNumber(key, draft[key]) }),
    {} as Record<ProfileNumberKey, string | null>,
  );
  const numericValid = NUMBER_FIELDS.every(({ key }) => errors[key] === null);
  const canSave = dirty && numericValid;

  // 干净草稿跟随外部 profile 变更：hydrate 完成后落位、syncNow 拉新资料、以及「保存后草稿回正」。
  // 脏草稿期间外部变更不覆盖用户输入。
  useEffect(() => {
    if (!dirty) setDraft(profileToDraft(profile, trainingDaysPerWeek));
  }, [profile, trainingDaysPerWeek, dirty]);

  useFocusEffect(
    useCallback(() => {
      setStatusBarStyle("dark");
    }, []),
  );

  // 离开守卫：expo-router v6 的 tab 栏在 Web 上不发射 tabPress（实测），
  // usePreventRemove 对 tabs 切换也不触发。改用 usePathname 检测离开：
  // 脏草稿切到其它 tab 时立即跳回 profile 并弹确认 Modal（bounce-back）；
  // 打开模态页（server-setup/add-food 等，草稿保留在挂载的屏内）不拦截。
  // RNW 的 Alert.alert 是空实现（Web 上什么都不弹），确认必须用自定义 Modal。
  useEffect(() => {
    if (prevPathRef.current === PROFILE_PATH && pathname !== PROFILE_PATH && TAB_PATHS.includes(pathname) && dirty) {
      setPendingLeave(pathname);
      router.replace(PROFILE_PATH);
    }
    prevPathRef.current = pathname;
  }, [pathname, dirty, router]);

  function updateNumber(key: ProfileNumberKey, value: string) {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }

  function draftToProfile(): Profile {
    return {
      sex: draft.sex,
      age: Number(draft.age.trim().replace(",", ".")),
      height: Number(draft.height.trim().replace(",", ".")),
      weight: Number(draft.weight.trim().replace(",", ".")),
      cardioDaily: Number(draft.cardioDaily.trim().replace(",", ".")),
      goal: draft.goal,
      timing: draft.timing,
      level: draft.level,
    };
  }

  function commitSave(next: Profile) {
    if (draft.trainingDays !== trainingDaysPerWeek) {
      setTrainingDaysPerWeek(draft.trainingDays);
    }
    setProfile(next);
    setPendingPlan(null);
  }

  function handleSave() {
    if (!canSave) return;
    const next = draftToProfile();
    if (planChanged(profile, next)) {
      setPendingPlan(next);
      return;
    }
    commitSave(next);
  }

  function handleResetDraft() {
    setPendingPlan(null);
    setDraft(profileToDraft(profile, trainingDaysPerWeek));
  }

  function handleDiscardLeave() {
    setPendingPlan(null);
    setDraft(profileToDraft(profile, trainingDaysPerWeek));
    // pendingLeave 只来自 TAB_PATHS，均为合法 Href。
    if (pendingLeave) router.replace(pendingLeave as Href);
    setPendingLeave(null);
  }

  const calc = calcFor(store);
  const bmi = profile.weight / (profile.height / 100) ** 2;
  const dayType = effectiveDayType(store);
  const label = planLabel(store);
  const planPreviewCopy = pendingPlan ? formatPlanChangeCopy(previewPlanChange(profile, pendingPlan)) : null;

  const planOptions: SelectOption[] = PLAN_OPTIONS.map((option) => ({
    label: option.label,
    value: `${option.goal}:${option.timing}`,
  }));
  const sexOptions: SelectOption[] = [
    { label: "男", value: "male" },
    { label: "女", value: "female" },
  ];
  const levelOptions: SelectOption[] = [
    { label: "新手", value: "beginner" },
    { label: "有基础", value: "intermediate" },
    { label: "老手", value: "advanced" },
  ];

  return (
    <>
      <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView
        style={styles.screen}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + 49 + spacing.lg }]}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.titleRow}>
        <Text style={styles.title}>{label}</Text>
        {dirty && (
          <View style={styles.pill} accessibilityLabel="未保存">
            <Text style={styles.pillText}>未保存</Text>
          </View>
        )}
      </View>

      <View style={styles.quick}>
        <View style={styles.quickCell}>
          <Text style={styles.quickValue}>{profile.weight}</Text>
          <Text style={styles.quickLabel}>kg</Text>
        </View>
        <View style={styles.quickCell}>
          <Text style={styles.quickValue}>{round(bmi, 1)}</Text>
          <Text style={styles.quickLabel}>BMI</Text>
        </View>
        <View style={styles.quickCell}>
          <Text style={styles.quickValue}>{round(calc.bmr)}</Text>
          <Text style={styles.quickLabel}>基础代谢 kcal</Text>
        </View>
        <View style={styles.quickCell}>
          <Text style={styles.quickValue}>{round(dayType === "training" ? calc.trainMaintenance : calc.restMaintenance)}</Text>
          <Text style={styles.quickLabel}>今日平衡 kcal</Text>
        </View>
      </View>

      <View style={styles.form}>
        <Text style={styles.label}>训练方案</Text>
        <SelectField
          value={`${draft.goal}:${draft.timing}`}
          options={planOptions}
          onChange={(value) => {
            const [goal, timing] = value.split(":") as [Goal, Timing];
            setDraft((prev) => ({
              ...prev,
              goal,
              timing,
              trainingDays: goal === "gain" && prev.trainingDays === 0 ? 4 : prev.trainingDays,
            }));
          }}
        />

        <Text style={styles.label}>每周训练几天</Text>
        <View style={styles.chipRow}>
          {TRAINING_DAYS_OPTIONS.filter((freq) => draft.goal !== "gain" || freq > 0).map((freq) => {
            const label = freq === 0 ? "0 天" : `${freq} 天`;
            const selected = draft.trainingDays === freq;
            return (
              <Pressable
                key={freq}
                style={[styles.chip, selected && styles.chipOn]}
                onPress={() =>
                  setDraft((prev) => ({
                    ...prev,
                    trainingDays: freq,
                    timing: freq === 0 ? "none" : prev.timing === "none" ? "beforeDinner" : prev.timing,
                  }))
                }
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ selected }}
              >
                <Text style={[styles.chipText, selected && styles.chipTextOn]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={styles.label}>性别</Text>
        <SelectField value={draft.sex} options={sexOptions} onChange={(value) => setDraft((prev) => ({ ...prev, sex: value as Sex }))} />

        <Text style={styles.label}>力训水平</Text>
        <SelectField
          value={draft.level}
          options={levelOptions}
          enabled={draft.timing !== "none"}
          onChange={(value) => setDraft((prev) => ({ ...prev, level: value as Level }))}
        />

        {NUMBER_FIELDS.map(({ key, label, unit }) => {
          const error = errors[key];
          return (
            <View key={key}>
              <Text style={styles.label}>{label}</Text>
              <View style={[styles.numberBox, error && styles.numberBoxError]}>
                <TextInput
                  style={styles.numberInput}
                  keyboardType="decimal-pad"
                  selectTextOnFocus
                  value={draft[key]}
                  onChangeText={(value) => updateNumber(key, value)}
                  accessibilityLabel={label}
                />
                <Text style={styles.unit}>{unit}</Text>
              </View>
              {error && <Text style={styles.fieldError}>{error}</Text>}
            </View>
          );
        })}
      </View>

      {!dirty ? (
        <Pressable
          style={[styles.saveBtn, !canSave && styles.saveBtnDisabled]}
          onPress={handleSave}
          disabled={!canSave}
          accessibilityRole="button"
          accessibilityLabel="保存修改"
          accessibilityState={{ disabled: !canSave }}
        >
          <Text style={styles.saveBtnText}>保存</Text>
        </Pressable>
      ) : null}

      <PlanVersionsSection versions={planVersions} />

      <Text style={styles.formulaNote}>
        采用 Mifflin–St Jeor 与方案配额系数；结果用于饮食规划，
        {"\n"}
        不代替医疗建议。
      </Text>

      <View style={styles.serverCard}>
        <View style={styles.serverText}>
          <Text style={styles.serverTitle}>服务器同步</Text>
          <Text style={styles.serverBody}>
            {serverURL ? serverURL : "未配对，数据仅保存在当前设备"}
            {"\n"}
            {syncState === "synced"
              ? "已与服务器同步"
              : syncState === "syncing"
                ? "正在同步…"
                : syncState === "dirty"
                  ? "有更改待同步"
                  : syncState === "error"
                    ? "同步失败"
                    : "仅保存在本机"}
          </Text>
        </View>
        <Pressable style={styles.serverBtn} onPress={() => router.push("/server-setup")}>
          <Text style={styles.serverBtnText}>{serverURL ? "管理" : "配对"}</Text>
        </Pressable>
      </View>

      <Pressable style={styles.serverCard} onPress={() => router.push("/reminders" as Href)} accessibilityRole="button" accessibilityLabel={formatReminderCopy().profileTitle}>
        <View style={styles.serverText}>
          <Text style={styles.serverTitle}>{formatReminderCopy().profileTitle}</Text>
          <Text style={styles.serverBody}>{formatReminderCopy().profileBody}</Text>
        </View>
        <Text style={styles.cardLinkText}>{formatReminderCopy().profileEnter}</Text>
      </Pressable>

      <ThemePicker />

      <View style={styles.serverCard}>
        <View style={styles.serverText}>
          <Text style={styles.serverTitle}>{hapticCopy.profileTitle}</Text>
          <Text style={styles.serverBody}>
            {hapticCopy.profileBody}
            {Platform.OS === "web" ? `\n${hapticCopy.webBanner}` : ""}
          </Text>
        </View>
        <Switch
          value={hapticEnabled}
          onValueChange={setHapticEnabled}
          trackColor={{ true: colors.green, false: colors.line }}
          thumbColor={colors.white}
          accessibilityRole="switch"
          accessibilityLabel={hapticEnableLabel(hapticEnabled)}
          accessibilityState={{ checked: hapticEnabled }}
        />
      </View>

      <Pressable style={styles.serverCard} onPress={() => router.push("/data-rights")} accessibilityRole="button" accessibilityLabel="数据与隐私">
        <View style={styles.serverText}>
          <Text style={styles.serverTitle}>数据与隐私</Text>
          <Text style={styles.serverBody}>导出、导入、查看设备、删除数据</Text>
        </View>
        <Text style={styles.cardLinkText}>进入</Text>
      </Pressable>

      <Pressable style={styles.serverCard} onPress={() => router.push("/feedback" as Href)} accessibilityRole="button" accessibilityLabel={feedbackCopy.profileTitle}>
        <View style={styles.serverText}>
          <Text style={styles.serverTitle}>{feedbackCopy.profileTitle}</Text>
          <Text style={styles.serverBody}>{feedbackCopy.profileBody}</Text>
        </View>
        <Text style={styles.cardLinkText}>{feedbackCopy.profileEnter}</Text>
      </Pressable>
      </ScrollView>
      {dirty && pendingLeave === null ? (
        <View style={styles.stickyBar}>
          <Text style={styles.stickyText}>未保存更改</Text>
          <View style={styles.stickyActions}>
            <Pressable
              style={styles.resetBtn}
              onPress={handleResetDraft}
              accessibilityRole="button"
              accessibilityLabel="重置草稿"
            >
              <Text style={styles.resetBtnText}>放弃修改</Text>
            </Pressable>
            <Pressable
              style={[styles.stickySaveBtn, !canSave && styles.saveBtnDisabled]}
              onPress={handleSave}
              disabled={!canSave}
              accessibilityRole="button"
              accessibilityLabel="保存修改"
              accessibilityState={{ disabled: !canSave }}
            >
              <Text style={styles.saveBtnText}>保存</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
      </KeyboardAvoidingView>

      {planPreviewCopy && pendingPlan && (
        <ConfirmModal
          visible={pendingLeave === null}
          title={planPreviewCopy.title}
          body={planPreviewCopy.body}
          confirmLabel={planPreviewCopy.confirm}
          onCancel={() => setPendingPlan(null)}
          onConfirm={() => commitSave(pendingPlan)}
        />
      )}

      <Modal visible={pendingLeave !== null} transparent animationType="fade" onRequestClose={() => setPendingLeave(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>未保存的修改</Text>
            <Text style={styles.modalBody}>当前修改尚未保存，离开将丢失。</Text>
            <View style={styles.modalActions}>
              <Pressable style={[styles.modalBtn, styles.modalCancel]} onPress={() => setPendingLeave(null)} accessibilityRole="button">
                <Text style={styles.modalCancelText}>取消</Text>
              </Pressable>
              <Pressable style={[styles.modalBtn, styles.modalDiscard]} onPress={handleDiscardLeave} accessibilityRole="button">
                <Text style={styles.modalDiscardText}>放弃修改</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

function profileStyles(colors: Colors) {
  return {
  screen: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.lg, gap: spacing.md },
  titleRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  title: { flex: 1, fontSize: font.h2, fontWeight: "800", color: colors.ink, letterSpacing: -0.3 },
  pill: {
    backgroundColor: colors.dangerBg,
    borderWidth: 1,
    borderColor: colors.red,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  pillText: { fontSize: 11, fontWeight: "800", color: colors.red },
  quick: { flexDirection: "row", gap: 8 },
  quickCell: { flex: 1, backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, paddingVertical: 12, alignItems: "center" },
  quickValue: { fontSize: 16, fontWeight: "800", color: colors.ink, letterSpacing: -0.3 },
  quickLabel: { fontSize: 10, color: colors.muted, marginTop: 3 },
  form: { backgroundColor: colors.card, borderRadius: radius.panel, borderWidth: 1, borderColor: colors.line, padding: spacing.lg, gap: 10 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: {
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.field,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  chipOn: { backgroundColor: colors.green, borderColor: colors.green },
  chipText: { fontSize: 13, fontWeight: "700", color: colors.ink },
  chipTextOn: { color: colors.white },
  label: { fontSize: font.eyebrow, fontWeight: "800", letterSpacing: 1, color: colors.muted, textTransform: "uppercase", marginTop: 4 },
  numberBox: { flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, backgroundColor: colors.field, paddingHorizontal: 12, height: 46 },
  numberBoxError: { borderColor: colors.red, backgroundColor: colors.dangerBg },
  numberInput: { flex: 1, fontSize: 15, fontWeight: "700", color: colors.ink },
  unit: { fontSize: 12, color: colors.muted },
  fieldError: { fontSize: 11, color: colors.red, marginTop: 4 },
  saveBtn: { backgroundColor: colors.green, borderRadius: radius.md, paddingVertical: 14, alignItems: "center" },
  saveBtnDisabled: { opacity: 0.4 },
  saveBtnText: { color: colors.white, fontSize: 15, fontWeight: "800" },
  stickyBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  stickyText: { fontSize: 13, fontWeight: "800", color: colors.red },
  stickyActions: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  resetBtn: {
    backgroundColor: colors.field,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  resetBtnText: { fontSize: 13, fontWeight: "700", color: colors.ink },
  stickySaveBtn: {
    backgroundColor: colors.green,
    borderRadius: radius.md,
    paddingHorizontal: 18,
    paddingVertical: 10,
    alignItems: "center",
  },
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
  formulaNote: { fontSize: 11, color: colors.muted, lineHeight: 17 },
  serverCard: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: spacing.lg },
  serverText: { flex: 1, gap: 4 },
  serverTitle: { fontSize: 15, fontWeight: "800", color: colors.ink },
  serverBody: { fontSize: 12, color: colors.muted, lineHeight: 18 },
  serverBtn: { backgroundColor: colors.green, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 10 },
  serverBtnText: { color: colors.white, fontSize: 13, fontWeight: "800" },
  cardLinkText: { color: colors.green, fontSize: 13, fontWeight: "800" },
  };
}
