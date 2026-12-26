import { useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { round, scaleMacro, type CopySource, type DayType, type Macro } from "@diet/domain";
import type { Colors } from "../theme/palettes";
import { font, radius, spacing } from "../theme/tokens";
import { useThemedStyles } from "../theme/useThemedStyles";
import { formatDate } from "./DayToolbar";

type Draft = { key: string; foodName: string; grams: string; per100: Macro; selected: boolean };

type Props = {
  visible: boolean;
  mealName: string;
  selectedDate: string;
  dayType: DayType;
  sources: CopySource[];
  onCancel: () => void;
  onConfirm: (drafts: Array<{ foodName: string; grams: number; per100: Macro }>) => void;
};

function toDrafts(source: CopySource | undefined): Draft[] {
  if (!source) return [];
  return source.entries.map((entry) => ({
    key: entry.id,
    foodName: entry.foodName,
    grams: String(entry.grams),
    per100: entry.per100,
    selected: true,
  }));
}

function parsedGrams(value: string): number {
  const grams = Number(value.trim().replace(",", "."));
  return Number.isFinite(grams) && grams > 0 ? grams : 0;
}

function sourceLabel(kind: CopySource["kind"], dayType: DayType): string {
  if (kind === "yesterday") return "昨天";
  return dayType === "training" ? "上次训练日" : "上次休息日";
}

export function CopyMealModal({ visible, mealName, selectedDate, dayType, sources, onCancel, onConfirm }: Props) {
  const styles = useThemedStyles(copyMealStyles);
  const [activeKind, setActiveKind] = useState<CopySource["kind"]>(sources[0]?.kind ?? "yesterday");
  const [drafts, setDrafts] = useState<Draft[]>(() => toDrafts(sources[0]));
  const active = sources.find((source) => source.kind === activeKind) ?? sources[0];
  const ready = drafts
    .filter((draft) => draft.selected)
    .map((draft) => ({ foodName: draft.foodName, grams: parsedGrams(draft.grams), per100: draft.per100 }))
    .filter((draft) => draft.grams > 0 && draft.foodName.trim());
  const count = ready.length;
  const keyboardBehavior = Platform.OS === "ios" ? "padding" : Platform.OS === "android" ? "height" : undefined;

  function selectSource(kind: CopySource["kind"]) {
    const next = sources.find((source) => source.kind === kind);
    if (!next) return;
    setActiveKind(kind);
    setDrafts(toDrafts(next));
  }

  function toggle(key: string) {
    setDrafts((current) => current.map((draft) => (draft.key === key ? { ...draft, selected: !draft.selected } : draft)));
  }

  function setGrams(key: string, grams: string) {
    setDrafts((current) => current.map((draft) => (draft.key === key ? { ...draft, grams } : draft)));
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={keyboardBehavior}>
        <View style={styles.card}>
          <Text style={styles.title}>复制到{mealName}</Text>
          <Text style={styles.banner}>将添加到 {formatDate(selectedDate)}</Text>

          {sources.length > 1 ? (
            <View style={styles.tabs}>
              {sources.map((source) => {
                const selected = source.kind === active?.kind;
                const label = sourceLabel(source.kind, dayType);
                return (
                  <Pressable
                    key={source.kind}
                    style={[styles.tab, selected && styles.tabOn]}
                    onPress={() => selectSource(source.kind)}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    accessibilityState={{ selected }}
                  >
                    <Text style={[styles.tabText, selected && styles.tabTextOn]}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <Text style={styles.caption}>
              {sourceLabel(active?.kind ?? "yesterday", dayType)} · {active ? formatDate(active.dateKey) : ""}
            </Text>
          )}

          {sources.length > 1 && active ? <Text style={styles.caption}>{formatDate(active.dateKey)}</Text> : null}

          <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
            {drafts.map((draft) => {
              const grams = parsedGrams(draft.grams);
              const invalidChecked = draft.selected && grams <= 0;
              const macro = scaleMacro(draft.per100, grams || 0);
              return (
                <View style={styles.row} key={draft.key}>
                  <Pressable
                    style={[styles.check, draft.selected && styles.checkOn]}
                    onPress={() => toggle(draft.key)}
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
                      onChangeText={(value) => setGrams(draft.key, value)}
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
            <Pressable style={[styles.btn, styles.cancel]} onPress={onCancel} accessibilityRole="button">
              <Text style={styles.cancelText}>取消</Text>
            </Pressable>
            <Pressable
              style={[styles.btn, styles.confirm, count === 0 && styles.confirmOff]}
              onPress={() => count > 0 && onConfirm(ready)}
              disabled={count === 0}
              accessibilityRole="button"
              accessibilityLabel={`复制${count}项到${mealName}`}
            >
              <Text style={styles.confirmText}>复制 {count} 项</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function copyMealStyles(colors: Colors) {
  return {
    backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "center", alignItems: "center", padding: spacing.xl },
    card: { backgroundColor: colors.card, borderRadius: radius.panel, borderWidth: 1, borderColor: colors.line, padding: spacing.xl, maxWidth: 400, width: "100%", gap: spacing.md },
    title: { fontSize: font.body, fontWeight: "800", color: colors.ink },
    banner: { fontSize: font.small, color: colors.muted, lineHeight: 19 },
    tabs: { flexDirection: "row", gap: 8 },
    tab: { flex: 1, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.field, paddingVertical: 8, alignItems: "center" },
    tabOn: { backgroundColor: colors.successBg, borderColor: colors.green },
    tabText: { fontSize: 13, fontWeight: "700", color: colors.muted },
    tabTextOn: { color: colors.green },
    caption: { fontSize: font.eyebrow, color: colors.muted },
    list: { maxHeight: 280 },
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
    actions: { flexDirection: "row", gap: spacing.md, marginTop: spacing.sm },
    btn: { flex: 1, borderRadius: radius.md, paddingVertical: 12, alignItems: "center" },
    cancel: { backgroundColor: colors.field, borderWidth: 1, borderColor: colors.line },
    cancelText: { color: colors.ink, fontSize: 14, fontWeight: "700" },
    confirm: { backgroundColor: colors.green },
    confirmOff: { opacity: 0.45 },
    confirmText: { color: colors.white, fontSize: 14, fontWeight: "800" },
  };
}
