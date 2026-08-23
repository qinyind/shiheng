import test from "node:test";
import assert from "node:assert/strict";
import { aiQuotaHint, aiQuotaRemainingA11y, aiQuotaRemainingLabel, formatAiQuotaCopy } from "./aiQuota.ts";

test("aiQuotaRemainingLabel shows remaining over dailyLimit", () => {
  assert.equal(aiQuotaRemainingLabel(7, 100), "剩 7/100 次");
  assert.equal(aiQuotaRemainingLabel(1, 1), "剩 1/1 次");
});

test("aiQuotaRemainingA11y names remaining and the daily cap", () => {
  assert.equal(aiQuotaRemainingA11y(7, 100), "AI 识餐，今日剩余 7 次，上限 100 次");
  assert.equal(aiQuotaRemainingA11y(7, 100).includes("上限"), true);
});

test("aiQuotaHint shows remaining over dailyLimit for the analyze screen", () => {
  assert.equal(aiQuotaHint(7, 100), "今日剩余 7 / 100 次");
  assert.equal(aiQuotaHint(7, 8), "今日剩余 7 / 8 次");
});

test("formatAiQuotaCopy keeps exhausted chrome; does not live in SavedState", () => {
  const copy = formatAiQuotaCopy();
  assert.equal(copy.exhausted, "今日 AI 次数已用完");
  assert.equal(copy.exhaustedA11y, "今日 AI 识餐次数已用完");
  assert.equal(copy.unconfigured, "服务器尚未配置 AI");
});
