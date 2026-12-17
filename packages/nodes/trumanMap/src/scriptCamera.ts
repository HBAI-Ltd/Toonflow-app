import { filmAspect, focalLimits, getFilmFrameHeight, setCameraTakePath, type CameraShot, type CameraTake, type PathPoint, type SceneCamera } from "./cameraDocument";
import type { StageGeometry } from "./stageSeats";
import { dialogueTiming } from "./shotCoverage";

// size 是主体横向跨度（米）。height 给宽画幅保留必要的垂直空间，angle 为偏离正面的角度，lift 为机位仰俯比例。
const lenses = {
  wide: { focal: 26, width: 8, height: 2.65, angle: 7, lift: 0.33 },
  close: { focal: 51, width: 1.2, height: 0.69, angle: 32, lift: 0.04 },
  reaction: { focal: 62, width: 0.83, height: 0.5, angle: 24, lift: 0.022 },
  over: { focal: 40, width: 1.98, height: 1, angle: 21, lift: 0.07 },
  pair: { focal: 37, width: 2.85, height: 1.45, angle: 13, lift: 0.08 },
  hands: { focal: 50, width: 1.27, height: 0.54, angle: 5, lift: 0.19 },
  follow: { focal: 30, width: 3.8, height: 2.25, angle: 28, lift: 0.16 },
  door: { focal: 30, width: 3.9, height: 2.3, angle: 9, lift: 0.06 },
  prop: { focal: 53, width: 1.1, height: 0.32, angle: 3, lift: 0.04 },
  reveal: { focal: 34, width: 3.4, height: 1.55, angle: 12, lift: -0.16 },
};

export type ScriptFocus = {
  kind: keyof typeof lenses;
  from: PathPoint;
  to?: PathPoint;
  size?: number;
  facing?: Pick<PathPoint, "x" | "z">;
  front?: Pick<PathPoint, "x" | "z">;
  side?: number;
  lift?: number;
  aspect?: number;
  subjectId?: string;
  subjectAt?: PathPoint;
  blockers?: readonly PathPoint[];
};

