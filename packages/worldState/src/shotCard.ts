import { z } from "zod";
import type { VisualStyleContract } from "./storyTruth";

// ACT: 镜头表契约。字段可缺省并带默认值，旧数据可解析；无来源不臆造景别与运镜。

export const shotCardSchema = z.object({
  shotId: z.string(),
  episodeIndex: z.number().default(0),
  sceneId: z.string().default(""),
  shotIndex: z.number().default(0),
  shotSize: z.string().default(""),
  cameraMove: z.string().default(""),
  composition: z.string().default(""),
  axisSide: z.string().default(""),
  movementDirection: z.string().default(""),
  keyLightDirection: z.string().default(""),
  colorTemp: z.union([z.number(), z.string()]).optional(),
  paletteRef: z.string().default(""),
  lensProfileRef: z.string().optional(),
  dialogue: z.string().optional(),
  narration: z.string().optional(),
  performanceNote: z.string().optional(),
  durationSeconds: z.number().default(0),
  transitionOut: z.string().optional(),
  firstFrameRef: z.string().optional(),
  lastFrameRef: z.string().optional(),
  referencedAssets: z.array(z.string()).default([]),
  props: z.array(z.record(z.string(), z.unknown())).default([]),
  continuityNote: z.string().optional(),
  sourceStep: z.string().default(""),
  version: z.number().default(0),
});
export type ShotCard = z.infer<typeof shotCardSchema>;

export interface ShotCardParseResult {
  shot: ShotCard | null;
  missingFields: string[];
  rawDescription?: string;
}

/** 把 AI JSON 拆成镜头卡；只接受合法场景，非法场景镜丢弃。 */
export function parseShotCardResult(text: string, validSceneIds: string[]): ShotCardParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { shot: null, missingFields: ["__json__"] };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { shot: null, missingFields: ["__object__"] };
  }
  const data = raw as Record<string, unknown>;
  const sceneId = typeof data.sceneId === "string" ? data.sceneId : "";
  if (!validSceneIds.includes(sceneId)) {
    return { shot: null, missingFields: ["sceneId"] };
  }
  const parsed = shotCardSchema.safeParse(data);
  if (!parsed.success) {
    return { shot: null, missingFields: parsed.error.issues.map(issue => issue.path.join(".")) };
  }
  const description = typeof data.description === "string" ? data.description : undefined;
  return { shot: parsed.data, missingFields: [], ...(description ? { rawDescription: description } : {}) };
}

export interface ShotCardCompleteResult {
  complete: boolean;
  missingFields: string[];
  reasonCodes: string[];
}

/** 单镜完整判定：缺项与原因码一次列全，不伪造已完整。 */
export function evaluateShotCardComplete(shot: ShotCard, style: VisualStyleContract): ShotCardCompleteResult {
  if (!shot) {
    return { complete: false, missingFields: ["shot"], reasonCodes: ["SHOT_CARD_NULL"] };
  }
  const missingFields: string[] = [];
  const reasonCodes: string[] = [];
  const required = ["shotSize", "cameraMove", "composition", "movementDirection", "keyLightDirection", "paletteRef"];
  for (const field of required) {
    if (!(shot as Record<string, unknown>)[field]) missingFields.push(field);
  }
  if (shot.durationSeconds <= 0) missingFields.push("durationSeconds");
  if (shot.axisSide && shot.axisSide !== "A" && shot.axisSide !== "B") {
    reasonCodes.push("SHOT_CARD_AXIS_SIDE_INVALID");
  }
  if (shot.transitionOut && !shot.lastFrameRef) missingFields.push("lastFrameRef");
  const paletteIds = style.palettes.map(palette => palette.id);
  if (shot.paletteRef && !paletteIds.includes(shot.paletteRef)) {
    reasonCodes.push("SHOT_CARD_PALETTE_MISSING");
  }
  const allowed = style.cameraMoves.allowed;
  if (shot.cameraMove && allowed.length > 0 && !allowed.includes(shot.cameraMove)) {
    reasonCodes.push("SHOT_CARD_CAMERA_MOVE_NOT_ALLOWED");
  }
  const complete = missingFields.length === 0 && reasonCodes.length === 0;
  if (!complete) reasonCodes.push("SHOT_CARD_INCOMPLETE");
  return { complete, missingFields, reasonCodes: [...new Set(reasonCodes)] };
}

export interface ShotCardIssue {
  shotId: string;
  /** 字段路径原文，如 axisSide / paletteRef，不转自然语言 */
  field: string;
  reasonCode: string;
}

export interface ShotCardsEvaluation {
  complete: boolean;
  issues: ShotCardIssue[];
  summary: { total: number; incomplete: number; missingFields: string[] };
}

/** 一集一次完整判定：逐镜调用 evaluateShotCardComplete 并汇总。 */
export function evaluateShotCards(shots: ShotCard[], style: VisualStyleContract): ShotCardsEvaluation {
  const issues: ShotCardIssue[] = [];
  const missingFields = new Set<string>();
  let incomplete = 0;
  for (const shot of shots) {
    const result = evaluateShotCardComplete(shot, style);
    if (result.complete) continue;
    incomplete += 1;
    const fields = result.missingFields.length ? result.missingFields : ["__reason__"];
    for (const field of fields) {
      missingFields.add(field);
      issues.push({
        shotId: shot.shotId,
        field,
        reasonCode: result.reasonCodes[0] ?? "SHOT_CARD_INCOMPLETE",
      });
    }
  }
  return {
    complete: issues.length === 0,
    issues,
    summary: { total: shots.length, incomplete, missingFields: [...missingFields] },
  };
}

/** 旧数据只读展示：由时间线生成镜头卡，其余留空，complete=false 由判定函数给出。 */
export function buildShotCardsFromLegacy(
  timeline: { sceneId: string; shotIndex: number; atMs: number }[],
  descriptions: Record<string, string> = {},
): ShotCard[] {
  const sorted = [...timeline].sort((left, right) =>
    left.sceneId.localeCompare(right.sceneId) || left.shotIndex - right.shotIndex);
  return sorted.map((point, index) => {
    const next = sorted[index + 1];
    const durationSeconds = next && next.sceneId === point.sceneId
      ? Math.max(0, (next.atMs - point.atMs) / 1000)
      : 0;
    const shotId = `${point.sceneId}#${point.shotIndex}`;
    return shotCardSchema.parse({
      shotId,
      sceneId: point.sceneId,
      shotIndex: point.shotIndex,
      durationSeconds,
      ...(descriptions[shotId] ? { narration: descriptions[shotId] } : {}),
    });
  });
}