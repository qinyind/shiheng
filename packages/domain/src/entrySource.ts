export type EntrySource = "manual" | "ai" | "copy" | "template";

const SOURCES = new Set<EntrySource>(["manual", "ai", "copy", "template"]);

const LABELS: Record<EntrySource, string> = {
  manual: "",
  ai: "AI",
  copy: "复制",
  template: "模板",
};

export function resolveEntrySource(raw: unknown): EntrySource {
  if (typeof raw === "string" && SOURCES.has(raw as EntrySource)) return raw as EntrySource;
  return "manual";
}

export function formatEntrySourceLabel(source: EntrySource): string {
  return LABELS[source];
}
