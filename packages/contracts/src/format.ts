export type ClampResult = { ok: true; value: number } | { ok: false; reason: string };

export function clampMetric(value: unknown, range: { min?: number; max?: number } = {}): ClampResult {
  const min = range.min ?? 0;
  const max = range.max ?? 100;
  if (typeof value !== "number" || !Number.isFinite(value)) return { ok: false, reason: "不是有效数字" };
  if (value < min || value > max) return { ok: false, reason: `需在 ${min}–${max} 之间` };
  return { ok: true, value };
}

export function formatWan(value: unknown): string {
  const amount = typeof value === "string" && value.trim() ? Number(value) : value;
  if (typeof amount !== "number" || !Number.isFinite(amount)) return "—";
  if (Math.abs(amount) < 10000) return Number.isInteger(amount) ? String(amount) : amount.toFixed(2).replace(/\.?0+$/, "");
  const wan = amount / 10000;
  const text = Math.abs(wan) >= 100 ? wan.toFixed(0) : wan.toFixed(1).replace(/\.0$/, "");
  return `${text}万`;
}

export function formatTime(value: unknown): string {
  const raw = typeof value === "string" && value.trim() ? value.trim() : value;
  const numeric = typeof raw === "number" || typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : NaN;
  const ms = Number.isFinite(numeric) ? numeric : typeof raw === "string" ? Date.parse(raw) : NaN;
  if (!Number.isFinite(ms)) return "时间未知";
  const timestamp = Math.abs(ms) < 1e12 ? ms * 1000 : ms;
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return "时间未知";
  return date.toLocaleString();
}