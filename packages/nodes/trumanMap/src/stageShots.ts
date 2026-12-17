import { Euler, MathUtils, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from "three";
import { applyDirectedMove, applyTakeAngle, applyTakeSize, cameraAngleKinds, cameraMoveKinds, cameraTrackSchema, filmAspect, filmFormats, getFilmFrameHeight, orientCamera, reframeCameraTake, getTopShotFront, shotSizeKinds, sampleCameraTake, setCameraTakePath, updateDirectedTake, type CameraShot, type CameraFraming, type CameraTake, type FilmFormat, type SceneCamera } from "./cameraDocument";
import { applyClipTransform, getPerformanceClipDuration, getPerformanceClipSourceTime, getPerformanceClips } from "./performanceClips";
import { getPerformanceTracks } from "./performanceDocument";
import type { SceneDocument, SceneObject } from "./sceneDocument";
import { estimateLineSeconds, speakerName } from "./shotCoverage";
import { isPersonShape, isStageActor, resolveStageRef, stageLabels } from "./stageDirector";
import { footprintOf, sightProbeFor, type createSightProbe, type StageGeometry } from "./stageSeats";

/*
 * ACT: 导演工具·摆镜头（给弱模型用）：模型只说“拍谁、景别、角度、哪一侧、运镜”，机位坐标、焦段、跟踪点由这里算；
 * 景别/角度/运镜和界面取景窗、worldCameras.moves 同一套算法。改镜头按成片镜号（和时间轴成片行、镜头表同一套编号）。
 */

type P = { x: number; z: number };
const round = (value: number) => Math.round(value * 1000) / 1000;
const r2 = (value: number) => Math.round(value * 100) / 100;
const dist = (a: P, b: P) => Math.hypot(a.x - b.x, a.z - b.z);
const norm = (x: number, z: number): P => { const length = Math.hypot(x, z) || 1; return { x: x / length, z: z / length }; };
const yawOf = (dir: P) => Math.atan2(dir.x, dir.z) * 180 / Math.PI;
const dirOf = (yaw: number): P => ({ x: Math.sin(yaw * Math.PI / 180), z: Math.cos(yaw * Math.PI / 180) });

const sideOf = (axis: readonly [P, P], p: P) => ((axis[1].x - axis[0].x) * (p.z - axis[0].z) - (axis[1].z - axis[0].z) * (p.x - axis[0].x)) / Math.max(0.01, dist(axis[0], axis[1]));

export type ProgramRow = { number: number; start: number; end: number; cameraId: string; shotId?: string; note?: string; lineTooLong?: boolean; crossesAxis?: boolean };
type SizeKind = (typeof shotSizeKinds)[number];
type AngleKind = (typeof cameraAngleKinds)[number];
type MoveKind = (typeof cameraMoveKinds)[number];
const sizeWords: [RegExp, SizeKind, string][] = [[/大全|远景|大远|extreme/i, "extremeWide", "大全景"], [/全景|全身|wide|long/i, "wide", "全景"], [/特写|大特|close ?up/i, "closeUp", "特写"], [/近景|中近|close/i, "close", "近景"], [/中景|半身|medium|mid/i, "medium", "中景"]];
const angleWords: [RegExp, AngleKind][] = [[/顶拍|鸟瞰|上帝|正上方|overhead|top/i, "overhead"], [/俯/i, "high"], [/仰/i, "low"], [/荷兰|倾斜|斜|dutch/i, "dutch"], [/平视|平拍|eye/i, "eye"]];
const moveWords: [RegExp, MoveKind | "follow" | "handheld"][] = [[/跟拍|跟着|跟随|跟|follow/i, "follow"], [/手持|晃|handheld/i, "handheld"], [/变焦|zoom/i, "zoomIn"], [/左环绕|环绕左|orbit ?left/i, "orbitLeft"], [/右环绕|环绕|绕|orbit/i, "orbitRight"], [/左摇|向左摇|pan ?left/i, "panLeft"], [/右摇|摇|pan/i, "panRight"], [/左移|向左移|truck ?left/i, "truckLeft"], [/右移|横移|移|truck/i, "truckRight"], [/升|上升|拉高|crane ?up/i, "craneUp"], [/降|下降|crane ?down/i, "craneDown"], [/拉|后退|pull/i, "pull"], [/推|靠近|push/i, "push"], [/固定|不动|static|clear/i, "clear"]];
export function parseShotSize(text?: string) { return text ? sizeWords.find(([pattern]) => pattern.test(text)) : undefined; }
export function parseShotAngle(text?: string) { return text ? angleWords.find(([pattern]) => pattern.test(text))?.[1] : undefined; }
export function parseShotMove(text?: string) { return text ? moveWords.find(([pattern]) => pattern.test(text))?.[1] : undefined; }
export function parseFilmFormat(text?: string): FilmFormat | undefined {
  if (!text) return undefined;
  if (/竖|9[:：]16|抖音|短剧|手机|vertical|portrait/i.test(text)) return "9:16";
  if (/宽银幕|2\.39|2\.35|电影|cinema|scope/i.test(text)) return "2.39:1";
  if (/1\.85|遮幅/i.test(text)) return "1.85:1";
  if (/4[:：]3/i.test(text)) return "4:3";
  if (/横|16[:：]9|landscape/i.test(text)) return "16:9";
  return undefined;
}
export function parsePace(value?: number | string) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0.4, Math.min(2.5, value));
  if (typeof value !== "string" || !value.trim()) return undefined;
  if (/快|急|紧张|打斗|追/.test(value)) return 0.6;
  if (/慢|舒缓|抒情|文戏/.test(value)) return 1.6;
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0.4, Math.min(2.5, number)) : 1;
}

/** 某人在成片某一刻大概站在哪、朝哪（按轨道片段估算，不跑导航）。 */
export function stagePoseAt(document: SceneDocument, objectId: string, time: number): { at: P; y: number; facing: P; moving: boolean; seated?: number } | undefined {
  const object = document.objects.find(item => item.id === objectId);
  if (!object) return undefined;
  const front = footprintOf(object.asset)?.front ?? { x: 0, z: 1 };
  const yaw0 = object.rotation.y + yawOf(front);
  let at: P = { x: object.position.x, z: object.position.z }, y = object.position.y, facing = dirOf(yaw0), moving = false;
  let seated = 0;
  const track = getPerformanceTracks(document.life, document.objects, document.objectGroups).find(item => item.objectId === objectId && item.enabled !== false);
  if (!track) return { at, y: object.position.y, facing, moving };
  for (const clip of getPerformanceClips(track, object).filter(clip => clip.enabled !== false).sort((a, b) => a.start - b.start)) {
    if (clip.start > time) break;
    if (clip.kind === "pose" && clip.animation?.match(/^cc0(SitIdle|SitDown|StandUp)$/)) {
      const progress = Math.min(1, (time - clip.start) / getPerformanceClipDuration(clip));
      seated = clip.animation === "cc0SitIdle" ? 1 : clip.animation === "cc0SitDown" ? progress : 1 - progress;
    } else if (clip.kind === "move" && clip.points.length >= 2) {
      const progress = getPerformanceClipSourceTime(clip, time - clip.start) / clip.sourceDuration;
      const points = clip.points.map(point => ({ x: point[0], z: point[2] }));
      const lengths = points.map((point, index) => index ? dist(points[index - 1]!, point) : 0);
      let travel = progress * (lengths.reduce((sum, value) => sum + value, 0) || 1);
      for (let index = 1; index < points.length; index++) {
        if (travel <= lengths[index]! || index === points.length - 1) {
          const t = lengths[index]! ? Math.min(1, travel / lengths[index]!) : 1;
          at = { x: points[index - 1]!.x + (points[index]!.x - points[index - 1]!.x) * t, z: points[index - 1]!.z + (points[index]!.z - points[index - 1]!.z) * t };
          facing = norm(points[index]!.x - points[index - 1]!.x, points[index]!.z - points[index - 1]!.z);
          break;
        }
        travel -= lengths[index]!;
      }
      moving = time < clip.start + getPerformanceClipDuration(clip);
    } else if (clip.kind === "transform") {
      const { x, y: turn, z } = object.rotation;
      const rotation = new Quaternion().setFromEuler(new Euler(MathUtils.degToRad(x), MathUtils.degToRad(turn), MathUtils.degToRad(z)));
      const matrix = new Matrix4().compose(new Vector3().copy(object.position), rotation, new Vector3().copy(object.scale));
      moving = applyClipTransform(matrix, clip, getPerformanceClipSourceTime(clip, time - clip.start));
      const position = new Vector3().setFromMatrixPosition(matrix);
      at = { x: position.x, z: position.z };
      y = position.y;
      const forward = new Vector3(front.x, 0, front.z).transformDirection(matrix);
      facing = norm(forward.x, forward.z);
    }
  }
  return { at, y, facing, moving, seated };
}

