import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { font, radius, spacing } from "../theme/tokens";
import { useThemedStyles } from "../theme/useThemedStyles";

type Props = {
  visible: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

// 复用的确认对话框：长文案包在 ScrollView 中避免小屏溢出。
// 与 profile.tsx 内联 Modal 同构（RNW 下 Alert.alert 为空实现，必须用自定义 Modal）。
export function ConfirmModal({ visible, title, body, confirmLabel, danger, onCancel, onConfirm }: Props) {
  const styles = useThemedStyles((colors) => ({
    backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "center" as const, alignItems: "center" as const, padding: spacing.xl },
    card: { backgroundColor: colors.card, borderRadius: radius.panel, borderWidth: 1, borderColor: colors.line, padding: spacing.xl, maxWidth: 360, width: "100%", gap: spacing.md },
    title: { fontSize: font.body, fontWeight: "800" as const, color: colors.ink },
    bodyScroll: { maxHeight: 240 },
    body: { fontSize: font.small, color: colors.muted, lineHeight: 19 },
    actions: { flexDirection: "row" as const, gap: spacing.md, marginTop: spacing.sm },
    btn: { flex: 1, borderRadius: radius.md, paddingVertical: 12, alignItems: "center" as const },
    cancel: { backgroundColor: colors.field, borderWidth: 1, borderColor: colors.line },
    cancelText: { color: colors.ink, fontSize: 14, fontWeight: "700" as const },
    danger: { backgroundColor: colors.red },
    confirm: { backgroundColor: colors.green },
    confirmText: { color: colors.white, fontSize: 14, fontWeight: "800" as const },
  }));
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>{title}</Text>
          <ScrollView style={styles.bodyScroll}>
            <Text style={styles.body}>{body}</Text>
          </ScrollView>
          <View style={styles.actions}>
            <Pressable style={[styles.btn, styles.cancel]} onPress={onCancel} accessibilityRole="button">
              <Text style={styles.cancelText}>取消</Text>
            </Pressable>
            <Pressable
              style={[styles.btn, danger ? styles.danger : styles.confirm]}
              onPress={onConfirm}
              accessibilityRole="button"
              accessibilityLabel={confirmLabel}
            >
              <Text style={styles.confirmText}>{confirmLabel}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}
