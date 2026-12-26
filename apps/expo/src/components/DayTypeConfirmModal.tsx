import { Modal, Pressable, Text, View } from "react-native";
import type { DayType } from "@diet/domain";
import { font, radius, spacing } from "../theme/tokens";
import { useThemedStyles } from "../theme/useThemedStyles";

type Props = {
  visible: boolean;
  suggestion: DayType | null;
  isToday?: boolean;
  onConfirm: (type: DayType) => void;
  onLater: () => void;
};

function suggestionBody(suggestion: DayType | null, isToday: boolean): string {
  if (!isToday) return "先确认这一天的训练情境";
  if (suggestion === "training") return "按本周计划，今天是力训日";
  if (suggestion === "rest") return "按本周计划，今天是休息日";
  return "先确认今天的训练情境";
}

export function DayTypeConfirmModal({ visible, suggestion, isToday = true, onConfirm, onLater }: Props) {
  const styles = useThemedStyles((colors) => ({
    backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "center" as const, alignItems: "center" as const, padding: spacing.xl },
    card: { backgroundColor: colors.card, borderRadius: radius.panel, borderWidth: 1, borderColor: colors.line, padding: spacing.xl, maxWidth: 360, width: "100%", gap: spacing.md },
    title: { fontSize: font.body, fontWeight: "800" as const, color: colors.ink },
    body: { fontSize: font.small, color: colors.muted, lineHeight: 19 },
    actions: { flexDirection: "row" as const, gap: spacing.md, marginTop: spacing.sm },
    btn: { flex: 1, borderRadius: radius.md, paddingVertical: 12, alignItems: "center" as const },
    confirm: { backgroundColor: colors.green },
    confirmText: { color: colors.white, fontSize: 14, fontWeight: "800" as const },
    later: { color: colors.muted, fontSize: 14, fontWeight: "700" as const, textAlign: "center" as const, paddingVertical: 4 },
  }));
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onLater}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>{isToday ? "今天训练还是休息？" : "这一天训练还是休息？"}</Text>
          <Text style={styles.body}>{suggestionBody(suggestion, isToday)}</Text>
          <View style={styles.actions}>
            <Pressable
              style={[styles.btn, styles.confirm]}
              onPress={() => onConfirm("training")}
              accessibilityRole="button"
              accessibilityLabel="确认今天为力训日"
            >
              <Text style={styles.confirmText}>力训日</Text>
            </Pressable>
            <Pressable
              style={[styles.btn, styles.confirm]}
              onPress={() => onConfirm("rest")}
              accessibilityRole="button"
              accessibilityLabel="确认今天为休息日"
            >
              <Text style={styles.confirmText}>休息日</Text>
            </Pressable>
          </View>
          <Pressable onPress={onLater} accessibilityRole="button" accessibilityLabel="稍后再说">
            <Text style={styles.later}>稍后再说</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