/** 关键帧旋转（XYZ欧拉角，度）让身体竖轴偏离竖直多少度。 */
function tiltOf(rotation: readonly number[] | undefined) {
  if (!rotation) return 0;
  const radians = Math.PI / 180;
  const up = new Vector3(0, 1, 0).applyQuaternion(new Quaternion().setFromEuler(new Euler((rotation[0] ?? 0) * radians, (rotation[1] ?? 0) * radians, (rotation[2] ?? 0) * radians, "XYZ")));
  return Math.acos(Math.max(-1, Math.min(1, up.y))) / radians;
}
export type PerformanceBeats = {
  talks: { objectId: string; start: number; end: number; text: string; target?: string }[];
  moves: { objectId: string; start: number; end: number }[];
  acts: { objectId: string; start: number; end: number; label: string }[];
  end: number;
};
/** 演绎里真实发生的说话、走动、动作（按轨道片段的实际时间），一键分镜按它切镜。 */
export function performanceBeats(document: SceneDocument): PerformanceBeats {
  const beats: PerformanceBeats = { talks: [], moves: [], acts: [], end: 0 };
  for (const track of getPerformanceTracks(document.life, document.objects, document.objectGroups)) {
    if (track.enabled === false) continue;
    const object = document.objects.find(item => item.id === track.objectId);
    if (!object) continue;
    const actor = isStageActor(object);
    for (const clip of getPerformanceClips(track, object).filter(item => item.enabled !== false).sort((a, b) => a.start - b.start)) {
      const start = clip.start, end = clip.start + getPerformanceClipDuration(clip);
      beats.end = Math.max(beats.end, end);
      if (!actor) continue;
      if (clip.kind === "move") beats.moves.push({ objectId: object.id, start, end });
      else if (clip.kind === "transform") {
        // 直接控制的人（坐着、胶囊人）：从关键帧里认出哪几段在走（位置在变）、哪几段在做动作（只转身、倾斜、压扁）。
        const frames = clip.keyframes;
        for (let index = 1; index < frames.length; index++) {
          const before = frames[index - 1]!, after = frames[index]!;
          const from = start + (Math.max(clip.sourceIn, before.time) - clip.sourceIn) / clip.rate;
          const to = start + (Math.min(clip.sourceOut, after.time) - clip.sourceIn) / clip.rate;
          if (to <= from) continue;
          const moved = Math.hypot((after.position?.[0] ?? 0) - (before.position?.[0] ?? 0), (after.position?.[2] ?? 0) - (before.position?.[2] ?? 0)) > 0.05;
          // 只算身体姿态的变化（倾斜、压扁、抬高：坐下、倒地、手势一倾）；只是转身不算动作。
          const changed = Math.abs(tiltOf(after.rotation) - tiltOf(before.rotation)) > 5 || JSON.stringify(after.scale ?? [1, 1, 1]) !== JSON.stringify(before.scale ?? [1, 1, 1]) || Math.abs((after.position?.[1] ?? 0) - (before.position?.[1] ?? 0)) > 0.05;
          if (moved) {
            const last = beats.moves.findLast(item => item.objectId === object.id);
            if (last && Math.abs(last.end - from) < 0.05) last.end = to; else beats.moves.push({ objectId: object.id, start: from, end: to });
          } else if (changed) {
            const last = beats.acts.findLast(item => item.objectId === object.id);
            if (last && Math.abs(last.end - from) < 0.05) last.end = to; else beats.acts.push({ objectId: object.id, start: from, end: to, label: "动作" });
          }
        }
      }
      else if (clip.kind === "pose") {
        const name = clip.name ?? "";
        if (/^说[：:]|^交谈$/.test(name)) {
          const text = name.replace(/^说[：:]/, "").replace(/^交谈$/, "");
          // 坐着说长台词会切成几段同名片段，合回一句。
          const last = beats.talks.findLast(item => item.objectId === object.id);
          if (last && last.text === text && Math.abs(last.end - start) < 0.05) last.end = end;
          else beats.talks.push({ objectId: object.id, start, end, text, ...(clip.target ? { target: clip.target } : {}) });
        } else if (!/^(站着|坐着|看着|跪着|躺着|蹲着|停住|待机|转向|转身)$/.test(name)) beats.acts.push({ objectId: object.id, start, end, label: name });
      }
    }
  }
  beats.talks.sort((a, b) => a.start - b.start);
  beats.moves.sort((a, b) => a.start - b.start);
  beats.acts.sort((a, b) => a.start - b.start);
  beats.end = round(beats.end);
  return beats;
}

/**
 * ACT: 跟着表演一键分镜：按演绎里每句台词真实开始、结束的时刻切到说话的人（有对象就过肩），台词之间有人走动就跟拍走动的人，
 * 开场大全景交代、结尾大全景升起收尾，从0秒一直排到演绎结束，中间不留黑场。原来按台词估时长从2.5秒一句句往后排，
 * 和表演对不上，走动的戏和最后一句之后全是黑场（2026-11-16 用户：几百秒的戏只分到138秒）。who给了就只给这几个人单独镜头。
 */
export function planPerformanceCoverage(document: SceneDocument, options: { who?: readonly string[]; pace?: number } = {}) {
  const labels = stageLabels(document);
  const beats = performanceBeats(document);
  const pace = options.pace ?? 1;
  // 成片比表演多1.5秒：停在结果画面上（倒地的人、抢到座位的人），不在最后一个动作刚做完就黑掉。
  const end = beats.end ? round(beats.end + 1.5) : 0;
  const name = (id: string) => labels.get(id) ?? document.objects.find(object => object.id === id)?.name ?? "";
  const focus = options.who?.length ? new Set(options.who) : undefined;
  const actors = [...new Set([...beats.talks, ...beats.moves, ...beats.acts].map(beat => beat.objectId))];
  const moves = beats.moves.filter(beat => !focus || focus.has(beat.objectId));
  // 对方看向正在入场的人时，镜头跟入场者；等人停下再拍听者的反应。
  const actions = beats.acts.filter(beat => (!focus || focus.has(beat.objectId)) &&
    !(beat.label === "看向" && moves.some(move => move.start < beat.end && move.end > beat.start)));
  const poseOf = (id: string, time: number) => stagePoseAt(document, id, time)?.at;
  // 群像机位拍站在人群中间的那个人（大全景、全景跟着他取景，整群都在画里）。
  const centerActor = (time: number, among: readonly string[] = actors) => {
    const spots = among.flatMap(id => { const at = poseOf(id, time); return at ? [{ id, at }] : []; });
    if (!spots.length) return undefined;
    const cx = spots.reduce((sum, spot) => sum + spot.at.x, 0) / spots.length, cz = spots.reduce((sum, spot) => sum + spot.at.z, 0) / spots.length;
    return spots.sort((a, b) => dist(a.at, { x: cx, z: cz }) - dist(b.at, { x: cx, z: cz }))[0]!.id;
  };
  const nearest = (id: string, time: number, within: number) => {
    const at = poseOf(id, time);
    if (!at) return undefined;
    return actors.filter(other => other !== id).map(other => ({ other, d: dist(poseOf(other, time) ?? { x: 1e9, z: 1e9 }, at) })).filter(entry => entry.d <= within).sort((a, b) => a.d - b.d)[0]?.other;
  };
  const inputs: (StageShotInput & { start: number; seconds: number })[] = [];
  const push = (input: StageShotInput & { start: number; seconds: number }) => {
    const last = inputs.at(-1);
    // 无台词的碎镜头并进上一镜，保留简短应答的说话人和字幕。
    if (input.seconds < 1 && !input.line && last) { last.seconds = round(last.seconds + input.seconds); return; }
    // 同一个人连着走的跟拍接着拍（不切出跳切），但一镜不超过14秒；其他镜头不合并，免得一个全景挂一两分钟。
    if (last && input.move === "跟拍" && last.move === "跟拍" && last.who === input.who && last.size === input.size && last.seconds + input.seconds <= 14 * pace && Math.abs(last.start + last.seconds - input.start) < 0.05) { last.seconds = round(last.seconds + input.seconds); return; }
    inputs.push({ ...input, start: round(input.start), seconds: round(input.seconds) });
  };
  // 没有台词的一段：有人走动就跟拍（一个人中景跟、几个人全景跟），有人做动作就拍他；都没有（站着等、听）就在
  // 群像全景、人群里的中景、近景之间轮换，每镜不超过7秒。
  // 没台词时每镜几秒：长戏7秒左右，十几秒的短戏缩到2.5秒，关键动作（坐上凳子、开枪、倒地）各自有一镜。
  const piece = Math.max(2.5, Math.min(7, end / 5)) * pace;
  // 没有台词的一段：先按动作切——谁在做动作（坐上凳子、举手、开枪、倒地、拾取）就给谁一镜；动作之间有人走就跟拍他，没人动就在全景和人群里的中景、近景之间轮换。
  const quiet = (from: number, to: number) => {
    let time = from, turn = 0;
    while (to - time > 0.05) {
      let stop = Math.min(to, time + piece);
      if (to - stop < 2.5) stop = to;
      const overlap = (beat: { start: number; end: number }) => Math.min(stop, beat.end) - Math.max(time, beat.start);
      const moverIds = [...new Set(moves.filter(beat => overlap(beat) > 0.3).sort((a, b) => overlap(b) - overlap(a)).map(beat => beat.objectId))];
      if (moverIds.length) {
        const who = moverIds.length === 1 ? moverIds[0]! : centerActor(time, moverIds)!;
        push({ who: name(who), size: moverIds.length > 1 || turn % 2 === 1 ? "全景" : "中景", move: "跟拍", start: time, seconds: stop - time });
      } else {
        const center = centerActor(time);
        const at = center ? poseOf(center, time) : undefined;
        const group = at ? actors.filter(id => dist(poseOf(id, time) ?? { x: 1e9, z: 1e9 }, at) < 6) : [];
        const pickId = group.length ? group[turn % group.length]! : center;
        const kind = turn % 3;
        if (kind === 0 || !pickId) push({ ...(center ? { who: name(center) } : {}), size: "全景", start: time, seconds: stop - time });
        else push({ who: name(pickId), size: kind === 1 ? "中景" : "近景", start: time, seconds: stop - time });
      }
      time = stop; turn++;
    }
  };
  const fill = (from: number, to: number) => {
    // 同一个人挨着的几个动作（举手接开枪）合成一段。
    const acts: { objectId: string; start: number; end: number }[] = [];
    for (const beat of actions.filter(item => item.end > from + 0.2 && item.start < to - 0.2)) {
      const same = acts.findLast(item => item.objectId === beat.objectId);
      if (same && beat.start - same.end < 0.8) same.end = Math.max(same.end, beat.end); else acts.push({ objectId: beat.objectId, start: beat.start, end: beat.end });
    }
    acts.sort((a, b) => a.start - b.start);
    let time = from;
    for (const [index, act] of acts.entries()) {
      if (act.end <= time + 0.2) continue;
      const begin = Math.max(time, act.start);
      if (begin - time >= 1) quiet(time, begin);
      const shotStart = begin - time < 1 ? time : begin;
      // 动作结束后留一点反应，随后有人走动就接回跟拍，避免短手势占掉后面整段走位。
      const next = acts.slice(index + 1).find(other => other.objectId !== act.objectId && other.end > shotStart + 1);
      const nextMove = moves.find(move => move.end > act.end + 0.6 && move.start < to);
      const resume = nextMove ? Math.max(nextMove.start, act.end + 0.35) : to;
      const stop = Math.min(to, Math.max(shotStart + 1, Math.min(next?.start ?? to, resume)));
      if (stop - shotStart < 0.3) continue;
      push({ who: name(act.objectId), size: "中景", start: shotStart, seconds: stop - shotStart });
      time = stop;
    }
    if (to - time > 0.05) quiet(time, to);
  };
  const talks = beats.talks.filter(talk => !focus || focus.has(talk.objectId));
  let cursor = 0;
  // 有人一开场就在做动作时，直接跟着动作拍，不让片头大全景吃掉整段表演。
  const first = Math.min(talks[0]?.start ?? end, actions[0]?.start ?? end, moves[0]?.start ?? end);
  const opening = Math.min(5 * pace, first, end * 0.35);
  if (opening >= 1.5) {
    const center = centerActor(0);
    push({ ...(center ? { who: name(center) } : {}), size: "大全景", angle: "俯拍", start: 0, seconds: opening });
    cursor = opening;
  }
  for (const [index, talk] of talks.entries()) {
    const next = talks[index + 1];
    const start = Math.max(cursor, talk.start);
    // 两人抢话（with:true同时说）时切到后开口的人。
    const stop = Math.min(talk.end, next && next.start > start ? next.start : talk.end);
    if (stop - start < 0.3) continue;
    if (start > cursor + 0.05) fill(cursor, start);
    const speaker = name(talk.objectId);
    const listenerId = talk.target && talk.target !== talk.objectId && actors.includes(talk.target) ? talk.target : nearest(talk.objectId, start, 5);
    const listener = listenerId ? name(listenerId) : undefined;
    const length = stop - start;
    if (length <= 9 * pace || !listener) push({ who: speaker, size: length < 2.5 ? "中景" : "近景", ...(listener ? { side: `过肩:${listener}` } : {}), start, seconds: length, ...(talk.text ? { line: `${speaker}：${talk.text}` } : {}) });
    else {
      // 长台词：说话的人过肩近景 → 听的人反应 → 说话的人中景，不一个机位拍十几秒。
      const a = round(length * 0.55), b = Math.min(2.5, round(length * 0.2));
      push({ who: speaker, size: "近景", side: `过肩:${listener}`, start, seconds: a, ...(talk.text ? { line: `${speaker}说「${talk.text}」` } : {}) });
      push({ who: listener, size: "近景", side: `过肩:${speaker}`, start: start + a, seconds: b });
      push({ who: speaker, size: "中景", start: start + a + b, seconds: length - a - b });
    }
    cursor = stop;
  }
  if (end - cursor > 0.05) {
    // 最后6秒里还有动作、台词（开枪、倒地这种高潮）就不加大全景收尾，最后一镜拍到结果。
    const climax = [...beats.acts, ...beats.talks].some(beat => beat.end > end - 6);
    const closing = end - cursor >= 6 && !climax ? 2.5 * pace : 0;
    fill(cursor, end - closing);
    if (closing) { const center = centerActor(end - closing); push({ ...(center ? { who: name(center) } : {}), size: "大全景", angle: "俯拍", move: "升", start: end - closing, seconds: closing }); }
  }
  return { inputs: inputs.filter(input => input.seconds >= 0.3), end, lines: talks.length };
}

