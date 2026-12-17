import { Box3, MathUtils, PerspectiveCamera, Vector3 } from "three";
import { createSceneViewport } from "./sceneViewport";
import { getPerformanceClipDuration } from "./performanceClips";
import { footContactPhase, gripPhase } from "./motionPresets";
import { footprintOf } from "./stageSeats";
import { lightningPeak } from "./shotCoverage";
import { filmFormats, getCameraFov, getCameraTrackingAt, getFilmSize, type CameraPose, type SceneCamera } from "./cameraDocument";
import type { SceneAsset, SceneDocument } from "./sceneDocument";
import type { AgentToolResult } from "./singleAgent";
import type { ProgramRow } from "./stageShots";

type Viewport = ReturnType<typeof createSceneViewport>;
export type SceneReview = { models: string[] } | { shots: ProgramRow[] };

export function createSceneObserver(loadModel: (asset: SceneAsset) => Promise<ArrayBuffer>, signal: AbortSignal) {
  let canvas: HTMLCanvasElement | undefined;
  let viewport: ReturnType<typeof createSceneViewport> | undefined;
  let currentSignature = "";
  let reviewingShots = false;
  let viewportError = "";
  let disposed = false;
  let pending: Promise<unknown> = Promise.resolve();

  function releaseViewport() {
    viewport?.dispose();
    viewport = undefined;
    canvas?.remove();
    canvas = undefined;
    currentSignature = "";
    viewportError = "";
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    releaseViewport();
  }
  signal.addEventListener("abort", dispose, { once: true });

  function read<T>(document: SceneDocument, operationSignal: AbortSignal | undefined, consume: (value: Viewport, operation: AbortSignal) => T | Promise<T>, shots = false): Promise<T> {
    const operation = operationSignal ? AbortSignal.any([signal, operationSignal]) : signal;
    const result = pending.then(async () => {
      operation.throwIfAborted();
      if (disposed) throw new Error("场景观察会话已结束");
      let rejectAborted: (reason: unknown) => void = () => {};
      const aborted = new Promise<never>((_resolve, reject) => { rejectAborted = reject; });
      const abort = () => { rejectAborted(operation.reason); dispose(); };
      operation.addEventListener("abort", abort, { once: true });
      try {
        // 连续按成片时间抽帧共用视口，每帧绝对定位。回到场景核对时重建，避免留下末帧姿态。
        if (reviewingShots && !shots) releaseViewport();
        reviewingShots = shots;
        const signature = JSON.stringify(document);
        if (!viewport) {
          canvas = window.document.createElement("canvas");
          Object.assign(canvas.style, { position: "fixed", left: "-10000px", top: "0", width: "960px", height: "540px", pointerEvents: "none" });
          canvas.setAttribute("aria-hidden", "true");
          window.document.body.append(canvas);
          viewport = createSceneViewport(canvas, {
            document: { ...document, gridVisible: false }, loadModel, showHelpers: false, pixelRatio: 1, autoRender: false, globalFilmFormat: false,
            onSelect: () => {}, onTransform: () => {},
            onViewChange: () => {}, onError: message => { viewportError = message; },
          });
        } else if (signature !== currentSignature) viewport.sync({ ...document, gridVisible: false });
        await Promise.race([viewport.whenReady(), aborted]);
        operation.throwIfAborted();
        if (viewportError) throw new Error(viewportError);
        currentSignature = signature;
        const value = await Promise.race([Promise.resolve(consume(viewport, operation)), aborted]);
        if (viewportError) throw new Error(viewportError);
        return value;
      } catch (error) {
        releaseViewport();
        throw error;
      } finally {
        operation.removeEventListener("abort", abort);
      }
    });
    pending = result.catch(() => {});
    return result;
  }
  return {
    inspect: (document: SceneDocument, operationSignal?: AbortSignal) => read(document, operationSignal, value => value.getLifePlanningContext()),
    observe(document: SceneDocument, operationSignal?: AbortSignal, review?: SceneReview) {
      if (review && "shots" in review) return read(document, operationSignal, (value, operation) => captureShots(value, document, review.shots, operation), true);
      return read(document, operationSignal, (value, operation) => captureObservation(value, document, operation, review?.models));
    },
    dispose,
  };
}

