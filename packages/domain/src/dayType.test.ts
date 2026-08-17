import test from "node:test";
import assert from "node:assert/strict";
import { dayTypeOnDate } from "./dayType.ts";
import type { Timing } from "./types.ts";

const TIMING: Timing = "beforeDinner";

test("frozen snapshot wins even when timing is none and dayTypes disagree", () => {
  assert.equal(
    dayTypeOnDate("2026-08-16", {
      dayTargets: { "2026-08-16": { dayType: "training" } },
      dayTypes: { "2026-08-16": "rest" },
      timing: "none",
    }),
    "training",
  );
});

test("no snapshot + timing none → rest even if dayTypes says training", () => {
  assert.equal(
    dayTypeOnDate("2026-08-16", {
      dayTargets: {},
      dayTypes: { "2026-08-16": "training" },
      timing: "none",
    }),
    "rest",
  );
});

test("no snapshot + dayTypes rest → rest", () => {
  assert.equal(
    dayTypeOnDate("2026-08-16", {
      dayTargets: {},
      dayTypes: { "2026-08-16": "rest" },
      timing: TIMING,
    }),
    "rest",
  );
});

test("no snapshot, no dayTypes, timing set → training", () => {
  assert.equal(
    dayTypeOnDate("2026-08-16", {
      dayTargets: {},
      dayTypes: {},
      timing: TIMING,
    }),
    "training",
  );
});
