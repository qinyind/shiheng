import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { Colors } from "../theme/palettes";
import { font, radius, spacing } from "../theme/tokens";
import { useColors, useThemedStyles } from "../theme/useThemedStyles";

export type SelectOption = {
  label: string;
  value: string;
};

type Props = {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  enabled?: boolean;
};

function selectFieldStyles(c: Colors) {
  return {
    box: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      justifyContent: "space-between" as const,
      borderWidth: 1,
      borderColor: c.line,
      borderRadius: radius.md,
      backgroundColor: c.field,
      paddingHorizontal: 12,
      height: 46,
    },
    boxDisabled: { opacity: 0.5 },
    value: { fontSize: 15, fontWeight: "700" as const, color: c.ink },
    valueDisabled: { color: c.muted },
    backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "flex-end" as const },
    sheet: {
      backgroundColor: c.card,
      borderTopLeftRadius: radius.panel,
      borderTopRightRadius: radius.panel,
      paddingVertical: spacing.md,
      paddingBottom: spacing.xxl,
      maxHeight: "60%",
    },
    option: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      justifyContent: "space-between" as const,
      paddingHorizontal: spacing.lg,
      paddingVertical: 14,
    },
    optionActive: { backgroundColor: c.quick },
    optionText: { fontSize: font.body, color: c.ink, fontWeight: "600" as const },
    optionTextActive: { color: c.green, fontWeight: "800" as const },
  };
}

// 跨端下拉选择字段（Web / iOS / Android 一套实现）。
// 取代 @react-native-picker/picker：该库在 iOS 渲染内联 UIPickerView 滚轮，
// 在 height:46 + overflow:hidden 容器里会被裁剪成空白条带（Web 的 <select> 无此问题）。
export function SelectField({ value, options, onChange, enabled = true }: Props) {
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);
  const disabled = !enabled;
  const colors = useColors();
  const styles = useThemedStyles(selectFieldStyles);

  function choose(optionValue: string) {
    setOpen(false);
    onChange(optionValue);
  }

  return (
    <>
      <Pressable
        style={[styles.box, disabled && styles.boxDisabled]}
        onPress={() => enabled && setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={selected?.label}
        accessibilityState={{ disabled }}
      >
        <Text style={[styles.value, disabled && styles.valueDisabled]}>
          {selected ? selected.label : "未选择"}
        </Text>
        <Ionicons name="chevron-down" size={18} color={disabled ? colors.muted : colors.ink} />
      </Pressable>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <View style={styles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} accessibilityLabel="关闭选择" />
          <View style={styles.sheet}>
            <ScrollView bounces={false}>
              {options.map((option) => {
                const active = option.value === value;
                return (
                  <Pressable
                    key={option.value}
                    style={[styles.option, active && styles.optionActive]}
                    onPress={() => choose(option.value)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                  >
                    <Text style={[styles.optionText, active && styles.optionTextActive]}>{option.label}</Text>
                    {active && <Ionicons name="checkmark" size={18} color={colors.green} />}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}