/** 不同机位的镜头段首尾只差零点几秒的重叠（取整、手动改时长留下的）：前一段收到后一段开头，成片里不再冒出0.1秒的碎镜头、镜号重复的一行。 */
export function tidyShotOverlaps(cameras: readonly SceneCamera[]) {
  const all = cameras.flatMap(camera => (camera.shots ?? []).map(shot => ({ cameraId: camera.id, shot })));
  const trims = new Map<string, number>();
  for (const a of all) for (const b of all) {
    if (a.cameraId === b.cameraId || a.shot.start >= b.shot.start || a.shot.end <= b.shot.start) continue;
    const overlap = a.shot.end - b.shot.start;
    if (overlap > 0.3 + 1e-6 || b.shot.start - a.shot.start < 0.2 || a.shot.end > b.shot.end) continue;
    trims.set(a.shot.id, Math.min(trims.get(a.shot.id) ?? Infinity, b.shot.start));
  }
  if (!trims.size) return [...cameras];
  return cameras.map(camera => ({ ...camera, shots: camera.shots?.map(shot => trims.has(shot.id) ? { ...shot, end: round(trims.get(shot.id)!) } : shot) }));
}

/** 机位看得见注视点：沿视线打三维射线，中间没有布景、墙、家具挡着（机位钻进墙里也会被挡）。 */
export function cameraClear(sight: (aim: { x: number; y: number; z: number }, camera: { x: number; y: number; z: number }) => boolean, aim: { x: number; y: number; z: number }, position: { x: number; y: number; z: number }) {
  return !sight(aim, position);
}
function clearCameraPosition(sight: (aim: { x: number; y: number; z: number }, camera: { x: number; y: number; z: number }) => boolean, aim: { x: number; y: number; z: number }, position: { x: number; y: number; z: number }, angles: readonly number[], stay?: (camera: { x: number; z: number }) => boolean) {
  const dx = position.x - aim.x, dz = position.z - aim.z;
  // 电梯、走廊这种窄地方一直往人跟前收，最近约0.8米。
  const span = Math.hypot(dx, dz) || 1;
  // stay：转机位别转到轴线另一侧；同侧都被挡住时才退回第一个看得见的（被挡住比越轴更没法用）。
  let fallback: typeof position | undefined;
  for (const scale of [1, 0.78, 0.6, 0.45, 0.32, 0.22, 0.15].filter(value => value === 1 || span * value >= 0.8)) for (const degrees of angles) {
    const a = degrees * Math.PI / 180;
    const next = { x: aim.x + (dx * Math.cos(a) + dz * Math.sin(a)) * scale, y: aim.y + (position.y - aim.y) * Math.max(scale, 0.5), z: aim.z + (-dx * Math.sin(a) + dz * Math.cos(a)) * scale };
    if (sight(aim, next)) continue;
    if (!stay || stay(next)) return next;
    fallback ??= next;
  }
  return fallback ?? position;
}

export type StageShotInput = { who?: string; size?: string; angle?: string; side?: string; move?: string; seconds?: number; start?: number; line?: string };
const sizeDistance: Record<SizeKind, number> = { extremeWide: 18, wide: 7, medium: 3.4, close: 2, closeUp: 1.3 };
const sizeSeconds: Record<SizeKind, number> = { extremeWide: 4, wide: 4, medium: 3.5, close: 3, closeUp: 2.5 };
const aimHeight: Record<SizeKind, number> = { extremeWide: 0.5, wide: 0.52, medium: 0.73, close: 0.84, closeUp: 0.92 };