export function directScriptCamera(camera: SceneCamera, shot: CameraShot, focus: ScriptFocus, sight: StageGeometry["sight"]): CameraShot {
  const { kind, from, to, facing, blockers, aspect = filmAspect } = focus;
  const lens = lenses[kind];
  const portrait = kind === "close" || kind === "reaction" || kind === "over";
  // 竖屏单人景按肩宽收紧，显式给出的双人、动作和道具跨度仍须完整入画。
  const width = Math.max((focus.size ?? lens.width * (portrait && aspect < 1 ? 0.68 : 1)) * 1.13, lens.height * aspect);
  const reach = width * lens.focal / (getFilmFrameHeight(aspect) * aspect);
  const side = (focus.side ?? 1) < 0 ? -1 : 1;
  // 结伴跟拍在前侧退行，拍到领跑者的反应；单人带路时留在身后交代去向。
  const leaderId = kind === "follow" && focus.subjectAt ? focus.subjectId : undefined;
  const direction = leaderId ? 1 : -1;
  const axis = kind === "follow" && to ? Math.atan2((to.x - from.x) * direction, (to.z - from.z) * direction) : Math.atan2(facing?.x ?? 0, facing?.z ?? 1);
  const frontYaw = focus.front ? Math.atan2(focus.front.x, focus.front.z) : 0;
  const towardFront = Math.sin(frontYaw - axis);
  const sign = portrait && Math.abs(towardFront) > 0.15 ? Math.sign(towardFront) : side;
  const positionAt = (center: PathPoint, angle: number, distance: number, lift: number) => ({
    x: center.x + Math.sin(angle) * distance, y: center.y + Math.max(-0.5, lift * distance), z: center.z + Math.cos(angle) * distance,
  });
  const lift = focus.lift ?? lens.lift;
  const { id, start, end, note, front } = shot;
  const seconds = end - start;
  // 有明确的位移、揭示或剧本要求才动机。对话和表情变化留给演员。
  const directionCue = /^[△▲]/.test(note ?? "") && /镜头|摄影机|机位|推镜|拉镜/.test(note!);
  const push = directionCue && /后退|拉远|拉开|拉镜/.test(note!) ? -0.16
    : directionCue && /推进|推近|推镜|靠近/.test(note!) || kind === "reveal" ? 0.16 : 0;
  const amount = push ? Math.min(1, seconds / 3) : 0;
  // ACT: 按新布景检查起、中、止三处；窄室内沿同侧收短机距时等比换短焦，避免只推机位导致切头。
  const center = to ? { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2, z: (from.z + to.z) / 2 } : from;
  const preferred = leaderId ? 14 : lens.angle;
  const initial = axis + sign * preferred * Math.PI / 180;
  let choice: { yaw: number; distance: number } | undefined;
  search: for (const scale of [1, 0.76, 0.54, 0.36]) {
    if (lens.focal * scale < focalLimits.min || scale < 1 && reach * scale < 0.65) break;
    for (const angle of [preferred, 5, preferred + 16, preferred + 30, 73]) {
      const bearing = axis + sign * angle * Math.PI / 180;
      const span = reach * scale;
      if (blockers?.some(point => {
        const x = point.x - from.x, z = point.z - from.z;
        const depth = x * Math.sin(bearing) + z * Math.cos(bearing);
        return depth > 0.12 && depth < span + 0.2 && Math.abs(x * Math.cos(bearing) - z * Math.sin(bearing)) <= 0.32;
      })) continue;
      if (sight(from, positionAt(from, bearing, span, lift))) continue;
      if ((to || amount) && (sight(center, positionAt(center, bearing, span * (1 - push * amount / 2), lift))
        || sight(to ?? from, positionAt(to ?? from, bearing, span * (1 - push * amount), lift)))) continue;
      if (focus.front && Math.cos(bearing - frontYaw) * span < -0.28) {
        choice ??= { yaw: bearing, distance: span };
        continue;
      }
      choice = { yaw: bearing, distance: span };
      break search;
    }
  }
  const { yaw, distance } = choice ?? { yaw: initial, distance: reach };
  const lead = portrait ? Math.sin(axis - yaw) * width * 0.16 : 0;
  const offset = { x: Math.cos(yaw) * lead, z: -Math.sin(yaw) * lead };
  const target = { x: from.x + offset.x, y: from.y, z: from.z + offset.z };
  const position = positionAt(from, yaw, distance, lift);
  const frame = { position, target, focalLength: Math.max(focalLimits.min, lens.focal * distance / reach) };
  let take: CameraTake = { frame };
  // 台词轨按跟踪对象重排，移动中的演员由头骨跟踪。道具、双人和手部镜头单独瞄准，不套用旧的脸部跟踪。
  const speaker = focus.subjectId ?? (/^[^△▲：:][^：:]{0,19}[：:]/.test(note ?? "") ? (shot.track ?? camera.track)?.objectId : undefined);
  if (portrait && speaker && !to) {
    take.track = { objectId: speaker, mode: "aim", smooth: 0.24, deadzone: 0.55, headOffset: { ...offset, y: kind === "reaction" ? -0.026 : kind === "over" ? -0.16 : -0.09 } };
  }
  if (leaderId && focus.subjectAt) {
    const actor = focus.subjectAt;
    take.track = { objectId: leaderId, mode: "follow", smooth: 0.09, stabilize: 0.55, headOffset: { x: from.x - actor.x, y: from.y - actor.y - 1.605, z: from.z - actor.z } };
  }
  if (to) {
    take.aimEnd = { x: to.x + offset.x, y: to.y, z: to.z + offset.z };
    take.easing = kind === "follow" ? "linear" : "smooth";
  }
  if (to || amount) {
    const last = positionAt(to ?? from, yaw, distance * (1 - push * amount), lift);
    take = setCameraTakePath(take, [position, last]);
  }
  return { id, start, end, note, front, sceneHeading: shot.sceneHeading, voiceOver: shot.voiceOver, subjectIds: speaker ? [speaker] : undefined, ...take };
}

// 以句中停顿为切点，保留台词字序和总时长。反应镜只切画面，演员口型仍按整句连续播放。
export function dialogueCut(shot: CameraShot) {
  const seconds = shot.end - shot.start;
  if (seconds < 7.2) return;
  const match = shot.note?.match(/^([^△▲：:]{1,32}[：:])(.+)$/u);
  if (!match) return;
  const [, label, text] = match;
  const timing = dialogueTiming(text!);
  const { split, first } = timing;
  if (!split || !first) return;
  const time = Math.round((shot.start + seconds * first / timing.seconds) * 1000) / 1000;
  return { time, first: label! + text!.slice(0, split), second: label! + text!.slice(split) };
}
