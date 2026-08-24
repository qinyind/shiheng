import { DEFAULT_THEME_ID, resolveThemeId, type ThemeId } from "@diet/domain";
import { colors as warmGreenColors } from "./tokens";

export type Colors = { [K in keyof typeof warmGreenColors]: string };

export type ThemeInfo = {
  id: ThemeId;
  name: string;
  lightHeader: boolean;
  colors: Colors;
};

function pack(
  partial: Pick<Colors, "ink" | "muted" | "paper" | "card" | "line" | "green" | "lime" | "carb" | "protein" | "fat" | "field" | "heroText" | "heroTextSoft"> &
    Partial<Pick<Colors, "orange" | "red" | "sumBorder">>,
): Colors {
  const field = partial.field;
  return {
    ink: partial.ink,
    muted: partial.muted,
    paper: partial.paper,
    card: partial.card,
    line: partial.line,
    green: partial.green,
    lime: partial.lime,
    orange: partial.orange ?? partial.carb,
    red: partial.red ?? "#d6453d",
    carb: partial.carb,
    protein: partial.protein,
    fat: partial.fat,
    field,
    quick: field,
    formula: field,
    toggle: field,
    heroText: partial.heroText,
    heroTextSoft: partial.heroTextSoft,
    sumBorder: partial.sumBorder ?? partial.line,
    dangerBg: "#fdeee9",
    successBg: "#f0f4dd",
    successBorder: "#d3dcae",
    white: "#ffffff",
  };
}

