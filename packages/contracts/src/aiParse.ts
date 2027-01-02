import { jsonrepair } from "jsonrepair";

export type ExtractJsonResult<T = unknown> = { ok: true; value: T } | { ok: false; snippet: string };

const codeFence = /```(?:json|jsonc)?\s*([\s\S]*?)```/i;

function tryParse<T>(text: string): ExtractJsonResult<T> | undefined {
  try {
    return { ok: true, value: JSON.parse(text) as T };
  } catch {
    return undefined;
  }
}

function tryRepairParse<T>(text: string): ExtractJsonResult<T> | undefined {
  try {
    return { ok: true, value: JSON.parse(jsonrepair(text)) as T };
  } catch {
    return undefined;
  }
}

function scanFragment(text: string, open: "{" | "[", close: "}" | "]"): string | undefined {
  const start = text.indexOf(open);
  if (start < 0) return;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === "\"") inString = false;
      continue;
    }
    if (char === "\"") {
      inString = true;
      continue;
    }
    if (char === open) depth += 1;
    else if (char === close) {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
}

export function extractJson<T = unknown>(text: string): ExtractJsonResult<T> {
  const raw = typeof text === "string" ? text.trim() : "";
  if (!raw) return { ok: false, snippet: "" };

  const direct = tryParse<T>(raw);
  if (direct) return direct;

  const fenced = codeFence.exec(raw)?.[1]?.trim();
  if (fenced) {
    const parsed = tryParse<T>(fenced) ?? tryRepairParse<T>(fenced);
    if (parsed) return parsed;
  }

  // ACT: 原文以 JSON 开头时先恢复整体，避免缺失引号导致局部数组被误当成完整结果。
  if (/^[\[{]/.test(raw)) {
    const repaired = tryRepairParse<T>(raw);
    if (repaired) return repaired;
  }

  for (const fragment of [scanFragment(raw, "{", "}"), scanFragment(raw, "[", "]")]) {
    if (!fragment) continue;
    const parsed = tryParse<T>(fragment) ?? tryRepairParse<T>(fragment);
    if (parsed) return parsed;
  }

  const firstJsonStart = raw.search(/[\[{]/);
  if (firstJsonStart > 0) {
    const repaired = tryRepairParse<T>(raw.slice(firstJsonStart));
    if (repaired) return repaired;
  }

  return { ok: false, snippet: raw.slice(0, 120) };
}