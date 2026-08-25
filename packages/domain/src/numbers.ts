export function round(value: number, digits = 0) {
  const p = 10 ** digits;
  return Math.round(value * p) / p;
}

function normalizeDecimalText(text: string): string {
  return text.trim().replace(",", ".");
}

/** True while the user is mid-typing a decimal (keep the raw string, don't coerce). */
export function isDecimalDraft(text: string): boolean {
  const normalized = normalizeDecimalText(text);
  return normalized === "" || normalized === "." || /^-?\d+\.$/.test(normalized);
}

/** Complete numeric input only. Drafts and junk return null. */
export function parseDecimalInput(text: string): number | null {
  const normalized = normalizeDecimalText(text);
  if (isDecimalDraft(normalized)) return null;
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) return null;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}