export async function inspectLifeScene(document: SceneDocument, loadModel: (asset: SceneAsset) => Promise<ArrayBuffer>, signal: AbortSignal) {
  const observer = createSceneObserver(loadModel, signal);
  try { return await observer.inspect(document); } finally { observer.dispose(); }
}

export async function observeScene(document: SceneDocument, loadModel: (asset: SceneAsset) => Promise<ArrayBuffer>, signal: AbortSignal): Promise<AgentToolResult> {
  const observer = createSceneObserver(loadModel, signal);
  try { return await observer.observe(document); } finally { observer.dispose(); }
}

function observationImage(canvas: HTMLCanvasElement) {
  const data = canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
  if (!data || data.length > 2 * 1024 * 1024) throw new Error("场景观察图片超过大小限制");
  return { type: "image" as const, data, mimeType: "image/jpeg" };
}

async function captureShots(viewport: Viewport, scene: SceneDocument, shots: ProgramRow[], signal: AbortSignal): Promise<AgentToolResult> {
  // 离屏视口不跑主循环。先排期，否则首次跳到中段会把采样时刻当成演绎起点。
  viewport.settleClock();
  const range = viewport.getFilmRange();
  if (!range) throw new Error("当前没有可观察的成片");
  const aspect = filmFormats[scene.film?.format ?? "16:9"];
  const { width, height } = getFilmSize(448, aspect);
  const cast = scene.objects.filter(o => o.visible && o.asset.shape === "riggedPerson");
  const sheet = document.createElement("canvas");
  sheet.width = width * 3;
  sheet.height = height * shots.length;
  const context = sheet.getContext("2d");
  if (!context) throw new Error("无法创建分镜观察画布");
  const samples = [];
  const frame = document.createElement("canvas");
  viewport.beginCaptureBatch();
  try {
    for (const [index, shot] of shots.entries()) {
      const camera = scene.cameras?.find(item => item.id === shot.cameraId);
      if (!camera) throw new Error(`第${shot.number}镜的机位不存在`);
      const times = [], blocked = [], focal = [], heads = [];
      const subjects = camera.shots?.find(item => item.id === shot.shotId)?.subjectIds;
      const actors = subjects ? [...cast].sort((a, b) => Number(subjects.includes(b.id)) - Number(subjects.includes(a.id))) : cast;
      // ACT: 每镜仍只取三帧。短促动作优先取动作片段中心，避免整镜中点已经错过接触。
      const duration = shot.end - shot.start;
      const first = shot.start + duration * 0.06, last = shot.end - duration * 0.06;
      const peak = lightningPeak(shot);
      let keyTime = peak ?? shot.start + duration / 2;
      let cue = peak === undefined ? undefined : "闪电";
      let best = 0;
      let performer: string | undefined;
      if (!cue) for (const track of scene.life?.tracks ?? []) {
        if (track.enabled === false) continue;
        for (const clip of track.clips ?? []) {
          if (clip.enabled === false || clip.start >= last || clip.kind !== "pose" && clip.kind !== "transform") continue;
          const length = getPerformanceClipDuration(clip);
          const lo = Math.max(first, clip.start), hi = Math.min(last, clip.start + length);
          if (hi - lo < 0.07 || length > duration * 2 || /待机|入镜|交谈|说话/.test(clip.name)) continue;
          // 同时有头部反应和全身动作时，优先复看活动骨骼多、幅度大的时刻。
          const lead = subjects?.includes(track.objectId);
          const mid = (lo + hi) / 2;
          let time = mid, salience = 0;
          if (clip.kind === "pose" && clip.motion) {
            for (const key of clip.motion.keyframes) {
              const t = clip.start + (key.time - clip.sourceIn) / clip.rate;
              if (t < lo || t > hi) continue;
              const angle = Object.values(key.rotations ?? {}).reduce((sum, axes) => sum + (axes ? Math.hypot(...axes) : 0), 0);
              const strength = Math.log1p(angle / 20) * (1 - 0.45 * Math.abs(t - mid) / (hi - lo));
              if (strength > salience) { time = t; salience = strength; }
            }
          }
          const phase = clip.name === "脚尖轻推" ? footContactPhase : clip.name === "拿起" ? gripPhase : clip.name === "放回" ? 1 - gripPhase : undefined;
          const contact = phase === undefined ? undefined : clip.start + length * phase;
          const touching = contact !== undefined && contact >= lo && contact <= hi;
          if (touching) time = contact;
          const handAction = /抬腕|指向|伸手|挥手|击掌/.test(clip.name);
          const priority = lead || handAction && getCameraTrackingAt(camera, mid)?.objectId === track.objectId;
          const score = touching ? 100 : (priority ? 5 : 1) * (clip.kind === "pose" ? 1.25 + salience : 1) *
            (handAction ? 1.5 : 1) / (0.8 + Math.sqrt(length));
          if (score <= best) continue;
          best = score;
          keyTime = time;
          cue = clip.name;
          performer = track.objectId;
        }
      }
      for (const [column, time] of [first, keyTime, last].entries()) {
        signal.throwIfAborted();
        viewport.seekPerformance(range.start + time, "end");
        const pose = viewport.getCameraPose(camera.id);
        if (!pose || Math.abs(viewport.getWorldSeconds() - range.start - time) > 0.02 || viewport.getProgramCameraId() !== camera.id) {
          throw new Error(`第${shot.number}镜没有定位到成片第${time.toFixed(2)}秒，请检查演绎和镜头范围`);
        }
        await viewport.captureCanvas(pose, 448, frame, time);
        signal.throwIfAborted();
        context.drawImage(frame, column * width, index * height);
        const at = Math.round(time * 100) / 100;
        const track = getCameraTrackingAt(camera, time);
        const target = track?.objectId && viewport.getSubjectPosition(track);
        if (target && viewport.sightBlocked(target, pose.position, [track.objectId!]) !== undefined) blocked.push(at);
        // 对焦点可能在胸、手或留白处。另按此刻真实头骨的位置检查人物，不用站位和起始帧代替。
        const projection = reviewCamera(pose, frame, aspect);
        const people = [];
        for (const person of actors) {
          const head = viewport.getSubjectPosition({ objectId: person.id, mode: "aim" });
          if (!head) continue;
          const point = new Vector3().copy(head).applyMatrix4(projection.matrixWorldInverse);
          const depth = -point.z;
          point.applyMatrix4(projection.projectionMatrix);
          const edge = Math.max(Math.abs(point.x), Math.abs(point.y));
          const outside = depth <= projection.near || edge > 1;
          const lead = subjects ? subjects.includes(person.id) : track?.objectId === person.id || shot.note?.startsWith(person.name + "：") || shot.note?.startsWith("△" + person.name);
          const observer = track?.mode === "follow" && track.objectId === person.id && track.headOffset &&
            new Vector3().copy(head).distanceTo(pose.position) < 0.29 * person.scale.y;
          const detail = column === 1 && person.id === performer && /^(脚尖轻推|拿起|放回)$/.test(cue ?? "");
          if (outside && !lead && !observer && !detail) continue;
          const radius = 0.115 * person.scale.y / Math.max(0.01, depth);
          const risks = [];
          if (outside && !observer && !detail) risks.push("出画");
          else if (!observer && !outside) {
            if (Math.abs(point.x) + radius * projection.projectionMatrix.elements[0]! > 1 || Math.abs(point.y) + radius * projection.projectionMatrix.elements[5]! > 1) risks.push("可能切头");
            if (viewport.sightBlocked(head, pose.position, [person.id]) !== undefined) risks.push("可能遮脸");
            const facing = viewport.headFacing(person.id);
            if (facing && facing.dot(new Vector3().copy(pose.position).sub(head).normalize()) < -0.55) risks.push("背向镜头");
          }
          if (column === 1 && person.id === performer && cue === "脚尖轻推") {
            const toe = viewport.subjectBone(person.id, "rightToe");
            if (toe) {
              let gap = Infinity;
              for (const item of scene.life?.tracks ?? []) {
                if (!item.clips?.some(c => c.kind === "transform" && c.enabled !== false && Math.abs(c.start - time) < 0.18)) continue;
                const object = scene.objects.find(o => o.id === item.objectId && o.visible && !actors.includes(o));
                const print = object && footprintOf(object.asset);
                if (!object || !print) continue;
                const center = viewport.getSubjectPosition({ objectId: object.id, mode: "aim", point: { x: 0, y: print.height / 2, z: 0 } });
                if (!center) continue;
                const radius = Math.max(print.width * object.scale.x, print.depth * object.scale.z) / 2;
                gap = Math.min(gap, toe.distanceTo(new Vector3().copy(center)) - radius - 0.065 * person.scale.y);
              }
              if (!Number.isFinite(gap)) risks.push("接触帧附近没有同时启动的道具");
              else if (gap > 0.09) risks.push("脚尖距道具仍约" + Math.round(gap * 100) + "厘米");
              toe.project(projection);
              if (Math.abs(toe.x) > 0.97 || Math.abs(toe.y) > 0.97 || Math.abs(toe.z) > 1) risks.push("脚尖出画");
            }
          }
          const projected = Math.round(100 * 0.875 * person.scale.y * projection.projectionMatrix.elements[5]! / Math.max(0.01, depth));
          if (column === 1 && person.id === performer && cue && /指向|伸手|击掌|抬手|挥手|挥臂|举手|抬腕|拍手|打拍子|握手|抱拳|伏案查看|拿起|放回/.test(cue)) {
            if (!observer && projected < 53) risks.push("手势主体过小，先拍动作再交代视线落点");
            const wrist = cue === "抬腕" ? "left" : "right";
            const hand = viewport.subjectBone(person.id, wrist + "Fingers");
            const shoulder = viewport.subjectBone(person.id, wrist + "UpperArm");
            if (hand && shoulder) {
              const held = scene.life?.tracks?.find(item => item.enabled !== false && item.clips?.some(clip =>
                clip.enabled !== false && clip.kind === "attach" && clip.targetId === person.id && clip.bone === wrist + "Hand" &&
                clip.start <= time + 0.015 && clip.start + getPerformanceClipDuration(clip) >= time - 0.015));
              if (held && detail) {
                const prop = scene.objects.find(o => o.id === held.objectId);
                const shape = prop && footprintOf(prop.asset);
                const center = prop && shape && viewport.getSubjectPosition({ objectId: prop.id, mode: "aim", point: { x: 0, y: shape.height / 2, z: 0 } });
                if (center) {
                  const gap = hand.distanceTo(new Vector3().copy(center));
                  if (gap > 0.12 * person.scale.y) risks.push("指尖距物件中心约" + Math.round(gap * 100) + "厘米，核对是否接住");
                }
              }
              if (viewport.sightBlocked(hand, pose.position, held ? [person.id, held.objectId] : [person.id]) !== undefined) risks.push("手部可能被挡");
              const reach = hand.clone().sub(shoulder);
              if (/指向|伸手/.test(cue) && Math.abs(reach.normalize().dot(projection.getWorldDirection(new Vector3()))) > 0.87) risks.push("手臂正对镜头，方向难辨");
              hand.project(projection);
              if (Math.abs(hand.x) > 0.97 || Math.abs(hand.y) > 0.97 || Math.abs(hand.z) > 1) risks.push("手部出画");
            }
          }
          const label = observer ? person.name + "主观视角" : (lead ? "主体 " : "") + person.name + (outside ? "" : " 约" + projected + "%");
          people.push(label + (risks.length ? "：" + risks.join("、") : ""));
          if (people.length >= 6) break;
        }
        heads.push(people);
        times.push(at);
        focal.push(Math.round(pose.focalLength));
      }
      samples.push({ shot: shot.number, times, focal, cue, ...(cast.length ? { heads } : {}), ...(blocked.length ? { blocked } : {}) });
    }
  } finally { viewport.endCaptureBatch(); }
  const details = { source: "browserWebGl", samples, layout: "每行依次为起幅、关键帧、落幅。cue是中间帧计划拍到的动作，未标注时取镜头中点。times秒、focal毫米，blocked是跟踪点可能被挡的时刻。heads列出头骨朝向与出画风险，背向镜头如符合剧情就保留，百分比按头部深度估算站立全身占画高，近景可超过100%。道具、手部和反应镜按画面意图判断，仅代表采样帧。" };
  return { content: [{ type: "text", text: JSON.stringify(details) }, observationImage(sheet)], details };
}

