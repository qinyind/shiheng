import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { formatWeightCopy, validateProfileNumber } from "@diet/domain";
import { font, radius, spacing } from "../theme/tokens";
import { useThemedStyles } from "../theme/useThemedStyles";

type Props = {
  initialKg: number;
  onSave: (kg: number) => void;
  onLater: () => void;
};

export function WeighInCard({ initialKg, onSave, onLater }: Props) {
  const copy = formatWeightCopy();
  const [draft, setDraft] = useState(String(initialKg));
  const error = validateProfileNumber("weight", draft);
  const styles = useThemedStyles((colors) => ({
    card: {
      backgroundColor: colors.card,
      borderRadius: radius.panel,
      borderWidth: 1,
      borderColor: colors.line,
      marginHorizontal: spacing.lg,
      padding: spacing.lg,
      gap: spacing.sm,
    },
    title: { fontSize: font.body, fontWeight: "800" as const, color: colors.ink },
    body: { fontSize: font.small, color: colors.muted, lineHeight: 19 },
    numberBox: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      backgroundColor: colors.field,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.line,
      paddingHorizontal: spacing.md,
    },
    numberBoxError: { borderColor: colors.red },
    numberInput: { flex: 1, fontSize: 16, color: colors.ink, paddingVertical: 10 },
    unit: { fontSize: 13, color: colors.muted, fontWeight: "700" as const },
    fieldError: { fontSize: 12, color: colors.red },
    actions: { marginTop: spacing.xs },
    save: { backgroundColor: colors.green, borderRadius: radius.md, paddingVertical: 12, alignItems: "center" as const },
    saveDisabled: { opacity: 0.45 },
    saveText: { color: colors.white, fontSize: 14, fontWeight: "800" as const },
    later: { color: colors.muted, fontSize: 14, fontWeight: "700" as const, textAlign: "center" as const, paddingVertical: 4 },
  }));

  return (
    <View style={styles.card}>
      <Text style={styles.title}>{copy.askTitle}</Text>
      <Text style={styles.body}>{copy.askBody}</Text>
      <View style={[styles.numberBox, error && styles.numberBoxError]}>
        <TextInput
          style={styles.numberInput}
          keyboardType="decimal-pad"
          value={draft}
          onChangeText={setDraft}
          accessibilityLabel={copy.kgA11y}
        />
        <Text style={styles.unit}>kg</Text>
      </View>
      {error ? <Text style={styles.fieldError}>{error}</Text> : null}
      <View style={styles.actions}>
        <Pressable
          style={[styles.save, error && styles.saveDisabled]}
          disabled={!!error}
          onPress={() => onSave(Number(draft.trim()))}
          accessibilityRole="button"
          accessibilityLabel={copy.saveA11y}
          accessibilityState={{ disabled: !!error }}
        >
          <Text style={styles.saveText}>{copy.save}</Text>
        </Pressable>
      </View>
      <Pressable onPress={onLater} accessibilityRole="button" accessibilityLabel={copy.laterA11y}>
        <Text style={styles.later}>{copy.later}</Text>
      </Pressable>
    </View>
  );
}