/** 按“拍谁、景别、角度、哪一侧、运镜”摆镜头：同一个人同景别同一侧的镜头放在同一台机位上，按顺序接在 startAt 后面。 */
export function planExplicitShots(document: SceneDocument, shots: readonly StageShotInput[], options: { createId: () => string; startAt: number; view: CameraFraming; geometry?: StageGeometry; prefix?: string; bySubject?: boolean }) {
  const labels = stageLabels(document);
  const cameras: SceneCamera[] = [...(document.cameras ?? [])];
  const prefix = options.prefix ?? "镜头·";
  const created: number[] = [];
  const createdSubject = new Map<number, string | undefined>();
  const notes: string[] = [], done: string[] = [];
  const front = getTopShotFront(cameras) + 1;
  const sight = sightProbeFor(document, options.geometry);
  let cursor = options.startAt;
  const byKey = new Map<string, number>();
  // 180°轴线：这一镜开始时两人（下面的 pair）的连线；之前最近一个明确站在某一侧的镜头在哪一侧，新机位（没点名左右、背面的）就站哪一侧。
  // 都按各自那一刻的实际站位算（人走动后初始站位的连线已经不准）。
  const mirror = (axis: readonly [P, P], p: { x: number; y: number; z: number }) => {
    const [a, b] = axis, length = Math.max(0.01, dist(a, b)), ux = (b.x - a.x) / length, uz = (b.z - a.z) / length;
    const along = (p.x - a.x) * ux + (p.z - a.z) * uz, fx = a.x + ux * along, fz = a.z + uz * along;
    return { x: r2(2 * fx - p.x), y: p.y, z: r2(2 * fz - p.z) };
  };
  // 镜头里一直在拍的人：越轴检查按跟拍最多的两个人判断，正好是两个人时就按这两人守轴线。
  const filmedPeople = (extra?: string) => [...new Set([...cameras.flatMap(camera => [camera.track?.objectId, ...(camera.shots ?? []).map(shot => shot.track?.objectId)]), extra])].map(id => document.objects.find(item => item.id === id)).filter((item): item is SceneObject => !!item && isPersonShape(item));
  // 越轴的参照：往前找最近一个明确站在两人连线某一侧的镜头，按它那一刻两人的站位量（压在轴线上的中性镜头跳过）——和越轴检查同一个判法；
  // 人走动后连线会转向，拿这一刻的连线去量上一镜的机位会量反。
  const sideBefore = (time: number, a: string, b: string) => {
    for (const shot of cameras.flatMap(camera => (camera.shots ?? []).filter(shot => shot.end <= time + 0.05)).sort((x, y) => y.end - x.end || (y.front ?? 0) - (x.front ?? 0))) {
      const axis = [stagePoseAt(document, a, shot.start)!.at, stagePoseAt(document, b, shot.start)!.at] as const;
      const side = dist(axis[0], axis[1]) > 0.3 ? sideOf(axis, shot.frame.position) : 0;
      if (Math.abs(side) >= 0.3) return side;
    }
    return 0;
  };
  for (const [index, input] of shots.entries()) {
    const tag = `第${index + 1}个镜头`;
    const subject = input.who ? resolveStageRef(document, input.who, { kind: "actor", labels }) ?? resolveStageRef(document, input.who, { labels }) : undefined;
    if (input.who && !subject) notes.push(`${tag}：场景里没有“${input.who}”，改拍全景`);
    const [, size, sizeName] = parseShotSize(input.size) ?? (subject ? sizeWords[4]! : sizeWords[1]!);
    if (input.size && !parseShotSize(input.size)) notes.push(`${tag}：不认识景别“${input.size}”，用${sizeName}（可用：大全景、全景、中景、近景、特写）`);
    const start = Number.isFinite(input.start) ? Math.max(0, input.start!) : cursor;
    const seconds = input.seconds && input.seconds >= 0.3 ? input.seconds : input.line ? estimateLineSeconds(input.line) + 0.3 : sizeSeconds[size];
    const end = round(start + seconds);
    let take: CameraTake;
    let key = "establish";
    if (!subject) {
      take = { frame: { position: { ...options.view.position }, target: { ...options.view.target }, focalLength: options.view.focalLength } };
      // 没说拍谁的全景用当前视角。之前的镜头已经站定两人连线的一侧时，全景也站这一侧（不对就镜像过去）；
      // 还没有参照时，有戏的人大多背对这个视角（并排坐着朝控制台、朝讲台）就绕到他们前面拍：不拍一排后脑勺，后面拍脸的近景也和它在同一侧。被挡住就还用当前视角。
      const view = options.view.position, target = options.view.target;
      const filmed = filmedPeople();
      const axis = filmed.length === 2 ? [stagePoseAt(document, filmed[0]!.id, start)!.at, stagePoseAt(document, filmed[1]!.id, start)!.at] as const : undefined;
      const was = axis && dist(axis[0], axis[1]) > 0.3 ? sideBefore(start, filmed[0]!.id, filmed[1]!.id) : 0;
      if (axis && was && sideOf(axis, view) * Math.sign(was) < -0.3) {
        const other = clearCameraPosition(sight, target, mirror(axis, view), [0, 25, -25], camera => sideOf(axis, camera) * Math.sign(was) > -0.3);
        if (!sight(target, other)) take = { frame: { position: { x: r2(other.x), y: r2(other.y), z: r2(other.z) }, target: { ...target }, focalLength: options.view.focalLength } };
      }
      const people = was ? [] : getPerformanceTracks(document.life, document.objects, document.objectGroups).map(item => document.objects.find(object => object.id === item.objectId)).filter((object): object is SceneObject => !!object?.visible && isPersonShape(object)).map(object => stagePoseAt(document, object.id, start)!);
      const away = people.filter(pose => pose.facing.x * (view.x - pose.at.x) + pose.facing.z * (view.z - pose.at.z) < 0).length;
      if (people.length && away * 2 > people.length && !/[背后]/.test(input.side ?? "")) {
        const center = { x: people.reduce((sum, pose) => sum + pose.at.x, 0) / people.length, z: people.reduce((sum, pose) => sum + pose.at.z, 0) / people.length };
        const aim = { x: center.x, y: options.view.target.y, z: center.z };
        const front = clearCameraPosition(sight, aim, { x: 2 * center.x - view.x, y: view.y, z: 2 * center.z - view.z }, [0, 25, -25, 50, -50]);
        if (!sight(aim, front)) take = { frame: { position: { x: r2(front.x), y: r2(front.y), z: r2(front.z) }, target: { x: r2(aim.x), y: r2(aim.y), z: r2(aim.z) }, focalLength: options.view.focalLength } };
      }
    } else {
      const pose = stagePoseAt(document, subject.id, start)!;
      const localHeight = footprintOf(subject.asset)?.height ?? 1.75;
      const height = localHeight * subject.scale.y;
      const aim = { x: pose.at.x, y: pose.y + height * aimHeight[size], z: pose.at.z };
      const yaw = yawOf(pose.facing);
      const side = input.side ?? "";
      let position: { x: number; y: number; z: number } | undefined;
      let axisPartner: SceneObject | undefined;
      if (/肩/.test(side)) {
        // 过肩：站在对手肩后、偏一点，越过他的肩膀拍主体的脸。
        const name = side.replace(/^过肩[:：]?|^过|的?肩.*$/g, "").trim();
        const named = name ? resolveStageRef(document, name, { kind: "actor", labels, exclude: subject.id }) : undefined;
        const other = named ?? document.objects.filter(item => item.visible && item.id !== subject.id && isStageActor(item)).sort((a, b) => dist(stagePoseAt(document, a.id, start)!.at, pose.at) - dist(stagePoseAt(document, b.id, start)!.at, pose.at))[0];
        const there = other ? stagePoseAt(document, other.id, start)!.at : undefined;
        if (other && there) {
          const d = norm(there.x - pose.at.x, there.z - pose.at.z), lateral = dirOf(yawOf(d) - 90);
          const otherHeight = (footprintOf(other.asset)?.height ?? 1.75) * other.scale.y;
          position = { x: there.x + d.x * 0.75 + lateral.x * 0.38, y: pose.y + otherHeight * 0.9, z: there.z + d.z * 0.75 + lateral.z * 0.38 };
          key = `${subject.id}|ots|${other.id}`;
          axisPartner = other;
        } else notes.push(`${tag}：没有可以过肩的对手，改成正面`);
      }
      if (!position) {
        const offset = /背|后/.test(side) ? 180 : /左/.test(side) ? 90 : /右/.test(side) ? -90 : /侧/.test(side) ? 90 : 20;
        const dir = dirOf(yaw + offset);
        const lift = size === "extremeWide" ? 4 : size === "wide" ? 1 : size === "medium" ? 0.25 : 0.05;
        position = { x: aim.x + dir.x * sizeDistance[size], y: aim.y + lift, z: aim.z + dir.z * sizeDistance[size] };
        key = `${subject.id}|${offset}|${size}`;
      }
      // 没点名左右、背面的机位不越轴：和之前的镜头站在两人连线的同一侧（过肩就换到对手的另一个肩膀）。
      // 轴线两人：过肩的对手；镜头一直在拍的正好是两个人时就是这两人（越轴检查也按这两人判，离得远也算）；否则离他最近（4米内）的人。
      const filmed = filmedPeople(subject.id);
      const nearest = document.objects.filter(item => item.visible && item.id !== subject.id && isStageActor(item)).map(item => ({ item, at: stagePoseAt(document, item.id, start)!.at })).filter(entry => dist(entry.at, pose.at) < 4).sort((a, b) => dist(a.at, pose.at) - dist(b.at, pose.at))[0]?.item;
      const pair = axisPartner ? [subject, axisPartner] : filmed.length === 2 ? filmed : nearest ? [subject, nearest] : undefined;
      let stay: ((camera: P) => boolean) | undefined;
      if (pair && !/[左右背后]/.test(side)) {
        const axis = [stagePoseAt(document, pair[0]!.id, start)!.at, stagePoseAt(document, pair[1]!.id, start)!.at] as const;
        const was = sideBefore(start, pair[0]!.id, pair[1]!.id), now = sideOf(axis, position);
        if (dist(axis[0], axis[1]) > 0.3 && was) {
          const crossing = Math.abs(now) >= 0.3 && Math.sign(was) !== Math.sign(now);
          const flipped = crossing ? mirror(axis, position) : position;
          // 镜像过去会转到主体背后（人走动后脸朝向了轴线另一侧，近景只拍到后脑勺）：改放到两人连线上、他脸朝的那一头，
          // 压在轴线上的中性机位不算哪一侧，看得见脸也不越轴。
          const facing = (p: P) => (p.x - pose.at.x) * pose.facing.x + (p.z - pose.at.z) * pose.facing.z;
          if (crossing && pair.includes(subject) && size !== "wide" && size !== "extremeWide" && facing(position) > 0 && facing(flipped) < 0) {
            const along = norm(axis[1].x - axis[0].x, axis[1].z - axis[0].z), toward = pose.facing.x * along.x + pose.facing.z * along.z >= 0 ? 1 : -1;
            const reach = Math.hypot(position.x - pose.at.x, position.z - pose.at.z);
            position = { x: pose.at.x + along.x * toward * reach, y: position.y, z: pose.at.z + along.z * toward * reach };
          } else position = flipped;
          stay = camera => sideOf(axis, camera) * Math.sign(was) > -0.3;
        }
      }
      // 视线被墙、柜子、屏风挡住或机位钻进家具：绕主体转（过肩只往前收、点名左右背面的只小转），再往跟前收；转的时候不转到轴线另一侧。
      position = clearCameraPosition(sight, aim, position, /肩/.test(side) ? [0] : /[左右背后侧]/.test(side) ? [0, 20, -20] : [0, 25, -25, 50, -50, 80, -80], stay);
      take = applyTakeSize({ frame: { position: { x: r2(position.x), y: r2(Math.max(0.3, position.y)), z: r2(position.z) }, target: { x: r2(aim.x), y: r2(aim.y), z: r2(aim.z) }, focalLength: 35 } }, size, height);
      const moving = pose.moving || stagePoseAt(document, subject.id, (start + end) / 2)?.moving || stagePoseAt(document, subject.id, end - 0.05)?.moving;
      // 取景用世界高度，跟踪点由视口 localToWorld，不能再乘一次人物缩放。
      take.track = { objectId: subject.id, point: { x: 0, y: r2(localHeight * aimHeight[size]), z: 0 }, mode: moving ? "follow" : "aim", smooth: moving ? 0.2 : 0.35 };
    }
    const angle = parseShotAngle(input.angle);
    if (input.angle && !angle) notes.push(`${tag}：不认识角度“${input.angle}”（平视、俯拍、仰拍、顶拍、倾斜）`);
    if (angle) take = applyTakeAngle(take, angle);
    const move = parseShotMove(input.move);
    if (input.move && !move) notes.push(`${tag}：不认识运镜“${input.move}”，用固定机位（可用：推、拉、左移、右移、升、降、左摇、右摇、环绕、变焦、跟拍、手持）`);
    if (move === "follow") { if (take.track) take.track = { ...take.track, mode: "follow", smooth: 0.2 }; else notes.push(`${tag}：跟拍要指定拍谁（who）`); }
    else if (move === "handheld") take = { ...take, shake: 0.35 };
    else if (move) take = applyDirectedMove(take, move, options.createId, seconds, sight);
    key = options.bySubject ? subject?.id ?? "establish" : `${key}|${angle ?? ""}|${move ?? ""}`;
    // 按人分机位时，紧挨着的两镜拍同一个人就换到他的第二台机位：同一台机位上首尾相接的两段在成片行里会合成一段、共用一个镜号。
    if (options.bySubject && byKey.has(key) && (cameras[byKey.get(key)!]!.shots ?? []).some(other => Math.abs(other.end - start) < 0.05)) key += "|b";
    const shot = { ...take, id: options.createId(), start: round(start), end, front, ...(input.line ? { note: input.line.slice(0, 500) } : {}) };
    const free = (index: number) => !(cameras[index]!.shots ?? []).some(other => other.start < end - 0.001 && other.end > start + 0.001) && (cameras[index]!.shots ?? []).length < 64;
    let cameraIndex = byKey.get(key);
    if (cameraIndex === undefined || !free(cameraIndex)) {
      // 机位用满（文档最多24台）：镜头段各自带取景、运镜和跟拍，挂到这次新建的机位上（优先同一个人的），镜头数就不受24台限制。
      const reuse = cameras.length >= 24 ? created.filter(free).sort((a, b) => Number(createdSubject.get(b) === subject?.id) - Number(createdSubject.get(a) === subject?.id))[0] : undefined;
      if (reuse !== undefined) {
        cameraIndex = reuse;
        // 挂到别的景别、别的人的机位上：机位名去掉景别（同一个人）或改成通用名，镜头表里不再写着“大全景”拍的却是近景。
        const same = createdSubject.get(reuse) === subject?.id;
        const label = subject ? labels.get(subject.id) : undefined;
        cameras[reuse] = { ...cameras[reuse]!, name: (same && label ? `${prefix}${label}` : `${prefix}多景别`).slice(0, 160) };
      }
      else {
        const name = subject ? options.bySubject ? `${prefix}${labels.get(subject.id)}${key.endsWith("|b") ? "·二机位" : ""}` : `${prefix}${labels.get(subject.id)}·${sizeName}${/肩/.test(input.side ?? "") ? "过肩" : ""}` : `${prefix}全景交代`;
        cameras.push({ id: options.createId(), name: name.slice(0, 160), frame: take.frame, shots: [] });
        cameraIndex = cameras.length - 1;
        byKey.set(key, cameraIndex);
        created.push(cameraIndex);
        createdSubject.set(cameraIndex, subject?.id);
      }
    }
    const camera = cameras[cameraIndex]!;
    cameras[cameraIndex] = { ...camera, shots: [...(camera.shots ?? []), shot].sort((a, b) => a.start - b.start) };
    done.push(`${r2(start)}–${r2(end)}秒 ${subject ? labels.get(subject.id) : "全景"} ${sizeName}${angle ? "·" + input.angle : ""}${move ? "·" + input.move : ""}${input.line ? `「${input.line.slice(0, 20)}」` : ""}`);
    cursor = Math.max(cursor, end);
  }
  if (cameras.length > 24) throw new Error("机位最多24个：镜头太多了，请分几次摆，或先用clear清掉旧镜头");
  return { cameras: cameras.map(camera => cameraTrackSchema.parse(camera)), notes, done, end: cursor };
}

