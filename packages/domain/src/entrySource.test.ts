import test from "node:test";
import assert from "node:assert/strict";
import { formatEntrySourceLabel, resolveEntrySource, type EntrySource } from "./entrySource.ts";

const ALL: EntrySource[] = ["manual", "ai", "copy", "template"];

test("resolveEntrySource missing/invalid → manual; never drops", () => {
  assert.equal(resolveEntrySource(undefined), "manual");
  assert.equal(resolveEntrySource(null), "manual");
  assert.equal(resolveEntrySource(""), "manual");
  assert.equal(resolveEntrySource("import"), "manual");
  assert.equal(resolveEntrySource("AI"), "manual");
  assert.equal(resolveEntrySource(1), "manual");
  assert.equal(resolveEntrySource({}), "manual");
});

test("resolveEntrySource roundtrips the four values", () => {
  for (const source of ALL) {
    assert.equal(resolveEntrySource(source), source);
  }
});

test("formatEntrySourceLabel locks chrome; manual is empty", () => {
  assert.equal(formatEntrySourceLabel("manual"), "");
  assert.equal(formatEntrySourceLabel("ai"), "AI");
  assert.equal(formatEntrySourceLabel("copy"), "复制");
  assert.equal(formatEntrySourceLabel("template"), "模板");
});
