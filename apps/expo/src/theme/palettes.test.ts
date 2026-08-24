import { THEME_IDS } from "@diet/domain";
import { paletteFor, THEME_CATALOG, themeInfo } from "./palettes";

test("catalog covers every domain theme id", () => {
  const ids = THEME_CATALOG.map((theme) => theme.id).sort();
  expect(ids).toEqual([...THEME_IDS].sort());
});

test("paletteFor unknown id falls back to warm-green", () => {
  expect(paletteFor("nope").green).toBe(themeInfo("warm-green").colors.green);
});

test("navy is a light header; charcoal is not", () => {
  expect(themeInfo("navy").lightHeader).toBe(true);
  expect(themeInfo("charcoal").lightHeader).toBe(false);
});
