import type { ShotRow, StoryboardParseResult } from "../types";

export const eightColumnHeaders = ["镜号", "景别", "画面", "角色", "对白", "情绪", "时长", "备注"] as const;

const columnAliases = {
  index: ["镜号", "分镜号", "序号", "镜头"],
  shotSize: ["景别", "镜头景别"],
  description: ["画面", "画面描述", "内容", "镜头内容", "场景描述"],
  characters: ["角色", "人物", "出场角色"],
  dialogue: ["对白", "台词", "对话"],
  emotion: ["情绪", "情绪曲线", "情绪标签"],
  duration: ["时长", "时长(秒)", "秒数", "秒"],
  note: ["备注", "音效", "说明"],
} as const;

function isDivider(line: string): boolean {
  const text = line.trim();
  return text.includes("-") && /^[|\s:-]+$/.test(text);
}

function splitRow(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(cell => cell.trim());
}

export function parseMarkdownTables(text: string): { headers: string[]; rows: string[][] }[] {
  const lines = text.split(/\r?\n/);
  const tables: { headers: string[]; rows: string[][] }[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index].trim();
    if (line.startsWith("|") && index + 1 < lines.length && isDivider(lines[index + 1])) {
      const headers = splitRow(line);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && lines[index].trim().startsWith("|")) {
        rows.push(splitRow(lines[index]));
        index += 1;
      }
      tables.push({ headers, rows });
    } else {
      index += 1;
    }
  }
  return tables;
}

export function validateEightColumns(headers: readonly string[]): { ok: boolean; reason?: string } {
  const count = headers.filter(header => header.trim()).length;
  return count >= 8 ? { ok: true } : { ok: false, reason: `镜头表需要至少 8 列，当前 ${count} 列` };
}

export function parseEightColumnTable(aiText: string): StoryboardParseResult {
  const tables = parseMarkdownTables(aiText);
  if (tables.length === 0) {
    return { ok: false, code: "STORYBOARD_PARSE_FAILED", snippet: aiText.trim().slice(0, 120) };
  }
  const table = tables.find(item => validateEightColumns(item.headers).ok) ?? tables[0];
  const validation = validateEightColumns(table.headers);
  if (!validation.ok) {
    return { ok: false, code: "STORYBOARD_SCHEMA_INVALID", snippet: aiText.trim().slice(0, 120) };
  }
  return { ok: true, headers: table.headers, rows: table.rows };
}

function pick(row: Record<string, string>, aliases: readonly string[]): string {
  for (const alias of aliases) {
    const value = row[alias];
    if (value !== undefined && value !== "") return value;
  }
  return "";
}

export function toShotRows(headers: readonly string[], rows: readonly string[][]): ShotRow[] {
  return rows.map((cells, rowIndex) => {
    const raw: Record<string, string> = {};
    headers.forEach((header, columnIndex) => {
      raw[header] = cells[columnIndex] ?? "";
    });
    const characters = pick(raw, columnAliases.characters);
    return {
      index: Number(pick(raw, columnAliases.index)) || rowIndex + 1,
      shotSize: pick(raw, columnAliases.shotSize),
      description: pick(raw, columnAliases.description),
      characters: characters ? characters.split(/[、,，/]/).map(item => item.trim()).filter(Boolean) : [],
      dialogue: pick(raw, columnAliases.dialogue),
      emotion: pick(raw, columnAliases.emotion),
      duration: pick(raw, columnAliases.duration),
      note: pick(raw, columnAliases.note),
      raw,
    };
  });
}