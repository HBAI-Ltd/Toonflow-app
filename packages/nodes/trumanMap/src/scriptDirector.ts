import { z } from "@toonflow/nodes-scaffold/runtime";
import { filmFormats, type CameraShot, type PathPoint, type SceneCamera } from "./cameraDocument";
import { getSceneLife } from "./lifeDocument";
import { findMotionPreset, footContactPhase, gripMotion, gripPhase, palmOffset, pullPartner } from "./motionPresets";
import type { PerformanceClip } from "./performanceClips";
import type { PerformanceTrack } from "./performanceDocument";
import { scriptLooks, type SceneDocument, type SceneObject } from "./sceneDocument";
import { dialogueCut, directScriptCamera, type ScriptFocus } from "./scriptCamera";
import { animateScriptProp, createScriptProp, moveStageProp, propMotionSchema, type ScriptPropAction, type ScriptPropKind } from "./scriptProps";
import { coveragePrefix, endsInBlack, isFadeOut, isSceneTransition, parseStageMove, sceneRoster, scriptCast, scriptGestures, scriptHeading, speakerName, splitScenes, withStageMoves, withTalkClips } from "./shotCoverage";
import { compileObjectActor, matchStageVerb, scriptRoute } from "./stageDirector";
import { createSightProbe, footprintOf } from "./stageSeats";
import { frameActors, frameFirstPerson, frameSightline } from "./stageShots";
import { getTerrainHeight } from "./terrainModel";
import { createScriptStage } from "./scriptStage";
import { directStream, streamSet } from "./streamStage";
import { directGrove, groveSet } from "./groveStage";
import { directFamily, familySet } from "./familyStage";

export const stageDirections = [[streamSet, directStream], [groveSet, directGrove], [familySet, directFamily]] as const;

export const roleSchema = z.array(z.object({
  name: z.string().trim().min(1).max(60),
  aliases: z.array(z.string().trim().min(1).max(32)).max(8).optional(),
  look: z.enum(scriptLooks).optional(),
})).max(23).optional().describe("按人物表归一身份和别称，统一使用白模关节人偶。默认cast成人、woman成年女性、mother母亲、scholar书生、lead主角、robe道人。只有原文明示儿童才用girl、boy、child，昵称不作年龄依据。name优先用分场人物表称呼。");

// 每条以原文定位，不依赖会随重排变化的镜号。blocking 内多个演员可错峰或同时行动。
const actorName = z.string().trim().min(1).max(60);
export const directionSchema = z.array(z.strictObject({
  cue: z.string().trim().min(2).max(100).describe("唯一定位一条△动作行的原文短句"),
  seconds: z.number().finite().min(0.4).max(60).optional().describe("整条动作的总时长，含准备、行动和反应"),
  who: actorName.optional().describe("本拍的视线重点或动作发起人"),
  to: actorName.optional().describe("对手演员，主观镜头也可以写看到的物件名"),
  props: propMotionSchema,
  observer: actorName.optional().describe("仅第一人称或主观镜头填写谁的眼睛。who是表演者，to是看到的人或物"),
  act: z.string().trim().min(1).max(32).optional().describe("原句指代不清时补一个动作词"),
  camera: z.string().trim().max(24).optional().describe("近景、反应、双人、中景、跟拍、全景、手部、固定等构图意图"),
  blocking: z.array(z.strictObject({
    who: actorName, act: z.string().trim().min(1).max(32),
    to: actorName.optional().describe("看向、指向、走近的角色或本场物件的短名。坐下可指定椅子"),
    origin: actorName.optional().describe("首次登场有明确出发地点时，写本场起点物件名。终点仍写to或by"),
    mark: z.tuple([z.number().finite().min(-120).max(120), z.number().finite().min(-120).max(120), z.number().finite().min(-360).max(360)])
      .optional().describe("需要精确站位时在首次出场填 [场内x米,场内z米,朝向度]。面向+Z为0，+X为90。站着、行走均可指定"),
    by: z.array(z.number().finite().min(-24).max(24)).length(2).optional().describe("相对当前位置位移[右,后]米，朝画面深处第二项取负"),
    from: z.number().min(0).max(1).optional(), until: z.number().min(0).max(1).optional(),
  })).min(1).max(12).optional().describe("同一句内逐人安排动作。from和until是该句内0到1的时间比例，缺省全段。移动写走到/跑到和to或by，姿势写动作库短词"),
})).max(100).optional();

type Direction = NonNullable<z.infer<typeof directionSchema>>[number];
type BlockingStep = NonNullable<Direction["blocking"]>[number];

function actionSpan(step: BlockingStep) {
  if (gripAction(step.act)) return 1.38;
  const verb = matchStageVerb(step.act)?.verb;
  if (verb?.kind === "walk" || verb?.kind === "exit") {
    const meters = step.by && Math.hypot(step.by[0]!, step.by[1]!);
    return meters ? Math.max(0.55, meters / verb.speed) : verb.speed > 2.2 ? 1.45 : 1.65;
  }
  if (verb?.kind === "stand" || verb?.kind === "sit") return 1.12;
  if (verb?.kind === "wait" || verb?.kind === "clear") return 0.32;
  if (verb?.kind === "face") return step.to ? 0.45 : 0.55;
  const preset = findMotionPreset(step.act);
  if (!preset) return 1.05;
  if (["nod", "shake", "lookUp", "lookDown", "glance", "surprise", "relief", "shrug"].includes(preset.id)) {
    return Math.min(0.9, preset.seconds * 0.57);
  }
  return Math.min(1.85, preset.seconds * 0.7);
}

// 动作是同一句中不同的表演层。对手可同时反应，同一人的连续动作才依次分配时间。
function scheduleActors(steps: BlockingStep[], hold: boolean) {
  const groups = new Map<string, BlockingStep[]>();
  for (const step of steps) {
    const group = groups.get(step.who) ?? [];
    group.push(step);
    groups.set(step.who, group);
  }
  for (const group of groups.values()) {
    if (group.every(step => step.from !== undefined && step.until !== undefined)) group.sort((a, b) => a.from! - b.from!);
    // 抬腕和伏案动作本身已经带低头，不能先弹回中立姿势再低一次。不同视线目标或有意停顿时保留。
    for (let i = 1; !hold && i < group.length; i++) {
      const a = group[i - 1]!, b = group[i]!;
      const first = findMotionPreset(a.act), second = findMotionPreset(b.act);
      if (!first || !second || b.from! - a.until! > 0.1) continue;
      const sub = first.subActions?.includes(second.id) ? b : second.subActions?.includes(first.id) ? a : undefined;
      if (!sub) continue;
      const main = sub === a ? b : a;
      if (sub.to && sub.to !== main.to) continue;
      main.from = Math.min(a.from!, b.from!);
      main.until = Math.max(a.until!, b.until!);
      steps.splice(steps.indexOf(sub), 1);
      group.splice(group.indexOf(sub), 1);
      i--;
    }
    const overlap = group.some((step, i) => (step.until ?? 1) <= (step.from ?? 0) || i && (step.from ?? 0) < (group[i - 1]!.until ?? 1));
    if (!overlap) continue;
    // 两个反应略有重叠时，只重分该演员原定的表演时段，保留他等待对方行动的时间。
    const first = Math.min(...group.map(step => step.from!));
    const last = Math.max(...group.map(step => step.until!));
    const begin = first < last ? first : 0;
    const span = first < last ? last - first : 1;
    const total = group.reduce((sum, step) => sum + actionSpan(step), 0);
    let offset = 0;
    for (const step of group) {
      step.from = begin + span * offset / total;
      offset += actionSpan(step);
      step.until = begin + span * offset / total;
    }
  }
  return [...groups.values()];
}

// 在共同的起止点之间按耗时最长的表演分配时间。这样短反应不会撑长整句，同时起跑和对手接戏仍同步。
function trimPauses(line: string, steps: BlockingStep[], seconds: number, props: NonNullable<Direction["props"]>) {
  const live = steps.flatMap(step => {
    const kind = matchStageVerb(step.act)?.verb.kind;
    if (kind === "wait" || kind === "clear") return [];
    const width = step.until! - step.from!;
    return [{ from: step.from!, until: step.until!, rate: (actionSpan(step) + 0.1) / width }];
  });
  for (const step of props) {
    const from = step.from!, until = step.until!;
    if (until <= from) throw new Error(step.name + "需要把运动开始时间排在结束之前");
    const meters = step.by ? Math.hypot(...step.by) : 1.7;
    const travel = step.act === "掉落" ? Math.sqrt(2 * Math.abs(step.by?.[1] ?? 0) / 9.81) + 0.08
      : step.act === "滚动" ? meters / 1.4 + 0.24 : step.act === "滑动" ? meters / 1.05 + 0.15
      : step.act === "跳跃" ? 0.78 : step.act === "抛落" ? 1.36 : (until - from) * seconds;
    live.push({ from, until, rate: Math.max(0.42, travel) / (until - from) });
  }
  if (!live.length) return Math.min(seconds, 1.25);
  const schedule = [...steps, ...props];
  const times = [...new Set([0, 1, ...schedule.flatMap(s => [s.from!, s.until!])])].sort((a, b) => a - b);
  const mapped = new Map([[0, 0]]);
  let span = 0, idle = 0;
  for (let i = 1; i < times.length; i++) {
    const from = times[i - 1]!, until = times[i]!;
    const rate = Math.max(0, ...live.filter(a => a.from < until && a.until > from).map(a => a.rate));
    const keep = span === idle && line.length > 23 || until === 1 && /渐暗|淡出/.test(line) ? 0.68 : 0.32;
    const width = until - from;
    const length = rate ? Math.min(seconds, rate) * width : Math.min(seconds * width, Math.max(0, keep - idle));
    span += length;
    idle = rate ? 0 : idle + length;
    mapped.set(until, span);
  }
  for (const step of schedule) {
    step.from = mapped.get(step.from!)! / span;
    step.until = mapped.get(step.until!)! / span;
  }
  return span;
}

export function planDirections(scenes: string[], directions?: Direction[]) {
  if (!directions?.length) return;
  const lines = scenes.flatMap(scene => scene.split("\n"));
  const actions = lines.filter(line => /^[△▲]/.test(line) && !isSceneTransition(line));
  const fades = new Set(scenes.flatMap(scene => {
    const rows = scene.split("\n").filter(line => line.trim() && !isSceneTransition(line));
    const last = rows.at(-1);
    return last && isFadeOut(last) && /^[△▲]/.test(rows.at(-2) ?? "") ? [last] : [];
  }));
  const rows = new Map<string, Direction[]>();
  for (const item of directions) {
    const matches = actions.filter(line => line.includes(item.cue));
    if (matches.length && matches.every(line => fades.has(line)) && !item.blocking?.length && !item.props?.length && !item.act) continue;
    // 对白由语速定时，纯转场并入切点。模型多报的时长不应让整集重做。
    if (!matches.length && !item.blocking?.length && lines.some(line => line.includes(item.cue) &&
      (isSceneTransition(line) || !/^[△▲]/.test(line) && line.includes("：")))) continue;
    if (matches.length !== 1) throw new Error("请用能唯一定位动作行的原文短句：" + item.cue);
    const parts = rows.get(matches[0]!) ?? [];
    parts.push(item);
    rows.set(matches[0]!, parts);
  }
  return [...rows].map(([line, parts]) => {
    parts.sort((a, b) => line.indexOf(a.cue) - line.indexOf(b.cue));
    const main = { ...parts[0]! };
    const steps: BlockingStep[] = [];
    const props: NonNullable<Direction["props"]> = [];
    const weights = parts.map(p => p.seconds ?? 1.5);
    const total = weights.reduce((sum, amount) => sum + amount, 0);
    let cursor = 0;
    for (const [i, part] of parts.entries()) {
      const actions = part.blocking ?? (part.who && part.act && (parts.length > 1 || part.props || gripAction(part.act)) ? [{ who: part.who, act: part.act, to: part.to }] : []);
      const width = weights[i]! / total;
      for (const step of actions) steps.push({ ...step, from: cursor + (step.from ?? 0) * width, until: cursor + (step.until ?? 1) * width });
      for (const step of part.props ?? []) props.push({ ...step, from: cursor + (step.from ?? 0) * width, until: cursor + (step.until ?? 1) * width });
      cursor += width;
    }
    if (props.length) main.props = props;
    const hold = /秒|良久|久久|停顿|片刻|迟疑|沉默|静默|等待|定格|慢慢|缓缓|凝视|犹豫|停留/.test(line);
    if (!steps.length) {
      const planned = parts.length > 1 ? total : main.seconds;
      if (!planned || hold) return { ...main, seconds: planned };
      if (props.length) return { ...main, seconds: round(trimPauses(line, [], planned, props)) };
      // 仅给节拍时按动作分句估计上限，环境修饰不单独占时；明示时长、停顿和慢动作仍按原意。
      const beats = line.split(/[。；！？]|随后|然后|紧接着|接着|忽然|突然|接连|随即|接下来|转而/).filter(s => s.trim()).length;
      const motion = /走|跑|追|穿过|攀|爬|抱|扶|起身|坐下|转身|站起|靠近|扑|弯腰|俯身|转向/.test(line);
      const span = (motion ? 2.18 : 1.55) + Math.min(1.3, (beats - 1) * 0.53);
      return { ...main, seconds: round(Math.min(planned, span)) };
    }
    const groups = scheduleActors(steps, hold);
    const coordinated = new Set(steps.filter(s => s.by && Math.hypot(...s.by) > 1).map(s => s.who)).size > 1;
    const span = hold || coordinated ? total : trimPauses(line, steps, total, props);
    // 短动作从同一演员的相邻空档借时间，不能让一个极短的比例把整拍拉长或整场编排失败。
    const seconds = Math.max(0.4, span, ...groups.map(group => group.length * 0.32));
    const slot = 0.3 / seconds;
    for (const group of groups) {
      let previous = 0;
      for (const [i, step] of group.entries()) {
        const limit = 1 - (group.length - i - 1) * slot;
        step.from = Math.max(previous, Math.min(limit - slot, step.from!));
        step.until = Math.min(limit, Math.max(step.from + slot, step.until!));
        previous = step.until;
      }
    }
    return { ...main, seconds: round(seconds), blocking: steps };
  });
}

