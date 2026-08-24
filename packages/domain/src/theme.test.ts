import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_THEME_ID, THEME_IDS, resolveThemeId } from "./theme.ts";

test("DEFAULT_THEME_ID is current warm green", () => {
  assert.equal(DEFAULT_THEME_ID, "warm-green");
  assert.equal(THEME_IDS.includes(DEFAULT_THEME_ID), true);
});

test("resolveThemeId missing/invalid → warm-green", () => {
  assert.equal(resolveThemeId(undefined), "warm-green");
  assert.equal(resolveThemeId(null), "warm-green");
  assert.equal(resolveThemeId(""), "warm-green");
  assert.equal(resolveThemeId("forest"), "warm-green");
  assert.equal(resolveThemeId(1), "warm-green");
});

test("resolveThemeId keeps known ids", () => {
  for (const id of THEME_IDS) {
    assert.equal(resolveThemeId(id), id);
  }
});