// ACT: 直轨按局部 Z 轴检查。只报告洞口与轨道的实际距离，不强制把独立支线吸附到洞口。
function railWarnings(scene: SceneDocument) {
  const objects = scene.objects.filter(o => o.visible && o.asset.tags?.[0] === "referenceRoom" && !o.rotation.x && !o.rotation.z);
  const tracks = objects.filter(o => o.asset.tags?.[1] === "rail").flatMap(o => {
    const parts = o.asset.model?.parts;
    if (!parts?.length) return [];
    const angle = MathUtils.degToRad(o.rotation.y);
    const length = Math.max(...parts.map(part => part.scale.z)) * o.scale.z;
    const axis = new Vector3(Math.sin(angle), 0, Math.cos(angle));
    const center = new Vector3().copy(o.position);
    return [{ name: o.name, axis, center, length, width: Math.max(...parts.map(part => part.scale.x)) * o.scale.x }];
  });
  if (!tracks.length) return;
  const warnings: string[] = [];
  for (const gate of objects.filter(o => o.asset.tags?.[1] === "bulkhead")) {
    const distance = Math.min(...tracks.map(({ center, axis, length, width }) => {
      const offset = new Vector3().copy(gate.position).sub(center);
      const along = MathUtils.clamp(offset.dot(axis), -length / 2, length / 2);
      return offset.addScaledVector(axis, -along).length() - width / 2;
    }));
    if (distance > 0.5) warnings.push(gate.name + "的底部中心离最近轨道边缘约" + distance.toFixed(1) + "米。若主轨通向该门，请用fromGate填门框名、用pin或x,z定位另一端。");
  }
  // 检查平台局部坐标内的实际覆盖，旋转平台的世界包围盒会误报两端的空地。
  for (const deck of objects.filter(o => o.asset.tags?.[1] === "platform")) {
    const parts = deck.asset.model?.parts;
    if (!parts?.length) continue;
    const top = deck.position.y + Math.max(...parts.map(p => p.position.y + p.scale.y / 2)) * deck.scale.y;
    const halfWidth = Math.max(...parts.map(p => p.scale.x)) * deck.scale.x / 2;
    const halfDepth = Math.max(...parts.map(p => p.scale.z)) * deck.scale.z / 2;
    const angle = MathUtils.degToRad(deck.rotation.y);
    for (const { name, axis, center, length } of tracks) {
      if (center.y < deck.position.y - 0.01 || center.y >= top - 0.02) continue;
      const covered = [-0.45, -0.25, 0, 0.25, 0.45].some(ratio => {
        const p = center.clone().addScaledVector(axis, ratio * length).sub(deck.position);
        return Math.abs(p.x * Math.cos(angle) - p.z * Math.sin(angle)) < halfWidth && Math.abs(p.x * Math.sin(angle) + p.z * Math.cos(angle)) < halfDepth;
      });
      if (covered) warnings.push(name + "轨底至少一处嵌入" + deck.name + "，台面高度" + top.toFixed(2) + "米。核对门底和轨底标高，或缩小平台让出轨道。");
      if (warnings.length >= 6) return warnings.slice(0, 6);
    }
  }
  return warnings.length ? warnings.slice(0, 6) : undefined;
}

