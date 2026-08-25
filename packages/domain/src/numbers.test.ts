import test from "node:test";
import assert from "node:assert/strict";
import { isDecimalDraft, parseDecimalInput, round } from "./numbers.ts";

test("isDecimalDraft keeps mid-typing values", () => {
  assert.equal(isDecimalDraft(""), true);
  assert.equal(isDecimalDraft("."), true);
  assert.equal(isDecimalDraft("100."), true);
  assert.equal(isDecimalDraft("0."), true);
  assert.equal(isDecimalDraft(","), true);
  assert.equal(isDecimalDraft("100"), false);
  assert.equal(isDecimalDraft("100.5"), false);
  assert.equal(isDecimalDraft("0.5"), false);
});

test("parseDecimalInput returns null for drafts and junk", () => {
  assert.equal(parseDecimalInput(""), null);
  assert.equal(parseDecimalInput("."), null);
  assert.equal(parseDecimalInput("100."), null);
  assert.equal(parseDecimalInput("abc"), null);
  assert.equal(parseDecimalInput("1.2.3"), null);
});

test("parseDecimalInput accepts complete decimals and commas", () => {
  assert.equal(parseDecimalInput("100"), 100);
  assert.equal(parseDecimalInput("100.5"), 100.5);
  assert.equal(parseDecimalInput("0.5"), 0.5);
  assert.equal(parseDecimalInput("12,5"), 12.5);
});

test("round still halves away from zero at one decimal", () => {
  assert.equal(round(10.55, 1), 10.6);
});