// 主观镜头跟随观察者的实际头骨。镜头向视线前方离开头壳，保留眼下的手臂和近物。
export function frameFirstPerson(document: SceneDocument, time: number, observer: SceneObject, focus?: SceneObject, hands = false): CameraTake {
  const actor = stagePoseAt(document, observer.id, time)!;
  const scale = observer.scale.y;
  const head = new Vector3(actor.at.x, actor.y + (1.605 - (actor.seated ?? 0) * 0.42) * scale, actor.at.z);
  const forward = new Vector3(actor.facing.x, 0, actor.facing.z);
  const other = focus && stagePoseAt(document, focus.id, time);
  const person = focus && isPersonShape(focus);
  const aim = head.clone().addScaledVector(forward, (hands ? 0.37 : 3) * scale);
  aim.y -= (hands ? 0.26 : 0.16) * scale;
  const horizontal = other ? dist(actor.at, other.at) : 0;
  if (focus && other && (person || horizontal > scale * 0.24)) {
    const shape = !person && footprintOf(focus.asset);
    const surface = shape && Math.max(shape.depth * focus.scale.z, shape.width * focus.scale.x) > 0.72 && other.y + shape.height * focus.scale.y < head.y;
    const level = person ? 1.46 - (other.seated ?? 0) * 0.42 : shape ? shape.height * (surface ? 1 : 0.52) : 0.26;
    aim.set(other.at.x, other.y + level * focus.scale.y, other.at.z);
    const look = aim.clone().sub(head).setY(0);
    if (look.lengthSq() > 0.01) forward.copy(look.normalize());
  }
  const eye = head.clone().addScaledVector(forward, scale * (hands ? 0.15 : 0.17));
  eye.y += scale * 0.02;
  if (eye.distanceToSquared(aim) < 0.01) aim.addScaledVector(forward, 0.48 * scale);
  const xyz = (p: Vector3) => ({ x: p.x, y: p.y, z: p.z });
  const frame = { position: xyz(eye), target: xyz(aim), focalLength: hands ? 15 : eye.distanceTo(aim) < 1.4 ? 20 : 27 };
  if (focus && person && other?.moving && !actor.moving) {
    return { frame, track: { objectId: focus.id, mode: "aim", headOffset: { x: 0, y: -0.145, z: 0 }, smooth: 0.055, stabilize: 0.22 } };
  }
  const headOffset = xyz(aim.clone().sub(head).divideScalar(scale));
  return { frame, track: { objectId: observer.id, mode: "follow", headOffset, smooth: 0, stabilize: 0.12 } };
}

// 物件必须与演员同时入画。保留前景肩部，观众能沿手势看到发现的东西，否则沿用表演镜。
export function frameSightline(document: SceneDocument, time: number, actor: SceneObject, prop: SceneObject, sight: ReturnType<typeof createSightProbe>) {
  const pose = stagePoseAt(document, actor.id, time);
  const print = footprintOf(prop.asset);
  if (!pose || pose.moving || !print || !prop.visible) return;
  const aspect = filmFormats[document.film?.format ?? "16:9"];
  const head = new Vector3(pose.at.x, pose.y + (1.59 - (pose.seated ?? 0) * 0.42) * actor.scale.y, pose.at.z);
  const goal = new Vector3(prop.position.x, prop.position.y + print.height * prop.scale.y * 0.54, prop.position.z);
  const forward = goal.clone().sub(head).setY(0);
  const gap = forward.length();
  if (gap < 3.6) return;
  forward.normalize();
  if (forward.x * pose.facing.x + forward.z * pose.facing.z < 0.46) return;
  const right = new Vector3(-forward.z, 0, forward.x);
  const others = document.objects.filter(o => o.id !== actor.id && o.visible && isPersonShape(o))
    .map(o => stagePoseAt(document, o.id, time)!.at);
  const focalLength = 38;
  const half = getFilmFrameHeight(aspect) / (2 * focalLength);
  const lens = new PerspectiveCamera(Math.atan(half) * 360 / Math.PI, aspect, 0.04, 1000);
  for (const reach of [2.25, 1.65, 3.15]) for (const side of [1, -1]) {
    const eye = head.clone().addScaledVector(forward, -reach).addScaledVector(right, side * half * aspect * reach * 0.94);
    eye.y += 0.16;
    const aim = eye.clone().lerp(goal, Math.min(0.8, reach * 3 / (gap + reach)));
    aim.addScaledVector(right, -side * reach * half * aspect * 0.53);
    lens.position.copy(eye);
    lens.lookAt(aim);
    lens.updateMatrixWorld();
    const near = head.clone().project(lens), far = goal.clone().project(lens);
    if (Math.abs(near.x) > 0.8 || Math.abs(near.y) > 0.68 || Math.abs(far.x) > 0.65 || Math.abs(near.x - far.x) < 0.38) continue;
    if (others.some(p => {
      const point = new Vector3(p.x, head.y, p.z).project(lens);
      return Math.abs(point.z) < 1 && (Math.abs(point.x - far.x) < 0.22 || Math.abs(point.x - near.x) < 0.18 && point.z < near.z);
    })) continue;
    if (sight(head, eye) || sight(goal, eye, prop.id)) continue;
    const point = (v: Vector3) => ({ x: v.x, y: v.y, z: v.z });
    return { position: point(eye), target: point(aim), focalLength };
  }
}

