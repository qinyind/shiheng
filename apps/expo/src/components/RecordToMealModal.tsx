import { Modal, Pressable, Text, View } from "react-native";
import type { MealPreset } from "@diet/domain";
import type { Colors } from "../theme/palettes";
import { font, radius, spacing } from "../theme/tokens";
import { useThemedStyles } from "../theme/useThemedStyles";
import { formatDate } from "./DayToolbar";

type Props = {
  visible: boolean;
  foodName: string;
  selectedDate: string;
  meals: MealPreset[];
  onCancel: () => void;
  onConfirm: (mealID: string) => void;
};

export function RecordToMealModal({ visible, foodName, selectedDate, meals, onCancel, onConfirm }: Props) {
  const styles = useThemedStyles(recordToMealStyles);
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>记录{foodName}</Text>
          <Text style={styles.banner}>将添加到 {formatDate(selectedDate)}</Text>
          <View style={styles.meals}>
            {meals.map((meal) => (
              <Pressable
                key={meal.id}
                style={styles.mealBtn}
                onPress={() => onConfirm(meal.id)}
                accessibilityRole="button"
                accessibilityLabel={`添加到${meal.name}`}
              >
                <Text style={styles.mealBtnText}>添加到{meal.name}</Text>
              </Pressable>
            ))}
          </View>
          <Pressable style={styles.cancel} onPress={onCancel} accessibilityRole="button">
            <Text style={styles.cancelText}>取消</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

function recordToMealStyles(colors: Colors) {
  return {
    backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "center", alignItems: "center", padding: spacing.xl },
    card: { backgroundColor: colors.card, borderRadius: radius.panel, borderWidth: 1, borderColor: colors.line, padding: spacing.xl, maxWidth: 400, width: "100%", gap: spacing.md },
    title: { fontSize: font.body, fontWeight: "800", color: colors.ink },
    banner: { fontSize: font.small, color: colors.muted, lineHeight: 19 },
    meals: { gap: 8 },
    mealBtn: { backgroundColor: colors.green, borderRadius: radius.md, paddingVertical: 12, alignItems: "center" },
    mealBtnText: { color: colors.white, fontSize: 14, fontWeight: "800" },
    cancel: { backgroundColor: colors.field, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingVertical: 12, alignItems: "center" },
    cancelText: { color: colors.ink, fontSize: 14, fontWeight: "700" },
  };
}
