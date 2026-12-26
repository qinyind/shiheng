import { useMemo } from "react";
import { StyleSheet } from "react-native";
import type { ThemeId } from "@diet/domain";
import { useMealStore } from "../store/mealStore";
import { paletteFor, themeInfo, type Colors } from "./palettes";

export type StyleFactory = (colors: Colors) => Record<string, object>;

// 按 (factory, themeId) 缓存已编译样式：稳定工厂函数跨实例/切回主题直接命中，
// 内联闭包仅弱引用存放在 WeakMap 中、随 GC 自动回收且每次闭包变化按新身份安全计算。
const styleCache = new WeakMap<StyleFactory, Map<ThemeId, Record<string, object>>>();

export function useColors(): Colors {
  const themeId = useMealStore((state) => state.themeId);
  return paletteFor(themeId);
}

export function useThemeInfo() {
  const themeId = useMealStore((state) => state.themeId);
  return themeInfo(themeId);
}

export function useThemedStyles(factory: StyleFactory): Record<string, object> {
  const info = useThemeInfo();
  const themeId = info.id;
  const colors = info.colors;
  return useMemo(() => {
    let byTheme = styleCache.get(factory);
    if (!byTheme) {
      byTheme = new Map<ThemeId, Record<string, object>>();
      styleCache.set(factory, byTheme);
    }
    const cached = byTheme.get(themeId);
    if (cached) return cached;
    const created = StyleSheet.create(factory(colors));
    byTheme.set(themeId, created);
    return created;
  }, [factory, themeId, colors]);
}
