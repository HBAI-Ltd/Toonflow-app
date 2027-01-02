export type Verdict = "red" | "yellow" | "green";

export const verdicts: readonly Verdict[] = ["red", "yellow", "green"];

export interface CoerceResult<T extends string> {
  value: T;
  matched: boolean;
  raw: unknown;
}

export function coerceEnum<T extends string>(value: unknown, allow: readonly T[], fallback: T): T {
  return typeof value === "string" && (allow as readonly string[]).includes(value) ? (value as T) : fallback;
}

export function coerceEnumRecord<T extends string>(value: unknown, allow: readonly T[], fallback: T): CoerceResult<T> {
  const matched = typeof value === "string" && (allow as readonly string[]).includes(value);
  return { value: matched ? (value as T) : fallback, matched, raw: value };
}

export function coerceVerdict(value: unknown): Verdict {
  return coerceEnum(value, verdicts, "red");
}

export function coerceVerdictRecord(value: unknown): CoerceResult<Verdict> {
  return coerceEnumRecord(value, verdicts, "red");
}