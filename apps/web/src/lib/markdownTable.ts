import { parseMarkdownTables } from "@toonflow/screenplay";

/** 从 markdown 表格中提取数据行，自动跳过表头与分隔行。 */
export function parseMarkdownTable(text: string): string[][] {
  const tables = parseMarkdownTables(text);
  if (tables.length) return tables.flatMap(table => table.rows);
  // ACT: 兼容缺少分隔线的历史输出，底座无法识别时回落到逐行提取。
  const rows: string[][] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|")) continue;
    const cells = trimmed.replace(/^\|/, "").replace(/\|$/, "").split("|").map(cell => cell.trim());
    if (!cells.some(Boolean)) continue;
    if (cells.every(cell => /^:?-{2,}:?$/.test(cell))) continue;
    if (rows.length === 0 && /^(镜号|序号|shot|no\.?)$/i.test(cells[0] ?? "")) continue;
    rows.push(cells);
  }
  return rows;
}