type FramingIntent = { size?: SizeKind; side?: string; follow?: boolean; neighbor?: CameraShot; keepAxis?: boolean; inHand?: string };

// ACT: 取表演轨上七个时刻的实际站位。每个候选机位须同时容纳动作两端，且尽量让同框角色分开。
// 取景在生成和改镜时一次算好。跳切、拖时间轴和导出都读普通可编辑机位，不依赖实时追目标。
export function frameActors(document: SceneDocument, shot: Pick<CameraShot, "start" | "end">, ids: string[], intent: FramingIntent, sight: ReturnType<typeof createSightProbe>): CameraTake | undefined {
  const actors = ids.map(id => document.objects.find(o => o.id === id && o.visible)).filter((o): o is SceneObject => !!o);
  if (!actors.length) return;
  const aspect = filmFormats[document.film?.format ?? "16:9"];
  const props = new Map(actors.filter(o => !isPersonShape(o)).map(o => [o.id, footprintOf(o.asset)]));
  const holder = intent.inHand && document.objects.find(o => o.id === intent.inHand);
  const grip = holder ? stagePoseAt(document, holder.id, (shot.start + shot.end) / 2) : undefined;
  const sampleAt = (t: number) => actors.map(actor => {
    const pose = stagePoseAt(document, actor.id, shot.start + (shot.end - shot.start) * t)!;
    const prop = props.get(actor.id);
    const height = prop ? prop.height * actor.scale.y : (1.76 - (pose.seated ?? 0) * 0.42) * actor.scale.y;
    const radius = prop ? Math.max(0.16, Math.hypot(prop.width * actor.scale.x, prop.depth * actor.scale.z) / 2) : 0;
    if (prop && holder && grip) {
      // 画幅覆盖支撑面到胸前的取放行程，视点偏到持物手一侧，避开桌沿。
      const facing = dirOf(yawOf(grip.facing) - 56);
      const upper = Math.max(pose.y + height, grip.y + holder.scale.y * 1.41 + height * 0.5);
      return { ...pose.at, y: pose.y - 0.1, facing, height: upper - pose.y + 0.21,
        radius: radius + 0.22 * holder.scale.y, propId: actor.id, t };
    }
    return { ...pose.at, y: pose.y, facing: pose.facing, height, radius, propId: prop ? actor.id : undefined, t };
  });
  const samples = [0, 0.15, 0.32, 0.5, 0.68, 0.85, 1].map(sampleAt);
  const centers = samples.map(points => ({
    x: points.reduce((n, p) => n + p.x, 0) / points.length, z: points.reduce((n, p) => n + p.z, 0) / points.length,
  }));
  const extra = document.objects.filter(o => o.visible && isPersonShape(o) && !ids.includes(o.id));
  const midTime = (shot.start + shot.end) / 2;
  const bystanders = extra.map(o => ({ id: o.id, ...stagePoseAt(document, o.id, midTime)!.at }));
  const gestures = getPerformanceTracks(document.life, document.objects, document.objectGroups)
    .filter(t => t.enabled !== false && ids.includes(t.objectId))
    .flatMap(t => (t.clips ?? []).filter(c => c.kind === "pose" && c.enabled !== false && c.start < shot.end - 0.05 && c.start + getPerformanceClipDuration(c) > shot.start + 0.05)
      .map(c => ({ name: c.name, actor: t.objectId, at: c.start + getPerformanceClipDuration(c) * 0.57 })));
  const reach = gestures.find(step => /指向|伸手|推门|握手|拿起|放回/.test(step.name));
  const reachHand = !!reach;
  const handFacing = reach && stagePoseAt(document, reach.actor, Math.min(shot.end, Math.max(shot.start, reach.at)))?.facing;
  const actions = gestures.map(step => step.name).join(" ");
  const liftHand = /举手|挥臂|投掷/.test(actions);
  const handDetail = /抬腕|挥手|拍手|抱拳|摊手|打拍子|抬手|收手|伏案查看|拿起|放回/.test(actions);
  const bend = /鞠躬|弯腰|撑膝|喘气|起身|坐下|蹲下|探身/.test(actions);
  const first = centers[0]!, last = centers.at(-1)!;
  const insert = props.size === actors.length && actors.length === 1 && samples[0]![0]!.height < 0.6;
  const follow = intent.follow !== false && dist(first, last) > (insert ? 1.12 : props.size === actors.length ? 4 : 1.15);
  // 跟小物件时保留它在画面内的一段相对位移，观众才能看到运动方向和起止接触。
  const fraction = follow ? insert ? 0.7 : 1 : 0;
  const dx = fraction * (last.x - first.x), dz = fraction * (last.z - first.z);
  const points = samples.flat();
  const progress = (t: number) => insert ? t * t * (3 - 2 * t) : t;
  // 远距离跟拍时固定七个时间点会跨过窄的前景。按最快的演员补查中途视线，不改变构图的权重。
  const sightPoints = points.slice();
  if (follow) for (const [i, group] of samples.slice(1).entries()) {
    const before = samples[i]!;
    const length = Math.max(...group.map((p, j) => dist(p, before[j]!)));
    // ACT: 每段最多补五个时刻，限制多人、长路径的射线开销。
    const steps = Math.min(6, Math.ceil(length / 0.32), Math.ceil((shot.end - shot.start) * (group[0]!.t - before[0]!.t) * 24));
    for (let j = 1; j < steps; j++) sightPoints.push(...sampleAt(before[0]!.t + (group[0]!.t - before[0]!.t) * j / steps));
  }
  const middle = samples[3]!;
  const anchor = { x: points.reduce((n, p) => n + p.x - progress(p.t) * dx, 0) / points.length,
    z: points.reduce((n, p) => n + p.z - progress(p.t) * dz, 0) / points.length };
  const size = intent.size ?? (follow ? "wide" : "medium");
  const near = !props.size && !reachHand && !liftHand && !handDetail && !bend && (size === "close" || size === "closeUp");
  const body = !!props.size || /脚尖轻推/.test(actions) || size === "wide" || size === "extremeWide";
  const y = points.reduce((sum, p) => sum + p.y + (insert ? Math.max(0.21, p.height / 2) :
    p.height * (near ? 0.855 : body ? 0.52 : liftHand || handDetail ? 0.77 : 0.71)), 0) / points.length;
  const faces = reachHand ? samples[4]! : middle;
  const face = faces.reduce((d, p) => ({ x: d.x + p.facing.x, z: d.z + p.facing.z }), { x: 0, z: 0 });
  const pair = middle.length === 2 ? { x: middle[0]!.z - middle[1]!.z, z: middle[1]!.x - middle[0]!.x } : undefined;
  if (pair && pair.z < 0) { pair.x *= -1; pair.z *= -1; }
  const travelSide = insert && dist(first, last) > 0.25;
  // 小件贴地移动的首尾要留出接触它的手脚。离地插入镜保持原来的细节大小。
  const contact = travelSide && [samples[0]![0]!, samples.at(-1)![0]!].some(end => extra.some(actor => {
    const pose = stagePoseAt(document, actor.id, end.t ? shot.end : shot.start)!;
    return Math.abs(pose.y - end.y) < 0.34 && dist(pose.at, end) < 0.95 * actor.scale.y;
  }));
  const priorEye = intent.neighbor && sampleCameraTake(intent.neighbor, 1).position;
  const sign = travelSide && priorEye && sideOf([first, last], priorEye) < 0 ? -1 : 1;
  const direction = travelSide ? { x: sign * (first.z - last.z), z: sign * (last.x - first.x) }
    : Math.hypot(face.x, face.z) > 0.45 ? face : pair ?? { x: 0, z: 1 };
  const side = intent.side ?? "";
  const active = middle[0]!;
  const neighbor = intent.neighbor;
  const priorIds = neighbor?.subjectIds ?? (neighbor?.track?.objectId ? [neighbor.track.objectId] : []);
  const nearActors = bystanders.filter(p => dist(p, active) < 3.6).sort((a, b) => dist(a, active) - dist(b, active));
  const other = nearActors.find(p => priorIds.includes(p.id)) ?? nearActors[0];
  const partner = middle[1] ?? other;
  const partnerId = actors[1]?.id ?? other?.id;
  const relation = partner && partnerId && neighbor && (!follow && !side || intent.keepAxis) && priorIds.some(id => ids.includes(id) || id === partnerId);
  // 轴线以切点两侧的实际站位为准，走位跨越、转场和明确的机位指令可重新建立画面方向。
  let axisSign = 0;
  if (relation && dist(active, partner) > 0.35) {
    const after = neighbor.start >= shot.end - 0.01;
    const time = after ? neighbor.start : neighbor.end;
    const before = sampleCameraTake(neighbor, after ? 0 : 1);
    const a = stagePoseAt(document, actors[0]!.id, time)!.at;
    const b = stagePoseAt(document, partnerId, time)!.at;
    const offset = sideOf([a, b], before.position);
    if (Math.abs(offset) >= 0.22 && dist(a, b) > 0.35) axisSign = Math.sign(offset);
  }
  // 同向运动中有前后换位时，正面跟拍读不出谁在前。优先横向看运动，再用一点俯角分离远近两人。
  const travelDir = norm(dx, dz);
  const exchange = follow && !props.size && !/正面|背|后/.test(side) && actors.some((_, i) =>
    actors.slice(i + 1).some((_, j) => {
      const k = i + j + 1;
      const along = (p: P) => p.x * travelDir.x + p.z * travelDir.z;
      const change = samples.map(group => along(group[i]!) - along(group[k]!));
      return Math.min(...change) < -0.12 && Math.max(...change) > 0.12 &&
        [i, k].every(n => along(samples.at(-1)![n]!) - along(samples[0]![n]!) > 1.2);
    }));
  const offset = /背|后/.test(side) ? 180 : /左/.test(side) ? -64 : /右|侧/.test(side) ? 64 : 0;
  const axis = yawOf(follow && !travelSide && (!side || exchange) ? travelDir : direction) + (exchange ? Math.sign(offset) * 90 : offset);
  // 连续移动镜头沿用画面中的行进方向，避免换个机位后看成掉头。
  let screenDirection = 0;
  if (follow && !side && neighbor?.path && priorIds.some(id => ids.includes(id))) {
    const before = sampleCameraTake(neighbor, 0), after = sampleCameraTake(neighbor, 1);
    const aim = norm(after.position.x - after.target.x, after.position.z - after.target.z);
    const travel = (after.position.x - before.position.x) * aim.z - (after.position.z - before.position.z) * aim.x;
    if (Math.abs(travel) > 0.55) screenDirection = Math.sign(travel);
  }
  const height = getFilmFrameHeight(aspect);
  const lenses = near ? [55, 42, 32, 24] : [38, 30, 24, 19];
  const obstruction = (p: typeof points[number], camera: { x: number; y: number; z: number }) => {
    const blockedAt = (level: number) => sight({ x: p.x, y: p.y + level * p.height, z: p.z }, camera, p.propId);
    return (blockedAt(0.9) ? 12 : 0) + (!near && blockedAt(0.71) ? 6 : 0) + (follow && blockedAt(0.49) ? 2 : 0);
  };
  let best: CameraTake | undefined, score = Infinity, hidden = Infinity;
  for (const turn of [0, -24, 24, -46, 46, -73, 73, -90, 90, -105, 105, 145, 180]) {
    const dir = dirOf(axis + turn);
    const right = (p: P) => p.x * dir.z - p.z * dir.x;
    const depth = (p: P) => p.x * dir.x + p.z * dir.z;
    // 对每一对人检查投影间距，三人以上不能只检查前两位。手势还要让动作方向与视线错开。
    const overlaps = samples.map(group => {
      let loss = 0;
      for (const [i, a] of group.entries()) for (const b of group.slice(i + 1)) {
        const gap = Math.min(0.59, dist(a, b) * 0.8);
        const separation = Math.hypot(right(a) - right(b), exchange ? (depth(a) - depth(b)) * 0.47 : 0);
        loss += Math.max(0, gap - separation);
      }
      return loss;
    });
    // 路过一瞬的交叉可以保留，长时间重合的轮廓从斜侧分开。
    const overlap = Math.max(...overlaps) * 1.5 + overlaps.reduce((sum, v) => sum + v, 0) * 4.5 / samples.length;
    const lateral = follow ? right({ x: dx, z: dz }) / Math.hypot(dx, dz) : 0;
    const parallel = exchange ? Math.abs(depth(travelDir)) * 5
      : follow && !side && actors.length > 1 ? Math.max(0, 0.76 - Math.abs(lateral)) * 2.6 : 0;
    const reversal = Math.max(0, -lateral * screenDirection) * 3 + (travelSide && !side && Math.abs(turn) > 90 ? 5 : 0);
    const backside = /后|背/.test(side) ? 0 : points.reduce((sum, p) => sum + (p.propId ? 0 : Math.max(0, -depth(p.facing) - 0.04)), 0) / samples.length;
    const blocked = middle.some(p => bystanders.some(q => {
      const offset = { x: q.x - p.x, z: q.z - p.z };
      return Math.abs(right(offset)) < 0.47 && depth(offset) > 0 && depth(offset) < 3.6;
    }));
    const crossing = axisSign && partner ? Math.max(0, 0.17 - axisSign * (right(partner) - right(active))) : 0;
    const foreshortening = reachHand || handDetail || bend ? Math.max(0, Math.abs(depth(handFacing ?? faces[0]!.facing)) - (reachHand ? 0.38 : 0.72)) : 0;
    const travel = { x: last.x - first.x, z: last.z - first.z };
    const foreshortenedPath = props.size && !side && dist(first, last) > 0.38 ? Math.max(0, 0.8 - Math.abs(right(travel)) / dist(first, last)) * 2 : 0;
    const penalty = Math.abs(turn) / (side ? 44 : 105) + overlap + parallel + reversal + foreshortenedPath + backside * 2.3 + (blocked ? 4 : 0)
      + Math.min(6, crossing * 9) + foreshortening * (reachHand ? 9 : 3.5);
    if (penalty >= score) continue;
    for (const [i, focalLength] of lenses.entries()) {
      // 将每个角色头顶、肩宽、下边界分别投影到画幅，离镜头越近，留出的深度越大。
      let reach = grip ? 1.06 : insert ? 1.55 : 0.65;
      for (const p of points) {
        const relative = { x: p.x - anchor.x - progress(p.t) * dx, z: p.z - anchor.z - progress(p.t) * dz };
        const bottom = p.y + p.height * (near ? 0.68 : body ? -0.045 : handDetail ? 0.48 : 0.35);
        const top = p.y + p.height * (liftHand ? 1.18 : 1.054);
        const margin = size === "extremeWide" ? 1.55 : near ? 1.05 : 1.13;
        const width = p.radius || (near ? 0.26 : reachHand || liftHand ? 0.76 : 0.4);
        const radius = Math.max(Math.abs(y - bottom), top - y, (Math.abs(right(relative)) + width + (contact ? 0.49 : 0)) / aspect);
        reach = Math.max(reach, depth(relative) + 2 * radius * margin * focalLength / height);
      }
      const aim = { ...anchor, y };
      const shift = (p: typeof aim, t: number) => ({ x: p.x + t * dx, y: p.y, z: p.z + t * dz });
      // 竖幅双人横排时常被过多地面淹没。比较不同斜侧机位的实际画面占比，保留足够表演面积。
      const coverage = aspect < 1 && middle.length > 1 && !props.size && size !== "extremeWide"
        ? Math.min(...middle.map(p => p.height * focalLength / (height * Math.max(0.1, reach - depth({ x: p.x - anchor.x - dx * p.t, z: p.z - anchor.z - dz * p.t }))))) : 1;
      const value = penalty + i * 0.27 + Math.max(0, (body ? 0.48 : 0.64) - coverage) * 10;
      if (value >= score) break;
      // 低机位常能看见头而人物被桌台完全挡住。先测头、胸和走动时的髋部，再尝试提高机位。
      const elevation = exchange ? reach * 0.54 : 0;
      for (const lift of [0, 0.85, 1.55]) {
        const cost = value + lift * 0.7;
        if (cost >= score || lift && (near || reach < 1.6)) break;
        const eye = { x: aim.x + dir.x * reach, y: y + (body ? 0.17 : 0.045) + elevation + lift, z: aim.z + dir.z * reach };
        let obscured = 0;
        for (const p of sightPoints) {
          obscured += obstruction(p, shift(eye, progress(p.t)));
          if (cost + obscured >= score) break;
        }
        if (cost + obscured >= score) continue;
        const frame = { position: eye, target: aim, focalLength };
        best = follow ? { ...setCameraTakePath({ frame }, [eye, shift(eye, 1)]), aimEnd: shift(aim, 1), easing: insert ? "smooth" : "linear" } : { frame };
        hidden = obscured;
        score = cost + obscured;
      }
      if (!hidden && score <= value) break;
    }
  }
  if (follow && hidden > 0) {
    // 随行机位缺少净空时，试用能交代同一路径的定机，不能以空镜换运动。
    const stable = frameActors(document, shot, ids, { ...intent, follow: false, size: "wide" }, sight);
    if (stable) {
      let loss = 0;
      for (const p of sightPoints) {
        loss += obstruction(p, stable.frame.position);
        if (loss >= hidden) break;
      }
      // 一瞬的腰部遮挡不足以放弃整段跟拍。
      if (loss + 4 < hidden) return stable;
    }
  }
  return best;
}