type Site = { name: string; center: PathPoint };
type Player = {
  object: SceneObject;
  name: string;
  team?: string;
  lead?: boolean;
  child?: boolean;
  seated?: boolean;
  standing?: PathPoint;
  paused?: boolean;
  carries?: { object: SceneObject; grip: ReturnType<typeof handleObject>; yaw: number; release?: ReturnType<typeof handleObject> }[];
  at: PathPoint;
  yaw: number;
  steps: Parameters<typeof compileObjectActor>[0]["steps"];
};
type Options = {
  canBuild: boolean;
  newIds: ReadonlySet<string>;
  locations?: Map<string, Site>;
  directions?: z.infer<typeof directionSchema>;
  roles?: z.infer<typeof roleSchema>;
};
function shotKind(text: string): ScriptFocus["kind"] {
  if (/跟|追/.test(text)) return "follow";
  if (/手|物件/.test(text)) return "hands";
  if (/反应|特写/.test(text)) return "reaction";
  if (/双人|多人|群/.test(text)) return "pair";
  if (/全|远/.test(text)) return "wide";
  if (/近/.test(text)) return "close";
  return "over";
}
const offset = (p: PathPoint, x: number, y: number, z: number) => ({ x: p.x + x, y: p.y + y, z: p.z + z });
const midpoint = (a: PathPoint, b: PathPoint) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
const distance = (a: Pick<PathPoint, "x" | "z">, b: Pick<PathPoint, "x" | "z">) => Math.hypot(b.x - a.x, b.z - a.z);
const angle = (p: Pick<PathPoint, "x" | "z">, q: Pick<PathPoint, "x" | "z">) => Math.atan2(q.x - p.x, q.z - p.z) * 180 / Math.PI;
const facing = (yaw: number) => ({ x: Math.sin(yaw * Math.PI / 180), z: Math.cos(yaw * Math.PI / 180) });
const round = (v: number) => Math.round(v * 1000) / 1000;

type StagePath = ReturnType<ReturnType<typeof scriptRoute>["path"]>;
const pathMeters = (path: StagePath) => path.reduce((sum, p, i) => sum + (i ? distance(path[i - 1]!, p) : 0), 0);

// 按表演轨的匀速分段取位。只有同一时段真正靠近才需要让行，先后经过同一点无需绕路。
function pathPosition(path: StagePath, t: number) {
  let remaining = pathMeters(path) * Math.min(1, Math.max(0, t));
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, b = path[i]!, length = distance(a, b);
    if (length > 0 && remaining <= length) {
      const f = remaining / length;
      return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f };
    }
    remaining -= length;
  }
  return path.at(-1)!;
}

// ACT: 保留家具寻路和停步位置，仅给直线交汇段试短弧线。狭窄通道无法分流时不强行穿墙。
function passActors(player: Player, path: StagePath, at: number, seconds: number, people: Player[], route: ReturnType<typeof scriptRoute>) {
  const length = pathMeters(path);
  if (path.length !== 2 || length < 1 || seconds <= 0) return path;
  const others = people.flatMap(p => p === player ? [] : p.steps.flatMap(step =>
    step.kind === "walk" && step.start < at + seconds && step.start + step.duration > at
      ? [{ step, clearance: (player.object.scale.y + p.object.scale.y) * 0.32 }] : []));
  if (!others.length) return path;
  const count = Math.min(60, Math.max(12, Math.ceil(length / 0.18)));
  const samples = Array.from({ length: count + 1 }, (_, i) => others.map(({ step, clearance }) => ({
    point: pathPosition(step.path, (at + i / count * seconds - step.start) / step.duration), clearance,
  })));
  const score = (candidate: StagePath) => samples.reduce((total, group, i) => {
    const pos = pathPosition(candidate, i / count);
    return total + group.reduce((loss, p) => loss + Math.max(0, p.clearance - distance(pos, p.point)) ** 2, 0);
  }, 0);
  let best = path, loss = score(path);
  const a = path[0]!, b = path[1]!, dx = b.x - a.x, dz = b.z - a.z;
  for (const side of [0.44, -0.44, 0.75, -0.75, 1.1, -1.1]) {
    if (!loss) break;
    const curve = [a, ...[0.25, 0.5, 0.75].map(t => {
      const shift = Math.sin(t * Math.PI) * side / length;
      return { x: a.x + dx * t + dz * shift, z: a.z + dz * t - dx * shift };
    }), b];
    if (pathMeters(curve) > length * 1.28 || curve.some((p, i) => i && !route.open(curve[i - 1]!, p))) continue;
    const cost = score(curve);
    if (cost < loss) { best = curve; loss = cost; }
  }
  return best;
}

function walk(actor: Player, to: PathPoint, start: number, duration: number, yaw?: number, backward = false, path: StagePath = [actor.at, to]) {
  const gap = distance(actor.at, to);
  if (gap > 0.04) {
    const seconds = Math.max(0.15, duration - (yaw === undefined ? 0 : 0.27));
    const speed = pathMeters(path) / seconds;
    const label = backward ? "后退" : speed > 2.2 ? "跑向" : "走向";
    actor.steps.push({ kind: "walk", path, start, duration: seconds, speed, y: actor.at.y, label, verb: { kind: "walk", name: label, speed, backward } });
    actor.yaw = angle(path.at(-2) ?? actor.at, to) + (backward ? 180 : 0);
    actor.at = to;
  }
  if (yaw !== undefined && Math.abs(actor.yaw - yaw) > 1) {
    const turn = Math.min(duration, gap > 0.04 ? 0.26 : 0.36);
    actor.steps.push({ kind: "turn", start: start + duration - turn, duration: turn, label: "转向", yaw });
    actor.yaw = yaw;
  }
}

function pose(actor: Player, word: string, start: number, seconds: number, target?: Pick<Player, "at">) {
  if (seconds < 0.24) return;
  const preset = findMotionPreset(word);
  const verb = preset ? undefined : matchStageVerb(word)?.verb;
  const duration = round(Math.min(seconds, /抬腕|遮雨|戒备|反掌|推门/.test(word) ? 5 : preset?.seconds ?? 2.5));
  if (preset) {
    const yaw = target ? (angle(actor.at, target.at) - actor.yaw + 540) % 360 - 180 : undefined;
    const motion = preset.build(preset.seconds, yaw);
    const scale = duration / motion.keyframes.at(-1)!.time;
    for (const key of motion.keyframes) key.time = round(key.time * scale);
    const prior = actor.steps.at(-1);
    if (preset.id === "withdraw" && prior?.kind === "pose" && prior.motion && !prior.base && prior.start + prior.duration <= start + 0.001
        && start - prior.start < 9 && prior.state === "raise" && prior.label !== "拿起") {
      // 明确有收手时，让抬手的末势跨过对白和停顿，收手从同一只手的同一姿势开始。
      const frames = prior.motion.keyframes;
      if (prior.label === "举手") frames.pop();
      prior.duration = round(start - prior.start);
      frames.at(-1)!.time = prior.duration;
      const raised = frames.at(-1)!.rotations!;
      if (prior.label === "举手") {
        motion.keyframes[0]!.rotations = { ...motion.keyframes[0]!.rotations, ...raised, rightForeArm: [0, 0, 0] };
        motion.keyframes[1]!.rotations = { rightUpperArm: [-8, 0, -109], rightForeArm: [-12, 0, 0] };
      }
    }
    actor.steps.push({ kind: "pose", label: preset.name, start, duration, motion,
      ...(actor.seated ? { base: "cc0SitIdle", state: "sit" as const } : preset.id === "liftHand" || preset.id === "raise" ? { state: "raise" as const } : {}) });
  } else if (verb?.kind === "anim") {
    actor.steps.push({ kind: "pose", label: verb.name, start, duration, animation: verb.animation });
  }
}

// 刚做完动作就开口时，在原姿势上接话，末尾再回正。明确的动作提示和较长的停顿仍然分开表演。
function speakInPose(actor: Player, start: number, seconds: number) {
  const prior = actor.steps.at(-1);
  if (prior?.kind !== "pose" || !prior.motion || prior.state || prior.base || seconds < 0.45) return;
  const gap = start - prior.start - prior.duration;
  if (gap < -0.001 || gap > 0.45) return;
  const release = findMotionPreset(prior.label)?.releaseFrames;
  if (!release) return;
  const frames = prior.motion.keyframes;
  const last = frames.at(-1 - release)!;
  const head = last.rotations?.head;
  if (!head || frames.length > 30) return;
  const extra = gap + Math.min(seconds, 3.6);
  const delay = round(extra);
  const recovery = frames.splice(-release);
  const pitch = head[0] < -24 ? -10 : head[0] > 12 ? -7 : -3;
  frames.push(
    { ...last, time: round(last.time + Math.min(0.35, extra * 0.42)), rotations: { ...last.rotations, head: [head[0] + pitch, head[1], head[2]] } },
    { ...last, time: round(last.time + delay), rotations: { ...last.rotations, head: [head[0] + pitch * 0.68, head[1] + 2, head[2]] } },
    ...recovery.map(frame => ({ ...frame, time: round(frame.time + delay) })),
  );
  prior.duration = frames.at(-1)!.time;
}

type Sightline = { actor: SceneObject; prop: SceneObject; at: number };
type ActionFrame = { start: number; end: number; ids: string[]; intent: Parameters<typeof frameActors>[3]; sightline?: Sightline };

// 新入场人物还没有观众看见的站位。以停下的位置为准，沿空出来的通道为助跑留距离。
function placeEntrance(actor: Player, partner: Player, speed: number, seconds: number, open: ReturnType<typeof scriptRoute>["open"]) {
  const gap = 0.54 * (actor.object.scale.y + partner.object.scale.y);
  const reach = gap + Math.min(9, speed * seconds * actor.object.scale.y);
  const was = distance(actor.at, partner.at);
  if (was >= reach * 0.75) return;
  const axis = angle(partner.at, actor.at);
  for (let radius = reach; radius > was + 0.45; radius -= 0.55) {
    for (const turn of [0, -30, 30, -60, 60, -90, 90, 135, -135, 180]) {
      const dir = facing(axis + turn);
      const point = offset(partner.at, radius * dir.x, 0, radius * dir.z);
      if (!open(partner.at, point)) continue;
      actor.at = actor.object.position = point;
      actor.object.height = point.y;
      actor.yaw = angle(point, partner.at);
      actor.object.rotation = { ...actor.object.rotation, y: actor.yaw };
      return;
    }
  }
}

function actionFrames(shot: CameraShot, cast: Player[], actor: Player, partner: Player | undefined, camera?: string) {
  const { start, end } = shot;
  const beats = cast.flatMap(player => player.steps
    .filter(step => step.start >= start - 0.001 && step.start < end - 0.001)
    .map(step => ({ player, start: step.start, end: step.start + step.duration, pose: step.kind === "pose",
      contact: step.kind === "pose" && /伸手|握手|击掌/.test(step.label),
      handled: step.kind === "pose" && step.motion ? player.carries?.find(c => c.grip.motion === step.motion || c.release?.motion === step.motion)?.object : undefined,
      gesture: step.kind === "pose" && /抬腕|抬手|指向|举手|挥手|拿起|放回|探身/.test(step.label),
      move: step.kind === "walk" && step.speed * step.duration > 1.2 }))).sort((a, b) => a.start - b.start);
  const pair = partner && !cast.includes(partner) ? [...cast, partner] : cast;
  const kind = shotKind(camera ?? "");
  const motion = beats.filter(beat => beat.move);
  const times = [start];
  const single = /长镜|一镜|不切|同框到底/.test((camera ?? "") + (shot.note ?? ""));
  if (!single && motion.length) {
    // 起步、到达两侧都可能有表演。单纯的转身或等待不单切一镜。
    const leave = motion[0]!.start;
    let arrive = motion[0]!.end;
    for (const next of motion.slice(1)) {
      if (next.start - arrive > 0.55) break;
      arrive = Math.max(arrive, next.end);
    }
    if (leave - start >= 0.88 && end - leave >= 1 && beats.some(b => b.pose && b.start < leave - 0.3)) times.push(leave);
    if (arrive - times.at(-1)! >= 1 && end - arrive >= 0.88 && beats.some(b => b.pose && b.end > arrive + 0.3)) {
      times.push(arrive);
      // 行进结束后还有独立反应和接触，先让观众看见动因，再交代两人关系。
      const contact = beats.find(b => b.contact && b.start > arrive + 1.2);
      const cause = contact && beats.findLast(b => b.pose && b.player !== contact.player && b.start >= arrive && b.end <= contact.start);
      if (contact && cause && end - cause.end > 1.05) times.push(round(cause.end + 0.1));
    }
  } else if (!single && end - start >= 2.1) {
    // 两个不同主体先后出手，给发起动作单独视点，切到触碰前再交代距离。
    const contact = beats.find(b => b.contact && b.start - start >= 0.96 && end - b.start >= 0.7 &&
      beats.some(a => a.gesture && a.player !== b.player && a.start < b.start - 0.58 && a.end <= b.start + 0.08));
    const handling = beats.find(b => b.handled && b.start - start >= 0.96 && end - b.start >= 0.8 &&
      beats.some(a => a.pose && a.end <= b.start && a.player === b.player));
    if (contact) times.push(round(contact.start - 0.09));
    else if (handling && kind !== "wide" && kind !== "pair") times.push(round(handling.start - 0.08));
  }
  if (!single && !motion.length && times.length === 1 && end - start >= 2.25 && kind !== "pair" && kind !== "wide") {
    for (const reply of beats.filter(b => b.pose && b.player !== actor)) {
      if (reply.start - start < 0.65) continue;
      // 配角接戏时，主角的动作至少要过发力点。两边都来不及读完就保留同框。
      const lead = beats.findLast(b => b.player === actor && b.pose && b.start < reply.start);
      const cut = round(Math.max(reply.start, lead ? lead.start + (lead.end - lead.start) * 0.62 : 0));
      if (end - cut < 0.76 || cut > reply.end - 0.45) continue;
      times.push(cut);
      break;
    }
  }
  return times.map((a, index): ActionFrame => {
    const b = times[index + 1] ?? end;
    const active = beats.filter(beat => beat.start < b - 0.05 && beat.end > a + 0.05);
    const moving = active.filter(beat => beat.move);
    const acting = [...new Set(active.map(beat => beat.player))];
    const reverse = !motion.length && times.length > 1;
    const focus = reverse ? active.find(beat => beat.gesture || beat.contact)?.player ??
      active.find(beat => beat.pose && (!index || beat.player !== actor))?.player ?? actor : actor;
    // 取放已经有独立时间段时，让小件和接触的手占据画面。对白、多人同框和长途走近仍优先看人。
    const handling = active.find(beat => beat.handled);
    if (handling?.handled && !single && !moving.length && acting.length === 1 && b - a < 3.2 &&
        kind !== "wide" && kind !== "pair" && (kind === "hands" || times.length > 1)) {
      return { start: a, end: b, ids: [handling.handled.id], intent: { size: "medium", follow: false, inHand: handling.player.object.id } };
    }
    const detail = active.some(beat => beat.contact);
    const subjects = detail && pair.length === 2 ? pair : moving.length ? moving.map(beat => beat.player) : reverse ? [focus]
      : motion.length && !moving.length && acting.length === 1 ? acting
      : kind === "pair" || kind === "wide" ? pair : acting.length ? acting : [focus];
    const ids = [...new Set(subjects.map(p => p.object.id))];
    const size = moving.length || kind === "wide" && !index && !detail ? "wide" : ids.length > 1 || kind === "hands" ? "medium"
      : kind === "close" || kind === "reaction" || reverse ? "close" : "medium";
    return { start: a, end: b, ids, intent: { size, follow: !/固定/.test(camera ?? ""), side: /左侧|右侧|背面|正面|侧面/.exec(camera ?? "")?.[0] } };
  });
}

