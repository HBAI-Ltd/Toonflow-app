import type { ShotRow, StoryboardDoc } from "../types";

function tableRow(cells: readonly string[]): string {
  return `| ${cells.join(" | ")} |`;
}

function shotCell(shot: ShotRow, header: string): string {
  if (header.includes("镜号") || header.includes("序号") || header.includes("镜头")) return String(shot.index);
  if (header.includes("景别")) return shot.shotSize;
  if (header.includes("画面") || header.includes("内容") || header.includes("场景")) return shot.description;
  if (header.includes("角色") || header.includes("人物")) return shot.characters.join("、");
  if (header.includes("对白") || header.includes("台词") || header.includes("对话")) return shot.dialogue;
  if (header.includes("情绪")) return shot.emotion;
  if (header.includes("时长") || header.includes("秒")) return shot.duration;
  if (header.includes("备注") || header.includes("音效") || header.includes("说明")) return shot.note;
  return shot.raw[header] ?? "";
}

export function serializeStoryboardMarkdown(doc: StoryboardDoc): string {
  const lines: string[] = ["# 分镜脚本", ""];
  if (doc.source === "localRule") lines.push("> 本地规则草稿，非 AI 生成。", "");

  lines.push("## 镜头表", "");
  lines.push(tableRow(doc.headers));
  lines.push(tableRow(doc.headers.map(() => "---")));
  for (const shot of doc.shots) lines.push(tableRow(doc.headers.map(header => shotCell(shot, header))));

  lines.push("", "## 角色卡", "");
  if (doc.characters.length === 0) lines.push("暂无角色卡。");
  else for (const character of doc.characters) lines.push(`- ${character.name}${character.description ? `：${character.description}` : ""}`);

  lines.push("", "## 场景卡", "");
  if (doc.scenes.length === 0) lines.push("暂无场景卡。");
  else for (const scene of doc.scenes) lines.push(`- ${scene.name}${scene.description ? `：${scene.description}` : ""}`);

  return `${lines.join("\n")}\n`;
}