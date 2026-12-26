import { useMemo, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { round, scaleMacro, type DayType, type Macro, type SavedMealTemplate } from "@diet/domain";
import type { Colors } from "../theme/palettes";
import { font, radius, spacing } from "../theme/tokens";
import { useColors, useThemedStyles } from "../theme/useThemedStyles";
import { formatDate } from "./DayToolbar";
import { ConfirmModal } from "./ConfirmModal";

type Draft = { key: string; foodName: string; grams: string; per100: Macro; selected: boolean };
type ViewMode = "list" | "apply" | "edit";

type Props = {
  visible: boolean;
  mealName: string;
  selectedDate: string;
  dayType: DayType;
  mealEntries: Array<{ foodName: string; grams: number; per100: Macro }>;
  templates: SavedMealTemplate[];
  onCancel: () => void;
  onSave: (name: string, dayType: DayType) => void;
  onApply: (drafts: Array<{ foodName: string; grams: number; per100: Macro }>) => void;
  onUpdate: (id: string, name: string, dayType: DayType) => void;
  onRemove: (id: string) => void;
};

function toDrafts(items: SavedMealTemplate["items"]): Draft[] {
  return items.map((item, index) => ({
    key: `${index}-${item.foodName}`,
    foodName: item.foodName,
    grams: String(item.grams),
    per100: item.per100,
    selected: true,
  }));
}

function parsedGrams(value: string): number {
  const grams = Number(value.trim().replace(",", "."));
  return Number.isFinite(grams) && grams > 0 ? grams : 0;
}

function mealBaseName(mealName: string): string {
  return mealName.split(/[·\s]/)[0]?.trim() || mealName;
}

function DayTypeToggle({ value, onChange }: { value: DayType; onChange: (next: DayType) => void }) {
  const styles = useThemedStyles(mealTemplateStyles);
  return (
    <View style={styles.tabs}>
      {(["training", "rest"] as const).map((type) => {
        const selected = value === type;
        const label = type === "training" ? "训练日" : "休息日";
        return (
          <Pressable
            key={type}
            style={[styles.tab, selected && styles.tabOn]}
            onPress={() => onChange(type)}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected }}
          >
            <Text style={[styles.tabText, selected && styles.tabTextOn]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function MealTemplateModal({
  visible,
  mealName,
  selectedDate,
  dayType,
  mealEntries,
  templates,
  onCancel,
  onSave,
  onApply,
  onUpdate,
  onRemove,
}: Props) {
  const colors = useColors();
  const styles = useThemedStyles(mealTemplateStyles);
  const [view, setView] = useState<ViewMode>("list");
  const [saveName, setSaveName] = useState(mealName);
  const [saveDayType, setSaveDayType] = useState<DayType>(dayType);
  const [saveExpanded, setSaveExpanded] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editDayType, setEditDayType] = useState<DayType>(dayType);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [pendingDelete, setPendingDelete] = useState<SavedMealTemplate | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  const sortedTemplates = useMemo(() => {
    const baseMeal = mealBaseName(mealName);
    const score = (template: SavedMealTemplate): number => {
      const matchDay = template.dayType === dayType ? 2 : 0;
      const matchMeal = template.name.includes(mealName) || (baseMeal ? template.name.includes(baseMeal) : false) ? 1 : 0;
      return matchDay + matchMeal;
    };
    return [...templates].sort((a, b) => score(b) - score(a));
  }, [templates, dayType, mealName]);

  const canSave = saveName.trim().length > 0 && mealEntries.length > 0;
  const ready = drafts
    .filter((draft) => draft.selected)
    .map((draft) => ({ foodName: draft.foodName, grams: parsedGrams(draft.grams), per100: draft.per100 }))
    .filter((draft) => draft.grams > 0 && draft.foodName.trim());
  const count = ready.length;
  const canUpdate = !!editId && editName.trim().length > 0;
  const showSaveSection = mealEntries.length > 0 && (templates.length === 0 || saveExpanded);
  const keyboardBehavior = Platform.OS === "ios" ? "padding" : Platform.OS === "android" ? "height" : undefined;

  function directApply(template: SavedMealTemplate) {
    const items = template.items
      .filter((item) => item.grams > 0 && item.foodName.trim())
      .map((item) => ({ foodName: item.foodName, grams: item.grams, per100: item.per100 }));
    if (items.length > 0) onApply(items);
  }

  function openApply(template: SavedMealTemplate) {
    setDrafts(toDrafts(template.items));
    setView("apply");
  }

  function openEdit(template: SavedMealTemplate) {
    setEditId(template.id);
    setEditName(template.name);
    setEditDayType(template.dayType);
    setView("edit");
  }

  function backToList() {
    setView("list");
    setEditId(null);
    setDrafts([]);
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={keyboardBehavior}>
        <View style={styles.card}>
          {view === "list" ? (
            <>
              <Text style={styles.title}>{mealName}模板</Text>

              {sortedTemplates.length === 0 ? (
                <Text style={styles.empty}>还没有模板。记下这餐后可以存下来。</Text>
              ) : (
                <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
                  {sortedTemplates.map((template) => (
                    <View style={styles.templateRow} key={template.id}>
                      <View style={styles.rowBody}>
                        <Text style={styles.foodName}>{template.name}</Text>
                        <Text style={styles.macro} numberOfLines={1}>
                          {template.dayType === "training" ? "训练日" : "休息日"} · {template.items.length} 项 · {template.items.map((item) => item.foodName).join("、")}
                        </Text>
                      </View>
                      <View style={styles.rowActions}>
                        <Pressable
                          style={styles.quickBtn}
                          onPress={() => directApply(template)}
                          accessibilityRole="button"
                          accessibilityLabel={`直接添加${template.name}`}
                        >
                          <Text style={styles.quickBtnText}>直接加</Text>
                        </Pressable>
                        <Pressable onPress={() => openApply(template)} accessibilityRole="button" accessibilityLabel={`加入${template.name}`}>
                          <Text style={styles.link}>加入</Text>
                        </Pressable>
                        <Pressable onPress={() => openEdit(template)} accessibilityRole="button" accessibilityLabel={`编辑${template.name}`}>
                          <Text style={styles.link}>编辑</Text>
                        </Pressable>
                        <Pressable onPress={() => setPendingDelete(template)} accessibilityRole="button" accessibilityLabel={`删除${template.name}`}>
                          <Text style={styles.dangerLink}>删除</Text>
                        </Pressable>
                      </View>
                    </View>
                  ))}
                </ScrollView>
              )}

              {mealEntries.length > 0 && templates.length > 0 ? (
                <Pressable
                  style={styles.saveToggleBtn}
                  onPress={() => setSaveExpanded((open) => !open)}
                  accessibilityRole="button"
                  accessibilityLabel={saveExpanded ? "收起保存当前这餐" : "保存当前这餐为模板"}
                >
                  <Text style={styles.saveToggleText}>
                    {saveExpanded ? "▾ 收起保存表单" : "＋ 保存当前这餐为模板"}
                  </Text>
                </Pressable>
              ) : null}

              {showSaveSection ? (
                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>保存这餐</Text>
                  <TextInput
                    style={styles.input}
                    value={saveName}
                    onChangeText={(value) => {
                      setSaveName(value);
                      if (justSaved) setJustSaved(false);
                    }}
                    placeholder="模板名称"
                    placeholderTextColor={colors.muted}
                    selectTextOnFocus
                    accessibilityLabel="模板名称"
                  />
                  <DayTypeToggle
                    value={saveDayType}
                    onChange={(next) => {
                      setSaveDayType(next);
                      if (justSaved) setJustSaved(false);
                    }}
                  />
                  <Text style={styles.caption}>将保存 {mealEntries.length} 项</Text>
                  <Pressable
                    style={[styles.btn, styles.confirm, (!canSave || justSaved) && styles.confirmOff]}
                    onPress={() => {
                      if (!canSave || justSaved) return;
                      onSave(saveName.trim(), saveDayType);
                      setJustSaved(true);
                    }}
                    disabled={!canSave || justSaved}
                    accessibilityRole="button"
                    accessibilityLabel={`保存${mealName}模板`}
                  >
                    <Text style={styles.confirmText}>{justSaved ? "已保存模板" : "保存模板"}</Text>
                  </Pressable>
                </View>
              ) : null}

              <Pressable style={[styles.btn, styles.cancel]} onPress={onCancel} accessibilityRole="button">
                <Text style={styles.cancelText}>取消</Text>
              </Pressable>
            </>
          ) : null}

          {view === "apply" ? (
            <>
              <Text style={styles.title}>加入到{mealName}</Text>
              <Text style={styles.banner}>将添加到 {formatDate(selectedDate)}</Text>
              <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
                {drafts.map((draft) => {
                  const grams = parsedGrams(draft.grams);
                  const invalidChecked = draft.selected && grams <= 0;
                  const macro = scaleMacro(draft.per100, grams || 0);
                  return (
                    <View style={styles.row} key={draft.key}>
                      <Pressable
                        style={[styles.check, draft.selected && styles.checkOn]}
                        onPress={() =>
                          setDrafts((current) =>
                            current.map((item) => (item.key === draft.key ? { ...item, selected: !item.selected } : item)),
                          )
                        }
                        accessibilityRole="checkbox"
                        accessibilityLabel={`选择${draft.foodName}`}
                        accessibilityState={{ checked: draft.selected }}
                      >
                        {draft.selected ? <Text style={styles.checkMark}>✓</Text> : null}
                      </Pressable>
                      <View style={styles.rowBody}>
                        <Text style={styles.foodName}>{draft.foodName}</Text>
                        <Text style={styles.macro}>
                          {round(macro.kcal)} kcal · C{round(macro.carbs)} P{round(macro.protein)} F{round(macro.fat)}
                        </Text>
                        {invalidChecked ? <Text style={styles.invalidHint}>克数需大于 0，当前将跳过</Text> : null}
                      </View>
                      <View style={styles.gramsWrap}>
                        <TextInput
                          style={[styles.grams, invalidChecked && styles.gramsInvalid]}
                          value={draft.grams}
                          onChangeText={(value) =>
                            setDrafts((current) =>
                              current.map((item) => (item.key === draft.key ? { ...item, grams: value } : item)),
                            )
                          }
                          keyboardType="decimal-pad"
                          selectTextOnFocus
                          accessibilityLabel={`${draft.foodName}克数`}
                        />
                        <Text style={styles.gramsUnit}>克</Text>
                      </View>
                    </View>
                  );
                })}
              </ScrollView>
              <View style={styles.actions}>
                <Pressable style={[styles.btn, styles.actionBtn, styles.cancel]} onPress={backToList} accessibilityRole="button">
                  <Text style={styles.cancelText}>取消</Text>
                </Pressable>
                <Pressable
                  style={[styles.btn, styles.actionBtn, styles.confirm, count === 0 && styles.confirmOff]}
                  onPress={() => count > 0 && onApply(ready)}
                  disabled={count === 0}
                  accessibilityRole="button"
                  accessibilityLabel={`加入${count}项到${mealName}`}
                >
                  <Text style={styles.confirmText}>加入 {count} 项</Text>
                </Pressable>
              </View>
            </>
          ) : null}

          {view === "edit" ? (
            <>
              <Text style={styles.title}>编辑模板</Text>
              <TextInput
                style={styles.input}
                value={editName}
                onChangeText={setEditName}
                selectTextOnFocus
                accessibilityLabel="模板名称"
              />
              <DayTypeToggle value={editDayType} onChange={setEditDayType} />
              <View style={styles.actions}>
                <Pressable style={[styles.btn, styles.actionBtn, styles.cancel]} onPress={backToList} accessibilityRole="button">
                  <Text style={styles.cancelText}>取消</Text>
                </Pressable>
                <Pressable
                  style={[styles.btn, styles.actionBtn, styles.confirm, !canUpdate && styles.confirmOff]}
                  onPress={() => {
                    if (!canUpdate || !editId) return;
                    onUpdate(editId, editName.trim(), editDayType);
                    backToList();
                  }}
                  disabled={!canUpdate}
                  accessibilityRole="button"
                  accessibilityLabel="保存模板"
                >
                  <Text style={styles.confirmText}>保存模板</Text>
                </Pressable>
              </View>
            </>
          ) : null}
        </View>
      </KeyboardAvoidingView>

      {pendingDelete ? (
        <ConfirmModal
          visible
          title="删除模板？"
          body="只删模板，已记录的餐食不会被删。"
          confirmLabel="删除"
          danger
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => {
            onRemove(pendingDelete.id);
            setPendingDelete(null);
          }}
        />
      ) : null}
    </Modal>
  );
}

function mealTemplateStyles(colors: Colors) {
  return {
    backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "center", alignItems: "center", padding: spacing.xl },
    card: { backgroundColor: colors.card, borderRadius: radius.panel, borderWidth: 1, borderColor: colors.line, padding: spacing.xl, maxWidth: 400, width: "100%", gap: spacing.md },
    title: { fontSize: font.body, fontWeight: "800", color: colors.ink },
    banner: { fontSize: font.small, color: colors.muted, lineHeight: 19 },
    section: { gap: spacing.sm, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.sm },
    sectionTitle: { fontSize: 13, fontWeight: "700", color: colors.ink },
    saveToggleBtn: { alignSelf: "flex-start", paddingVertical: 4 },
    saveToggleText: { fontSize: 13, fontWeight: "700", color: colors.green },
    input: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, color: colors.ink, backgroundColor: colors.field },
    tabs: { flexDirection: "row", gap: 8 },
    tab: { flex: 1, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.field, paddingVertical: 8, alignItems: "center" },
    tabOn: { backgroundColor: colors.successBg, borderColor: colors.green },
    tabText: { fontSize: 13, fontWeight: "700", color: colors.muted },
    tabTextOn: { color: colors.green },
    caption: { fontSize: font.eyebrow, color: colors.muted },
    empty: { fontSize: font.small, color: colors.muted, lineHeight: 19 },
    list: { maxHeight: 280 },
    templateRow: { gap: 6, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.line },
    rowActions: { flexDirection: "row", alignItems: "center", gap: spacing.md, flexWrap: "wrap" },
    quickBtn: { backgroundColor: colors.green, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 5 },
    quickBtnText: { color: colors.white, fontSize: 12, fontWeight: "800" },
    row: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: 8 },
    check: { width: 22, height: 22, borderRadius: 4, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.field, alignItems: "center", justifyContent: "center" },
    checkOn: { backgroundColor: colors.green, borderColor: colors.green },
    checkMark: { color: colors.white, fontSize: 13, fontWeight: "800" },
    rowBody: { flex: 1, gap: 2 },
    foodName: { fontSize: 14, fontWeight: "600", color: colors.ink },
    macro: { fontSize: 11, color: colors.muted, fontVariant: ["tabular-nums"] },
    invalidHint: { fontSize: 11, color: colors.red, fontWeight: "600" },
    gramsWrap: { flexDirection: "row", alignItems: "center", gap: 4 },
    grams: { width: 56, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 8, paddingVertical: 6, fontSize: 14, color: colors.ink, backgroundColor: colors.field, textAlign: "right" },
    gramsInvalid: { borderColor: colors.red, backgroundColor: colors.dangerBg },
    gramsUnit: { fontSize: 12, color: colors.muted },
    link: { fontSize: 13, fontWeight: "700", color: colors.green },
    dangerLink: { fontSize: 13, fontWeight: "700", color: colors.red },
    actions: { flexDirection: "row", gap: spacing.md, marginTop: spacing.sm },
    btn: { borderRadius: radius.md, paddingVertical: 12, alignItems: "center" },
    actionBtn: { flex: 1 },
    cancel: { backgroundColor: colors.field, borderWidth: 1, borderColor: colors.line },
    cancelText: { color: colors.ink, fontSize: 14, fontWeight: "700" },
    confirm: { backgroundColor: colors.green },
    confirmOff: { opacity: 0.45 },
    confirmText: { color: colors.white, fontSize: 14, fontWeight: "800" },
  };
}