export type StageShotEdit = { shot: number; who?: string; side?: string; size?: string; angle?: string; move?: string; seconds?: number; remove?: boolean; line?: string; reframe?: { x?: number; y?: number; zoom?: number } };
/** 按成片镜号改镜头：景别/角度/运镜套用界面同一套算法；改时长、删镜头后面的镜头整体前后挪（波纹剪辑）。 */
export function editProgramShots(document: SceneDocument, program: readonly ProgramRow[], edits: readonly StageShotEdit[], createId: () => string, geometry?: StageGeometry, keepAxis = false) {
  let cameras: SceneCamera[] = [...(document.cameras ?? [])];
  const sight = edits.some(edit => edit.move || edit.who || edit.side || edit.angle) ? sightProbeFor(document, geometry) : undefined;
  const notes: string[] = [], done: string[] = [];
  const targets = edits.map(edit => ({ edit, row: program.find(row => row.number === edit.shot) }));
  for (const { edit, row } of targets) if (!row?.shotId) notes.push(`没有第${edit.shot}镜（现在共${program.at(-1)?.number ?? 0}镜）`);
  const shift = (from: number, delta: number, skip?: string) => { cameras = cameras.map(camera => ({ ...camera, shots: camera.shots?.map(shot => shot.id !== skip && shot.start >= from - 0.001 ? { ...shot, start: round(Math.max(0, shot.start + delta)), end: round(Math.max(0.2, shot.end + delta)) } : shot) })); };
  // 从后往前改：前面镜头的时间不受后面改动影响。
  for (let { edit, row } of targets.filter(item => item.row?.shotId).sort((a, b) => b.row!.start - a.row!.start)) {
    const cameraIndex = cameras.findIndex(camera => camera.id === row!.cameraId);
    const camera = cameras[cameraIndex];
    const shot = camera?.shots?.find(item => item.id === row!.shotId);
    if (!camera || !shot) continue;
    if (edit.remove) {
      const length = shot.end - shot.start;
      cameras[cameraIndex] = { ...camera, shots: camera.shots!.filter(item => item.id !== shot.id) };
      shift(shot.end, -length);
      done.push(`删掉第${edit.shot}镜，后面的镜头往前挪${r2(length)}秒`);
      continue;
    }
    const track = shot.track ?? camera.track;
    // 复看时不能把观察者当成要拍的演员。用眼位相对头骨的距离识别主观跟拍，手动调机不受限。
    const observer = keepAxis && track?.mode === "follow" && track.headOffset
      ? document.objects.find(object => object.id === track.objectId && object.asset.shape === "riggedPerson"
        && new Vector3().copy(shot.frame.position).sub(shot.frame.target).addScaledVector(track.headOffset!, object.scale.y).length() < 0.28 * object.scale.y)
      : undefined;
    if (observer && (edit.who || edit.side || edit.angle || edit.move || edit.size)) {
      notes.push(`第${edit.shot}镜保留主观眼位，请用reframe微调视线和焦距`);
      if (!edit.reframe && !edit.seconds && !edit.line) continue;
      edit = { shot: edit.shot, reframe: edit.reframe, seconds: edit.seconds, line: edit.line };
    }
    const pair = /双人|群像/.test(edit.size ?? "");
    const size = parseShotSize(edit.size) ?? (pair ? parseShotSize("全景") : undefined), angle = parseShotAngle(edit.angle), move = parseShotMove(edit.move);
    const wide = pair || size?.[1] === "wide" || size?.[1] === "extremeWide";
    const label = !track && size && !wide && (edit.line ?? shot.note)?.match(/^([^△▲：:][^：:]{0,31})[：:]/)?.[1];
    const speaker = label ? resolveStageRef(document, speakerName(label), { kind: "actor", near: shot.frame.target }) : undefined;
    const side = edit.side ?? (/正面|正拍|反打|侧|背面|背后/.test(edit.angle ?? "") ? edit.angle : undefined);
    const named = edit.who && resolveStageRef(document, edit.who, { kind: "actor", near: shot.frame.target });
    if (edit.who && !named) { notes.push(`第${edit.shot}镜找不到演员“${edit.who}”，已保留原镜`); continue; }
    const subject = named || speaker || document.objects.find(object => object.id === (shot.subjectIds?.[0] ?? track?.objectId));
    const ids = named ? [named.id] : shot.subjectIds ?? (subject ? [subject.id] : []);
    const refocus = !!(named || side || move === "follow" && !track);
    if (refocus && !ids.length) { notes.push(`第${edit.shot}镜没有主体，请用who指定演员`); continue; }
    const takes = refocus ? cameras.flatMap(c => c.shots ?? []) : [];
    const previous = !shot.sceneHeading ? takes.find(s => Math.abs(s.end - shot.start) < 0.01) : undefined;
    const neighbor = previous ?? (keepAxis ? takes.find(s => !s.sceneHeading && Math.abs(s.start - shot.end) < 0.01) : undefined);
    const framed = refocus && sight ? frameActors(document, shot, ids, { side, size: size?.[1], follow: move !== "clear", neighbor, keepAxis }, sight) : undefined;
    if (refocus && !framed) { notes.push(`第${edit.shot}镜未找到可见主体，已保留原镜`); continue; }
    const localHeight = (subject ? footprintOf(subject.asset)?.height : undefined) ?? 1.75;
    const height = localHeight * (subject?.scale.y ?? 1);
    if (edit.size && !size) notes.push(`第${edit.shot}镜：不认识景别“${edit.size}”（大全景、全景、中景、近景、特写）`);
    if (edit.angle && !angle && !side) notes.push(`第${edit.shot}镜：不认识角度“${edit.angle}”（平视、俯拍、仰拍、顶拍、倾斜）`);
    if (edit.move && !move) notes.push(`第${edit.shot}镜：不认识运镜“${edit.move}”`);
    let updated = updateDirectedTake(camera, shot.id, take => {
      // 双人对白原来瞄准两人中间。收成单人景先找说话人在这一镜的落点，再调焦；已有跟踪（包括反应镜）照旧。
      if (!framed && speaker && size) {
        const pose = stagePoseAt(document, speaker.id, shot.start)!;
        const y = localHeight * aimHeight[size[1]];
        const target = { ...pose.at, y: pose.y + y * speaker.scale.y };
        const aim = speaker.asset.shape === "riggedPerson" ? { headOffset: { x: 0, y: y - 1.605, z: 0 } } : { point: { x: 0, y, z: 0 } };
        take = { ...take, frame: { ...take.frame, target }, track: { objectId: speaker.id, ...aim, mode: pose.moving ? "follow" : "aim", smooth: 0.2 } };
      }
      let next = framed ?? (size ? applyTakeSize(take, size[1], height) : take);
      // 没有单人主体的全景保留原有横向跨度，不能按一个人的身高反向拉成长焦。
      if (!framed && !take.track && wide && next.frame.focalLength >= take.frame.focalLength) next = take;
      if (angle) next = applyTakeAngle(next, angle);
      if (move === "handheld") next = { ...next, shake: 0.35 };
      else if (move === "follow") {
        if (next.track?.objectId) next.track = { ...next.track, mode: "follow", smooth: 0.2 };
        else if (!next.path) notes.push(`第${edit.shot}镜主体位移较小，使用稳定构图`);
      } else if (move) next = applyDirectedMove(next, move, createId, edit.seconds && edit.seconds >= 0.2 ? edit.seconds : shot.end - shot.start, sight);
      if (edit.reframe) {
        const { x = 0, y = 0, zoom = 1 } = edit.reframe;
        const { frame } = next;
        const target = new Vector3().copy(frame.target);
        if (next.track && !observer && (x || y)) notes.push(`第${edit.shot}镜跟踪主体锁定，仅应用变焦`);
        else if (x || y) {
          const forward = target.clone().sub(frame.position);
          const height = forward.length() * getFilmFrameHeight() / frame.focalLength;
          const up = orientCamera(frame.position, frame.target, frame.roll ?? 0, 0, 0, 0).up!;
          const right = forward.cross(up).normalize();
          target.addScaledVector(right, x * filmAspect * height).addScaledVector(up, -y * height);
        }
        next = reframeCameraTake(next, frame, { ...frame, target, focalLength: frame.focalLength * zoom });
        if (observer && next.track?.headOffset && (x || y)) {
          const delta = new Vector3().copy(next.frame.target).sub(frame.target).divideScalar(observer.scale.y);
          const { x, y, z } = delta.add(next.track.headOffset);
          next.track = { ...next.track, headOffset: { x, y, z } };
        }
      }
      return next;
    });
    if (edit.line || framed) updated = { ...updated, shots: updated.shots?.map(item => item.id === shot.id
      ? { ...item, ...(edit.line ? { note: edit.line.slice(0, 500) } : {}), ...(framed ? { subjectIds: ids } : {}) } : item) };
    cameras[cameraIndex] = updated;
    const changes = [edit.who, side, size?.[2], angle ? edit.angle : "", move === "follow" && framed && !framed.path ? "稳定构图" : move ? edit.move : "", edit.reframe ? "调整取景" : "", edit.line ? "改台词" : ""].filter(Boolean) as string[];
    if (edit.seconds && edit.seconds >= 0.2) {
      const delta = edit.seconds - (shot.end - shot.start);
      shift(shot.end, delta, shot.id);
      cameras = cameras.map(item => item.id === camera.id ? { ...item, shots: item.shots?.map(entry => entry.id === shot.id ? { ...entry, end: round(entry.start + edit.seconds!) } : entry) } : item);
      changes.push(`时长${r2(edit.seconds)}秒（后面的镜头${delta >= 0 ? "往后" : "往前"}挪${r2(Math.abs(delta))}秒）`);
    }
    if (changes.length) done.push(`第${edit.shot}镜：${changes.join("、")}`);
  }
  return { cameras: cameras.map(camera => cameraTrackSchema.parse({ ...camera, shots: camera.shots?.slice().sort((a, b) => a.start - b.start) })), notes, done };
}