function reviewCamera(frame: CameraPose, image: HTMLCanvasElement, aspect: number) {
  const { position, target, focalLength, shiftY, roll, up } = frame;
  const near = position.y > 10 && position.y - target.y > 8 ? Math.min(1, position.y * 0.02) : 0.05;
  const camera = new PerspectiveCamera(getCameraFov(focalLength, aspect), image.width / image.height, near, 10000);
  camera.position.copy(position);
  if (up) camera.up.copy(up);
  camera.lookAt(target.x, target.y, target.z);
  if (!up && roll) camera.rotateZ(-MathUtils.degToRad(roll));
  if (shiftY) camera.setViewOffset(camera.aspect, 1, 0, shiftY, camera.aspect, 1);
  camera.updateMatrixWorld();
  return camera;
}

function createLandmarkReview(viewport: Viewport, scene: SceneDocument, aspect: number) {
  const objects = scene.objects.filter(item => item.visible && item.asset.tags?.[0] === "referenceRoom");
  if (!objects.some(({ asset }) => asset.tags?.[1] === "floor" && ["hall", "outdoor", "cavern"].includes(asset.tags[2] ?? ""))) return;
  const focus = new Set(["window", "rail", "workstation", "bulkhead"]);
  const roles = new Set([...focus, "tower", "dome", "building", "hangar", "reactor", "vessel", "dashboard", "gantry", "planet", "orbit"]);
  const landmarks = objects.flatMap(({ id, name, asset }) => {
    const role = asset.tags?.[1];
    return role && roles.has(role) ? [{ id, name, role, ...viewport.getBounds(id) }] : [];
  });
  return (frame: CameraPose, image: HTMLCanvasElement) => {
    const { position } = frame;
    const camera = reviewCamera(frame, image, aspect);
    const near = camera.near;
    // 落地窗、轨道常横跨近裁面，先裁掉镜后的棱段再估算投影，避免反投影铺满整幅。
    const candidates = landmarks.map(item => {
      const { center, size } = item;
      const corners = Array.from({ length: 8 }, (_, i) => new Vector3(
        center.x + size.x * (i & 1 ? 0.5 : -0.5), center.y + size.y * (i & 2 ? 0.5 : -0.5), center.z + size.z * (i & 4 ? 0.5 : -0.5),
      ).applyMatrix4(camera.matrixWorldInverse));
      const box = new Box3();
      corners.forEach((corner, i) => {
        if (corner.z > -near) return;
        box.expandByPoint(corner.clone().applyMatrix4(camera.projectionMatrix));
        for (const axis of [1, 2, 4]) {
          const end = corners[i ^ axis]!;
          if (end.z > -near) box.expandByPoint(corner.clone().lerp(end, (-near - corner.z) / (end.z - corner.z)).applyMatrix4(camera.projectionMatrix));
        }
      });
      const point = new Vector3().copy(center).applyMatrix4(camera.matrixWorldInverse);
      const behind = point.z > -near;
      if (!behind) point.applyMatrix4(camera.projectionMatrix);
      const area = Math.max(0, Math.min(1, box.max.x) - Math.max(-1, box.min.x)) * Math.max(0, Math.min(1, box.max.y) - Math.max(-1, box.min.y));
      const framePct = +(area * 25).toFixed(2);
      const edge = behind ? Infinity : Math.max(Math.abs(point.x), Math.abs(point.y));
      const score = (focus.has(item.role) ? 200 : 0) + framePct + 1 / (1 + edge);
      return { ...item, box, point, behind, framePct, edge, score };
    }).sort((a, b) => b.score - a.score);
    // 俯拍时截图会临时隐藏顶板和顶灯，射线也要跳过它们。
    const hidden = objects.filter(item => ["roof", "lamp"].includes(item.asset.tags?.[1] ?? "") && position.y > item.position.y + 0.07).map(item => item.id);
    const hints = [];
    const sampled = new Set<string>();
    for (const { id, name, role, center, size, point, edge, behind, box, framePct } of candidates) {
      if (sampled.size >= 7) break;
      if (sampled.has(role)) continue;
      sampled.add(role);
      const risks = [], actions = [];
      const outside = box.isEmpty() || box.max.x < -1 || box.min.x > 1 || box.max.y < -1 || box.min.y > 1;
      const side = (point.x < -1 ? "左" : point.x > 1 ? "右" : "") + (point.y > 1 ? "上" : point.y < -1 ? "下" : "");
      if (behind) {
        risks.push(box.isEmpty() ? "整体在镜后或近裁面内" : "中心在镜后，近处被裁切");
        actions.push("后移或转向主体");
      } else if (edge > 1) {
        risks.push((outside ? "整体" : "中心") + "偏出画面" + side + "侧");
        actions.push("镜头向" + side + "转或缩短焦距");
      } else if (framePct < 0.4) {
        risks.push("入画面积过小");
        actions.push("靠近主体");
      }
      const top = new Vector3(center.x, center.y + size.y * 0.5, center.z).project(camera);
      const topV = Math.abs(top.z) <= 1 ? (1 - top.y) / 2 : undefined;
      if (!outside && topV !== undefined && topV < -0.01) {
        risks.push("顶部可能被裁切");
        if (edge <= 1) actions.push("向上取景或后移");
      }
      const bottom = center.y - size.y / 2;
      const raised = ["bulkhead", "rail", "workstation"].includes(role) && bottom > viewport.groundHeightAt(center.x, center.z) + 0.15 &&
        viewport.sightBlocked({ ...center, y: bottom + 0.08 }, { ...center, y: bottom - 0.15 }, [id]) === undefined;
      if (raised) {
        risks.push("底面中心下方未采到支撑，底高" + bottom.toFixed(2) + "米");
        actions.push("核对两侧承托，若悬空则落地或对齐平台顶面");
      }
      let blocked = false;
      for (const ratio of [0, role === "bulkhead" ? 0.16 : 0.3]) {
        if (outside || behind && !ratio) continue;
        const aim = { ...center, y: center.y + ratio * size.y };
        const sample = ratio ? new Vector3().copy(aim).project(camera) : point;
        if (Math.max(Math.abs(sample.x), Math.abs(sample.y), Math.abs(sample.z)) <= 1 && viewport.sightBlocked(aim, position, [id, ...hidden]) !== undefined) {
          blocked = true;
          risks.push(ratio ? "上部采样点可能被挡" : "中部采样点可能被挡");
        }
      }
      if (blocked) actions.push(role === "bulkhead" ? "检查门洞前景，侧移机位或让开洞口" : "横移机位避开前景");
      if (risks.length || focus.has(role)) hints.push({
        id, name, role, framePct, suggestion: actions.join("，") || undefined,
        center: behind ? undefined : [+((1 + point.x) / 2).toFixed(3), +((1 - point.y) / 2).toFixed(3)],
        topV: topV === undefined ? undefined : +topV.toFixed(3), risks,
      });
    }
    return hints;
  };
}

