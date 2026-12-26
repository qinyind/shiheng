// profile 资料字段的校验。数值输入在 UI 侧以字符串草稿暂存，进入 store 前必须校验：
// 空串/非法数字/越界值在 write 前被拦下，避免把中间态（Number("")=0）写盘同步。
export type ProfileNumberKey = "age" | "height" | "weight" | "cardioDaily";

// 各数值字段合理区间（闭区间，边界合法）。DEFAULT_PROFILE 全部落在区间内。
export const PROFILE_BOUNDS: Record<ProfileNumberKey, { min: number; max: number }> = {
  age: { min: 10, max: 100 },
  height: { min: 100, max: 250 },
  weight: { min: 30, max: 300 },
  cardioDaily: { min: 0, max: 2000 },
};

const PROFILE_UNITS: Record<ProfileNumberKey, string> = {
  age: "岁",
  height: "cm",
  weight: "kg",
  cardioDaily: "kcal",
};

// 校验单个数值字段的字符串输入；合法返回 null，否则返回面向用户的错误文案。
// 只认十进制数字（含小数与前后空白）：拦截 Number() 会误收的 hex/octal/指数串（如 "0x1F"、"1e2"），
// 避免把非十进制的怪值当合法输入写盘同步。
export function validateProfileNumber(key: ProfileNumberKey, value: string): string | null {
  const trimmed = value.trim().replace(",", ".");
  if (trimmed === "") return "该项不能为空";
  if (!/^\d*\.?\d*$/.test(trimmed)) return "请输入数字";
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return "请输入数字";
  const { min, max } = PROFILE_BOUNDS[key];
  if (n < min || n > max) return `有效范围 ${min}–${max}${PROFILE_UNITS[key]}`;
  return null;
}
