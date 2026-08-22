export const FEEDBACK_PRIORITIES = ["dataLoss", "blocked", "friction", "suggestion"] as const;

export type FeedbackPriority = (typeof FEEDBACK_PRIORITIES)[number];

export type FeedbackPriorityCopy = {
  key: FeedbackPriority;
  label: string;
  hint: string;
};

export type UserFeedbackCopy = {
  profileTitle: string;
  profileBody: string;
  profileEnter: string;
  screenTitle: string;
  intro: string;
  noPii: string;
  priorities: FeedbackPriorityCopy[];
  diagnostic: string;
};

const PRIORITY_LABELS: Record<FeedbackPriority, string> = {
  dataLoss: "数据损失",
  blocked: "流程阻断",
  friction: "高频摩擦",
  suggestion: "功能建议",
};

const PRIORITY_HINTS: Record<FeedbackPriority, string> = {
  dataLoss: "记录丢了、历史对不上、同步把数据改坏",
  blocked: "记不了餐、保存失败、配不上服务器",
  friction: "能用但每次都绕、慢、容易点错",
  suggestion: "想加的能力，不挡当前使用",
};

export function priorityLabel(key: FeedbackPriority): string {
  return PRIORITY_LABELS[key];
}

export function formatUserFeedbackCopy(): UserFeedbackCopy {
  return {
    profileTitle: "意见反馈",
    profileBody: "怎么发、不要发餐食或身体数据",
    profileEnter: "查看说明",
    screenTitle: "意见反馈",
    intro: "把问题按下面四级记到统一问题表。联系方式稍后补，这一页暂不发邮件或打开外链。",
    noPii: "不要发送食物明细、照片、体重或其他身体数据。",
    priorities: FEEDBACK_PRIORITIES.map((key) => ({
      key,
      label: PRIORITY_LABELS[key],
      hint: PRIORITY_HINTS[key],
    })),
    diagnostic: "可选：把下面一行一并写上",
  };
}