export const THEME_CATALOG: readonly ThemeInfo[] = [
  {
    id: "charcoal",
    name: "炭黑 + 琥珀",
    lightHeader: false,
    colors: pack({
      ink: "#1a1a1a", muted: "#6b6b6b", paper: "#f4f4f2", card: "#ffffff", line: "#e4e4e0",
      green: "#1c1c1c", lime: "#c47a2c", carb: "#c47a2c", protein: "#3d7a9a", fat: "#b8963e",
      field: "#ecece8", heroText: "#f7f7f5", heroTextSoft: "rgba(255,255,255,.78)",
    }),
  },
  {
    id: "navy",
    name: "冷灰 + 靛蓝",
    lightHeader: true,
    colors: pack({
      ink: "#111318", muted: "#6b7280", paper: "#f3f4f6", card: "#ffffff", line: "#e5e7eb",
      green: "#2f4f8a", lime: "#2f4f8a", carb: "#d07840", protein: "#2f4f8a", fat: "#b89a40",
      field: "#eef0f3", heroText: "#111318", heroTextSoft: "#6b7280",
    }),
  },
  {
    id: "terracotta",
    name: "石头 + 陶土",
    lightHeader: false,
    colors: pack({
      ink: "#2c2824", muted: "#7a736c", paper: "#f3eee8", card: "#fffcf8", line: "#e6dfd6",
      green: "#b85c38", lime: "#b85c38", carb: "#c47a2c", protein: "#4a6fa5", fat: "#8b6914",
      field: "#efe8e0", heroText: "#f6f1ea", heroTextSoft: "rgba(246,241,234,.78)",
    }),
  },
  {
    id: "mono",
    name: "黑白",
    lightHeader: true,
    colors: pack({
      ink: "#111111", muted: "#6a6a6a", paper: "#f7f7f7", card: "#ffffff", line: "#e6e6e6",
      green: "#111111", lime: "#111111", carb: "#c47a2c", protein: "#3d7a9a", fat: "#b8963e",
      field: "#efefef", heroText: "#111111", heroTextSoft: "#6a6a6a",
    }),
  },
  {
    id: "crimson",
    name: "朱红",
    lightHeader: false,
    colors: pack({
      ink: "#1f1412", muted: "#7a6a66", paper: "#f7f3f1", card: "#fffdfc", line: "#eadfdb",
      green: "#c23a2b", lime: "#c23a2b", carb: "#d07840", protein: "#3d6f8f", fat: "#b8963e",
      field: "#f1e7e4", heroText: "#f8f1ef", heroTextSoft: "rgba(248,241,239,.78)",
    }),
  },
  {
    id: "grape",
    name: "葡萄紫",
    lightHeader: false,
    colors: pack({
      ink: "#1c1524", muted: "#6e6578", paper: "#f4f2f6", card: "#fffcff", line: "#e4dde9",
      green: "#5b3a8c", lime: "#6d4aa8", carb: "#d07840", protein: "#5b3a8c", fat: "#b8963e",
      field: "#ece6f1", heroText: "#f4eef8", heroTextSoft: "rgba(244,238,248,.78)",
    }),
  },
  {
    id: "caramel",
    name: "焦糖橙",
    lightHeader: false,
    colors: pack({
      ink: "#1f170e", muted: "#7a6d5c", paper: "#f7f3ec", card: "#fffdf8", line: "#ebe1d3",
      green: "#c56a12", lime: "#e08a2c", carb: "#c56a12", protein: "#3d7a9a", fat: "#b8963e",
      field: "#f0e6d8", heroText: "#f8f1e6", heroTextSoft: "rgba(248,241,230,.78)",
    }),
  },
  {
    id: "coffee",
    name: "咖啡棕",
    lightHeader: false,
    colors: pack({
      ink: "#241c16", muted: "#74685c", paper: "#f3efe9", card: "#fffaf4", line: "#e5ddd3",
      green: "#6f4e37", lime: "#8b5e3c", carb: "#c47a2c", protein: "#4a6fa5", fat: "#8b6914",
      field: "#ebe3d8", heroText: "#f4ece3", heroTextSoft: "rgba(244,236,227,.78)",
    }),
  },
  {
    id: "steel",
    name: "钢青",
    lightHeader: false,
    colors: pack({
      ink: "#0f172a", muted: "#64748b", paper: "#f2f4f6", card: "#ffffff", line: "#e2e8f0",
      green: "#334155", lime: "#64748b", carb: "#d07840", protein: "#0369a1", fat: "#b89a40",
      field: "#e8eef4", heroText: "#f8fafc", heroTextSoft: "rgba(248,250,252,.78)",
    }),
  },
  {
    id: "rose",
    name: "玫瑰",
    lightHeader: false,
    colors: pack({
      ink: "#1f1218", muted: "#7a6570", paper: "#f7f1f3", card: "#fffafb", line: "#eadfe3",
      green: "#9f1239", lime: "#be185d", carb: "#d07840", protein: "#4a6fa5", fat: "#b8963e",
      field: "#f1e4e9", heroText: "#f8eef2", heroTextSoft: "rgba(248,238,242,.78)",
    }),
  },
  {
    id: "cyan",
    name: "青金",
    lightHeader: false,
    colors: pack({
      ink: "#102126", muted: "#5e7278", paper: "#f1f5f6", card: "#ffffff", line: "#dce7ea",
      green: "#0e7490", lime: "#0e7490", carb: "#d07840", protein: "#0e7490", fat: "#b89a40",
      field: "#e4eef0", heroText: "#eef7f8", heroTextSoft: "rgba(238,247,248,.78)",
    }),
  },
  {
    id: "mustard",
    name: "芥末金",
    lightHeader: false,
    colors: pack({
      ink: "#1c180c", muted: "#746c55", paper: "#f6f4ec", card: "#fffdf6", line: "#e8e2cf",
      green: "#a16207", lime: "#ca8a04", carb: "#c47a2c", protein: "#3d7a9a", fat: "#a16207",
      field: "#efe8d4", heroText: "#f7f1dc", heroTextSoft: "rgba(247,241,220,.78)",
    }),
  },
  {
    id: "warm-green",
    name: "现用暖绿",
    lightHeader: false,
    colors: { ...warmGreenColors },
  },
  {
    id: "sage",
    name: "冷鼠尾草",
    lightHeader: false,
    colors: pack({
      ink: "#1a1e1c", muted: "#66706c", paper: "#f3f5f3", card: "#ffffff", line: "#dfe5e1",
      green: "#3d6b58", lime: "#7a9e86", carb: "#d0893c", protein: "#3b7a9a", fat: "#c4a04a",
      field: "#e7eee9", heroText: "#eef4f0", heroTextSoft: "rgba(238,244,240,.78)",
    }),
  },
  {
    id: "emerald",
    name: "祖母绿",
    lightHeader: false,
    colors: pack({
      ink: "#10211a", muted: "#5d7268", paper: "#f2f6f4", card: "#ffffff", line: "#d7e5de",
      green: "#047857", lime: "#10b981", carb: "#d07840", protein: "#3d7a9a", fat: "#b8963e",
      field: "#e4f0ea", heroText: "#ecf8f1", heroTextSoft: "rgba(236,248,241,.78)",
    }),
  },
  {
    id: "olive",
    name: "橄榄",
    lightHeader: false,
    colors: pack({
      ink: "#1c1d14", muted: "#6e6d58", paper: "#f4f3eb", card: "#fffcf4", line: "#e3e0d0",
      green: "#5c5b16", lime: "#a3a325", carb: "#c47a2c", protein: "#4a6fa5", fat: "#8b6914",
      field: "#ecead8", heroText: "#f4f1dc", heroTextSoft: "rgba(244,241,220,.78)",
    }),
  },
  {
    id: "matcha",
    name: "抹茶",
    lightHeader: false,
    colors: pack({
      ink: "#1a2214", muted: "#6a7260", paper: "#f5f6ee", card: "#fffeef", line: "#e3e6d4",
      green: "#4d6b2c", lime: "#c5d96a", carb: "#d0893c", protein: "#3b7a9a", fat: "#c4a04a",
      field: "#eaedd8", heroText: "#f3f6e2", heroTextSoft: "rgba(243,246,226,.78)",
    }),
  },
  {
    id: "pine",
    name: "松针",
    lightHeader: false,
    colors: pack({
      ink: "#121a16", muted: "#5f6e66", paper: "#f1f4f2", card: "#ffffff", line: "#d8e2dc",
      green: "#166534", lime: "#4ade80", carb: "#d07840", protein: "#0369a1", fat: "#b89a40",
      field: "#e3eee7", heroText: "#ecf8f0", heroTextSoft: "rgba(236,248,240,.78)",
    }),
  },
];

const BY_ID = Object.fromEntries(THEME_CATALOG.map((theme) => [theme.id, theme])) as Record<ThemeId, ThemeInfo>;

export function themeInfo(id: unknown): ThemeInfo {
  return BY_ID[resolveThemeId(id)];
}

export function paletteFor(id: unknown): Colors {
  return themeInfo(id).colors;
}

export { DEFAULT_THEME_ID };
