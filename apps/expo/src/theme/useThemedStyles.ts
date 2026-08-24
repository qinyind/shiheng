import { useMemo, useRef } from "react";
import { StyleSheet } from "react-native";
import { useMealStore } from "../store/mealStore";
import { paletteFor, themeInfo, type Colors } from "./palettes";

export function useColors(): Colors {
  const themeId = useMealStore((state) => state.themeId);
  return paletteFor(themeId);
}

export function useThemeInfo() {
  const themeId = useMealStore((state) => state.themeId);
  return themeInfo(themeId);
}

export function useThemedStyles(factory: (colors: Colors) => Record<string, object>): Record<string, object> {
  const colors = useColors();
  const factoryRef = useRef(factory);
  factoryRef.current = factory;
  return useMemo(() => StyleSheet.create(factoryRef.current(colors)), [colors]);
}
