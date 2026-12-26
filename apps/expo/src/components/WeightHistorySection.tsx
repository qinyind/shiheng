import { useState } from "react";
import { Modal, Pressable, Text, TextInput, View } from "react-native";
import Svg, { Circle, Polyline } from "react-native-svg";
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
import { useColors, useThemedStyles } from "../theme/useThemedStyles";

type Props = {
  logs: WeightLog[];
  today: string;
  initialKg: number;
  onSave: (dateKey: string, kg: number) => void;
  onRemove: (dateKey: string) => void;
};

const CHART_HEIGHT = 92;
const CHART_PAD_X = 10;
const CHART_PAD_Y = 12;

export function WeightHistorySection({ logs, today, initialKg, onSave, onRemove }: Props) {
  const colors = useColors();
  const styles = useThemedStyles(weightHistoryStyles);
  const copy = formatWeightCopy();
  const [formOpen, setFormOpen] = useState(false);
  const [formDate, setFormDate] = useState(today);
  const [formKg, setFormKg] = useState(String(initialKg));
  const [editing, setEditing] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [chartWidth, setChartWidth] = useState(280);
  const error = validateProfileNumber("weight", formKg);
  const trend = weightTrendLabel(movingAverageKg(logs, today));
  const rows = [...logs].sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  const chartLogs = [...logs].sort((a, b) => a.dateKey.localeCompare(b.dateKey)).slice(-14);

  function openNew() {
    if (formOpen && !editing) {
      setFormOpen(false);
      return;
    }
    setEditing(null);
    setFormDate(today);
    const existing = logs.find((item) => item.dateKey === today);
    setFormKg(String(existing ? existing.kg : initialKg));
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
    const existing = logs.find((item) => item.dateKey === next);
    if (existing) setFormKg(String(existing.kg));
  }

  function save() {
    if (error) return;
    onSave(formDate, Number(formKg.trim()));
    setFormOpen(false);
    setEditing(null);
  }

  const chartData = (() => {
    if (chartLogs.length < 2) return null;
    const values = chartLogs.map((item) => item.kg);
    const maValues = chartLogs.map((item) => movingAverageKg(logs, item.dateKey));
    const allValues = [...values, ...maValues.filter((v): v is number => v !== null)];
    const minKg = Math.min(...allValues);
    const maxKg = Math.max(...allValues);
    const innerW = Math.max(40, chartWidth - CHART_PAD_X * 2);
    const innerH = CHART_HEIGHT - CHART_PAD_Y * 2;
    const span = maxKg - minKg;
    const xFor = (index: number) =>
      chartLogs.length <= 1 ? CHART_PAD_X + innerW / 2 : CHART_PAD_X + (index / (chartLogs.length - 1)) * innerW;
    const yFor = (kg: number) =>
      span === 0 ? CHART_PAD_Y + innerH / 2 : CHART_PAD_Y + ((maxKg - kg) / span) * innerH;
    const points = chartLogs.map((item, index) => ({
      dateKey: item.dateKey,
      x: round(xFor(index), 1),
      y: round(yFor(item.kg), 1),
    }));
    const linePoints = points.map((pt) => `${pt.x},${pt.y}`).join(" ");
    const maPoints = maValues
      .map((avg, index) => (avg === null ? null : `${round(xFor(index), 1)},${round(yFor(avg), 1)}`))
      .filter((pt): pt is string => pt !== null);
    return {
      minKg: Math.min(...values),
      maxKg: Math.max(...values),
      points,
      linePoints,
      maPoints: maPoints.length >= 2 ? maPoints.join(" ") : null,
    };
  })();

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
              selectTextOnFocus
              value={formKg}
              onChangeText={setFormKg}
              accessibilityLabel={copy.kgA11y}
            />
            <Text style={styles.unit}>kg</Text>
          </View>
          {error ? <Text style={styles.fieldError}>{error}</Text> : null}
          <View style={styles.formActions}>
            <Pressable
              style={styles.cancelBtn}
              onPress={() => {
                setFormOpen(false);
                setEditing(null);
              }}
              accessibilityRole="button"
              accessibilityLabel="收起称重表单"
            >
              <Text style={styles.cancelBtnText}>{copy.cancel}</Text>
            </Pressable>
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
        </View>
      ) : null}

      {chartData ? (
        <View style={styles.chartCard} pointerEvents="none" accessibilityLabel="体重趋势图">
          <View style={styles.chartMeta}>
            <Text style={styles.chartLabel}>最低 {round(chartData.minKg, 1)} kg</Text>
            <Text style={styles.chartLabel}>最高 {round(chartData.maxKg, 1)} kg</Text>
          </View>
          <View
            style={styles.chartCanvas}
            onLayout={(event) => {
              const next = Math.floor(event.nativeEvent.layout.width);
              if (next > 0 && next !== chartWidth) setChartWidth(next);
            }}
          >
            <Svg width={chartWidth} height={CHART_HEIGHT} viewBox={`0 0 ${chartWidth} ${CHART_HEIGHT}`}>
              <Polyline
                points={chartData.linePoints}
                fill="none"
                stroke={colors.green}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {chartData.maPoints ? (
                <Polyline
                  points={chartData.maPoints}
                  fill="none"
                  stroke={colors.carb}
                  strokeWidth={2}
                  strokeDasharray="4 3"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ) : null}
              {chartData.points.map((pt) => (
                <Circle
                  key={pt.dateKey}
                  cx={pt.x}
                  cy={pt.y}
                  r={3.5}
                  fill={colors.card}
                  stroke={colors.green}
                  strokeWidth={2}
                />
              ))}
            </Svg>
          </View>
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
    chartCard: {
      backgroundColor: colors.card,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.line,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      gap: 4,
    },
    chartMeta: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
    chartLabel: { fontSize: 11, fontWeight: "700", color: colors.muted, fontVariant: ["tabular-nums"] },
    chartCanvas: { width: "100%", height: CHART_HEIGHT, alignItems: "center" },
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
    formActions: { flexDirection: "row", gap: spacing.sm },
    cancelBtn: { flex: 1, backgroundColor: colors.field, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, paddingVertical: 12, alignItems: "center" },
    cancelBtnText: { color: colors.ink, fontSize: 14, fontWeight: "700" },
    save: { flex: 2, backgroundColor: colors.green, borderRadius: radius.md, paddingVertical: 12, alignItems: "center" },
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
