import test from "node:test";
import assert from "node:assert/strict";
import { FEEDBACK_PRIORITIES, formatUserFeedbackCopy, priorityLabel } from "./userFeedback.ts";

test("formatUserFeedbackCopy locks chrome; profileTitle is 意见反馈 not 反馈", () => {
  const copy = formatUserFeedbackCopy();
  assert.equal(copy.profileTitle, "意见反馈");
  assert.equal(copy.screenTitle, "意见反馈");
  assert.notEqual(copy.profileTitle, "反馈");
  assert.equal(copy.profileTitle.includes("触感"), false);
  assert.equal(copy.profileBody, "怎么发、不要发餐食或身体数据");
  assert.equal(copy.profileEnter, "查看说明");
  assert.equal(copy.noPii.includes("不要发送食物"), true);
  assert.equal(copy.noPii, "不要发送食物明细、照片、体重或其他身体数据。");
  assert.equal(copy.diagnostic, "可选：把下面一行一并写上");
  assert.equal(copy.intro.includes("问题表"), true);
  assert.equal(copy.intro.includes("联系方式稍后补"), true);
});

test("FEEDBACK_PRIORITIES and labels lock the four levels in order", () => {
  assert.deepEqual([...FEEDBACK_PRIORITIES], ["dataLoss", "blocked", "friction", "suggestion"]);
  assert.equal(priorityLabel("dataLoss"), "数据损失");
  assert.equal(priorityLabel("blocked"), "流程阻断");
  assert.equal(priorityLabel("friction"), "高频摩擦");
  assert.equal(priorityLabel("suggestion"), "功能建议");

  const copy = formatUserFeedbackCopy();
  assert.deepEqual(
    copy.priorities.map((item) => item.key),
    [...FEEDBACK_PRIORITIES],
  );
  assert.deepEqual(
    copy.priorities.map((item) => item.label),
    ["数据损失", "流程阻断", "高频摩擦", "功能建议"],
  );
  for (const item of copy.priorities) {
    assert.equal(item.hint.length > 0, true);
    assert.equal(item.label, priorityLabel(item.key));
  }
});