function sit(actor: Player, seat: ReturnType<ReturnType<typeof scriptRoute>["seat"]>, start: number, seconds: number, opening: boolean) {
  if (!seat) throw new Error(actor.name + "附近没有可用座位，请在此场布置椅凳或指明座位名");
  const root = { ...seat.root, y: actor.at.y };
  actor.standing = { ...seat.standing, y: actor.at.y };
  const yaw = angle(root, offset(root, seat.face.x, 0, seat.face.z));
  if (opening) {
    actor.object.position = actor.at = root;
    actor.object.rotation = { ...actor.object.rotation, y: yaw };
    actor.yaw = yaw;
  } else {
    const approach = Math.min(seconds * 0.65, distance(actor.at, actor.standing) / 1.5 + 0.27);
    walk(actor, actor.standing, start, approach, yaw);
    actor.at = root;
    start += approach;
    seconds -= approach;
  }
  actor.seated = true;
  actor.steps.push({ kind: "pose", start, duration: seconds, label: opening ? "坐着" : "坐下", seatEnd: opening ? undefined : root, animation: opening ? "cc0SitIdle" : "cc0SitDown", loop: opening, state: "sit" });
}

function stand(actor: Player, start: number, duration: number) {
  if (!actor.seated) return;
  actor.steps.push({ kind: "pose", start, duration, label: "起身", animation: "cc0StandUp", seatEnd: actor.standing });
  if (actor.standing) actor.at = actor.standing;
  actor.standing = undefined;
  actor.seated = false;
}

// 无需挪动已经出镜的人。新落点若和其他演员相撞，在目标周围找最近的空位。
function freeMark(player: Player, goal: PathPoint, others: Player[], route: ReturnType<typeof scriptRoute>, partner?: Player, startYaw?: number) {
  const neighbors = others.filter(p => p !== player && p !== partner);
  const fits = (point: PathPoint) => neighbors.every(p => distance(p.at, point) >= 0.37 * (p.object.scale.y + player.object.scale.y));
  if (fits(goal)) return goal;
  const center = partner?.at ?? goal;
  const axis = startYaw ?? angle(center, partner ? goal : player.at);
  const turns = startYaw === undefined ? [35, -35, 65, -65, 90, -90, 125, -125, 160, -160, 180] : [90, -90, 65, -65, 115, -115, 45, -45, 135, -135, 0, 180];
  for (const radius of partner ? [distance(center, goal), distance(center, goal) + 0.4] : [0.78, 1.12]) {
    for (const turn of turns) {
      const dir = facing(axis + turn);
      const point = offset(center, radius * dir.x, 0, radius * dir.z);
      if (fits(point) && route.open(startYaw === undefined ? player.at : goal, point)) return point;
    }
  }
  return goal;
}

// 自由移动的相对位移表达方向和距离。若直线撞到布景，在可通行的方向里优先取与原意最近的一条。
// 同向行进共用避障方向和缩放比例，保留各自的位移差。指定物件和对手的走位另走寻路。
function clearRun(steps: BlockingStep[], step: BlockingStep, actor: Player, end: PathPoint,
  resolve: (name: string) => Player | undefined, route: ReturnType<typeof scriptRoute>, lanes: Map<BlockingStep, { x: number; z: number }>) {
  const lane = lanes.get(step);
  if (lane) return offset(actor.at, lane.x, 0, lane.z);
  const length = distance(actor.at, end);
  if (length < 0.5) return end;
  const axis = angle(actor.at, end);
  const group = [{ actor, step, ratio: 1 }];
  if (step.by) for (const other of steps) {
    if (step.who === other.who || !other.by || other.to || lanes.has(other) || Math.abs(other.from! - step.from!) > 0.22) continue;
    const partner = resolve(other.who);
    const movement = matchStageVerb(other.act)?.verb;
    if (!partner || movement?.kind !== "walk" || movement.backward || distance(actor.at, partner.at) > 4) continue;
    const x = other.by[0]!, z = other.by[1]!;
    const ahead = facing(axis);
    if (Math.abs(Math.hypot(x, z) - length) > length * 0.25 || x * ahead.x + z * ahead.z < Math.hypot(x, z) * 0.91) continue;
    group.push({ actor: partner, step: other, ratio: Math.hypot(x, z) / length });
  }
  let best: { x: number; z: number } | undefined, score = Infinity;
  for (const turn of [0, 14, -14, 28, -28, 45, -45, 67, -67, 90, -90]) {
    const dir = facing(axis + turn);
    for (const scale of [1, 0.85, 0.68, 0.5, 0.35]) {
      const cost = Math.abs(turn) / 90 + (1 - scale) * 1.5;
      if (cost >= score) break;
      const x = dir.x * length * scale, z = dir.z * length * scale;
      if (!group.every(({ actor, ratio }) => route.open(actor.at, offset(actor.at, x * ratio, 0, z * ratio)))) continue;
      best = { x, z };
      score = cost;
      break;
    }
  }
  if (!best) return end;
  for (const other of group) lanes.set(other.step, { x: best.x * other.ratio, z: best.z * other.ratio });
  return offset(actor.at, best.x, 0, best.z);
}

function gripAction(word: string) {
  if (/^(?:伸手|右手|用右手)?(?:拿起|捧起|拾起|提起|取下|取起|抓起|端起|托起)$/.test(word)) return "拿起";
  if (/^(?:放下|放回|放回原处|放回原位|放回去|搁下)$/.test(word)) return "放回";
}

// 选可站立的取物点，按真实臂长解手势。先移动到位，接触期间才允许切换道具的父骨骼。
function handleObject(player: Player, action: "拿起" | "放回", object: SceneObject, at: number,
  route: ReturnType<typeof scriptRoute>, people: Player[], support: boolean, allow: (seconds: number) => number) {
  const putting = action === "放回";
  const scale = player.object.scale.y;
  const shape = footprintOf(object.asset);
  if (player.seated || player.object.asset.shape !== "riggedPerson" || !shape ||
      Math.max(shape.width * object.scale.x, shape.depth * object.scale.z, shape.height * object.scale.y) > 0.44 * scale) {
    throw new Error("拿起、放回只支持站立人偶面前能单手拿的小物件。请检查道具实物尺寸和坐姿");
  }
  const aim = object.position;
  const width = player.object.scriptLook === "woman" || player.object.scriptLook === "mother" ? 0.87 : player.child ? 0.83 : 1;
  const height = shape.height * object.scale.y / scale;
  const palm = palmOffset(support, height);
  const wrist = (0.302 - palm[0]) * width * scale;
  const heading = angle(aim, player.at);
  let spot = player.at;
  if (distance(spot, aim) > scale * 0.69 || distance(spot, aim) < scale * 0.35) {
    const points = [0, 20, -20, 43, -43, 70, -70, 90, -90].flatMap(turn => {
      const dir = facing(heading + turn);
      return [0.52, 0.62, 0.71].map(radius => offset(aim, dir.x * scale * radius, 0, dir.z * scale * radius));
    });
    const free = points.find(p => route.open(p, p) && people.every(other => other === player || distance(other.at, p) > 0.56 * scale));
    if (!free) throw new Error("手够不到" + object.name + "，请把道具移到靠近人物的台边，旁边留出站位");
    spot = { ...free, y: route.floorAt(free) };
  }
  const distanceToProp = distance(spot, aim);
  const yaw = angle(spot, aim) + Math.asin(wrist / distanceToProp) * 180 / Math.PI;
  const moving = distance(spot, player.at) > 0.04;
  const path = moving ? route.path(player.at, spot) : [player.at, spot];
  const turn = Math.abs((yaw - player.yaw + 540) % 360 - 180);
  const approach = moving ? pathMeters(path) / (1.46 * scale) + 0.27 : turn > 1 ? Math.min(0.46, 0.1 + turn / 240) : 0;
  const duration = allow(approach + 1.08);
  if (duration - approach < 0.38) throw new Error("留给取放的时间不足，请提前走近物体");
  if (approach) walk(player, spot, at, approach, yaw, false, path);
  const seconds = round(duration - approach);
  const forward = Math.sqrt(distanceToProp ** 2 - wrist ** 2) / scale;
  const motion = gripMotion(seconds, forward, (aim.y - route.floorAt(spot)) / scale + height / 2, palm, putting, support);
  const start = round(at + approach);
  player.steps.push({ kind: "pose", label: action, start, duration: seconds, motion, ...(putting ? {} : { state: "raise" as const }) });
  const contact = round(start + seconds * (putting ? 1 - gripPhase : gripPhase));
  return { contact, height, start, end: start + seconds, motion, palm, support };
}

