import test from "node:test";
import assert from "node:assert/strict";
import { PROFILE_BOUNDS, validateProfileNumber } from "./profile.ts";

test("validateProfileNumber returns null for valid values including boundaries", () => {
  assert.equal(validateProfileNumber("age", "27"), null);
  assert.equal(validateProfileNumber("age", "10"), null); // min inclusive
  assert.equal(validateProfileNumber("age", "100"), null); // max inclusive
  assert.equal(validateProfileNumber("height", "180"), null);
  assert.equal(validateProfileNumber("height", "100"), null);
  assert.equal(validateProfileNumber("weight", "73.5"), null);
  assert.equal(validateProfileNumber("weight", "300"), null);
  assert.equal(validateProfileNumber("cardioDaily", "0"), null); // min 0 valid
  assert.equal(validateProfileNumber("cardioDaily", "2000"), null);
  // 前导/尾随空白容忍
  assert.equal(validateProfileNumber("weight", " 73 "), null);
  assert.equal(validateProfileNumber("weight", "73,5"), null);
});

test("validateProfileNumber rejects empty or whitespace-only input", () => {
  assert.equal(validateProfileNumber("weight", ""), "该项不能为空");
  assert.equal(validateProfileNumber("age", "   "), "该项不能为空");
});

test("validateProfileNumber rejects non-finite numeric input", () => {
  assert.equal(validateProfileNumber("weight", "abc"), "请输入数字");
  assert.equal(validateProfileNumber("weight", "1e"), "请输入数字");
  assert.equal(validateProfileNumber("height", "7.5.3"), "请输入数字");
  assert.equal(validateProfileNumber("age", "--3"), "请输入数字");
});

test("validateProfileNumber rejects non-decimal numeric forms Number() would accept", () => {
  // Number("0x1F")=31、Number("1e2")=100、Number("0b1010")=10 都能通过 bounds，
  // 但非十进制/指数串不是用户会用十进制键盘输入的合法体重/身高 —— 必须拦下。
  assert.equal(validateProfileNumber("weight", "0x1F"), "请输入数字");
  assert.equal(validateProfileNumber("height", "1e2"), "请输入数字");
  assert.equal(validateProfileNumber("age", "0b1010"), "请输入数字");
});

test("validateProfileNumber rejects values below or above the per-key bounds", () => {
  assert.equal(validateProfileNumber("weight", "29"), "有效范围 30–300kg");
  assert.equal(validateProfileNumber("weight", "301"), "有效范围 30–300kg");
  assert.equal(validateProfileNumber("height", "99"), "有效范围 100–250cm");
  assert.equal(validateProfileNumber("age", "101"), "有效范围 10–100岁");
  assert.equal(validateProfileNumber("cardioDaily", "2001"), "有效范围 0–2000kcal");
});

test("PROFILE_BOUNDS differ per key (independent ranges)", () => {
  assert.notDeepEqual(PROFILE_BOUNDS.age, PROFILE_BOUNDS.weight);
  assert.equal(PROFILE_BOUNDS.age.min, 10);
  assert.equal(PROFILE_BOUNDS.height.max, 250);
  assert.equal(PROFILE_BOUNDS.cardioDaily.min, 0);
});