// ACT: 用画面下三分之一粗查近景死黑，保留刻意剪影，不对画面做自动曝光。
function foregroundWarning(image: HTMLCanvasElement) {
  const height = Math.floor(image.height / 3);
  const pixels = image.getContext("2d")?.getImageData(0, image.height - height, image.width, height).data;
  if (!pixels) return;
  let sum = 0;
  for (let i = 0; i < pixels.length; i += 4) sum += 0.299 * pixels[i]! + 0.587 * pixels[i + 1]! + 0.114 * pixels[i + 2]!;
  const brightness = Math.round(sum * 4 / pixels.length);
  if (brightness < 20) return "画面下三分之一平均亮度仅 " + brightness + "/255。若参考图近景可辨，优先给近处的地面、入口和引导线补侧光或微调环境光，再回看。不要整体提白远景。";
}

async function captureObservation(viewport: Viewport, document: SceneDocument, signal: AbortSignal, models: string[] = []): Promise<AgentToolResult> {
  const captured = await viewport.captureCanvas();
  const terrainQuality = viewport.getTerrainRenderQuality();
  // 载入并落地后的真实摆放：互相穿插的物体和被托在半空的物体，Agent据此平移修正。
  const placement = viewport.getPlacementReport();
  // 导航后走不到的动线路径点（比如点落在楼下地面、屋顶上，或楼梯门洞不通）。
  const routes = viewport.getRouteReport();
  const terrainNotice = terrainQuality === "basic" ? "当前设备使用轻量地貌材质，本图可核对布局与颜色，不能作为精细凹凸和反光效果的验收。" : undefined;
  signal.throwIfAborted();
  const images = [observationImage(captured)];
  const aspect = filmFormats[document.film?.format ?? "16:9"];
  const cameras = document.cameras ?? [];
  const review = cameras.length ? createLandmarkReview(viewport, document, aspect) : undefined;
  async function captureView(camera: SceneCamera, pose: CameraPose, time?: number, shotId?: string) {
    signal.throwIfAborted();
    const image = await viewport.captureCanvas(pose, 800, undefined, time);
    signal.throwIfAborted();
    images.push(observationImage(image));
    const landmarkHints = review?.(pose, image);
    return { image: images.length, id: camera.id, name: camera.name, foregroundWarning: review && foregroundWarning(image), ...(time === undefined ? {} : { time, shotId }), ...(landmarkHints?.length ? { landmarkHints } : {}) };
  }
  const roomViews = [];
  for (const camera of cameras.filter(item => item.id.startsWith("roomView")).slice(-4)) {
    roomViews.push(await captureView(camera, camera.frame));
  }
  // 取最近添加的运镜中段。和成片预演共用时间轴、跟踪和手持采样，拍完还原观察视口。
  for (let i = cameras.length - 1; roomViews.length && i >= 0; i--) {
    const camera = cameras[i]!;
    if (camera.enabled === false) continue;
    const shot = camera.shots?.findLast(item => item.path || item.aimEnd || item.keys?.length || item.shake || item.track || camera.track);
    if (!shot) continue;
    const range = viewport.getFilmRange();
    if (!range) break;
    const time = (shot.start + shot.end) / 2;
    try {
      viewport.seekPerformance(range.start + time, "start");
      const pose = viewport.getCameraPose(camera.id);
      if (pose && Math.abs(viewport.getWorldSeconds() - range.start - time) <= 0.02) {
        roomViews.push(await captureView(camera, pose, time, shot.id));
      }
    } finally { if (!signal.aborted) viewport.seekPerformance(range.start + time, "cancel"); }
    break;
  }
  const closeups = [];
  const halfFov = getCameraFov(45, aspect) * Math.PI / 360;
  for (const id of models) {
    const object = document.objects.find(item => item.id === id);
    if (!object) continue;
    const { center, size } = viewport.getBounds(id);
    // 按包围盒投影留边，优先拍到正面和侧面。视线被挡就换到另一侧或正面。
    const positions = [30, -30, 0].map(offset => {
      const yaw = (object.rotation.y + offset) * Math.PI / 180;
      const w = Math.abs(size.x * Math.cos(yaw)) + Math.abs(size.z * Math.sin(yaw));
      const d = Math.abs(size.x * Math.sin(yaw)) + Math.abs(size.z * Math.cos(yaw));
      const distance = Math.max(0.2, d / 2 + Math.max(w / aspect, size.y + d * 0.25) * 0.56 / Math.tan(halfFov));
      return { x: center.x + distance * Math.sin(yaw), y: center.y + distance * 0.25, z: center.z + distance * Math.cos(yaw) };
    });
    const position = positions.find(point => viewport.sightBlocked(center, point, [id]) === undefined);
    const frame = await viewport.captureCanvas({ position: position ?? positions[0]!, target: center, focalLength: 45 }, 640);
    signal.throwIfAborted();
    images.push(observationImage(frame));
    closeups.push({ image: images.length, id, name: object.name, size, blocked: !position });
  }
  const landmarkNotice = roomViews.some(view => view.landmarkHints) ? "time 代表运镜中段秒数。每机位至多抽查七类地标，各取一件。center 和 topV 为包围盒中心和顶面中心纵坐标，左上零、右下一。framePct 是框内投影矩形约占画幅的百分比，含空隙与遮挡。结合参考图核对出框、门洞遮挡和承托，修正后重拍。未提示不代表合格。" : undefined;
  const details = { loaded: true, source: "browserWebGl", terrainQuality, terrainNotice, width: captured.width, height: captured.height, visibleObjects: document.objects.filter(object => object.visible).length, placement, routes, lifeStatus: viewport.getLifeStatus(), ...(roomViews.length ? { roomViews, railWarnings: railWarnings(document), landmarkNotice } : {}), ...(closeups.length ? { closeups } : {}) };
  return { content: [{ type: "text", text: JSON.stringify(details) }, ...images], details };
}
