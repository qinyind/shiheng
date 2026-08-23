export type AiQuotaCopy = {
  exhausted: string;
  exhaustedA11y: string;
  unconfigured: string;
};

export function aiQuotaRemainingLabel(remaining: number, dailyLimit: number): string {
  return `剩 ${remaining}/${dailyLimit} 次`;
}

export function aiQuotaRemainingA11y(remaining: number, dailyLimit: number): string {
  return `AI 识餐，今日剩余 ${remaining} 次，上限 ${dailyLimit} 次`;
}

export function aiQuotaHint(remaining: number, dailyLimit: number): string {
  return `今日剩余 ${remaining} / ${dailyLimit} 次`;
}

export function formatAiQuotaCopy(): AiQuotaCopy {
  return {
    exhausted: "今日 AI 次数已用完",
    exhaustedA11y: "今日 AI 识餐次数已用完",
    unconfigured: "服务器尚未配置 AI",
  };
}
