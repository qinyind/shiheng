export function formatNumber(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

export function formatSigned(n: number, suffix = ""): string {
  const rounded = Math.round(n * 10) / 10;
  const sign = rounded > 0 ? "+" : "";
  return `${sign}${rounded}${suffix}`;
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatChineseMonthDay(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isFinite(month) || !Number.isFinite(day)) return isoDate;
  return `${month}月${day}日`;
}

export function formatTimeHm(isoOrHm: string): string {
  if (/^\d{2}:\d{2}$/.test(isoOrHm)) return isoOrHm;
  const d = new Date(isoOrHm);
  if (Number.isNaN(d.getTime())) return isoOrHm;
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function formatMealSlotLabel(slot: "breakfast" | "lunch" | "dinner" | "snack"): string {
  switch (slot) {
    case "breakfast":
      return "早饭";
    case "lunch":
      return "午饭";
    case "dinner":
      return "晚饭";
    case "snack":
      return "加餐";
  }
}

export function inferCurrentMealSlot(date = new Date()): "breakfast" | "lunch" | "dinner" | "snack" {
  const hour = date.getHours();
  if (hour < 10) return "breakfast";
  if (hour < 14) return "lunch";
  if (hour < 21) return "dinner";
  return "snack";
}

export function goalLabel(goal: "cut" | "maintain" | "gain"): string {
  switch (goal) {
    case "cut":
      return "减脂目标";
    case "maintain":
      return "维持体态";
    case "gain":
      return "增肌目标";
  }
}

export function parseMemorySummary(summaryText: string): {
  utensils: string;
  staples: string;
  preferences: string;
} {
  const lines = summaryText
    .split(/\n|；|;/)
    .map((s) => s.trim())
    .filter(Boolean);

  let utensils = "";
  let staples = "";
  let preferences = "";

  for (const line of lines) {
    if (line.startsWith("常用餐具：") || line.startsWith("常用餐具:")) {
      utensils = line.replace(/^常用餐具[：:]/, "").trim();
    } else if (line.startsWith("常备食材：") || line.startsWith("常备食材:")) {
      staples = line.replace(/^常备食材[：:]/, "").trim();
    } else if (line.startsWith("习惯口味：") || line.startsWith("习惯口味:")) {
      preferences = line.replace(/^习惯口味[：:]/, "").trim();
    }
  }

  return {
    utensils: utensils || lines[0] || "家里蓝碗米饭约 200g",
    staples: staples || lines[1] || "鸡胸、山姆鸡腿、鸡蛋、燕麦",
    preferences: preferences || lines[2] || "少油、不吃香菜与内脏",
  };
}

export function serializeMemorySummary(parts: {
  utensils: string;
  staples: string;
  preferences: string;
}): string {
  return [
    `常用餐具：${parts.utensils.trim()}`,
    `常备食材：${parts.staples.trim()}`,
    `习惯口味：${parts.preferences.trim()}`,
  ].join("\n");
}
