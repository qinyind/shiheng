import { Pressable, Text, View } from "react-native";
import { font, radius, spacing } from "../theme/tokens";
import { useThemedStyles } from "../theme/useThemedStyles";

// F0-06 单条删除撤销条：纯展示，定位由宿主（index.tsx）包绝对定位容器完成。
type Props = {
  label: string;
  onUndo: () => void;
};

export function UndoBar({ label, onUndo }: Props) {
  const styles = useThemedStyles((colors) => ({
    bar: {
      backgroundColor: colors.ink,
      borderRadius: radius.pill,
      paddingLeft: spacing.lg,
      paddingRight: 4,
      paddingVertical: 4,
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: spacing.sm,
    },
    label: { flex: 1, fontSize: font.small, color: colors.heroText },
    undoBtn: { backgroundColor: colors.green, borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 8 },
    undoText: { color: colors.white, fontSize: font.small, fontWeight: "800" as const },
  }));
  return (
    <View style={styles.bar}>
      <Text style={styles.label} numberOfLines={1}>
        {label}
      </Text>
      <Pressable style={styles.undoBtn} onPress={onUndo} accessibilityRole="button" accessibilityLabel="撤销删除">
        <Text style={styles.undoText}>撤销</Text>
      </Pressable>
    </View>
  );
}
