import { useState } from "react";
import { Modal, Pressable, Text, TextInput, View } from "react-native";
import {
  formatWeightCopy,
  movingAverageKg,
  round,
  shiftDate,
  validateProfileNumber,
  weightTrendLabel,
  type WeightLog,
} from "@diet/domain";
import { formatDate } from "./DayToolbar";
import type { Colors } from "../theme/palettes";
import { font, radius, spacing } from "../theme/tokens";
import { useThemedStyles } from "../theme/useThemedStyles";

type Props = {
  logs: WeightLog[];
  today: string;
  initialKg: number;
  onSave: (dateKey: string, kg: number) => void;
  onRemove: (dateKey: string) => void;
};

export function WeightHistorySection({ logs, today, initialKg, onSave, onRemove }: Props) {
  const styles = useThemedStyles(weightHistoryStyles);
  const copy = formatWeightCopy();
  const [formOpen, setFormOpen] = useState(false);
  const [formDate, setFormDate] = useState(today);
  const [formKg, setFormKg] = useState(String(initialKg));
  const [editing, setEditing] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const error = validateProfileNumber("weight", formKg);
  const trend = weightTrendLabel(movingAverageKg(logs, today));
  const rows = [...logs].sort((a, b) => b.dateKey.localeCompare(a.dateKey));

  function openNew() {
    setEditing(null);
    setFormDate(today);
    setFormKg(String(initialKg));
    setFormOpen(true);
  }

  function openEdit(item: WeightLog) {
    setEditing(item.dateKey);
    setFormDate(item.dateKey);
    setFormKg(String(item.kg));
    setFormOpen(true);
  }

  function shiftFormDate(days: number) {
    const next = shiftDate(formDate, days);
    if (next > today) return;
    setFormDate(next);
  }

  function save() {
    if (error) return;
    onSave(formDate, Number(formKg.trim()));
    setFormOpen(false);
    setEditing(null);
  }

  return (
    <View style={styles.section}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.title}>{copy.sectionTitle}</Text>
          <Text style={styles.trend}>{trend}</Text>
        </View>
        <Pressable onPress={openNew} accessibilityRole="button" accessibilityLabel={copy.logEntry}>
          <Text style={styles.logEntry}>{copy.logEntry}</Text>
        </Pressable>
      </View>

      {formOpen ? (
        <View style={styles.form}>
          {editing ? (
            <Text style={styles.dateLabel}>{formatDate(formDate).split(" ")[0]}</Text>
          ) : (
            <View style={styles.dateRow}>
              <Pressable onPress={() => shiftFormDate(-1)} accessibilityRole="button" accessibilityLabel="前一天">
                <Text style={styles.step}>‹</Text>
              </Pressable>
              <Text style={styles.dateLabel}>{formatDate(formDate).split(" ")[0]}</Text>
              <Pressable onPress={() => shiftFormDate(1)} accessibilityRole="button" accessibilityLabel="后一天">
                <Text style={styles.step}>›</Text>
              </Pressable>
            </View>
          )}
          <View style={[styles.numberBox, error && styles.numberBoxError]}>
            <TextInput
              style={styles.numberInput}
              keyboardType="decimal-pad"
              value={formKg}
              onChangeText={setFormKg}
              accessibilityLabel={copy.kgA11y}
            />
            <Text style={styles.unit}>kg</Text>
          </View>
          {error ? <Text style={styles.fieldError}>{error}</Text> : null}
          <Pressable
            style={[styles.save, error && styles.saveDisabled]}
            disabled={!!error}
            onPress={save}
            accessibilityRole="button"
            accessibilityLabel={copy.saveA11y}
          >
            <Text style={styles.saveText}>{copy.save}</Text>
          </Pressable>
        </View>
      ) : null}

      {rows.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyTitle}>{copy.emptyTitle}</Text>
          <Text style={styles.emptyBody}>{copy.emptyBody}</Text>
        </View>
      ) : (
        rows.map((item) => (
          <View style={styles.row} key={item.dateKey}>
            <Pressable style={styles.rowMain} onPress={() => openEdit(item)} accessibilityRole="button" accessibilityLabel={`${formatDate(item.dateKey).split(" ")[0]} ${round(item.kg, 1)} kg`}>
              <Text style={styles.rowDate}>{formatDate(item.dateKey).split(" ")[0]}</Text>
              <Text style={styles.rowKg}>{round(item.kg, 1)} kg</Text>
            </Pressable>
            <Pressable onPress={() => setPendingDelete(item.dateKey)} accessibilityRole="button" accessibilityLabel={`${copy.deleteConfirm} ${formatDate(item.dateKey).split(" ")[0]}`}>
              <Text style={styles.delete}>{copy.deleteConfirm}</Text>
            </Pressable>
          </View>
        ))
      )}

      <Modal visible={pendingDelete != null} transparent animationType="fade" onRequestClose={() => setPendingDelete(null)}>
        <View style={styles.backdrop}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>{copy.deleteTitle}</Text>
            <View style={styles.modalActions}>
              <Pressable style={[styles.modalBtn, styles.modalCancel]} onPress={() => setPendingDelete(null)} accessibilityRole="button" accessibilityLabel={copy.cancel}>
                <Text style={styles.modalCancelText}>{copy.cancel}</Text>
              </Pressable>
              <Pressable
                style={[styles.modalBtn, styles.modalDiscard]}
                onPress={() => {
                  if (pendingDelete) onRemove(pendingDelete);
                  setPendingDelete(null);
                }}
                accessibilityRole="button"
                accessibilityLabel={copy.deleteConfirm}
              >
                <Text style={styles.modalDiscardText}>{copy.deleteConfirm}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function weightHistoryStyles(colors: Colors) {
  return {
    section: { gap: spacing.sm, marginBottom: spacing.sm },
    header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    headerText: { gap: 2, flex: 1 },
    title: { fontSize: 16, fontWeight: "800", color: colors.ink },
    trend: { fontSize: 13, color: colors.muted },
    logEntry: { fontSize: 14, fontWeight: "800", color: colors.green },
    form: {
      backgroundColor: colors.card,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.line,
      padding: 14,
      gap: spacing.sm,
    },
    dateRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.md },
    dateLabel: { fontSize: 15, fontWeight: "800", color: colors.ink, textAlign: "center" },
    step: { fontSize: 22, color: colors.ink, paddingHorizontal: 8 },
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
    numberInput: { flex: 1, fontSize: 16, color: colors.ink, paddingVertical: 10 },
    unit: { fontSize: 13, color: colors.muted, fontWeight: "700" },
    fieldError: { fontSize: 12, color: colors.red },
    save: { backgroundColor: colors.green, borderRadius: radius.md, paddingVertical: 12, alignItems: "center" },
    saveDisabled: { opacity: 0.45 },
    saveText: { color: colors.white, fontSize: 14, fontWeight: "800" },
    empty: { paddingVertical: spacing.md, gap: 4 },
    emptyTitle: { fontSize: 14, fontWeight: "800", color: colors.ink },
    emptyBody: { fontSize: 13, color: colors.muted, lineHeight: 19 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.card,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.line,
      padding: 14,
      gap: 10,
    },
    rowMain: { flex: 1, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
    rowDate: { fontSize: 15, fontWeight: "800", color: colors.ink },
    rowKg: { fontSize: 15, fontWeight: "800", color: colors.ink, fontVariant: ["tabular-nums"] },
    delete: { fontSize: 13, fontWeight: "700", color: colors.red },
    backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "center", alignItems: "center", padding: spacing.xl },
    modal: { backgroundColor: colors.card, borderRadius: radius.panel, borderWidth: 1, borderColor: colors.line, padding: spacing.xl, maxWidth: 360, width: "100%", gap: spacing.md },
    modalTitle: { fontSize: font.body, fontWeight: "800", color: colors.ink },
    modalActions: { flexDirection: "row", gap: spacing.md, marginTop: spacing.sm },
    modalBtn: { flex: 1, borderRadius: radius.md, paddingVertical: 12, alignItems: "center" },
    modalCancel: { backgroundColor: colors.field, borderWidth: 1, borderColor: colors.line },
    modalCancelText: { color: colors.ink, fontSize: 14, fontWeight: "700" },
    modalDiscard: { backgroundColor: colors.red },
    modalDiscardText: { color: colors.white, fontSize: 14, fontWeight: "800" },
  };
}