function blockActors(steps: BlockingStep[], resolve: (name: string) => Player | undefined,
  start: number, seconds: number, line: string, half: number, unseen: Set<string>, route: ReturnType<typeof scriptRoute>, people: Player[],
  props: Direction["props"], center: PathPoint, movable: (id: string) => boolean) {
  const actors = new Set<Player>();
  const taps = new Map<string, { start: number; position: PathPoint; dir: ReturnType<typeof facing> }>();
  let sightline: Sightline | undefined;
  const busy = new Map<Player, number>();
  const lanes = new Map<BlockingStep, { x: number; z: number }>();
  // 针对整拍统一延后落点之后的表演。错峰或同时出发的两人不能把同一段时间加两次。
  const delays: { until: number; extra: number }[] = [];
  const fixed = /\d+(?:\.\d+)?\s*秒/.test(line);
  const ordered = [...steps].sort((a, b) => (a.from ?? 0) - (b.from ?? 0));
  // 同一拍先排完所有人的出发位，再推进到终点。共用出入口时优先沿行进方向的两侧站开。
  const placed = new Set<Player>();
  const started = new Set<Player>();
  for (const step of ordered) {
    const player = resolve(step.who);
    if (!player || started.has(player) || !unseen.has(player.object.id) || player.steps.length) continue;
    if (step.mark) {
      const [x, z, yaw] = step.mark;
      const mark = offset(center, x, 0, z);
      if (!route.open(mark, mark)) throw new Error(step.who + "的出场位置与障碍物相交或超出场地，请把 mark 移到可通行区域");
      if ([...placed].some(p => distance(p.at, mark) < (p.object.scale.y + player.object.scale.y) * 0.27)) {
        throw new Error(step.who + "的出场位置与其他演员重合，请分开 mark");
      }
      mark.y = route.floorAt(mark);
      player.object.position = player.at = mark;
      player.object.height = mark.y;
      player.yaw = yaw;
      player.object.rotation = { ...player.object.rotation, y: yaw };
      placed.add(player);
      started.add(player);
      continue;
    }
    const verb = matchStageVerb(step.act)?.verb;
    const standBy = verb?.kind === "wait" || verb?.kind === "clear";
    const name = standBy ? step.to : verb?.kind === "walk" || verb?.kind === "exit" ? step.origin : undefined;
    if (!standBy || name) started.add(player);
    if (!name || standBy && resolve(name)) continue;
    const prop = route.thing(name, player.at);
    const goal = prop && route.approach(prop, player.at);
    if (!prop || !goal) {
      if (!standBy) throw new Error("没有找到可站立的出发地点：" + name);
      continue;
    }
    const startAt = { ...goal, y: player.at.y };
    const facingTo = step.by ? offset(startAt, step.by[0]!, 0, step.by[1]!)
      : step.to && !standBy ? resolve(step.to)?.at ?? route.thing(step.to, goal)?.position : prop.position;
    const yaw = facingTo ? angle(goal, facingTo) : player.yaw;
    player.object.position = player.at = freeMark(player, startAt, people, route, undefined, yaw);
    player.yaw = !step.by && facingTo ? angle(player.at, facingTo) : yaw;
    player.object.rotation = { ...player.object.rotation, y: player.yaw };
    placed.add(player);
  }
  for (const step of ordered) {
    const player = resolve(step.who);
    if (!player) throw new Error("场内没有该演员：" + step.who);
    const partner = step.to ? resolve(step.to) : undefined;
    const verb = matchStageVerb(step.act)?.verb;
    const preset = findMotionPreset(step.act);
    const prop = step.to && !partner ? route.thing(step.to, player.at) : undefined;
    if (step.to && !partner && !prop && verb?.kind !== "sit") throw new Error("找不到动作对象：" + step.to);
    const tap = preset?.id === "tapFoot" ? props?.find(item => item.name === prop?.name || !step.to && props.length === 1) : undefined;
    const destination = tap?.toFeet && resolve(tap.toFeet);
    const target = destination ? destination.at : tap?.by ? offset(player.at, tap.by[0]!, 0, tap.by[2]!) : partner?.at ?? prop?.position;
    const from = step.from ?? 0, until = step.until ?? 1;
    const delay = Math.max(0, ...delays.filter(d => d.until <= from + 0.001).map(d => d.extra));
    let duration = round((until - from) * seconds), at = round(start + from * seconds + delay);
    const allow = (required: number) => {
      if (fixed || required <= duration) return duration;
      delays.push({ until, extra: delay + required - duration });
      duration = required;
      return duration;
    };
    if (duration < 0.24 || from + 0.0001 < (busy.get(player) ?? 0)) {
      throw new Error(step.who + "的“" + step.act + "”时间与相邻动作冲突，请统一角色称呼并按顺序写，省略from和until即可自动排期");
    }
    busy.set(player, until);
    actors.add(player);
    const action = gripAction(step.act);
    if (action) {
      const held = player.carries?.at(-1);
      const current = held && !held.release ? held : undefined;
      if (action === "拿起" && current) throw new Error(step.who + "手中已有物件，先放回再拿起");
      if (action === "放回" && !current) throw new Error(step.who + "手中还没有物件，请先拿起");
      const object = action === "拿起" ? step.to && route.prop(step.to) : current?.object;
      if (!object || !movable(object.id)) throw new Error("请指明本场新布置的小物件名称，不能拿取已有轨道的物体");
      if (action === "拿起" && people.some(other => other.carries?.some(c => c.object === object && !c.release))) {
        throw new Error("物件还在其他演员手中：" + object.name);
      }
      const support = current?.grip.support ?? /托|端起|捧起/.test(line + step.act);
      const handling = handleObject(player, action, object, at, route, people, support, allow);
      if (current) current.release = handling;
      else (player.carries ??= []).push({ object, grip: handling, yaw: player.yaw });
    } else if (verb?.kind === "sit") {
      if (player.seated) continue;
      const occupied = new Map(people.map(p => [p.object.id, p.at]));
      const seat = route.seat(player.at, player.object.id, occupied, prop);
      const opening = !player.steps.length && unseen.has(player.object.id);
      if (seat && !opening) allow(0.78 + distance(player.at, seat.standing) / 1.55 + 0.27);
      sit(player, seat, at, duration, opening);
    } else if (verb?.kind === "stand") {
      // 出场第一件事是从座位起身，先在附近的实物座位上建立初始坐姿。
      if (!player.seated && !player.steps.length && unseen.has(player.object.id) && !/蹲|跪|躺|地上|地面/.test(line)) {
        const seat = route.seat(player.at, player.object.id, new Map(people.map(p => [p.object.id, p.at])), prop);
        if (seat && (prop || distance(player.at, seat.root) < 1.5)) {
          const lead = Math.max(0, 0.32 - (at - start));
          allow(0.78 + lead);
          const ready = Math.min(lead, duration * 0.4);
          at += ready;
          duration -= ready;
          sit(player, seat, start, at - start, true);
        }
      }
      if (player.seated) allow(0.78);
      stand(player, at, duration);
    }
    else if (verb?.kind === "walk" || verb?.kind === "exit") {
      if (player.seated) {
        const rise = Math.min(0.85, duration * 0.4);
        stand(player, at, rise);
        at += rise;
        duration -= rise;
      }
      const backward = verb.kind === "walk" && !!verb.backward;
      if (!backward && partner && !step.by && !placed.has(player) && !player.steps.length && unseen.has(player.object.id)) {
        placeEntrance(player, partner, verb.speed, duration, route.open);
      }
      let end: PathPoint;
      if (step.by) end = offset(player.at, step.by[0]!, 0, step.by[1]!);
      else if (backward) {
        const dir = facing(player.yaw);
        const reach = Math.min(0.55, verb.speed * duration) * player.object.scale.y;
        end = offset(player.at, -dir.x * reach, 0, -dir.z * reach);
      } else if (prop) {
        const goal = route.approach(prop, player.at);
        if (!goal) throw new Error("物件周围没有可站立的空间：" + prop.name);
        end = { ...goal, y: player.at.y };
      } else if (partner) {
        const dir = facing(angle(partner.at, player.at));
        const gap = Math.min(distance(partner.at, player.at), 0.54 * (player.object.scale.y + partner.object.scale.y));
        end = offset(partner.at, gap * dir.x, 0, gap * dir.z);
      } else {
        const dir = facing(player.yaw);
        end = offset(player.at, dir.x * verb.speed * duration, 0, dir.z * verb.speed * duration);
      }
      if (!backward && !target) end = clearRun(steps, step, player, end, resolve, route, lanes);
      end = freeMark(player, end, people, route, step.by ? undefined : partner);
      if (Math.max(Math.abs(end.x), Math.abs(end.z)) > half - 0.3 || distance(end, player.at) > Math.max(4, duration * 8)) throw new Error(step.who + "移动过远，请缩短by或增加这一拍的秒数");
      const turn = !backward && target && duration > 0.55 && Math.abs((angle(end, target) - angle(player.at, end) + 540) % 360 - 180) > 12 ? angle(end, target) : undefined;
      const direct = route.path(player.at, end);
      const slow = verb.speed < 2.2 && /慢慢|缓慢|缓步|慢走|蹑手蹑脚/.test(line);
      // 同时段按相对位移编排的走位，距离差就是速度差。仅在超过该步态可用的速度范围时调整。
      const timedRun = !backward && step.by && verb.speed > 2.2;
      const speed = (slow ? 1.05 : verb.speed) * player.object.scale.y;
      const pivot = turn === undefined ? 0 : 0.27;
      const fastest = timedRun ? 6.8 * player.object.scale.y : speed / (slow ? 0.95 : 0.85);
      const slowest = timedRun ? 2.28 * player.object.scale.y : speed / 1.22;
      const estimate = Math.min(Math.max(duration - pivot, pathMeters(direct) / fastest), pathMeters(direct) / slowest);
      const path = backward ? direct : passActors(player, direct, at, estimate, people, route);
      const pivotStep = player.steps.at(-1);
      if (!backward && pivotStep?.kind === "turn" && pivotStep.label === "转身" && at - pivotStep.start < 1.1 && path[1]) {
        // 没指定目标的转身与下一步共用出发方向，避免先机械地转半圈、脚下再反向纠正。
        pivotStep.yaw = angle(player.at, path[1]);
      }
      const meters = pathMeters(path);
      // 连续的同向走位可跨对白行和切点。把排期留下的短缝接到前一段，显式等待、反向、转身仍然停步。
      if (!player.paused && !fixed && pivotStep?.kind === "walk" && !backward && pivotStep.verb.kind === "walk" && !pivotStep.verb.backward
          && !/^(?:停|顿|待|片刻|迟疑|犹豫|驻足)/.test(line) && path[1] && pivotStep.path.length >= 2) {
        const gap = at - pivotStep.start - pivotStep.duration;
        const course = angle(pivotStep.path.at(-2)!, pivotStep.path.at(-1)!);
        if (gap > 0 && gap <= Math.min(0.52, pivotStep.duration * 0.24) && Math.cos((course - angle(path[0]!, path[1])) * Math.PI / 180) > 0.78) {
          pivotStep.duration = at - pivotStep.start;
        }
      }
      player.paused = false;
      allow(meters / fastest + pivot);
      walk(player, end, at, Math.min(duration, meters / slowest + pivot), turn, backward, path);
    } else if (verb?.kind === "face") {
      if (!player.seated && (target || /转身/.test(step.act))) {
        const yaw = target ? angle(player.at, target) : player.yaw + 180;
        const turn = Math.min(duration, target ? 0.36 : 0.48);
        player.steps.push({ kind: "turn", start: at, duration: turn, label: target ? "看向" : "转身", yaw });
        player.yaw = yaw;
      } else pose(player, step.act === "回头" ? "回头" : "转头", at, duration, target && { at: target });
    } else if (verb?.kind === "wait" || verb?.kind === "clear") {
      player.paused = true;
      continue;
    } else if (preset || verb?.kind === "anim") {
      // 先让手在真实臂长内够到对手，再演手势。接触间距取伸臂掌心到根部的距离及对手躯干半径。
      if (partner && !player.seated && preset?.id === "reach") {
        const gap = 0.60 * player.object.scale.y + 0.13 * partner.object.scale.y;
        const delta = distance(player.at, partner.at) - gap;
        const approach = delta / (1.75 * player.object.scale.y);
        if (approach >= 0.14 && approach < 1.35 && (!fixed || duration - approach >= 0.42)) {
          const dir = facing(angle(partner.at, player.at));
          const end = freeMark(player, offset(partner.at, gap * dir.x, 0, gap * dir.z), people, route, partner);
          if (route.open(player.at, end)) {
            allow(approach + 0.82);
            walk(player, end, at, approach);
            at += approach;
            duration -= approach;
          }
        }
      }
      if (preset && ["point", "watch", "wave", "waveHigh", "clap", "conduct", "pant"].includes(preset.id)) allow(0.95);
      if (tap) allow(0.68);
      if (target && !player.seated && preset && ["point", "reach", "tapFoot", "wave", "waveHigh", "lookDown", "lookUp"].includes(preset.id)) {
        const yaw = angle(player.at, target);
        if (Math.abs((yaw - player.yaw + 540) % 360 - 180) > 10) {
          if (unseen.has(player.object.id) && !player.steps.length && at - start < 0.25) {
            player.yaw = yaw;
            player.object.rotation = { ...player.object.rotation, y: yaw };
          } else {
            const turn = Math.min(0.38, duration * 0.43);
            walk(player, player.at, at, turn, yaw);
          }
        }
      }
      pose(player, step.act, at, duration, target && { at: target });
      if (tap && preset) {
        // 脚掌前缘在触碰帧向前约 0.38 米，右脚在身体中线右侧约 0.16 米。
        const dir = facing(player.yaw), scale = player.object.scale.y;
        const position = offset(player.at, (0.38 * dir.x - 0.16 * dir.z) * scale, 0, (0.38 * dir.z + 0.16 * dir.x) * scale);
        taps.set(tap.name, { start: at + Math.min(duration, preset.seconds) * footContactPhase, position, dir });
      }
      if (prop && preset?.id === "point" && distance(player.at, prop.position) >= 3.6) {
        sightline = { actor: player.object, prop, at: at + Math.min(duration, preset.seconds) * 0.47 };
      }
    }
    else throw new Error("未能编排动作：" + step.act + "。请用走到、跑到、看向、挥手、指向、伸手、点头、鞠躬等动作库词或只指定秒数");
  }
  const cast = [...actors];
  const span = seconds + Math.max(0, ...delays.map(d => d.extra));
  const last = Math.max(0, ...cast.flatMap(p => p.steps.filter(s => s.start >= start - 0.001).map(s => s.start + s.duration - start)));
  const hold = fixed || /片刻|停顿|久久|凝视|静静|犹豫|迟疑|停留|定格/.test(line);
  const tail = /渐暗|淡出/.test(line) ? 0.85 : 0.32;
  const length = !hold && last ? Math.min(span, Math.max(0.82, last + tail)) : span;
  return { cast, length: round(length), sightline, taps };
}

// 两人位置连线的法向，取朝舞台敞开面的那一侧。走位后重算，不沿用开场站位。
function pairFront(a: Player, b: Player) {
  if (distance(a.at, b.at) < 0.2) return;
  const sign = a.at.x < b.at.x || a.at.x === b.at.x && a.at.z < b.at.z ? 1 : -1;
  return { x: (a.at.z - b.at.z) * sign, z: (b.at.x - a.at.x) * sign };
}

function portrait(p: Player, others: Player[], kind: "close" | "reaction" | "over" = "close"): ScriptFocus {
  const partners = others.filter(a => a !== p && !a.child);
  const front = partners.length === 1 && !p.child ? pairFront(p, partners[0]!) : undefined;
  return { kind, from: offset(p.at, 0, (p.seated ? 1.04 : 1.46) * p.object.scale.y, 0), front, facing: facing(p.yaw), subjectId: p.object.id, blockers: others.filter(a => a !== p).map(a => a.at) };
}

function invert(actor: Player, start: number, seconds: number): PerformanceClip {
  const scale = actor.object.scale.y;
  const keyframes = [[0, 0, 0, 0], [0.14, 0.12, 0, 0], [0.36, 1.26, 85, 0.25], [0.56, 2.96, 183, 0.6], [0.7, 2.85, 180, 1], [1, 3.02, 180, 3.5]];
  return {
    id: crypto.randomUUID(), name: "倒悬", kind: "transform", start, sourceIn: 0, sourceOut: seconds, sourceDuration: seconds, rate: 1,
    keyframes: keyframes.map(([t, lift, roll, reach]) => ({ time: t! * seconds, position: [0, lift!, reach! / scale], rotation: [0, 0, roll!] })),
  };
}

