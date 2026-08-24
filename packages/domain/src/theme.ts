export const DEFAULT_THEME_ID = "warm-green";

export const THEME_IDS = [
  "charcoal",
  "navy",
  "terracotta",
  "mono",
  "crimson",
  "grape",
  "caramel",
  "coffee",
  "steel",
  "rose",
  "cyan",
  "mustard",
  "warm-green",
  "sage",
  "emerald",
  "olive",
  "matcha",
  "pine",
] as const;

export type ThemeId = (typeof THEME_IDS)[number];

const THEME_ID_SET = new Set<string>(THEME_IDS);

export function resolveThemeId(raw: unknown): ThemeId {
  if (typeof raw === "string" && THEME_ID_SET.has(raw)) return raw as ThemeId;
  return DEFAULT_THEME_ID;
}