export function directScript(document: SceneDocument, cameras: SceneCamera[], script: string, options: Options) {
  const aspect = filmFormats[document.film?.format ?? "16:9"];
  const cast = scriptCast(script);
  for (const role of options.roles ?? []) {
    const item = cast.get(role.name) ?? [...cast.values()].find(r => r.aliases?.includes(role.name));
    if (!item) continue;
    item.aliases = [...new Set([...(item.aliases ?? []), role.name, ...(role.aliases ?? []).filter(alias => script.includes(alias))])];
    if (role.look) {
      item.look = role.look;
      item.child = ["girl", "boy", "child"].includes(role.look);
    }
  }
  const boys = [...cast.keys()].filter(name => cast.get(name)?.look === "boy");
  const life = getSceneLife(document.life);
  const manual = new Set(life.tracks?.filter(track => !track.name?.startsWith("台词·")).map(track => track.objectId));
  const takes = cameras.flatMap(camera => (camera.shots ?? []).map(shot => ({ camera, shot }))).sort((a, b) => a.shot.start - b.shot.start);
  const action = takes.filter(({ shot }) => /^[△▲]/.test(shot.note ?? ""));
  // 纯对白沿用过肩反打和原来的导航排期，保留手排走位与跟踪机位。
  if (!action.length && !options.directions?.length && !options.locations?.size && !takes.some(({ shot }) => dialogueCut(shot))) {
    const spoken = withTalkClips(document, cameras);
    return { document, cameras, performance: withStageMoves({ ...document, ...spoken }, cameras, script) ?? spoken };
  }
  const directions = new Map<string, NonNullable<Options["directions"]>[number]>();
  for (const item of options.directions ?? []) {
    const hits = action.filter(({ shot }) => shot.note?.includes(item.cue));
    if (hits.length !== 1) throw new Error("请用能唯一定位动作行的原文短句：" + item.cue);
    if (directions.has(hits[0]!.shot.id)) throw new Error("同一动作行只需一条主动作指令：" + item.cue);
    directions.set(hits[0]!.shot.id, item);
  }
  const objects = [...document.objects];
  const origin = document.view.target;
  const main = { name: "", center: { x: origin.x, y: getTerrainHeight(document.terrain, origin.x, origin.z), z: origin.z } };
  const locations = options.locations;
  const stages = [...new Set(locations?.values())];
  const sites = new Map<string, Player[]>();
  const clips = new Map<string, PerformanceClip[]>();
  const frames = new Map<string, ScriptFocus>();
  const cutaways = new Map<string, { cut: NonNullable<ReturnType<typeof dialogueCut>>; focus: ScriptFocus }>();
  const retained = document.cameras?.filter(c => !c.name.startsWith(coveragePrefix)).length ?? 0;
  const cutLimit = (24 - retained - cameras.length) * 64;
  const teams = [...new Set([...cast.values()].map(row => row.team).filter(Boolean))];
  const formations = teams.length === 2 && action.some(({ shot }) => /对峙|两队|双方|对面|各自/.test(shot.note!));
  const scriptPeople = new Set(cameras.flatMap(c => c.track?.objectId ? [c.track.objectId] : []));
  for (const site of [main, ...stages]) {
    if (sites.has(site.name)) continue;
    const suffix = site.name && "·" + site.name;
    const players: Player[] = [];
    for (const [index, old] of objects.entries()) {
      if (old.asset.shape !== "riggedPerson" || !old.visible || manual.has(old.id)) continue;
      if (suffix ? !old.name.endsWith(suffix) : stages.some(location => old.name.endsWith("·" + location.name))) continue;
      const name = suffix ? old.name.slice(0, -suffix.length) : old.name;
      const role = cast.get(name);
      if (!role && (suffix || !scriptPeople.has(old.id))) continue;
      const object = { ...old };
      const team = teams.indexOf(role?.team);
      if (options.newIds.has(old.id)) {
        const style = role?.description ?? "";
        object.scriptLook = role?.look ?? (role?.child ? "child" : /道袍|道士|天师|道人/.test(style) ? "robe" : role?.lead ? "lead" : "cast");
        const look = object.scriptLook;
        if (look === "girl" || look === "boy" || look === "mother" || look === "scholar") {
          const second = boys.indexOf(name) % 2 === 1;
          const size = look === "girl" ? 0.65 : look === "boy" ? second ? 0.74 : 0.7 : look === "mother" ? 0.93 : 1;
          object.scale = { x: size, y: size, z: size };
        } else if (role?.child) {
          object.scale = { x: 0.65, y: 0.65, z: 0.65 };
          object.position = offset(site.center, 2.15, 0, -1.58);
          object.rotation = { x: 0, y: -36, z: 0 };
        } else if (suffix) {
          const original = sites.get("")?.find(p => p.name === name)?.object;
          if (original) {
            object.color = original.color;
            object.scale = original.scale;
          }
        } else if (formations && team >= 0) {
          const side = team === 0 ? -1 : 1;
          const members = [...cast].filter(([, item]) => item.team === role?.team).sort((a, b) => Number(!!b[1].lead) - Number(!!a[1].lead));
          const slot = members.findIndex(([key]) => key === name);
          const row = Math.ceil(slot / 2);
          object.position = offset(site.center, side * (2.35 + row * 1.12), 0, !row ? 0 : (slot % 2 ? -1 : 1) * (row % 2 ? 0.85 : 0.54));
          object.rotation = { x: 0, y: -side * (row ? 80 : 90), z: 0 };
          const size = /高大|壮硕/.test(style) ? 1.045 : /瘦小|体弱|体质偏弱/.test(style) ? 0.94 : 1;
          object.scale = { x: size, y: size, z: size };
        }
        if (look === "woman") object.scale = { x: 0.94, y: 0.94, z: 0.94 };
        object.height = object.position.y;
        objects[index] = object;
      }
      players.push({ object, name, team: role?.team, lead: role?.lead, child: role?.child, at: object.position, yaw: object.rotation.y, steps: [] });
    }
    // 第三人在远处单独现身时，前景二人需要保留中间的视线通道。
    const foreground = players.filter(p => !p.child);
    if (foreground.length === 2 && players.some(p => p.child) && !formations && !suffix && players.every(p => options.newIds.has(p.object.id))) {
      const mid = midpoint(foreground[0]!.at, foreground[1]!.at);
      for (const [index, p] of foreground.entries()) {
        const side = index ? 1 : -1;
        p.object.position = p.at = offset(mid, 0.72 * side, 0, 0);
        p.object.rotation = { x: 0, y: -side * 38, z: 0 };
        p.yaw = p.object.rotation.y;
      }
    }
    sites.set(site.name, players);
  }
  function append(id: string, clip: PerformanceClip) {
    if (manual.has(id)) return;
    if (!clips.has(id)) clips.set(id, []);
    clips.get(id)!.push(clip);
  }
  const props = new Map<string, SceneObject[]>();
  function prop(kind: ScriptPropKind, at: PathPoint, label: string, color?: string) {
    if (!options.canBuild) return [];
    if (!props.has(label)) {
      const group = createScriptProp(kind, at, label, color).map(value => {
        const existing = objects.find(o => o.name === value.name && o.asset.id === value.asset.id);
        if (existing) return existing;
        objects.push(value);
        return value;
      });
      props.set(label, group);
    }
    return props.get(label)!;
  }

  // 同一地点复用道具和人物状态。场标、对白、动作仍沿用原备注与可编辑的时间段。
  let previous = "";
  let pair: string[] = [];
  let partner = "";
  let lastSpeaker = "";
  let broadcast = 0;
  const activeDoor = new Map<string, Player[]>();
  const suspended = new Map<string, ScriptFocus>();
  const hasDoor = /推(?:开|动)?(?:了|那|这|两扇|一扇|扇|大|木|房)*门|门.{0,12}推开/.test(script);
  const played = new Set<string>();
  const sceneTexts = splitScenes(script);
  const stageShots = new Map<string, CameraShot[]>();
  const actionShots = new Map<string, ActionFrame[]>();
  type View = { start: number; focus?: SceneObject; hands: boolean };
  const firstPerson = new Map<string, { observer: SceneObject; views: View[] }>();
  let viewpoint: Player | undefined;
  let returnToScene: string | undefined;
  const landings = new Map<string, PathPoint>();
  const route = scriptRoute({ ...document, objects }, landings);
  const routes = new Map<string, ReturnType<typeof scriptRoute>>();
  // 同名道具可能在不同棚。把站位、视线和座位查询限制在当前布景内。
  if (locations?.size) for (const group of document.objectGroups ?? []) {
    if (!group.id.startsWith("set-")) continue;
    const ids = new Set(group.objectIds);
    routes.set(group.name, scriptRoute({ ...document, objects: objects.filter(o => ids.has(o.id)) }, landings));
  }
  const unseen = new Set(options.newIds);
  const stageDirectors = new Map<string, ReturnType<typeof createScriptStage>>();
  const aliases = new Map([...cast].map(([name, role]) => [name, role.aliases ?? [name]]));
  const openingGroup = document.objectGroups?.find(group => group.id.startsWith("set-"));
  const opening = stageDirections.find(([set]) => openingGroup?.id.startsWith("set-" + set.id + "-"));
  let sceneText = sceneTexts[0] ?? script;
  for (const [index, { shot, camera }] of takes.entries()) {
    const { id, start, end } = shot;
    const note = shot.note ?? "";
    const seconds = round(end - start);
    const direction = directions.get(id);
    const instruction = direction?.act || direction?.who || direction?.props || direction?.observer || direction?.blocking || direction?.camera ? direction : undefined;
    const site = locations?.get(id) ?? main;
    const center = site.center;
    const people = sites.get(site.name)!;
    const adults = people.filter(p => !p.child);
    const leaders = adults.filter(p => p.lead);
    const find = (name?: string) => people.find(p => p.name === name);
    const byId = (id?: string) => people.find(p => p.object.id === id);
    const resolve = (name: string) => find(name) ?? people.find(p => aliases.get(p.name)?.includes(name)) ?? people.find(p => p.child && /孩童|儿童|孩子|小孩/.test(name));
    const key = (label: string) => (site.name || "主景") + "·" + label;
    const door = offset(center, 0, 0, -6);
    const local = (p: Player) => p.object.scale.y;
    const track = (shot.track ?? camera.track)?.objectId;
    const words = /^[△▲]/.test(note);
    const text = note.replace(/^[△▲]\s*/, "");
    const heading = scriptHeading(note);
    if (shot.sceneHeading) sceneText = sceneTexts.find(scene => scene.split("\n", 1)[0] === shot.sceneHeading) ?? sceneText;
    const subjective = /第一(?:人称|视角)|主观(?:镜头|视角|视点)|\bPOV\b/i;
    const objective = /切回.{0,5}(?:正常|客观|第三人称)|结束主观|第三人称视角/;
    if (!index || shot.sceneHeading) {
      const heading = shot.sceneHeading ?? sceneText.split("\n", 1)[0]!;
      const roster = sceneText.split("\n").find(line => /^(?:人物|角色)[：:]/.test(line)) ?? "";
      const pov = subjective.test(heading) ? heading : roster.split(/[，,、]/).find(part => subjective.test(part));
      viewpoint = pov ? people.find(p => (aliases.get(p.name) ?? [p.name]).some(name => pov.includes(name))) ?? people[0] : undefined;
      // 单独的转场说明不占镜头，把视角切换放在下一句真实动作或对白上。
      const lines = sceneText.split("\n");
      const cut = lines.findIndex(line => isSceneTransition(line) && objective.test(line));
      returnToScene = cut >= 0 ? lines.slice(cut + 1).find(line => line.trim() && !isSceneTransition(line)) : undefined;
    }
    if (objective.test(text) || note && returnToScene?.startsWith(note.slice(0, 40))) viewpoint = undefined;
    const stage = site.name ? stageDirections.find(([set]) => set.name === site.name) : opening;
    if (stage && !instruction?.blocking && !instruction?.props && options.canBuild && people.every(person => options.newIds.has(person.object.id))) {
      let direct = stageDirectors.get(site.name);
      if (!direct) {
        const names = sceneRoster(sceneText);
        const actors = people.map(p => ({ id: p.object.id, name: p.name, child: !!p.child, scale: p.object.scale.y, look: p.object.scriptLook ?? "",
          at: [p.at.x - center.x, p.at.y - center.y, p.at.z - center.z] as [number, number, number], yaw: p.yaw }));
        if (names.length) actors.sort((a, b) => names.indexOf(a.name) - names.indexOf(b.name));
        direct = createScriptStage({ center, people: actors, objects, aspect, append, aliases });
        stageDirectors.set(site.name, direct);
      }
      const composed = direct(shot, sceneText, heading || !note && !index, stage[1], instruction?.who);
      if (composed) {
        stageShots.set(id, composed);
        continue;
      }
    }
    const team = teams.find(name => name && text.includes(name));
    const named = people.filter(p => text.includes(p.name)).sort((a, b) => text.indexOf(a.name) - text.indexOf(b.name) || b.name.length - a.name.length);
    const speaking = !words && !heading && note.includes("：");
    const first = named[0];
    const otherLead = leaders[1];
    const pairActors = pair.map(find).filter((p): p is Player => !!p);
    const described = /(?:对面|另一队).{0,8}(?:领头|队长|男生)|道袍青年|道士模样/.test(text) ? otherLead : undefined;
    const pronoun = /^(?:他|她|它)(?!们)/.test(text);
    const propLead = instruction?.props?.some(step => step.name === instruction.who);
    const focusName = propLead ? instruction?.blocking?.[0]?.who : instruction?.who ?? instruction?.blocking?.[0]?.who;
    const actor = focusName ? resolve(focusName) : speaking ? resolve(speakerName(note.split("：")[0]!)) ?? byId(track)
      : pronoun ? find(previous) ?? adults.find(p => !named.includes(p)) : first ?? described ?? byId(track) ?? (/^(?:两人|二人|双方)/.test(text) ? pairActors[0] ?? adults[0] : undefined);
    if (focusName && !actor) throw new Error("动作行中找不到可编排的演员：" + focusName);
    const target = instruction?.to ? resolve(instruction.to) : named.find(p => p !== actor);
    const localRoute = routes.get(site.name || openingGroup?.name || "") ?? route;
    const eye = instruction?.observer ? resolve(instruction.observer) : viewpoint ??
      (subjective.test(instruction?.camera ?? "") || words && subjective.test(text) ? actor ?? people[0] : undefined);
    if (instruction?.observer && !eye) throw new Error("找不到主观镜头的观察者：" + instruction.observer);
    if (eye && !/客观|第三人称/.test(instruction?.camera ?? "")) {
      const looks = (instruction?.blocking ?? []).filter(step => step.to && resolve(step.who) === eye);
      // 座位与行走目的地只负责走位。镜头要对准眼前的人或物，避免低头拍到自己所坐的椅子。
      const spatial = (step: BlockingStep) => /^(sit|stand|walk|wait|clear|exit)$/.test(matchStageVerb(step.act)?.verb.kind ?? "");
      const gaze = looks.find(step => !spatial(step));
      const targetName = looks.some(step => spatial(step) && step.to === instruction?.to)
        ? gaze?.to : instruction?.to ?? gaze?.to;
      const goal = targetName ? resolve(targetName)?.object ?? localRoute.prop(targetName) ?? localRoute.thing(targetName, eye.at) : undefined;
      if (targetName && !goal) throw new Error("找不到主观镜头的观察目标：" + targetName);
      const front = facing(eye.yaw);
      const visible = !goal && looks.some(spatial) && objects.find(o => o.visible && !o.scriptLook && o.name.length > 1 &&
        text.includes(o.name) && distance(eye.at, o.position) < 9 &&
        (o.position.x - eye.at.x) * front.x + (o.position.z - eye.at.z) * front.z > 0.25);
      const focus = goal ?? (actor !== eye ? actor : target)?.object ?? (visible || undefined);
      const hands = /手部|双手|手心|掌心|伸手|抬腕|看表|指尖|手指|低头|我的[左右]?手/.test(text + (instruction?.camera ?? "")) ||
        !!instruction?.blocking?.some(step => resolve(step.who) === eye && /手|腕|指|掌/.test(step.act));
      const views: View[] = [{ start, focus: focus === eye.object ? undefined : focus, hands }];
      // 同一句可以先看向某处，再把视线落到自己手上。依据表演时间切换，不给每个形容词加一镜。
      for (const step of instruction?.blocking ?? []) {
        if (resolve(step.who) !== eye) continue;
        const preset = findMotionPreset(step.act);
        const wrist = preset?.id === "watch";
        if (!wrist && !(step.to && (matchStageVerb(step.act)?.verb.kind === "face" ||
            preset && ["glance", "lookUp", "lookDown", "inspect", "wave", "reach", "point"].includes(preset.id)))) continue;
        const target = !wrist && step.to ? resolve(step.to)?.object ?? localRoute.thing(step.to, eye.at) : undefined;
        if (!wrist && (!target || target === eye.object)) continue;
        const prior = views.at(-1)!;
        const at = round(start + (step.from ?? 0) * seconds);
        const detail = wrist || preset?.id === "inspect" || /挥手|伸手|指向/.test(step.act);
        if (!wrist && prior.focus === target || end - at < 0.56 && !wrist) continue;
        if (at - prior.start < 0.78 || end - at < 0.72) {
          prior.focus = target;
          prior.hands = detail;
        } else views.push({ start: at, focus: target, hands: detail });
      }
      firstPerson.set(id, { observer: eye.object, views });
    } else if (instruction?.to && !target && !instruction.blocking) throw new Error("找不到动作对象：" + instruction.to);
    const two = activeDoor.get(site.name) ?? (pairActors.length === 2 ? pairActors : leaders.length >= 2 ? leaders : adults.slice(0, 2));
    const wide = (size = formations && !site.name ? 13.6 : Math.max(4.5, ...adults.map(p => distance(p.at, center) * 2 + 1))): ScriptFocus => ({ kind: "wide", from: offset(center, 0, 1.16, 0), size });
    const framePair = (a: Player, b: Player, kind: "pair" | "hands" = "pair"): ScriptFocus => ({
      kind, from: offset(midpoint(a.at, b.at), 0, (kind === "hands" ? 1.17 : 1.29) * (local(a) + local(b)) / 2, 0),
      // 并肩同向时延续行进方向，避免前后脚的距离把正面双人镜偏成侧拍。
      facing: kind === "pair" && Math.cos((a.yaw - b.yaw) * Math.PI / 180) > 0.9 ? facing(a.yaw) : pairFront(a, b),
      size: kind === "hands" ? 1.32 : aspect < 1 ? Math.max(1.45, distance(a.at, b.at) + 0.86) : Math.max(2.35, distance(a.at, b.at) + 1.4),
    });
    const moveProp = (kind: ScriptPropKind, group: SceneObject[], action: ScriptPropAction) => {
      if (group.length) for (const move of animateScriptProp(kind, group, action, start, seconds)) append(move.objectId, move.clip);
    };
    let focus: ScriptFocus | undefined;
    if (instruction?.props || instruction?.blocking && actor) {
      const { cast, length, sightline, taps } = blockActors(instruction.blocking ?? [], resolve, start, seconds, text, (document.terrain?.size ?? 80) / 2, unseen, localRoute, people, instruction.props, center,
        id => options.newIds.has(id) && !manual.has(id) && !clips.has(id));
      // 画外音可以跨相邻动作行，但收短动作不能让它压住下一句对白或越过场界。
      const remaining = takes.slice(index + 1).find(item => item.shot.sceneHeading || item.shot.voiceOver || !/^[△▲]/.test(item.shot.note ?? ""))?.shot.start ?? takes.at(-1)!.shot.end;
      const voice = takes.slice(0, index + 1).findLast(item => item.shot.voiceOver)?.shot;
      const safe = voice?.voiceOver ? Math.min(0, voice.start + voice.voiceOver.seconds - remaining) : -seconds;
      const extra = round(Math.max(instruction.props ? 0 : safe, length - seconds));
      if (extra) {
        shot.end = round(shot.end + extra);
        for (const { shot: later } of takes.slice(index + 1)) {
          later.start = round(later.start + extra);
          later.end = round(later.end + extra);
        }
      }
      const parts: ActionFrame[] = instruction.blocking && actor ? actionFrames(shot, cast, actor, target, instruction.camera)
        : [{ start, end: shot.end, ids: [], intent: { size: "medium", follow: !/固定/.test(instruction.camera ?? "") } }];
      if (cast.length > 1 && cast.every(p => unseen.has(p.object.id)) && !/特写|单人|近景|反应/.test(instruction.camera ?? "")) {
        parts[0]!.ids = cast.map(p => p.object.id);
        parts[0]!.intent.size = "wide";
      }
      if (sightline && !instruction.props) parts.at(-1)!.sightline = sightline;
      const propSteps = [...instruction.props ?? []].sort((a, b) => (a.from ?? 0) - (b.from ?? 0));
      for (const [index, step] of propSteps.entries()) {
        const object = localRoute.prop(step.name);
        if (!object || !options.newIds.has(object.id) || manual.has(object.id)) {
          throw new Error("道具运动需要本场新布置的物件确切名称：" + step.name);
        }
        if (people.some(p => p.carries?.some(c => c.object.id === object.id))) throw new Error("手持道具不要再排独立位移：" + step.name);
        const previous = clips.get(object.id)?.at(-1);
        const print = footprintOf(object.asset);
        const height = (print?.height ?? 1) * object.scale.y;
        const radius = print ? Math.max(print.width * object.scale.x, print.depth * object.scale.z) / 2 : 0.08;
        const tap = taps.get(step.name);
        const span = shot.end - start;
        let from = step.from, by = step.by;
        if (tap) {
          if (previous && distance(landings.get(object.id) ?? object.position, tap.position) > radius + 0.21) {
            throw new Error(step.name + "与脚相距太远，请先走近上次的落点再接触");
          }
          if (!previous) {
            object.position = offset(tap.position, tap.dir.x * radius, 0, tap.dir.z * radius);
            object.height = object.position.y;
          }
          from = (tap.start - start) / span;
          taps.delete(step.name);
        }
        const origin = landings.get(object.id) ?? object.position;
        if (step.toFeet) {
          const receiver = resolve(step.toFeet);
          if (!receiver) throw new Error("找不到道具落点的演员：" + step.toFeet);
          const time = start + (step.until ?? 1) * span;
          let goal = receiver.object.position;
          for (const move of receiver.steps) if (move.kind === "walk" && move.start <= time) {
            goal = { ...pathPosition(move.path, (time - move.start) / move.duration), y: move.y };
          }
          const reach = radius + receiver.object.scale.y * 0.245;
          const toward = facing(angle(goal, origin));
          by = [goal.x + toward.x * reach - origin.x, goal.y - origin.y, goal.z + toward.z * reach - origin.z];
        }
        if (!by) throw new Error(step.name + "需要写相对位移by，或用toFeet指定落点人物");
        const clip = moveStageProp(object, { ...step, from, by }, start, span, previous?.kind === "transform" ? previous : undefined, height);
        landings.set(object.id, offset(origin, by[0]!, by[1]!, by[2]!));
        append(object.id, clip);
        // 小物体先动、人物后反应时，先给动作细节，运动结束或改变方向再切回关系镜。
        const next = propSteps.slice(index + 1).find(item => item.name === step.name);
        const release = next && /掉落|抛落|跳跃/.test(next.act) ? start + (next.from ?? 0) * span : undefined;
        const cut = round(release ?? clip.start + clip.sourceOut);
        if (parts.length === 1 && cast.length && height < 0.6 && radius < 0.48 && !previous &&
            clip.start - start < 0.68 && cut - start >= 0.58 && shot.end - cut >= 0.56 &&
            !/一镜|长镜|不切|同框到底/.test(text + (instruction.camera ?? "")) && (tap || step.toFeet || release)) {
          const reply = parts[0]!;
          reply.start = cut;
          if (!next) {
            const responder = cast.find(p => p.steps.some(s => s.kind === "pose" && s.start >= cut - 0.1 && s.start < shot.end));
            if (responder) {
              reply.ids = [responder.object.id];
              reply.intent = { size: "medium" };
            }
          }
          parts.unshift({ start, end: cut, ids: [object.id], intent: { size: "medium", follow: true } });
        }
        for (const part of parts) {
          if (part.start >= cut || part.end <= clip.start) continue;
          if (propLead || /道具|物件|插入/.test(instruction.camera ?? "")) part.ids = part.ids.filter(id => !cast.some(p => p.object.id === id));
          if (!part.ids.includes(object.id)) part.ids.push(object.id);
        }
      }
      actionShots.set(id, parts);
      for (const player of cast) unseen.delete(player.object.id);
      if (actor) previous = actor.name;
    } else if (site.name === "昏暗房间") continue;
    else if (site.name === "研究走廊") {
      focus = { kind: "reveal", from: offset(center, 0, 1.43, -5.4), size: 4.8, to: offset(center, 0, 1.35, -6.2) };
    } else if (heading || !note || speaking) {
      const voice = /^(?:系统(?:提示)?音?|提示音|旁白|画外音|解说)[：:]/.test(note);
      const cut = speaking && cutaways.size < cutLimit ? dialogueCut(shot) : undefined;
      if (heading || shot.sceneHeading) lastSpeaker = "";
      if (voice && adults.length) {
        // 画外播报时拍正在听的人。首次提醒先交代声源，随后在不同阵营间交替。
        const order = [...leaders, ...adults.filter(p => !p.lead)];
        const p = order[broadcast++ % order.length]!;
        focus = portrait(p, people, /[？！]|危险|最后|时间|死亡/.test(note) ? "reaction" : "close");
        if (!played.has("提示") && /^系统/.test(note) && /腕表|手表/.test(script)) {
          for (const member of adults) pose(member, "抬腕", start, seconds);
          focus = { kind: "hands", from: offset(p.at, 0, 1.27, 0), facing: facing(p.yaw), size: 1.04 };
          played.add("提示");
        }
        const listener = order[broadcast % order.length]!;
        if (cut && listener !== p) cutaways.set(id, { cut, focus: portrait(listener, people, "over") });
      } else if (actor && speaking) {
        if (!shot.sceneHeading && !eye && !/[（(]/.test(note.split("：")[0]!)) speakInPose(actor, start, seconds);
        const next = takes[index + 1]?.shot.note?.match(/^([^△▲：:]{1,20})[：:]/)?.[1];
        const listener = [next && speakerName(next), lastSpeaker, ...pair, ...two.map(p => p.name)]
          .map(find).find(p => p && p !== actor && distance(p.at, actor.at) < 7);
        const urgent = /怒喝|惊呼|急道|低声|颤声|！|……$/.test(note);
        const exchange = listener && distance(actor.at, listener.at) < 2.3 && !activeDoor.has(site.name);
        focus = urgent && !cut ? portrait(actor, people, "reaction")
          : listener && exchange && lastSpeaker === actor.name ? framePair(actor, listener)
          : portrait(actor, people, seconds > 6 || !lastSpeaker ? "over" : "close");
        if (cut && !activeDoor.has(site.name)) {
          // 问句留在提问者身上，下一镜已有听者反应。解释与独白在转折处切向接话人或说话者近景。
          const reaction = listener && !/[？?！!]$/.test(note) && takes[index + 1]?.shot.note ? listener : actor;
          cutaways.set(id, { cut, focus: portrait(reaction, people, "reaction") });
        }
        previous = lastSpeaker = actor.name;
      } else if (actor && !note) focus = portrait(actor, people, "reaction");
      else if (formations && !site.name) {
        const atDoor = activeDoor.has(site.name) || props.has(key("双扇门")) && /门口|门前|门外/.test(note);
        focus = atDoor ? { kind: "door", from: offset(door, 0, 1.57, 0), size: 5.2 } : wide();
        if (pairActors.length === 2 && !atDoor && !/雨|夜/.test(note)) focus = framePair(pairActors[0]!, pairActors[1]!);
      }
    } else if (words) {
      const act = instruction?.act ?? text;
      const startAt = actor?.at;
      const viewpoint = /^[（(].{1,16}(?:视角|心声|独白|画外)/.test(text);
      const isHand = /握手|握了握手|伸出(?:了)?(?:右|左)?手(?!指)|^.{0,6}伸手[，。]/.test(act);
      const entry = hasDoor && /(?:朝|向|走向|前往|奔向|来到|走到).{0,10}(?:祠堂|宗祠|房门|大门|门口|门前)(?:走|跑|奔|去|前|。|，)|追上/.test(act);
      const push = /推(?:开|动)?(?:了|那|这|两扇|一扇|扇|大|木|房)*门|门(?:被|终于|缓缓|猛然|强行|轰然|应声|\s)*推开|^推开$/.test(act);
      const shield = /光罩|光幕|结界/.test(act);
      const child = people.find(p => p.child);
      const cue = instruction ? text + " " + act : text;
      const clap = /手背.{0,6}手背|反掌|反手鼓掌/.test(cue);
      const invertRole = /倒悬|头朝下|头下脚上|倒挂/.test(cue);
      const escape = /(?:拉住|拽住|两人|二人).{0,10}(?:冲出|跑出|逃出)/.test(cue);
      const cueActor = (clap || invertRole) && /孩童|孩子|小孩/.test(text) ? child ?? actor : actor;
      const directed = new Set<Player>();
      function perform(p: Player, word: string, delay = 0, other?: Player) {
        pose(p, word, start + delay, seconds - delay, other);
        directed.add(p);
      }
      if (!instruction && endsInBlack(note) && suspended.has(site.name)) {
        focus = { ...suspended.get(site.name)!, kind: "wide", size: aspect < 1 ? 2.7 : 5.65, lift: 0.065 };
      } else if (!instruction && /闪电|雷光/.test(act) && suspended.has(site.name)) {
        const from = suspended.get(site.name)!.from;
        focus = { kind: "prop", from: offset(from, 0, -0.8 * (child?.object.scale.y ?? 1), 0), facing: child && facing(child.object.rotation.y), size: aspect < 1 ? 0.54 : 1.07 };
      } else if (!instruction && /拍掌声|掌声.{0,6}响起/.test(act) && adults[0]) {
        focus = { ...portrait(adults[0], people, "reaction"), facing: { x: 1, z: 0.08 } };
      } else if (/掐(?:起|了|动|出)?(?:法咒|法诀|咒|诀)|结印/.test(cue) && actor) {
        perform(actor, "掐诀");
        focus = { ...portrait(actor, people, "over"), from: offset(actor.at, 0, 1.34 * local(actor), 0), size: 1.28 };
      } else if (/寒意|打了?个寒[颤战]|浑身一[颤震]/.test(text) && adults.length) {
        const startled = /两人|二人/.test(text) ? two : [actor ?? adults[0]!];
        startled.forEach((p, i) => perform(p, "戒备", i * 0.16));
        focus = portrait(startled[0]!, people, "reaction");
      } else if (actor && /(?:大骇|惊|愕).{0,12}回头/.test(text)) {
        const pause = Math.min(seconds * 0.32, 0.56);
        pose(actor, "一愣", start, pause);
        perform(actor, "回头", pause, target ?? child);
        focus = portrait(actor, people, "reaction");
      } else if (viewpoint) {
        if (actor) focus = portrait(actor, people, "reaction");
      } else if (clap && cueActor) {
        if (cueActor.child && start > 0.2 && !played.has(cueActor.object.id) && cueActor.object.scriptLook === "child") {
          append(cueActor.object.id, { id: crypto.randomUUID(), kind: "transform", name: "现身", start: 0, sourceDuration: start, sourceIn: 0, sourceOut: start, rate: 1,
            keyframes: [{ time: 0, scale: [0.001, 0.001, 0.001] }, { time: start - 0.04, scale: [0.001, 0.001, 0.001] }, { time: start, scale: [1, 1, 1] }] });
          played.add(cueActor.object.id);
        }
        perform(cueActor, "反掌");
        focus = { kind: "close", from: offset(cueActor.at, 0, local(cueActor) * 1.29, 0), facing: facing(cueActor.yaw), size: local(cueActor) * (aspect < 1 ? 0.95 : 1.95) };
        for (const p of adults.slice(0, 2)) walk(p, p.at, start, 0.4, angle(p.at, cueActor.at));
      } else if (invertRole && cueActor) {
        append(cueActor.object.id, invert(cueActor, start, seconds));
        const dir = facing(cueActor.object.rotation.y);
        // 翻身以脚为轴，半途头部会向局部左侧扫过一个身高。提前让出这一侧，后退慢于追近速度。
        const scale = local(cueActor);
        const from = offset(cueActor.at, -dir.z * scale * 0.65, scale * 1.16, dir.x * scale * 0.65);
        const to = offset(cueActor.at, dir.x * 2.35, scale * 2.17, dir.z * 2.35);
        focus = { kind: "pair", from, to, facing: dir, size: scale * (aspect < 1 ? 2.9 : 5.45) };
        suspended.set(site.name, { kind: "pair", from: offset(cueActor.at, dir.x * 3.5, scale * 2.17, dir.z * 3.5), size: aspect < 1 ? 1.55 : 4.9, lift: 0.015 });
      } else if (/神像|雕像|塑像/.test(act) && /四目|金面|面具|滚落|掉落|无头|脑袋|头颅|断首/.test(act) && options.canBuild) {
        const at = offset(center, 0, 0, -4);
        const idol = prop("idol", at, key("神像"));
        if (/滚落|掉落|坠落|脱落|断首/.test(act)) {
          moveProp("idol", idol, "fall");
          focus = { kind: "pair", from: offset(at, 0.24, 2.79, 0.3), to: offset(at, 1.35, 1.08, 0.4), size: aspect < 1 ? 2.13 : 4.55 };
        } else if (/无头/.test(act)) {
          focus = suspended.get(site.name) ?? { kind: "wide", from: offset(center, 0, 1.53, -2.1), size: 6.6 };
        } else focus = { kind: "prop", from: offset(at, 0, 3.28, 0.42), size: 2.15 };
      } else if (/门缝.{0,25}(?:眼|窥视|偷看)/.test(act) && options.canBuild) {
        const at = offset(center, 0, 0, 19);
        moveProp("eyes", prop("eyes", at, key("门缝")), "peek");
        focus = { kind: "prop", from: offset(at, 0, 1.52, 0), size: 0.67 };
      } else if (/(?:公鸡|鸡).{0,12}(?:扑腾|扑扇|振翅|飞起)/.test(act) && !/一动不动|不再|没有/.test(act) && options.canBuild) {
        const at = offset(center, -2.27, 0, 1.48);
        moveProp("rooster", prop("rooster", at, key("公鸡")), "fly");
        focus = { kind: "pair", from: offset(at, -0.63, 0.96, 0.35), size: 3.85 };
      } else if (push && options.canBuild) {
        // 指令只给“推门”时，仍从原句判断是否合力、门有没有打开。
        const doorAction = instruction ? text + "　" + act : text;
        const opening = !/受阻|推不|没有.{0,5}推开|未能|纹丝不动|没能/.test(doorAction);
        const together = /两人|二人|一起|一人一边|合力/.test(doorAction);
        const group = together && two.length < 2 ? adults.slice(0, 2) : together || activeDoor.has(site.name) ? two : actor ? [actor] : two;
        const doors = prop("door", door, key("双扇门"));
        let delay = 0;
        for (const [i, p] of group.entries()) {
          const at = offset(door, i ? 0.67 : -0.67, 0, 0.52);
          const approach = distance(p.at, at) > 0.2 ? seconds * 0.38 : p.yaw !== 180 ? 0.29 : 0;
          walk(p, at, start, Math.max(0.27, approach), 180);
          const length = (seconds - approach) * (opening ? 0.73 : group.length > 1 ? 0.86 : 1);
          pose(p, "推门", start + approach, length);
          directed.add(p);
          delay = Math.max(delay, approach);
          if (opening) walk(p, offset(at, 0, 0, -1.45), start + approach + length, seconds - approach - length);
          else if (group.length > 1) walk(p, at, start + approach + length, seconds - approach - length, i ? 250 : 110);
        }
        activeDoor.set(site.name, group);
        for (const move of animateScriptProp("door", doors, opening ? "open" : "resist", start + delay, seconds - delay)) append(move.objectId, move.clip);
        focus = { kind: "door", from: offset(door, 0, 1.38, 0.29), size: opening ? 4.4 : 3.58 };
      } else if (entry && actor && options.canBuild) {
        const from = actor.at;
        const side = target && /追上/.test(act) && target.at.x <= center.x ? 1 : -1;
        const to = offset(door, side * 0.67, 0, 0.52);
        walk(actor, to, start, seconds, side < 0 ? 114 : -114);
        directed.add(actor);
        if (target) pair = [target.name, actor.name];
        prop("door", door, key("双扇门"));
        focus = { kind: "follow", from: offset(from, 0, 1.12, 0), to: offset(to, 0, 1.29, 0), size: 4.35 };
      } else if (/大门|木门|门扇|朱红.{0,4}门/.test(act) && hasDoor && options.canBuild) {
        prop("door", door, key("双扇门"));
        focus = { kind: "door", from: offset(door, 0, 1.62, 0), size: 4.9 };
      } else if (/迎面走来|双方走近|相向而行/.test(act) && leaders.length === 2) {
        for (const [i, p] of leaders.entries()) walk(p, offset(center, i ? 0.5 : -0.5, 0, 0), start, seconds, i ? -90 : 90);
        for (const p of adults.filter(p => !p.lead)) walk(p, offset(p.at, p.at.x > center.x ? -1.12 : 1.12, 0, 0), start + 0.25, seconds - 0.28, p.yaw);
        pair = leaders.map(p => p.name);
        focus = wide(9.8);
      } else if (isHand && !escape && actor && adults.length > 1) {
        const other = target ?? find(partner) ?? two.find(p => p !== actor);
        if (other && other !== actor) {
          partner = actor.name;
          const mid = midpoint(actor.at, other.at);
          const yaw = angle(actor.at, other.at), dir = facing(yaw);
          const gap = (local(actor) + local(other)) * 0.25;
          const approach = Math.abs(distance(actor.at, other.at) - gap * 2) > 0.12 ? seconds * 0.36 : 0;
          const offer = /伸出(?:了)?(?:右|左)?手/.test(act) && takes.slice(index + 1, index + 8).some(({ shot: next }) =>
            next.note?.startsWith("△" + other.name) && /伸手|握手|握住|握了握/.test(next.note));
          for (const [p, side] of [[actor, -1], [other, 1]] as const) {
            walk(p, offset(mid, side * dir.x * gap, 0, side * dir.z * gap), start, Math.max(0.27, approach), side < 0 ? yaw : yaw + 180);
            if (!offer || p === actor) perform(p, "握手", approach);
            else perform(p, "低头", approach);
          }
          pair = [actor.name, other.name];
          focus = { ...framePair(actor, other, "hands"), facing: dir.x < 0 ? { x: dir.z, z: -dir.x } : { x: -dir.z, z: dir.x } };
        }
      } else if (escape) {
        const group = actor && target && actor !== target ? [actor, target] : named.length >= 2 ? named.slice(0, 2) : two;
        const lead = group[0], follower = group[1];
        let subjectAt = lead?.at ?? center;
        const mid = follower ? midpoint(subjectAt, follower.at) : subjectAt;
        const side = follower && follower.at.x < subjectAt.x ? -1 : 1;
        const pull = follower && /拉住|拽住/.test(cue) ? Math.min(1.3, seconds * 0.36) : 0;
        for (const [i, p] of group.entries()) {
          const delay = pull && i ? 0.12 : 0;
          if (pull) {
            const approach = pull * 0.46, reach = pull - approach;
            const hand = i ? -side : side;
            walk(p, offset(mid, -hand * local(p) * 0.46, 0, 0), start, approach, 0);
            if (!i) subjectAt = p.at;
            p.steps.push({ kind: "pose", start: start + approach, duration: reach, label: i ? "被拉动" : "拉住同伴", motion: pullPartner(reach, hand, !i) });
          }
          walk(p, offset(p.at, 0, 0, pull && i ? 5.7 : 6.5), start + pull + delay, seconds - pull - delay);
          directed.add(p);
        }
        const end = lead && follower ? midpoint(lead.at, follower.at) : lead?.at ?? mid;
        focus = { kind: "follow", from: offset(mid, 0, 1.05, 0), to: offset(end, 0, 1.05, 0), size: Math.max(2.25, Math.abs(mid.x - subjectAt.x) * 2 + 1.25), subjectId: lead?.object.id, subjectAt };
        // 近拍接触，起跑时切双人跟拍。只按原文分句切镜，保留整段走位和动作时长。
        const split = note.match(/^([△▲].*?(?:拉住|拽住)[^，,。]*[，,。])\s*(.*?(?:冲出|跑出|逃出).*)$/);
        if (pull >= 0.8 && split && lead && follower && !instruction?.camera && cutaways.size < cutLimit) {
          cutaways.set(id, { cut: { time: round(start + pull), first: split[1]!, second: "△" + split[2]! }, focus });
          focus = { kind: "hands", from: offset(mid, 0, 0.49 * (local(lead) + local(follower)), 0), size: aspect < 1 ? 0.78 : 1.45 };
        }
      } else if (shield && /消失|消散|解除|散去/.test(act) && !/消失后/.test(act)) {
        for (const [label, group] of props) if (label.startsWith(key("光罩"))) moveProp("shield", group, "vanish");
        focus = wide();
      } else if (/下雨|雨点.{0,9}落|电闪雷鸣|暴雨倾盆/.test(act)) {
        adults.forEach((p, i) => perform(p, "遮雨", i % 4 * 0.12));
        focus = wide();
      } else if (/打了?个?招呼/.test(act) && (actor || otherLead)) {
        const p = actor ?? otherLead!;
        perform(p, "挥手");
        focus = { ...portrait(p, people), kind: "over", size: 2.2 };
      } else if (/戒备|对峙/.test(act) && adults.length > 1) {
        adults.forEach((p, i) => perform(p, "戒备", i % 5 * 0.09));
        focus = wide();
      } else if (/醒来|睁眼|惊醒|激灵/.test(act)) {
        const group = team ? people.filter(p => p.team === team) : actor ? [actor] : adults.slice(0, 1);
        group.forEach((p, i) => perform(p, "惊醒", i % 5 * 0.16));
        if (group[0]) focus = group.length > 1 ? { kind: "pair", from: offset(group[0].at, 0, 1.21, 0), facing: facing(group[0].yaw), size: 5.1 } : portrait(group[0], people, "reaction");
      } else if (/看.{0,5}(?:腕表|手表)|抬腕/.test(act) && (actor || leaders[0])) {
        const p = actor ?? leaders[0]!;
        for (const person of /各自|众人|两队/.test(act) ? adults : [p]) perform(person, "抬腕");
        focus = { kind: "hands", from: offset(p.at, 0, 1.28, 0), facing: facing(p.yaw), size: 1.16 };
      } else if (actor && (instruction?.act || /伸出手指|指向|抬手|环抱双臂|鞠躬|跪下|倒下|摔倒|捂脸|耸肩/.test(act)) && !parseStageMove(actor.name + act, [actor.name])) {
        const word = instruction?.act ?? (/环抱双臂/.test(act) ? "抱臂" : /指向|伸出手指/.test(act) ? "指向" : act);
        if (instruction?.act && !findMotionPreset(word) && matchStageVerb(word)?.verb.kind !== "anim") throw new Error("该动作暂无自动表演预设，请改用已支持的动作或 stageAct：" + word);
        perform(actor, word, 0, target);
        focus = portrait(actor, people, "over");
      }

      if (shield && options.canBuild && !played.has(key("光罩")) && !/消失|消散/.test(act)) {
        const count = formations ? 2 : 1;
        for (let i = 0; i < count; i++) prop("shield", offset(center, count > 1 ? (i ? 3.48 : -3.48) : 0, 0, 0), key("光罩" + (i + 1)), i ? "#edb864" : "#70deee");
        played.add(key("光罩"));
      }
      if (!viewpoint) {
        if (shield && /另一队|双方/.test(text) && !focus) focus = wide();
        const resolved = pronoun && actor ? actor.name + text.slice(1) : text;
        const names = people.map(p => p.name);
        const move = parseStageMove(instruction?.act && actor ? actor.name + instruction.act + (instruction.to ?? "") : resolved, names);
        const mover = find(move?.mover);
        if (!focus && move && mover && !directed.has(mover)) {
          const other = find(move.target) ?? adults.filter(p => p !== mover).sort((a, b) => distance(a.at, mover.at) - distance(b.at, mover.at))[0];
          const from = mover.at;
          const otherAt = move.kind === "exit" ? center : other?.at;
          if (otherAt && (move.kind === "exit" || distance(from, otherAt) > 1.2)) {
            const dir = facing(angle(otherAt, from));
            const gap = Math.max(1.02, Math.min(1.6, distance(from, otherAt) - 0.46));
            const to = move.kind === "exit" ? offset(from, dir.x * 4, 0, dir.z * 4) : offset(otherAt, dir.x * gap, 0, dir.z * gap);
            const travel = Math.min(seconds, distance(from, to) / (move.run ? 3.5 : 1.35));
            walk(mover, to, start, travel);
            const after = scriptGestures(resolved, names).find(item => item.name === mover.name);
            if (after && seconds - travel > 0.5) perform(mover, after.preset.name, travel, find(after.target));
            directed.add(mover);
            focus = other && distance(from, to) < 1 ? framePair(mover, other) : { kind: "follow", from: offset(from, 0, 1, 0), to: offset(to, 0, 1, 0) };
          }
        }
        for (const item of scriptGestures(resolved, names)) {
          const p = find(item.name);
          if (p && !directed.has(p)) perform(p, item.preset.name, 0, find(item.target));
        }
        if (/^(?:两人|二人).{0,4}(?:扭头|回头|转头)/.test(text) && two[0] && two[1]) {
          two.slice(0, 2).forEach((p, i) => { if (!directed.has(p)) perform(p, "转头", i * 0.1, child); });
          focus = framePair(two[0], two[1]);
        }
      }
      if (!instruction && adults.length > 1 && !site.name) {
        const firstLead = leaders[0] ?? adults[0]!;
        const opposite = leaders[1] ?? adults[1]!;
        if (/灰蒙|天光|天色/.test(act) && !actor) {
          focus = { ...wide(11), lift: -0.11 };
        } else if (/另一队/.test(act) && /扭头|回头|转头/.test(act)) {
          focus = { kind: "pair", from: offset(opposite.at, 0, 1.22, 0), facing: facing(opposite.yaw), size: 4.1, lift: 0.055 };
        } else if (/光罩.{0,8}(?:消失|消散)/.test(act)) {
          focus = { ...wide(12.6), lift: 0.09, side: -1 };
        } else if (!focus && /电闪|闪电|雷光/.test(act)) {
          focus = { ...portrait(opposite, people, "reaction"), facing: { x: -0.68, z: 0.73 } };
        } else if (/雨点.{0,10}落|暴雨倾盆/.test(act)) {
          focus = { ...framePair(firstLead, opposite), lift: -0.13 };
        } else if (/两队.*对视|两人.*对视/.test(act)) {
          focus = framePair(firstLead, opposite);
        } else if (!focus && /众人心声|一愣|僵住|大骇|瞳孔.{0,6}收缩/.test(act)) {
          focus = portrait(actor ?? firstLead, people, "reaction");
        } else if (/狂风|风啸|乌云/.test(act) && !actor && !focus) {
          focus = { ...wide(10.7), lift: -0.09, side: -1 };
        }
      }
      if (instruction?.camera && actor && !focus?.to && !suspended.has(site.name)) {
        const kind = shotKind(instruction.camera);
        if (kind === "wide" && !clap) focus = target ? framePair(actor, target) : { ...portrait(actor, people, "over"), size: aspect < 1 ? 1.72 : 3.5 };
        else if (kind === "follow" && startAt && !focus?.to) {
          const height = local(actor) * 1.1;
          focus = distance(startAt, actor.at) > 0.04
            ? { kind, from: offset(startAt, 0, height, 0), to: offset(actor.at, 0, height, 0) }
            : portrait(actor, people, "over");
        } else if (kind === "hands" && !clap && focus?.kind !== "hands") {
          focus = target ? framePair(actor, target, kind) : { kind, from: offset(actor.at, 0, 1.15 * local(actor), 0), facing: facing(actor.yaw) };
        } else if (kind === "pair" && target) focus = framePair(actor, target, kind);
        else if (kind === "close" || kind === "reaction") focus = portrait(actor, people, kind);
      }
      if (actor) {
        if (!viewpoint) previous = actor.name;
        focus ??= portrait(actor, people, /一愣|一惊|惊讶|僵住|骤然/.test(text) ? "reaction" : "close");
      }
      if (!focus && formations && !site.name) focus = wide();
    }
    if (heading && props.has(key("神像"))) focus = { kind: "wide", from: offset(center, 0, 1.7, -1.2), size: aspect < 1 ? 3.8 : 6.8, lift: 0.16 };
    if (suspended.has(site.name) && !focus) focus = suspended.get(site.name);
    if (!focus && (heading || !note) && adults.length) {
      focus = adults.length === 2 && aspect < 1 ? { ...framePair(adults[0]!, adults[1]!), kind: "wide", size: distance(adults[0]!.at, adults[1]!.at) + 1.8, lift: 0.12 } : wide();
    }
    // 门前只有半米，正面反打会穿过门板。改从门外沿门扇横向拍两侧的反应。
    if (actor && focus?.subjectId && props.has(key("双扇门")) && distance(actor.at, door) < 1.1) {
      const side = actor.at.x < door.x ? -1 : 1;
      focus = { ...focus, facing: { x: -side, z: 0.22 }, size: 1.18, blockers: [] };
    }
    if (actor) unseen.delete(actor.object.id);
    for (const player of named) unseen.delete(player.object.id);
    if (focus) frames.set(id, focus);
  }
  const players = [...sites.values()].flat();
  for (const player of players) {
    const object = player.object;
    if (options.newIds.has(object.id)) {
      const y = route.floorAt(object.position);
      if (y > object.position.y + 0.015) {
        object.position = { ...object.position, y };
        object.height = y;
      }
    }
    if (!player.steps.length) continue;
    const schedule = compileObjectActor({ object: player.object, rig: true, steps: player.steps }, {
      route: route.path, floorAt: route.floorAt, positionOf: id => players.find(other => other.object.id === id)?.at,
    }, () => crypto.randomUUID());
    for (const { object: prop, grip, release, yaw } of player.carries ?? []) {
      const length = round((release?.contact ?? takes.at(-1)!.shot.end) - grip.contact);
      if (length < 0.16) throw new Error("拿起到放回间隔过短：" + prop.name);
      // 手腕沿局部 Y 轴翻掌，物件的锚点和朝向乘以相反的旋转，保持底面水平。
      const [x, y, z] = grip.palm;
      const bottom = y - grip.height / 2, turn = prop.rotation.y - yaw;
      append(prop.id, {
        id: crypto.randomUUID(), kind: "attach", name: "持物", start: grip.contact, targetId: object.id, bone: "rightHand",
        position: grip.support ? [bottom, -z, -x] : [x, -z, bottom],
        rotation: grip.support ? [90 + turn, 0, -90] : [90, turn, 0],
        sourceIn: 0, sourceOut: length, sourceDuration: length, rate: 1,
      });
      if (release) append(prop.id, {
        id: crypto.randomUUID(), kind: "transform", name: "松手", start: release.contact,
        sourceIn: 0, sourceOut: 0.16, sourceDuration: 0.16, rate: 1,
        keyframes: [{ time: 0, position: [0, 0, 0] }, { time: 0.16, position: [0, 0, 0] }],
      });
      // 在后续的转身、行走、点头等姿态上仅保留持物一侧的手臂。
      const arm = Object.fromEntries(Object.entries(grip.motion.keyframes.at(-1)!.rotations!).filter(([key]) => /^right(?:Clavicle|UpperArm|ForeArm|Hand)$/.test(key)));
      for (const clip of schedule) {
        if (clip.kind !== "pose" || clip.start < grip.end - 0.001 || release && clip.start >= release.start - 0.001) continue;
        clip.motion ??= { keyframes: [{ time: 0, rotations: arm }, { time: clip.sourceDuration, rotations: arm }] };
        for (const frame of clip.motion.keyframes) frame.rotations = { ...frame.rotations, ...arm };
      }
    }
    // 片尾待机只为退出循环姿态，不能把演绎延到最后一镜之后，导出时那一段没有机位。
    for (const clip of schedule) {
      if (clip.kind === "pose" && clip.action === "wait" && clip.start + clip.sourceOut > takes.at(-1)!.shot.end) continue;
      append(player.object.id, clip);
    }
  }

  const spoken = withTalkClips({ ...document, objects }, cameras, clips);
  const tracks: PerformanceTrack[] = [...(spoken?.life?.tracks ?? life.tracks ?? [])];
  const added: string[] = [];
  for (const [id, parts] of clips) {
    const object = objects.find(o => o.id === id)!;
    const index = tracks.findIndex(t => t.objectId === id);
    const existing = tracks[index];
    const all = [...(existing?.clips ?? []), ...parts].sort((a, b) => a.start - b.start);
    if (all.length > 128) throw new Error(object.name + "的表演超过单轨容量，请按场次分段预演");
    const track: PerformanceTrack = {
      id: existing?.id ?? crypto.randomUUID(), objectId: id, name: ("台词·" + object.name).slice(0, 160), controller: "object",
      points: [[object.position.x, object.position.y, object.position.z]], clips: all,
    };
    if (index >= 0) tracks[index] = track;
    else { tracks.push(track); added.push("track:" + track.id); }
  }
  const folders = [...(spoken?.timeline?.folders ?? document.timeline?.folders ?? [])];
  if (added.length) {
    const folder = folders.findIndex(f => f.name === "台词动作");
    if (folder >= 0) folders[folder] = { ...folders[folder]!, items: [...folders[folder]!.items, ...added] };
    else folders.push({ id: crypto.randomUUID(), name: "台词动作", collapsed: true, items: added });
  }
  const inserts: CameraShot[] = [];
  const staged = { ...document, objects, life: { ...life, enabled: true, tracks } };
  const sight = createSightProbe(staged);
  // 各机位的段交错存放。按成片时间选角度，动作和对白都能继承上一镜的视线方向。
  let previousShot: CameraShot | undefined;
  const arranged = new Map<string, CameraShot>();
  for (const { shot, camera } of takes) {
    if (shot.sceneHeading) previousShot = undefined;
    const view = firstPerson.get(shot.id);
    if (view) {
      const { observer } = view;
      const views = view.views.filter((part, index) => !index || part.start <= shot.end - 0.56);
      for (const [index, { start, focus, hands }] of views.entries()) {
        const end = views[index + 1]?.start ?? shot.end;
        if (end <= start) continue;
        const take = frameFirstPerson(staged, (start + end) / 2, observer, focus, hands);
        const head = index ? { id: crypto.randomUUID() }
          : { id: shot.id, note: shot.note, sceneHeading: shot.sceneHeading, voiceOver: shot.voiceOver };
        previousShot = { ...head, start, end, front: shot.front, subjectIds: [focus?.id ?? observer.id], ...take };
        if (index) inserts.push(previousShot);
        else arranged.set(shot.id, previousShot);
      }
      continue;
    }
    const parts = actionShots.get(shot.id);
    const focus = frames.get(shot.id);
    const spokenId = actionShots.size && focus?.subjectId && !cutaways.has(shot.id) && /^[^△▲：:]{1,30}[：:]/.test(shot.note ?? "") ? focus.subjectId : undefined;
    const sequence: ActionFrame[] | undefined = parts ?? (spokenId ? [{
      start: shot.start, end: shot.end, ids: [spokenId], intent: { size: focus?.kind === "over" ? "medium" : "close" },
    }] : undefined);
    if (!sequence) {
      previousShot = stageShots.get(shot.id)?.at(-1) ?? (focus ? directScriptCamera(camera, shot, { ...focus, aspect }, sight) : shot);
      if (focus && !cutaways.has(shot.id) && !stageShots.has(shot.id)) arranged.set(shot.id, previousShot);
      continue;
    }
    for (const [index, { start, end, ids, intent, sightline }] of sequence.entries()) {
      const head = index ? { id: crypto.randomUUID() }
        : { id: shot.id, note: shot.note, sceneHeading: shot.sceneHeading, voiceOver: shot.voiceOver };
      const cut = sightline ? round(Math.max(start + 0.86, sightline.at, end - 2.3)) : end;
      const reveal = sightline && end - cut >= 0.85
        ? frameSightline(staged, (cut + end) / 2, sightline.actor, sightline.prop, sight) : undefined;
      const stop = reveal ? cut : end;
      const take = frameActors(staged, { start, end: stop }, ids, { ...intent, neighbor: previousShot }, sight);
      previousShot = { ...head, start, end: stop, front: shot.front, subjectIds: ids, ...(take ?? { frame: shot.frame }) };
      if (index) inserts.push(previousShot);
      else arranged.set(shot.id, previousShot);
      if (reveal && sightline) {
        previousShot = { id: crypto.randomUUID(), start: stop, end, front: shot.front, subjectIds: [sightline.actor.id], frame: reveal };
        inserts.push(previousShot);
      }
    }
  }
  const directed: SceneCamera[] = cameras.map(camera => {
    const { track, ...base } = camera;
    return { ...base, shots: camera.shots?.map(shot => {
      const take = arranged.get(shot.id);
      if (take) return take;
      const composed = stageShots.get(shot.id);
      if (composed) {
        inserts.push(...composed.slice(1));
        return { ...composed[0]!, sceneHeading: shot.sceneHeading, voiceOver: shot.voiceOver };
      }
      const focus = frames.get(shot.id);
      if (!focus) return { ...shot, track: shot.track ?? track };
      const extra = cutaways.get(shot.id);
      if (extra) {
        const { cut } = extra;
        inserts.push(directScriptCamera(camera, { ...shot, id: crypto.randomUUID(), start: cut.time, note: cut.second, sceneHeading: undefined, voiceOver: undefined }, { ...extra.focus, aspect }, sight));
        return directScriptCamera(camera, { ...shot, end: cut.time, note: cut.first }, { ...focus, aspect }, sight);
      }
      return directScriptCamera(camera, shot, { ...focus, aspect }, sight);
    }) };
  });
  inserts.sort((a, b) => a.start - b.start);
  if (inserts.length > cutLimit) throw new Error("切镜超过机位容量，请按场次分段预演");
  for (let i = 0; i < inserts.length; i += 64) {
    directed.push({ id: crypto.randomUUID(), name: coveragePrefix + "反应切镜" + (i ? "·" + (1 + i / 64) : ""), frame: inserts[i]!.frame, shots: inserts.slice(i, i + 64) });
  }
  return {
    document: { ...document, objects },
    cameras: directed,
    performance: { life: { ...life, enabled: true, tracks }, timeline: { ...document.timeline, folders: folders.slice(-32) } },
  };
}
