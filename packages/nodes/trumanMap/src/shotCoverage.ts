import { cameraTrackSchema, filmAspect, focalLimits, getCameraBasis, getCamerasDuration, getTopShotFront, reframeCameraTake, setCameraTakePath, type CameraFraming, type CameraShot, type SceneCamera } from "./cameraDocument";
import { getPerformanceEventDuration, getPerformanceSegmentDuration, getPerformanceTracks } from "./performanceDocument";
import { createOccupancy, faceRotation, measureAssetFootprint, rectFor, rectsOverlap } from "./setDressing";
import { createSceneObject, type SceneAsset, type SceneDocument, type SceneObject } from "./sceneDocument";
import { getSceneLife } from "./lifeDocument";
import { getCharacterAnimation } from "./characterAnimations";
import { findMotionPreset, speechStyle, type MotionPreset } from "./motionPresets";
import type { PerformanceTrack } from "./performanceDocument";
import type { PerformanceClip } from "./performanceClips";

// ACT: 一键分镜（镜头覆盖）：按影视常用的“全景交代环境→中景跟人→近景看表情→中景→…→全景收”给主体排三台机位，
// 镜头段首尾相接、互不重叠，成片一播就是剪好的预演片。每台机位、每段都是普通机位和镜头段，可在时间轴上再拖、再切、再改。

type Vector = { x: number; y: number; z: number };
/** heading：主体开始走的水平方向，中景、近景放在他前方回身拍正面（引导跟拍）。 */
/** facing：人站着时脸朝的水平方向（按素材正面和物体转角算），近景放在脸前面，不拍后脑勺。 */
export type CoverageSubject = { objectId: string; position: Vector; height: number; heading?: { x: number; z: number }; facing?: { x: number; z: number } };
export type CoverageInput = {
  /** 当前编辑视角：全景机位沿用它（模板会切好合适的观察视角）。 */
  view: CameraFraming;
  /** 主体：一般是正在走动线的人；没有时三台机位都对着视角中心。 */
  subject?: CoverageSubject;
  /** 成片时长（秒）：一般是演绎的长度。 */
  duration: number;
  /** 剪辑节奏：镜头时长倍数，快切约0.6、标准1、舒缓约1.6；对白台词时长按说话速度算，不受它影响。 */
  pace?: number;
  /** 新镜头段的成片优先级，叠在已有机位上面播。 */
  front: number;
  createId: () => string;
};

export const coveragePrefix = "分镜·";
const cutPattern: { camera: 0 | 1 | 2; seconds: number }[] = [
  { camera: 0, seconds: 4 }, { camera: 1, seconds: 4 }, { camera: 2, seconds: 3 }, { camera: 1, seconds: 4 },
];

const round = (value: number) => Math.round(value * 100) / 100;
const point = (value: Vector): Vector => ({ x: round(value.x), y: round(value.y), z: round(value.z) });

/** 自动镜头沿已看得见主体的视线推进，收尾从稍近处退回原机位，不向墙后延伸。 */
export function coverageDolly(frame: CameraFraming, seconds: number, purpose: "opening" | "accent" | "closing") {
  const { position, target } = frame;
  const { distance } = getCameraBasis(frame);
  const amount = Math.min(1.6 / distance, purpose === "accent" ? Math.min(0.09, seconds * 0.019) : Math.min(0.14, seconds * 0.034));
  const near = { x: position.x + (target.x - position.x) * amount, y: position.y + (target.y - position.y) * amount, z: position.z + (target.z - position.z) * amount };
  return setCameraTakePath({ frame }, purpose === "closing" ? [near, position] : [position, near]);
}

function directCoverage(cameras: SceneCamera[]): SceneCamera[] {
  const end = getCamerasDuration(cameras);
  // 连续的空镜（如只有风雨、画外提示的一场）共用一次推进和拉回，备注交界处保持同一构图。
  const wide = cameras[0], takes = wide?.shots;
  if (wide && cameras.length === 1 && !wide.track && takes && takes.length >= 3 && takes.every(shot => !shot.path && !shot.keys)) {
    const first = takes[0]!, last = takes.at(-1)!;
    const seconds = Math.min(first.end - first.start, last.end - last.start);
    const push = coverageDolly(wide.frame, seconds, "opening");
    const pull = coverageDolly(wide.frame, seconds, "closing");
    return [{ ...wide, shots: takes.map(shot => ({ ...shot, ...(shot === first ? push : shot === last ? pull : { frame: pull.frame }) })) }];
  }
  return cameras.map(camera => ({
    ...camera,
    shots: camera.shots?.map((shot, index, shots) => {
      const seconds = shot.end - shot.start;
      // 短反应镜头和紧接同机位的上一句保持不动，下一句不会突然弹回原位。
      if (seconds < 1.5 || shots[index + 1]?.start === shot.end) return shot;
      const opening = shot.start === 0;
      const closing = shot.end === end && shots[index - 1]?.end !== shot.start;
      const accent = shot.note ? seconds >= 4 || /[？！!?…]/.test(shot.note) : !camera.track && seconds >= 4;
      if (!opening && !closing && !accent) return shot;
      return { ...shot, ...coverageDolly(shot.frame, seconds, opening ? "opening" : closing ? "closing" : "accent") };
    }),
  }));
}

/** 遮挡校正只调整共用原取景的段，不能用第一镜覆盖同台机位上另摆的角度、景别和轨迹。 */
export function moveCoverageCamera(camera: SceneCamera, frame: CameraFraming): SceneCamera {
  const original = JSON.stringify(camera.frame);
  if (original === JSON.stringify(frame)) return camera;
  return { ...camera, frame, shots: camera.shots?.map(shot => {
    // 自动推拉和校正后的视线保持共线；自定义运镜只随原机位平移。
    if (shot.path?.length === 2) {
      const seconds = shot.end - shot.start;
      const purpose = shot.start === 0 ? "opening" : original === JSON.stringify(shot.frame) ? "accent" : "closing";
      const expected = coverageDolly(camera.frame, seconds, purpose);
      if (JSON.stringify(expected.frame) === JSON.stringify(shot.frame) && JSON.stringify(expected.path) === JSON.stringify(shot.path)) {
        const next = coverageDolly(frame, seconds, purpose);
        return { ...shot, frame: next.frame, path: next.path };
      }
    }
    if (original !== JSON.stringify(shot.frame)) return shot;
    return { ...shot, ...reframeCameraTake(shot, camera.frame, frame) };
  }) };
}

/** 主体看向机位的水平方向（从主体指向全景机位），用来把中景、近景放在全景同一侧，不越轴。 */
function sideDirection(from: Vector, toward: Vector, degrees: number) {
  const dx = toward.x - from.x, dz = toward.z - from.z;
  const length = Math.hypot(dx, dz) || 1;
  const angle = Math.atan2(dx / length, dz / length) + degrees * Math.PI / 180;
  return { x: Math.sin(angle), z: Math.cos(angle) };
}

export function createShotCoverage(input: CoverageInput): SceneCamera[] {
  // 每台机位最多64段，按15秒一轮约够400秒。
  const duration = Math.max(10, Math.min(400, input.duration));
  const wide = input.view;
  const subject = input.subject;
  const focus = subject ? { ...subject.position, y: subject.position.y + subject.height * 0.85 } : wide.target;
  // 中景：主体行进方向斜前方约5米、比人头高一些略俯拍（人群里不被前排挡住）；近景：前方约2.6米、略高于眼平、中长焦。
  // 两台都follow，带着机位跟人走（引导跟拍），走多远都拍得到正脸；主体不走时就是固定机位。
  const ahead = subject?.heading ? { x: focus.x + subject.heading.x, y: focus.y, z: focus.z + subject.heading.z } : subject?.facing ? { x: focus.x + subject.facing.x, y: focus.y, z: focus.z + subject.facing.z } : wide.position;
  // 跟拍时机位主要在主体正前方，只往场景中心那一侧偏一点（街边、墙边走时不钻进房子）。
  let inward = subject?.heading ? Math.sign(subject.heading.x * (wide.target.z - focus.z) - subject.heading.z * (wide.target.x - focus.x)) || 1 : 1;
  // 运动方向不越轴：中景、近景和全景机位在主体行进线的同一侧，切镜时人在画面里的走向不反过来。
  if (subject?.heading) {
    const sideOf = (x: number, z: number) => Math.sign(subject.heading!.x * z - subject.heading!.z * x);
    // 全景差不多顺着行进线看（走廊、街道纵深）时，人在画面里是朝镜头走或背着走，没有左右之分，不强制。
    const wx = wide.position.x - focus.x, wz = wide.position.z - focus.z;
    const lateral = Math.abs(subject.heading.x * wz - subject.heading.z * wx);
    const wideSide = lateral > Math.max(1.5, Math.hypot(wx, wz) * 0.25) ? sideOf(wx, wz) : 0;
    const probe = sideDirection(focus, ahead, -20 * inward);
    if (wideSide && sideOf(probe.x, probe.z) !== wideSide) inward = -inward;
  }
  const mediumSide = sideDirection(focus, ahead, subject?.heading ? -20 * inward : 28);
  const closeSide = sideDirection(focus, ahead, subject?.heading ? -10 * inward : -32);
  const mediumDistance = subject ? 5 : Math.max(8, Math.hypot(wide.position.x - focus.x, wide.position.z - focus.z) * 0.45);
  const closeDistance = subject ? 2.6 : mediumDistance * 0.5;
  const eye = subject ? subject.position.y + Math.min(1.6, subject.height * 0.9) : focus.y + 1.6;
  const high = subject ? subject.position.y + subject.height * 1.5 : eye + 2;
  const medium: CameraFraming = { position: point({ x: focus.x + mediumSide.x * mediumDistance, y: high, z: focus.z + mediumSide.z * mediumDistance }), target: point(focus), focalLength: 35 };
  const close: CameraFraming = { position: point({ x: focus.x + closeSide.x * closeDistance, y: subject ? eye + 0.25 : eye, z: focus.z + closeSide.z * closeDistance }), target: point(focus), focalLength: 60 };
  const track = (mode: "follow") => subject ? { objectId: subject.objectId, mode, smooth: 0.6 } : undefined;
  const frames = [wide, medium, close];
  const shots: { camera: number; start: number; end: number }[] = [];
  // 15秒以内的短片按比例切一轮：全景→中景→近景→全景，三台机位都用上。
  if (duration < 15) {
    let time = 0;
    for (const [camera, share] of [[0, 0.3], [1, 0.3], [2, 0.25], [0, 0.15]] as const) { const end = camera === 0 && time > 0 ? duration : round(time + duration * share); shots.push({ camera, start: time, end }); time = end; }
  } else for (let time = 0, index = 0; time < duration - 0.001; index++) {
    const step = cutPattern[index % cutPattern.length]!;
    const end = Math.min(duration, time + step.seconds * (input.pace ?? 1));
    // 最后剩不到2秒就并进前一段，免得闪一下。
    if (duration - end < 2 && end < duration) { shots.push({ camera: step.camera, start: time, end: duration }); break; }
    shots.push({ camera: step.camera, start: time, end });
    time = end;
  }
  // 结尾回到全景收住。
  const last = shots.at(-1)!;
  if (duration < 15) { /* 已按比例排好 */ }
  else if (last.camera !== 0 && last.end - last.start >= 4) { const split = round(last.end - 2.5); shots.push({ camera: 0, start: split, end: last.end }); last.end = split; }
  else last.camera = 0;
  const names = ["全景", subject ? "中景跟拍" : "中景", "近景"];
  return frames.map((frame, index) => cameraTrackSchema.parse({
    id: input.createId(), name: coveragePrefix + names[index], frame,
    // 主体在走时全景机位不动、云台慢慢摇着跟（交代环境又不丢人）；不走的主体全景就是固定机位。
    ...(index > 0 && track("follow") ? { track: track("follow") } : index === 0 && subject?.heading ? { track: { objectId: subject.objectId, mode: "aim" as const, smooth: 1.2 } } : {}),
    shots: shots.filter(shot => shot.camera === index).map(shot => ({
      id: input.createId(), start: round(shot.start), end: round(shot.end), frame, front: input.front,
    })),
  }));
}

// ACT: 对话戏正反打：两个人时排双人全景 + 两台过肩机位，全部放在两人连线（轴线）的同一侧，遵守180°规则不越轴；
// 过肩机位在一人肩后、对着另一人的脸，跟踪对方（人走动时云台跟着转）。镜头按双人→过肩A→过肩B交替，结尾回双人。
/** speaker为-1是动作说明（括号里的行），切回双人全景。 */
export type DialogueLine = { speaker: number; text: string; label?: string; sceneHeading?: string; seconds?: number };

/** 汉字按自然语速计，标点只占实际停顿，长句不用十二秒上限截断。 */
export function estimateLineSeconds(text: string) {
  const line = text.trim();
  const count = [...line.matchAll(/[a-zA-Z]+|[\p{L}\p{N}]/gu)].length;
  const pause = [...line.matchAll(/[，、,；;。！？.!?…—]+/gu)].reduce((sum, hit) =>
    sum + (/[…—]/.test(hit[0]) ? 0.32 : hit.index + hit[0].length === line.length ? 0 : /[。！？.!?]/.test(hit[0]) ? 0.2 : 0.1), 0);
  return Math.max(0.72, round(0.22 + count / 5 + pause));
}

// 反应切镜前先给两段话各自留出停顿。镜头表、口型和台词超时检查共用相同的字数预算。
export function dialogueTiming(text: string) {
  const seconds = estimateLineSeconds(text);
  if (seconds < 7.2) return { seconds };
  const points = [...text.matchAll(/[，。；！？、…—,;!?]+[”’」』"]?/gu)]
    .map(hit => hit.index + hit[0].length).filter(i => i >= text.length * 0.32 && i <= text.length * 0.75);
  const split = points.sort((a, b) => Math.abs(a / text.length - 0.58) - Math.abs(b / text.length - 0.58))[0];
  if (!split) return { seconds };
  const first = estimateLineSeconds(text.slice(0, split));
  return { split, first, seconds: round(first + estimateLineSeconds(text.slice(split))) };
}

export const maxScriptLength = 20000;

/** 只为正文里说话的人选角，按首次开口的顺序去重。 */
export function extractSpeakers(script: string): string[] {
  const names = new Set<string>();
  for (const line of parseDialogue(script, [])) if (line.label) names.add(speakerName(line.label));
  return [...names];
}

const rosterPrefix = /^(?:出场人物|人物表|人物|角色)[：:]\s*/;
function rosterLine(raw: string) {
  const line = scriptLine(raw);
  if (!rosterPrefix.test(line)) return [];
  const body = line.replace(rosterPrefix, "");
  if (/[：:。！？／/]/.test(body)) return [];
  return body.split(/[、,，;；]/).flatMap(item => {
    const match = item.trim().match(/^([^\s（）()]{1,16})(?:[（(]([^）)]+)[）)])?$/);
    return match ? [{ name: match[1]!, hint: match[2] }] : [];
  });
}

export function sceneRoster(text: string) {
  return text.split(/\r?\n/).flatMap(line => rosterLine(line).map(item => item.name));
}

// 人物表只用于选角，不把人物小传当成台词。群演数量包含已经有台词的同名成员。
export function scriptCast(script: string) {
  const cast = new Map<string, { team?: string; lead?: boolean; child?: boolean; description?: string; aliases?: string[]; look?: SceneObject["scriptLook"] }>();
  const speakers = extractSpeakers(script);
  const lines = script.split(/\r?\n/);
  const roster = lines.flatMap(rosterLine);
  const declared = new Set([...speakers, ...roster.map(r => r.name)]);
  for (const { name, hint } of roster) {
    const alias = hint && declared.has(hint) ? hint : name;
    if (cast.has(alias)) continue;
    const short = name.length === 3 && !declared.has(name.slice(1)) && script.includes("△" + name.slice(1)) ? name.slice(1) : "";
    const aliases = [...new Set([alias, name, short].filter(Boolean))];
    const family = /娘子|母亲|妈妈|阿娘/.test(name) ? "mother" : /秀才|父亲|爸爸|爹爹/.test(name) ? "scholar" : undefined;
    cast.set(alias, { aliases, look: family, description: hint });
  }
  for (const scene of splitScenes(script)) {
    const names = sceneRoster(scene);
    const children = names.length >= 2 && /(?:三个|三[人个名]|两个|两名|几个|一群)(?:小萝卜头|娃|孩子|小孩|孩童|小朋友)/.test(scene);
    const onlyChild = names.filter(name => !cast.get(name)?.look);
    for (const name of names) {
      const role = cast.get(name);
      if (!role || role.look) continue;
      const girl = scene.includes("女娃（" + name + "）") || scene.includes("女孩（" + name + "）") || scene.includes(name + "小姑娘")
        || names.length >= 2 && onlyChild.length === 1 && /女儿|闺女/.test(scene);
      if (children || girl) { role.child = true; role.look = girl ? "girl" : "boy"; }
    }
  }
  const first = lines.findIndex(scriptHeading);
  const counts = "零一二三四五六七八九十";
  for (const [index, raw] of lines.entries()) {
    if (rosterLine(raw).length || index >= first && !profilePrefix.test(raw.trim())) continue;
    const row = castRow(raw);
    if (!row || narrator.test(row[1]!) || /^(?:格式|剧名|时间|地点|场次|说明|题材|人物|角色|背景|场景|类型)$/.test(row[1]!)) continue;
    const [, label, description] = row;
    const group = label!.match(/^(.*(?:队员|队友|随从|同伴|群众|学生|路人|村民|群演))([一二三四五六七八九十两]|\d+)人$/);
    const name = group?.[1] ?? label!;
    const count = group ? Number(group[2]) || counts.indexOf(group[2]!.replace("两", "二")) : 1;
    const team = (group ? name : description!).match(/^([^，。、；：\s]{1,8}?(?:小队|队伍|阵营|组|队))(?=队员|队长|成员|组长|的|[，。])/)?.[1];
    for (let i = 0; i < Math.min(23, count); i++) {
      cast.set(i ? name + (i + 1) : name, { team, lead: /队长|组长|领队/.test(description!), child: /孩童|小孩|儿童|男童|女童/.test(name), description });
    }
  }
  for (const name of speakers) if (!cast.has(name) && ![...cast.values()].some(item => item.aliases?.includes(name))) cast.set(name, {});
  // ACT: 无人物表的默剧只补动作前有明确称呼的角色，不把景物或代词自动生成成人物。
  for (const raw of lines) {
    if (/^[△▲]/.test(raw.trim()) && /(?:一名|一个|那名|这个|那位|角落里).{0,8}?(?:孩童|孩子|小孩|男童|女童)/.test(raw) && ![...cast.values()].some(role => role.child)) {
      const child = raw.match(/孩童|孩子|小孩|男童|女童/)![0];
      cast.set(child, { child: true });
    }
    const name = raw.trim().match(/^[△▲]\s*(?:一(?:名|位|个))?([\u4e00-\u9fa5]{1,5}?)(?=猛地睁眼|握手|转身|醒来|点头|摇头|挥手|走向|走到|跑向|推门|敲门|走进|鼓掌|向.{1,8}伸出)/)?.[1];
    if (!name || /^(?:他|她|它|两|二|众|几|全|一|另|对方|突然|随后|大家|这|身后|镜头|画面|风|门)/.test(name) || /[的地得]|猛然|一起|同时|缓缓|立刻|突然/.test(name)) continue;
    if (![...cast.keys()].some(actor => name.includes(actor) || actor.includes(name))) cast.set(name, { child: /孩童|小孩|儿童/.test(name) });
  }
  return cast;
}

function scriptLine(line: string) {
  return line.trim().replace(/^#{1,6}\s*/, "").replace(/^\*\*([^*]+)\*\*$/, "$1").trim();
}

const profilePrefix = /^(?:人物小传|人物介绍|人物表|人物|角色)[：:\s]+/;
function castRow(line: string) {
  const text = line.trim().replace(/\*\*/g, "");
  if (profilePrefix.test(text)) return text.replace(profilePrefix, "").match(/^([^：:，。！？／/\s]{1,16})[：:／/\s]+(.+)$/);
  return text.match(/^(?:[-*•]\s*|\d+[、.]\s*)([^：:，。！？\s]{1,16})[：:]\s*(.+)$/);
}

const sceneOpener = /^(?:(?:日|夜|晨|昏|白天|夜晚|清晨|深夜|黎明|黄昏|傍晚)[\s·.．\-—\/／]*(?:内|外)景?[\s·.．\-—\/／]+[^△▲：:\n]+$|\d{1,4}[-－—]\d{1,4}(?=\s|[.、])|第[一二三四五六七八九十百零〇两\d]{1,6}[场幕集]|(?:场景|场次)(?:第?[一二三四五六七八九十百零〇两\d]|[：:\s]|$)|INT\.|EXT\.|内景|外景|\d{1,3}[.、][^：:]*$)|^[^：:，。！？,.!?△▲]{1,24}[\s·-]+(?:日|夜|晨|昏|黄昏|清晨|傍晚)(?:[／/]\S+)?[\s·-]*(?:内|外)?$/i;
export function scriptHeading(line: string): boolean {
  return sceneOpener.test(scriptLine(line));
}

export function isSceneTransition(text: string) {
  return /^[△▲]\s*(?:[^。！？]{0,10}未落[，,]\s*)?(?:画面一转|镜头一转|(?:画面|镜头)?切回(?:正常|客观|第三人称)视角|切至下场)[。！.]?$/.test(text);
}

export function isFadeOut(text: string) {
  return /^[△▲]\s*(?:画面渐暗|渐隐至黑|淡出至黑)[。.]?$/.test(text);
}

export function endsInBlack(note?: string) {
  return /^[△▲].*(?:没入黑暗|消失在黑暗|隐入黑暗|淡出至黑|画面渐暗|渐隐至黑)/.test(note ?? "");
}

export function lightningPeak(shot: { start: number; end: number; note?: string }) {
  if (/^[△▲].*(?:电闪|雷光|闪电|轰咔)/.test(shot.note ?? "")) return shot.start + Math.min(0.38, (shot.end - shot.start) / 2);
}

// 保留粘贴原文的角色表和场标。对话框中的导演要求只给模型，不进入台词和动作。
export function pastedScript(text: string) {
  const lines = text.trim().split(/\r?\n/);
  const heading = lines.findIndex(scriptHeading);
  if (heading < 0) return;
  const cast = lines.slice(0, heading).findIndex(line => castRow(line) || rosterLine(line).length);
  const end = lines.findLastIndex(line => /^[△▲]|^[^：:\s]{1,20}[：:]\s*\S|^【[^】]+】\S/.test(scriptLine(line)));
  if (end <= heading) return;
  return lines.slice(cast < 0 ? heading : cast, end + 1).join("\n").trim();
}

/** 有场标时从第一场开始，场标前的说明、人物表不进入表演。无场标的对白仍按一场处理。 */
export function splitScenes(script: string): string[] {
  const intro: string[] = [];
  const scenes: string[][] = [];
  for (const raw of script.split(/\r?\n/)) {
    const line = scriptLine(raw);
    if (!line || /^(?:-{3,}|\*{3,}|_{3,}|[（(]?全剧终(?:[·\s].*)?[）)]?)$/.test(line)) continue;
    if (profilePrefix.test(line) && !rosterLine(line).length && castRow(line)) continue;
    if (sceneOpener.test(line)) scenes.push([]);
    (scenes.at(-1) ?? intro).push(line);
  }
  return (scenes.length ? scenes : [intro]).filter(lines => scenes.length < 2 || !/^第[一二三四五六七八九十百零〇两\d]+集$/.test(lines[0]!) || lines.slice(1).some(line => !rosterLine(line).length)).map(lines => lines.join("\n"));
}

/** 角色名去掉括号里的表演提示和画外音标记：“林冲（冷笑）”“林冲 OS”“陆谦（V.O.）”都是林冲、陆谦。 */
export function speakerName(label: string) {
  return label.replace(/[（(].*$/, "").replace(/\s*(O\.?S\.?|V\.?O\.?|画外音?|内心独白|独白)$/i, "").trim() || label.trim();
}
// 不在画面里说话的：旁白、字幕、画外音单独成行时当说明（切全景、写进备注），不分给人物。
const narrator = /^(旁白|画外音?|字幕|解说|系统提示音?|系统音|提示音|音效|OS|VO|V\.O\.|O\.S\.)$/i;
const voiceOver = /(O\.?S\.?|V\.?O\.?|画外音?|内心独白|独白)[）)]?\s*$/i;
/** 保留说话人的原始标注。没有指定演员时只解析文本，选角后再按角色名分配机位。 */
export function parseDialogue(script: string, names: string[]): DialogueLine[] {
  // 对不上名字的角色按出场先后，依次分给还没被点名的主体。
  const assigned = new Map<string, number>();
  const taken = new Set<number>();
  const lines: DialogueLine[] = [];
  let previous = -1;
  // 支持“角色：台词”（中英文冒号）和“【角色】台词”两种写法。
  const body = splitScenes(script).flatMap(scene => scene.split("\n")).filter(line => line && !sceneOpener.test(line) && !rosterLine(line).length);
  const labeled = body.some(line => /^(?:[△▲]|[^：:]{1,20}[：:]\s*\S|【[^】]{1,20}】\s*\S)/.test(line));
  for (const line of body) {
    // 动作说明中的冒号用于引出细节，不能把前半句当成人名。
    if (/^[△▲]|^[（(【[].*[）)】\]]$/.test(line)) { lines.push({ speaker: -1, text: line.slice(0, 400) }); continue; }
    const match = line.match(/^【([^】]{1,20})】\s*[：:]?\s*(.+)$/) ?? line.match(/^([^：:]{1,20})[：:]\s*(.+)$/);
    const label = match?.[1]?.trim().replace(/^\*\*(.+)\*\*$/, "$1");
    const text = (match ? match[2]! : line).trim();
    if (!text) continue;
    const name = label && speakerName(label);
    if (name && narrator.test(name)) { lines.push({ speaker: -1, text: `${label}：${text}`.slice(0, 400) }); continue; }
    let speaker: number;
    if (!names.length) speaker = -1;
    else if (name && label) {
      const exact = names.indexOf(name);
      const named = exact >= 0 ? exact : names.findIndex(item => item.includes(name) || name.includes(item));
      if (named >= 0) speaker = named;
      else if (assigned.has(name)) speaker = assigned.get(name)!;
      else {
        const free = names.findIndex((_, index) => !taken.has(index));
        speaker = free >= 0 ? free : assigned.size % names.length;
        assigned.set(name, speaker);
      }
      taken.add(speaker);
      // 画外音、内心独白（OS/VO）：说话的人不在画面里或嘴不动，镜头留在听的人（双人戏切对方，群戏切全景）。
      if (voiceOver.test(label)) speaker = names.length === 2 ? 1 - speaker : -1;
    } else if (labeled) { lines.push({ speaker: -1, text: text.slice(0, 400) }); continue; }
    else speaker = (previous + 1) % names.length;
    if (speaker >= 0) previous = speaker;
    lines.push({ speaker, text: text.slice(0, 400), ...(label ? { label } : {}) });
  }
  return lines;
}

type ScriptShot = Pick<CameraShot, "start" | "end" | "sceneHeading" | "voiceOver" | "note"> & { camera: number };

// 模型逐拍定时，未指定时按动作库和句子里的先后关系排期。文字修饰和场标不占时间。
function actionSeconds(note: string, pace: number, planned?: number) {
  const explicit = note.match(/(?:持续|停留|停顿|定格|保持|用时|时长|约|镜头|[（(【，,])\s*(\d+(?:\.\d+)?)\s*秒/);
  if (explicit) return Math.max(0.4, Math.min(120, Number(explicit[1])));
  if (planned !== undefined) return planned;
  const actions = note.split(/[，。；！？,;!?]+|随后|然后|紧接着|接着又/).filter(Boolean);
  let seconds = 0;
  for (const clause of actions) {
    const preset = findMotionPreset(clause);
    const move = /走|跑|奔|攀|爬|追|穿过|冲向|离开|起身|转身|围拢/.test(clause);
    const reaction = /一愣|一惊|一抖|骤然|瞬间|突然|猛地|飞快|啪|咚/.test(clause);
    const amount = preset ? Math.min(2.8, preset.seconds * 0.78) : move ? 2.2 : reaction ? 0.84 : 0;
    if (!amount) continue;
    seconds = !seconds || /同时|一边|一起|纷纷|齐声/.test(clause) ? Math.max(seconds, amount) : seconds + amount * 0.55;
  }
  const base = seconds || (/缓|慢|久久|静静|凝视|渐暗/.test(note) ? 2.55 : 1.7);
  return Math.max(0.55, round(Math.min(4.8, base) * pace));
}

function scriptShots(lines: DialogueLine[], names: string[], pace = 1) {
  const shots: ScriptShot[] = [];
  const beats = lines.map(line => {
    const action = !line.label && /^[△▲]/.test(line.text);
    const gesture = action && scriptGesture(line.text, names);
    const actor = gesture ? names.indexOf(gesture.name) : action ? names.findIndex(name => line.text.slice(1).trimStart().startsWith(name)) : -1;
    const label = line.label ?? names[line.speaker];
    const note = label ? label + "：" + line.text : line.text;
    const voice = !action && /^(?:旁白|解说|[^：:]{0,28}(?:V\.?O\.?|O\.?S\.?|画外音?|独白)[）)]?)[：:]/i.test(note);
    const seconds = action ? actionSeconds(note, pace, line.seconds) : dialogueTiming(voice ? note.slice(note.indexOf("：") + 1) : line.text).seconds;
    return { action, voice, seconds, note, camera: (line.speaker < 0 ? actor : line.speaker) + 1, sceneHeading: line.sceneHeading, voiceOver: undefined as CameraShot["voiceOver"] };
  });
  // 以画外音所在的动作交界为中心向两侧借画面。不能越过场标、实对白或已分配的旁白。
  for (const [i, beat] of beats.entries()) {
    if (!beat.voice) continue;
    let left = i, right = i, span = 0;
    while (span < beat.seconds) {
      const prev = !beats[left]!.sceneHeading && beats[left - 1];
      const next = beats[right + 1];
      if (prev && prev.action && !prev.voiceOver) span += beats[--left]!.seconds;
      else if (next && next.action && !next.sceneHeading && !next.voiceOver) span += beats[++right]!.seconds;
      else break;
    }
    if (span < beat.seconds * 0.55) continue;
    const start = beats[left === i ? i + 1 : left]!;
    if (span < beat.seconds) {
      const room = beats.slice(left, right + 1).filter(part => part.action && !/\d+(?:\.\d+)?\s*秒/.test(part.note));
      const adjustable = room.reduce((total, part) => total + part.seconds, 0);
      if (!adjustable) continue;
      for (const part of room) part.seconds += (beat.seconds - span) * part.seconds / adjustable;
    }
    start.voiceOver = { note: beat.note, seconds: beat.seconds };
    if (beat.sceneHeading) start.sceneHeading = beat.sceneHeading;
    beat.seconds = 0;
  }
  let start = 0;
  for (const { camera, seconds, note, sceneHeading, voiceOver } of beats) {
    if (!seconds) continue;
    const end = round(start + seconds);
    shots.push({ camera, start, end, note, sceneHeading, voiceOver });
    start = end;
  }
  return shots;
}

export function createDialogueCoverage(input: Omit<CoverageInput, "subject"> & { subjects: [CoverageSubject & { name: string }, CoverageSubject & { name: string }]; lines?: DialogueLine[] }): SceneCamera[] {
  const duration = Math.max(10, Math.min(400, input.duration));
  const [a, b] = input.subjects;
  const face = (subject: CoverageSubject) => ({ x: subject.position.x, y: subject.position.y + subject.height * 0.85, z: subject.position.z });
  const fa = face(a), fb = face(b);
  const dx = fb.x - fa.x, dz = fb.z - fa.z, distance = Math.hypot(dx, dz) || 1;
  const axis = { x: dx / distance, z: dz / distance };
  const middle = { x: (fa.x + fb.x) / 2, y: (fa.y + fb.y) / 2, z: (fa.z + fb.z) / 2 };
  // 机位一侧：取当前视角所在的那一侧，镜头全在这边。
  let normal = { x: -axis.z, z: axis.x };
  if (normal.x * (input.view.position.x - middle.x) + normal.z * (input.view.position.z - middle.z) < 0) normal = { x: -normal.x, z: -normal.z };
  // 边走边说（walk and talk）：两人朝同一方向走时，机位放到他们前进方向一侧（双人镜头在前面倒退着领拍），所有机位跟着人走。
  const walking = !!(a.heading && b.heading && a.heading.x * b.heading.x + a.heading.z * b.heading.z > 0.6);
  if (walking) {
    const lead = { x: a.heading!.x + b.heading!.x, z: a.heading!.z + b.heading!.z };
    if (normal.x * lead.x + normal.z * lead.z < 0) normal = { x: -normal.x, z: -normal.z };
  }
  const back = Math.max(3.5, distance * 1.4);
  // 两人朝同一边、不是面对面（理发、开车、同骑一前一后；沙发、长椅、拜堂并排）：过肩只会拍到后脑勺、侧脸。
  // 改成从脸前面拍：前景双人在两人前方，两个近景各在自己脸前稍斜；一前一后时都往机位一侧偏，后面那人的脸从前面那人肩旁露出来。
  const sameFacing = !walking && !!(a.facing && b.facing && a.facing.x * b.facing.x + a.facing.z * b.facing.z > 0.6);
  let frames: CameraFraming[];
  if (sameFacing) {
    const ahead = { x: a.facing!.x + b.facing!.x, z: a.facing!.z + b.facing!.z }, size = Math.hypot(ahead.x, ahead.z) || 1;
    const forward = { x: ahead.x / size, z: ahead.z / size };
    const tandem = Math.abs(axis.x * forward.x + axis.z * forward.z) > 0.6;
    const frontFace = (fa.x - fb.x) * forward.x + (fa.z - fb.z) * forward.z >= 0 ? fa : fb;
    // 侧向：和朝向垂直、取当前视角那一边。并排时侧向就沿两人连线，机位全在两人前面，不越轴；一前一后时机位全偏到这一侧。
    let side = { x: -forward.z, z: forward.x };
    if (side.x * (input.view.position.x - middle.x) + side.z * (input.view.position.z - middle.z) < 0) side = { x: -side.x, z: -side.z };
    const front = (from: Vector, to: Vector, reach: number, sideways: number, focalLength: number): CameraFraming => ({ position: point({ x: from.x + forward.x * reach + side.x * sideways, y: from.y + 0.05, z: from.z + forward.z * reach + side.z * sideways }), target: point(to), focalLength });
    const toward = (from: Vector, to: Vector) => Math.sign((to.x - from.x) * side.x + (to.z - from.z) * side.z) || 1;
    frames = tandem
      ? [front(frontFace, middle, 1.4, 0.7, 28), front(fa, fa, 0.85, fa === frontFace ? 0.55 : 0.95, 50), front(fb, fb, 0.85, fb === frontFace ? 0.55 : 0.95, 50)]
      // 并排：近景往对方那边斜一点（视线朝对方），双人在正前方。
      : [front(middle, middle, Math.max(2.2, distance * 1.6), 0, 30), front(fa, fa, 1.1, Math.min(0.35, distance * 0.25) * toward(fa, fb), 50), front(fb, fb, 1.1, Math.min(0.35, distance * 0.25) * toward(fb, fa), 50)];
  } else {
    const two: CameraFraming = { position: point({ x: middle.x + normal.x * back, y: middle.y + 0.3, z: middle.z + normal.z * back }), target: point(middle), focalLength: 30 };
    // 过肩：站在一人身后0.9米、往机位一侧偏0.55米，看另一人的脸。
    const over = (from: Vector, to: Vector, sign: number): CameraFraming => ({ position: point({ x: from.x - axis.x * sign * 0.9 + normal.x * 0.55, y: from.y + 0.05, z: from.z - axis.z * sign * 0.9 + normal.z * 0.55 }), target: point(to), focalLength: 45 });
    const overB = over(fa, fb, 1); // 在A肩后拍B
    const overA = over(fb, fa, -1); // 在B肩后拍A
    frames = [two, overA, overB];
  }
  const pattern: { camera: number; seconds: number }[] = [{ camera: 0, seconds: 4 }, { camera: 1, seconds: 3 }, { camera: 2, seconds: 3 }, { camera: 1, seconds: 3 }, { camera: 2, seconds: 3 }];
  const shots: ScriptShot[] = input.lines?.length ? scriptShots(input.lines, input.subjects.map(subject => subject.name), input.pace) : [];
  if (!shots.length && duration < 15) {
    let time = 0;
    for (const [camera, share] of [[0, 0.3], [1, 0.25], [2, 0.25], [0, 0.2]] as const) { const end = camera === 0 && time > 0 ? duration : round(time + duration * share); shots.push({ camera, start: time, end }); time = end; }
  } else if (!shots.length) {
    for (let time = 0, index = 0; time < duration - 0.001; index++) {
      const step = pattern[index % pattern.length]!;
      const end = Math.min(duration, time + step.seconds * (input.pace ?? 1));
      if (duration - end < 2 && end < duration) { shots.push({ camera: step.camera, start: time, end: duration }); break; }
      shots.push({ camera: step.camera, start: time, end });
      time = end;
    }
    const last = shots.at(-1)!;
    if (last.camera !== 0 && last.end - last.start >= 4) { const split = round(last.end - 2.5); shots.push({ camera: 0, start: split, end: last.end }); last.end = split; }
    else last.camera = 0;
  }
  const names = sameFacing ? ["双人前景", `近景${a.name}`, `近景${b.name}`] : [walking ? "双人跟拍" : "双人全景", `过肩拍${a.name}`, `过肩拍${b.name}`];
  const tracks = walking
    ? [{ objectId: a.objectId, mode: "follow" as const, smooth: 0.8 }, { objectId: a.objectId, mode: "follow" as const, smooth: 0.6 }, { objectId: b.objectId, mode: "follow" as const, smooth: 0.6 }]
    : [undefined, { objectId: a.objectId, mode: "aim" as const, smooth: 0.6 }, { objectId: b.objectId, mode: "aim" as const, smooth: 0.6 }];
  return frames.map((frame, index) => cameraTrackSchema.parse({
    id: input.createId(), name: coveragePrefix + names[index]!.slice(0, 40), frame,
    ...(tracks[index] ? { track: tracks[index] } : {}),
    shots: shots.filter(shot => shot.camera === index).map(shot => ({ id: input.createId(), start: round(shot.start), end: round(shot.end), frame, front: input.front, note: shot.note?.slice(0, 500), sceneHeading: shot.sceneHeading, voiceOver: shot.voiceOver })),
  })).filter((camera, index) => index === 0 || camera.shots?.length); // 一句都没轮到的机位（画外音全切到听的人）不留空机位
}

/** 演绎时长估算：各条路线按长度和速度（或指定分段用时）加上事件停留，取最长的一条。 */
export function estimatePerformanceSeconds(document: SceneDocument) {
  const tracks = getPerformanceTracks(document.life, document.objects, document.objectGroups).filter(track => track.enabled !== false);
  return Math.max(0, ...tracks.map(track => track.points.reduce((sum, _, index) => index < track.points.length - 1 ? sum + getPerformanceSegmentDuration(track, index) : sum, 0) + (track.events ?? []).reduce((sum, event) => sum + getPerformanceEventDuration(event), 0)));
}

function subjectOf(document: SceneDocument, object: SceneObject): CoverageSubject & { name: string } {
  const height = (measureAssetFootprint(object.asset)?.height ?? 1.75) * object.scale.y;
  const tracks = getPerformanceTracks(document.life, document.objects, document.objectGroups);
  // 行进方向：取路线里最长的一段（站位→第一个点、各点之间）的方向。路人常先往回走一小段到路线起点、再走完全程，按第一段会把跟拍机位放到身后。
  const route = tracks.find(track => track.objectId === object.id && track.enabled !== false)?.points ?? [];
  const points = [[object.position.x, object.position.z], ...route.map(point => [point[0]!, point[2]!])];
  let pick: number[] | undefined, longest = 0.5;
  for (let index = 1; index < points.length; index++) {
    const leg = [points[index]![0]! - points[index - 1]![0]!, points[index]![1]! - points[index - 1]![1]!];
    const size = Math.hypot(leg[0]!, leg[1]!);
    if (size > longest) { longest = size; pick = leg; }
  }
  const size = pick ? Math.hypot(pick[0]!, pick[1]!) : 0;
  const front = measureAssetFootprint(object.asset)?.front, turn = object.rotation.y * Math.PI / 180;
  const facing = front ? { x: front.x * Math.cos(turn) + front.z * Math.sin(turn), z: -front.x * Math.sin(turn) + front.z * Math.cos(turn) } : undefined;
  return { objectId: object.id, name: object.name, ...(facing ? { facing } : {}), position: { ...object.position }, height: Number.isFinite(height) && height > 0.2 ? height : 1.75, ...(size > 0.01 ? { heading: { x: pick![0]! / size, z: pick![1]! / size } } : {}) };
}

/** 主体没指定时：取走动线最长的人（没有人就取最长的动线主体）。 */
/** 自动挑主体：走动线最长的人；没人走动时挑离画面中心最近的站着的人（骨骼人物优先，坐席群演不算），让一键分镜总有人可拍。 */
function autoSubject(document: SceneDocument, focus?: { x: number; z: number }) {
  const tracks = getPerformanceTracks(document.life, document.objects, document.objectGroups).filter(track => track.enabled !== false && track.points.length > 1);
  const length = (points: number[][]) => points.reduce((sum, point, index) => index ? sum + Math.hypot(point[0]! - points[index - 1]![0]!, point[2]! - points[index - 1]![2]!) : 0, 0);
  const isPerson = (id: string) => /person/i.test(document.objects.find(object => object.id === id)?.asset.shape ?? "");
  const best = [...tracks].filter(track => length(track.points) > 0.5).sort((a, b) => Number(isPerson(b.objectId)) - Number(isPerson(a.objectId)) || length(b.points) - length(a.points))[0];
  const moving = document.objects.find(object => object.id === best?.objectId);
  if (moving && isPerson(moving.id) || !focus) return moving;
  const standing = document.objects.filter(object => object.visible && (object.asset.shape === "person" || object.asset.shape === "riggedPerson"));
  const distance = (object: SceneObject) => Math.hypot(object.position.x - focus.x, object.position.z - focus.z) - (object.asset.shape === "riggedPerson" ? 3 : 0);
  return standing.sort((a, b) => distance(a) - distance(b))[0] ?? moving;
}

/**
 * 给整个场景排分镜（界面“分镜”按钮和Agent共用）：subjectIds两个时排对话戏正反打，一个时围绕他排全景/中景跟拍/近景，
 * 没给时自动挑主体。之前生成的“分镜·”机位整组替换，其他机位保留；返回新的机位列表。
 */
export function applySceneCoverage(document: SceneDocument, options: { view: CameraFraming; subjectIds?: string[]; duration?: number; script?: string; pace?: number; directions?: readonly { cue: string; seconds?: number }[]; createId: () => string }) {
  const kept = (document.cameras ?? []).filter(camera => !camera.name.startsWith(coveragePrefix));
  const objects = (options.subjectIds ?? []).map(id => { const object = document.objects.find(item => item.id === id); if (!object) throw new Error("分镜主体不存在：" + id); return object; });
  const duration = Math.max(options.duration ?? 0, estimatePerformanceSeconds(document));
  const base = { view: options.view, duration, front: getTopShotFront(kept) + 1, createId: options.createId, ...(options.pace ? { pace: options.pace } : {}) };
  const automatic = !objects.length ? autoSubject(document, options.view.target) : undefined;
  const script = options.script?.trim();
  if (!script && objects.length > 6) throw new Error("群戏分镜最多6个人，请少选几个");
  const subjects = objects.map(object => subjectOf(document, object));
  const scenes = script ? splitScenes(script) : [];
  const names = subjects.map(subject => subject.name);
  const lines = script ? scenes.flatMap(scene => {
    const heading = scene.split("\n", 1)[0]!;
    const body = parseDialogue(scene, names).filter(line => line.label || !isSceneTransition(line.text));
    const tail = body.at(-1), previous = body.at(-2);
    if (previous?.text.match(/^[△▲]/) && tail && isFadeOut(tail.text)) {
      previous.text += tail.text.slice(1);
      body.pop();
    }
    if (scriptHeading(heading)) {
      if (body.length) body[0]!.sceneHeading = heading.slice(0, 500);
      else body.push({ speaker: -1, text: heading, sceneHeading: heading.slice(0, 500) });
    }
    return body;
  }) : undefined;
  for (const direction of options.directions ?? []) {
    if (direction.seconds === undefined) continue;
    const matches = lines?.filter(line => !line.label && /^[△▲]/.test(line.text) && line.text.includes(direction.cue));
    if (matches?.length !== 1) throw new Error("请用能唯一定位动作行的原文短句：" + direction.cue);
    matches[0]!.seconds = direction.seconds;
  }
  if (script && !lines?.length) throw new Error("没有读到可预演的对白或动作");
  if (script && !objects.length && extractSpeakers(script).length) throw new Error("未能为剧本角色找到可用站位，请在场景中留出空地");
  // 双人短戏沿用过肩反打，长剧本逐场保留换景点。
  let planned: SceneCamera[];
  if (subjects.length === 2 && scenes.length <= 1 && (lines?.length ?? 0) <= 60) {
    planned = createDialogueCoverage({ ...base, subjects: [subjects[0]!, subjects[1]!], lines });
  } else if (script || subjects.length >= 3) {
    planned = createGroupCoverage({ ...base, subjects, lines });
  } else planned = createShotCoverage({ ...base, subject: subjects[0] ?? (automatic ? subjectOf(document, automatic) : undefined) });
  if (kept.length + planned.length > 24) throw new Error("本次分镜超过24个机位，请按场次分段预演或减少已占用的机位");
  const cameras = script ? fitPortrait(planned) : directCoverage(fitPortrait(planned));
  return { cameras: [...kept, ...cameras], created: cameras };
}

/** 竖屏（9:16）画面窄：全景、双人、群像机位焦段放宽到0.75倍，两三个人并排也收得进；单人近景、过肩不动。 */
function fitPortrait(cameras: SceneCamera[]): SceneCamera[] {
  if (filmAspect >= 1) return cameras;
  const widen = (focal: number) => Math.max(focalLimits.min, Math.round(focal * 0.75 * 10) / 10);
  return cameras.map(camera => {
    if (!/全景|双人|群像/.test(camera.name)) return camera;
    const frame = { ...camera.frame, focalLength: widen(camera.frame.focalLength) };
    return { ...camera, frame, shots: camera.shots?.map(shot => ({ ...shot, frame: { ...shot.frame, focalLength: widen(shot.frame.focalLength) }, ...(shot.keys ? { keys: shot.keys.map(key => ({ ...key, focal: widen(key.focal) })) } : {}) })) };
  });
}

// ACT: 一台全景 + 每人一台单人近景，纯动作空场只拍全景。单人机位放在人群内侧、朝向这个人
// （从他看向人群中心和全景机位的方向之间），像隔着别人的肩膀拍他；镜头按全景→每人轮流切，有对白时按台词切到说话的人。
export function createGroupCoverage(input: Omit<CoverageInput, "subject"> & { subjects: (CoverageSubject & { name: string })[]; lines?: DialogueLine[] }): SceneCamera[] {
  const subjects = input.subjects;
  const duration = Math.max(10, Math.min(400, input.duration));
  const faces = subjects.map(subject => ({ x: subject.position.x, y: subject.position.y + subject.height * 0.85, z: subject.position.z }));
  const center = faces.length ? { x: faces.reduce((sum, face) => sum + face.x, 0) / faces.length, y: faces.reduce((sum, face) => sum + face.y, 0) / faces.length, z: faces.reduce((sum, face) => sum + face.z, 0) / faces.length } : input.view.target;
  const singles: CameraFraming[] = faces.map((face, index) => {
    const toCenter = { x: center.x - face.x, z: center.z - face.z }, toView = { x: input.view.position.x - face.x, z: input.view.position.z - face.z };
    const unit = (v: { x: number; z: number }) => { const l = Math.hypot(v.x, v.z) || 1; return { x: v.x / l, z: v.z / l }; };
    const a = unit(toCenter), b = unit(toView), facing = subjects[index]!.facing;
    // 知道脸朝哪就放在脸前方（偏向人群中心一点）；不知道时取人群中心和全景机位方向之间。
    const front = facing ? unit({ x: facing.x * 1.6 + a.x * 0.5, z: facing.z * 1.6 + a.z * 0.5 }) : unit({ x: a.x + b.x, z: a.z + b.z });
    // 新建演员还没载入视口时射线看不到他们。先按头肩宽度避开前排，优先向全景一侧偏转。
    const toward = { x: face.x + front.x, y: face.y, z: face.z + front.z };
    const sign = front.z * b.x >= front.x * b.z ? 1 : -1;
    const dir = [0, 18, 32, -18, -32].map(angle => sideDirection(face, toward, angle * sign)).find(axis => faces.every(other => {
      const x = other.x - face.x, z = other.z - face.z;
      const depth = x * axis.x + z * axis.z;
      return depth <= 0 || depth > 2.5 || Math.abs(x * axis.z - z * axis.x) > 0.42;
    })) ?? front;
    // 视线一侧留出说话空间。正对镜头时居中，侧脸最多偏离中心约一成画宽。
    const gaze = facing ?? a;
    const lead = Math.max(-0.15, Math.min(0.15, (gaze.x * dir.z - gaze.z * dir.x) * 0.38));
    const target = point({ x: face.x + lead * dir.z, y: face.y, z: face.z - lead * dir.x });
    return { position: point({ x: face.x + dir.x * 2.2, y: face.y + 0.1, z: face.z + dir.z * 2.2 }), target, focalLength: 52 };
  });
  const shots: ScriptShot[] = input.lines?.length ? scriptShots(input.lines, input.subjects.map(subject => subject.name), input.pace) : [];
  if (!shots.length) {
    // 全景4秒交代，再每人3秒轮一圈，一圈后回全景3秒；最后回全景收。
    let time = 0, index = 0;
    const order = [0, ...subjects.map((_, i) => i + 1)];
    while (time < duration - 0.001) {
      const camera = order[index % order.length]!;
      const seconds = (camera === 0 ? (index === 0 ? 4 : 3) : 3) * (input.pace ?? 1);
      const end = Math.min(duration, time + seconds);
      if (duration - end < 2 && end < duration) { shots.push({ camera, start: time, end: duration }); break; }
      shots.push({ camera, start: time, end });
      time = end; index++;
    }
    const last = shots.at(-1)!;
    if (last.camera !== 0 && last.end - last.start >= 4) { const split = round(last.end - 2.5); shots.push({ camera: 0, start: split, end: last.end }); last.end = split; }
    else last.camera = 0;
  }
  const frames = [input.view, ...singles];
  // 每台机位最多64段。续机位沿用相同的跟踪对象和绝对时间，不能把后半本截掉或从零重播。
  return frames.flatMap((frame, index) => {
    const subject = subjects[index - 1];
    const face = faces[index - 1];
    const headOffset = face && point({ x: frame.target.x - face.x, y: -0.11, z: frame.target.z - face.z });
    const name = coveragePrefix + (subject ? `近景${subject.name}` : subjects.length > 1 ? "群戏全景" : "全景");
    const takes = shots.filter(shot => shot.camera === index);
    return Array.from({ length: Math.max(1, Math.ceil(takes.length / 64)) }, (_, part) => cameraTrackSchema.parse({
      id: input.createId(), name: name.slice(0, 44) + (part ? `·${part + 1}` : ""), frame,
      ...(subject ? { track: { objectId: subject.objectId, mode: "aim", smooth: 0.6, headOffset } } : {}),
      shots: takes.slice(part * 64, (part + 1) * 64).map(shot => ({
        id: input.createId(), start: round(shot.start), end: round(shot.end), front: input.front,
        frame: subject && /^[△▲]/.test(shot.note ?? "") ? { ...frame, focalLength: 31 } : frame,
        note: shot.note?.slice(0, 500), sceneHeading: shot.sceneHeading, voiceOver: shot.voiceOver,
      })),
    }));
  });
}

/**
 * ACT: 越轴检查（180°规则）：对话双方取机位跟拍最多的两个人，按每一镜机位在两人连线的哪一侧判断；
 * 相邻两镜分处两侧就是越轴（观众会觉得两人左右对调）。几乎压在轴线上的机位（离轴线不到0.3米）算中性镜头，不参与判断。
 * 返回越轴的镜号（后一镜）。人在走动时按站位判断，仅作提示。
 */
/**
 * routes：各人动线的起点和终点（物体id → 点列）。只跟拍一个走动的人时，轴线取他的行进线（运动方向越轴：切镜后人在画面里的走向反过来）。
 */
export function findAxisCrossings(objects: readonly SceneObject[], cameras: readonly SceneCamera[], shots: readonly { number: number; cameraId: string; start: number; end: number }[], routes?: ReadonlyMap<string, readonly { x: number; z: number }[]>, poseAt?: (objectId: string, time: number) => { x: number; z: number } | undefined) {
  const counts = new Map<string, number>();
  for (const camera of cameras) for (const id of [camera.track?.objectId, ...(camera.shots ?? []).map(shot => shot.track?.objectId)]) if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  const tracked = [...counts].sort((a, b) => b[1] - a[1]).map(([id]) => objects.find(object => object.id === id)).filter((object): object is SceneObject => !!object && /person/i.test(object.asset.shape ?? ""));
  // 群戏（跟拍三人及以上）：轴线随说话的那一对变化，单一轴线判断会误报，不判。
  if (tracked.length >= 3) return [];
  const pair = tracked.slice(0, 2);
  const route = pair.length === 1 ? routes?.get(pair[0]!.id) : undefined;
  const line = pair.length >= 2 ? [pair[0]!.position, pair[1]!.position] : route ? routeAxis(route) : undefined;
  if (!line) return [];
  // 两人走动时轴线按这一镜开始时两人的实际站位算（给了poseAt时），不按开场站位——人走到桌边坐下后，开场的连线早就不对了。
  const axisAt = (time: number): [{ x: number; z: number }, { x: number; z: number }] => {
    if (pair.length < 2 || !poseAt) return line as [{ x: number; z: number }, { x: number; z: number }];
    return [poseAt(pair[0]!.id, time) ?? pair[0]!.position, poseAt(pair[1]!.id, time) ?? pair[1]!.position];
  };
  let [a, b] = axisAt(shots[0]?.start ?? 0);
  let length = Math.hypot(b.x - a.x, b.z - a.z);
  if (length < 0.2 && !poseAt) return [];
  const sideOf = (point: { x: number; z: number }) => ((b.x - a.x) * (point.z - a.z) - (b.z - a.z) * (point.x - a.x)) / length;
  const crossings: number[] = [];
  let lastSide = 0;
  for (const shot of shots) {
    const camera = cameras.find(item => item.id === shot.cameraId);
    if (!camera) continue;
    if (poseAt && pair.length >= 2) { [a, b] = axisAt(shot.start); length = Math.hypot(b.x - a.x, b.z - a.z); if (length < 0.2) continue; }
    const take = camera.shots?.find(item => shot.start + 0.001 >= item.start && shot.start < item.end - 0.001) ?? camera;
    const distance = sideOf(take.frame.position);
    // 行进线模式下，机位差不多顺着行进线看（离线的横向距离不到它到线上最近点距离的四分之一）就不算哪一侧。
    const p = take.frame.position, along = Math.max(0, Math.min(length, ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / length));
    const reach = Math.hypot(p.x - (a.x + (b.x - a.x) / length * along), p.z - (a.z + (b.z - a.z) / length * along));
    if (Math.abs(distance) < 0.3 || route && Math.abs(distance) < 0.25 * reach) continue;
    const side = Math.sign(distance);
    if (lastSide && side !== lastSide && !crossings.includes(shot.number)) crossings.push(shot.number);
    lastSide = side;
  }
  return crossings;
}

/**
 * ACT: 台词动作：按对白分镜后，说台词的骨骼人物在自己那几句的时间里做“交谈”动作（2.9秒一段首尾接上铺满），听的人保持待机。
 * 每人一条“台词·名字”动作轨，收进默认折叠的“台词动作”分组；重新按对白分镜时整组替换。已经有自己动线的人不动，免得打乱走位。
 */
/**
 * 动线的运动轴：取动线上相距最远的两点（直线走就是起点到终点，来回踱步不会被起终点碰巧靠近带偏）；
 * 整条动线铺开不到3米（原地踱步、几步来回）或满场乱逛就没有运动方向（人横穿画面才有银幕方向），不判越轴。
 */
export function routeAxis(points: readonly { x: number; z: number }[]): [{ x: number; z: number }, { x: number; z: number }] | undefined {
  let best: [{ x: number; z: number }, { x: number; z: number }] | undefined, reach = 3;
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
    const length = Math.hypot(points[j]!.x - points[i]!.x, points[j]!.z - points[i]!.z);
    if (length >= reach) { reach = length; best = [points[i]!, points[j]!]; }
  }
  // 满院子乱逛（各点离这条线横向散开超过线长的35%）也没有一条行进线。
  if (best) {
    const [a, b] = best;
    const spread = Math.max(...points.map(point => Math.abs((b.x - a.x) * (point.z - a.z) - (b.z - a.z) * (point.x - a.x)) / reach));
    if (spread > reach * 0.35) return undefined;
  }
  return best;
}
/** 各人的动线点（起点＋路线点），给 findAxisCrossings 判断运动方向越轴。 */
export function getRouteAxes(document: Pick<SceneDocument, "life" | "objects" | "objectGroups">) {
  const routes = new Map<string, { x: number; z: number }[]>();
  for (const track of getPerformanceTracks(document.life, document.objects, document.objectGroups)) {
    if (track.enabled === false || routes.has(track.objectId)) continue;
    const object = document.objects.find(item => item.id === track.objectId);
    if (!object) continue;
    routes.set(track.objectId, [{ x: object.position.x, z: object.position.z }, ...track.points.map(point => ({ x: point[0]!, z: point[2]! }))]);
  }
  return routes;
}

export function withTalkClips(document: SceneDocument, cameras: SceneCamera[], planned?: ReadonlyMap<string, PerformanceClip[]>): Pick<SceneDocument, "life" | "timeline"> | undefined {
  const talk = getCharacterAnimation("cc0Talk");
  if (!talk) return;
  const life = getSceneLife(document.life);
  const kept = (life.tracks ?? []).filter(track => !track.name?.startsWith("台词·"));
  const busy = new Set(kept.map(track => track.objectId));
  const lines = new Map<string, { start: number; end: number; cue: string; style: ReturnType<typeof speechStyle> }[]>();
  const takes = cameras.flatMap(camera => (camera.shots ?? []).map(shot => ({ shot, camera })));
  for (const { camera, shot } of takes.sort((a, b) => a.shot.start - b.shot.start)) {
    const speakerId = (shot.track ?? camera.track)?.objectId;
    const speaker = speakerId && document.objects.find(object => object.id === speakerId);
    if (!shot.note || !speaker || !/^(riggedPerson|person|seatedPerson|kneelingPerson)$/.test(speaker.asset.shape ?? "") || busy.has(speaker.id)) continue;
    const label = shot.note.match(/^([^△▲：:][^：:]{0,19})[：:]/)?.[1];
    if (!label || narrator.test(label) || voiceOver.test(label) || scriptHeading(shot.note)) continue;
    const list = lines.get(speaker.id) ?? [];
    const last = list.at(-1);
    const cue = label.match(/[（(]([^）)]*)[）)]/)?.[1] ?? "";
    if (last && last.cue === cue && shot.start - last.end < 0.05) last.end = Math.max(last.end, shot.end);
    else list.push({ start: shot.start, end: shot.end, cue, style: speechStyle(cue) });
    lines.set(speaker.id, list);
  }
  const tracks: PerformanceTrack[] = [];
  for (const [objectId, spans] of lines) {
    const person = document.objects.find(object => object.id === objectId)!;
    const clips: PerformanceClip[] = [];
    // 胶囊人不支持交谈动画，按语气放轻或加快身体摆动，每段结尾回正。
    if (person.asset.shape !== "riggedPerson") {
      for (const span of spans) for (let start = span.start; start < span.end - 0.3; start += 25) {
        const length = Math.round(Math.min(25, span.end - start) * 1000) / 1000;
        const keyframes: { time: number; rotation: [number, number, number] }[] = [];
        const beats = Math.max(2, Math.round(length * span.style.rate / 0.58));
        for (let index = 0; index < beats; index++) {
          const turn = !index ? 0 : (index % 2 ? 1 : -1) * (index % 3 ? 4 : 2) * span.style.rate;
          keyframes.push({ time: Math.round(index * length * 1000 / beats) / 1000, rotation: [0, turn, turn / 3] });
        }
        keyframes.push({ time: length, rotation: [0, 0, 0] });
        clips.push({ id: crypto.randomUUID(), name: "说话", kind: "transform", start: Math.round(start * 1000) / 1000, sourceDuration: length, sourceIn: 0, sourceOut: length, rate: 1, keyframes });
      }
      if (clips.length > 128) throw new Error(`${person.name}的对白超过单条轨道容量，请按场次分段预演`);
      if (clips.length) tracks.push({ id: crypto.randomUUID(), objectId, name: `台词·${person.name}`.slice(0, 160), points: [[person.position.x, person.position.y, person.position.z]], controller: "object", clips });
      continue;
    }
    // 按实际走位、道具与反应片段预留容量，长对白降低交谈循环频率，保持原起止时间。
    const capacity = 128 - (planned?.get(objectId)?.length ?? 16);
    let scale = 1;
    const period = (rate: number) => talk.duration / Math.max(0.1, rate * scale);
    const cycles = () => spans.reduce((total, span) => total + Math.ceil((span.end - span.start) / period(span.style.rate)), 0);
    while (cycles() > Math.max(capacity, spans.length) && scale > 0.15) scale *= 0.9;
    if (cycles() > 128) throw new Error(`${person.name}的对白超过单条轨道容量，请按场次分段预演`);
    for (const span of spans) {
      const cycle = period(span.style.rate);
      const rate = talk.duration / cycle;
      for (let start = span.start; start < span.end - 0.0005; start += cycle) {
        const sourceOut = Math.min(talk.duration, (span.end - start) * rate);
        const motion = span.cue && (start === span.start || span.style.soft) ? span.style.accent(sourceOut) : undefined;
        const animation = motion && span.style.soft ? {} : { animation: talk.id };
        clips.push({ id: crypto.randomUUID(), name: talk.name, kind: "pose", start: Math.round(start * 1000) / 1000, sourceDuration: talk.duration, sourceIn: 0, sourceOut, rate, ...animation, ...(motion ? { motion } : {}) });
      }
    }
    if (clips.length) tracks.push({ id: crypto.randomUUID(), objectId, name: `台词·${person.name}`.slice(0, 160), points: [[person.position.x, person.position.y, person.position.z]], clips });
  }
  const oldItems = new Set((life.tracks ?? []).filter(track => track.name?.startsWith("台词·")).map(track => `track:${track.id}`));
  const folders = (document.timeline?.folders ?? []).filter(folder => folder.name !== "台词动作" || !folder.items.some(item => oldItems.has(item)));
  if (!tracks.length && kept.length === (life.tracks ?? []).length) return;
  if (tracks.length) folders.push({ id: `talk-${crypto.randomUUID().slice(0, 8)}`, name: "台词动作", collapsed: true, items: tracks.map(track => `track:${track.id}`) });
  return { life: { ...life, enabled: true, tracks: [...kept, ...tracks] }, timeline: { ...document.timeline, folders: folders.slice(-32) } };
}

/** 沿视角横向站位。独白居中，双人相对，多人半圆随人数扩大，避免相邻演员重叠。 */
export function castOffsets(count: number, view: Pick<CameraFraming, "position" | "target">) {
  if (count === 1) return [{ x: 0, z: 0 }];
  const front = sideDirection(view.target, view.position, 0);
  const radius = Math.max(1.44, (count - 1) * 0.43);
  return Array.from({ length: count }, (_, index) => {
    const angle = Math.PI * (0.15 + 0.7 * index / (count - 1));
    const across = count === 2 ? (index ? 0.8 : -0.8) : -Math.cos(angle) * radius;
    const back = count === 2 ? 0 : (Math.sin(angle) - 0.65) * radius + (index % 2 ? 0.14 : -0.14);
    return { x: front.z * across - front.x * back, z: -front.x * across - front.z * back };
  });
}

/**
 * ACT: 剧本选角（纯数据版，Agent 用；界面版另外用射线确认脚下和视线）：台词里的角色按名字找场景里的人，
 * 找不到的新建骨骼人物：已有对手时站在他身边1.6米、面向他；都没有时在 focus 附近左右相隔1.6米面对面（三人以上围半圆）。
 * 只按陈设占地避让（整块内景、对手所在的大物体算环境），离别人至少0.6米。返回新文档和按台词顺序的人物id。
 */
export function castSpeakers(document: SceneDocument, script: string, focus: { x: number; z: number }, asset: SceneAsset): { document: SceneDocument; ids: string[]; created: string[] } | undefined {
  const speakers = [...scriptCast(script).keys()];
  if (!speakers.length) return;
  if (speakers.length > 23) throw new Error("出场角色过多，请按场次分段预演");
  const footprint = measureAssetFootprint(asset);
  if (!footprint) return;
  const people = document.objects.filter(object => object.visible && /person/i.test(object.asset.shape ?? ""));
  const found = speakers.map(name => people.find(object => object.name === name) ?? people.find(object => object.name.includes(name) || name.includes(object.name)));
  const missing = speakers.filter((_, index) => !found[index]);
  if (!missing.length) return { document, ids: found.map(object => object!.id), created: [] };
  const known = found.filter((object): object is SceneObject => !!object);
  const anchor = known.length ? { x: known.reduce((sum, object) => sum + object.position.x, 0) / known.length, z: known.reduce((sum, object) => sum + object.position.z, 0) / known.length } : focus;
  const floor = known.length ? Math.max(...known.map(object => object.position.y)) : 0;
  const environment = (object: SceneObject) => {
    if (/内景|布景·|轿厢/.test(object.asset.name)) return true;
    const print = known.length ? measureAssetFootprint(object.asset) : undefined;
    return !!print && rectsOverlap(rectFor(print, object.position.x, object.position.z, object.rotation.y, object.scale.x, object.scale.z), { x: anchor.x, z: anchor.z, hw: 0.05, hd: 0.05, angle: 0 });
  };
  const occupancy = createOccupancy({ ...document, objects: document.objects.filter(object => !/person/i.test(object.asset.shape ?? "") && !environment(object)) });
  const half = (document.terrain?.size ?? 80) / 2 - 1;
  const placed = people.map(object => ({ x: object.position.x, z: object.position.z }));
  const free = (x: number, z: number) => Math.abs(x) < half && Math.abs(z) < half && !occupancy.blocked(rectFor(footprint, x, z, 0, 1, 1, 0.1)) && !placed.some(point => Math.hypot(point.x - x, point.z - z) < 0.6);
  const spots: { x: number; z: number }[] = [];
  if (known.length) {
    for (const _ of missing) {
      let spot: { x: number; z: number } | undefined;
      for (const radius of [1.6, 2.2, 1.2, 3]) for (let step = 0; step < 12 && !spot; step++) { const angle = step * Math.PI / 6; const x = anchor.x + Math.cos(angle) * radius, z = anchor.z + Math.sin(angle) * radius; if (free(x, z)) spot = { x, z }; }
      if (!spot) return;
      spots.push(spot); placed.push(spot);
    }
  } else {
    const count = missing.length;
    const offsets = castOffsets(count, document.view);
    let center: { x: number; z: number } | undefined;
    for (let ring = 0; ring <= 8 && !center; ring++) for (let step = 0; step < Math.max(1, ring * 6) && !center; step++) {
      const angle = step / Math.max(1, ring * 6) * Math.PI * 2;
      const at = { x: anchor.x + Math.cos(angle) * ring * 1.5, z: anchor.z + Math.sin(angle) * ring * 1.5 };
      if (offsets.every(offset => free(at.x + offset.x, at.z + offset.z))) center = at;
    }
    if (!center) return;
    for (const offset of offsets) spots.push({ x: center.x + offset.x, z: center.z + offset.z });
  }
  const target = speakers.length === 1 ? document.view.position : known.length ? anchor : { x: spots.reduce((sum, spot) => sum + spot.x, 0) / spots.length, z: spots.reduce((sum, spot) => sum + spot.z, 0) / spots.length };
  const objects = [...document.objects];
  const ids: string[] = [], created: string[] = [];
  let slot = 0;
  for (const [index, name] of speakers.entries()) {
    const existing = found[index];
    if (existing) { ids.push(existing.id); continue; }
    const spot = spots[slot++]!;
    const x = Math.round(spot.x * 100) / 100, z = Math.round(spot.z * 100) / 100;
    const object = createSceneObject(structuredClone(asset), { x, y: floor, z });
    object.name = name;
    object.height = floor;
    object.rotation = { x: 0, y: faceRotation(footprint, { x: target.x - x, z: target.z - z }), z: 0 };
    objects.push(object);
    ids.push(object.id); created.push(name);
  }
  return { document: { ...document, objects }, ids, created };
}

export type StageMove = { mover: string; kind: "approach" | "exit"; target?: string; run: boolean };
type ScriptGesture = { name: string; preset: MotionPreset; target?: string };
const gestureCues: [string, RegExp][] = [
  ["环顾", /环顾|环视|左右张望|(?:观察|打量|扫视|看向|望向)(?:了?一下|了?一圈)?(?:周围|四周|四下)/],
  ["一愣", /一愣|愣(?:了愣|住|了一下)|一惊|错愕|诧异|惊讶|大骇/],
  ["打拍子", /打(?:着|起|了)?(?:拍子|节拍)|数拍子/],
  ["松气", /松(?:了)?(?:一)?口气|如释重负|叹(?:了)?口气/],
  ["伏案查看", /伏案(?:查看|工作)|低头检查|摆弄物件/],
  ["低头", /低(?:下|着)?头|垂头|垂首|(?:看向|看着|看了(?:一眼|看)?)(?:自己(?:的)?)?(?:腕表|手表|脚下|地面)/],
  ["抬头", /抬(?:起|着)?头|仰头|仰望/],
  ["摊手", /摊(?:了摊|开)?(?:双|两)?手|耸(?:了耸)?肩/],
  ["拍手", /(?:拍(?:了拍)?[手掌]|鼓掌)(?!声)/],
  ["转头", /(?:回|转|扭|偏)(?:过|了)?头|侧目|对视|相视|看向|望向|看了(?:一眼|看)?|看着/],
];

// ACT: 只认明确点名的主语，逗号后可以延续，句号和代词会打断。每个演员在一个镜头里做一次反应。
export function scriptGestures(text: string, names: readonly string[]) {
  const gestures = new Map<string, ScriptGesture>();
  if (/^[△▲]?\s*[（(][^）)]*(?:视角|心声|画外|独白)/.test(text)) return [];
  const sorted = names.filter(Boolean).sort((a, b) => b.length - a.length);
  const named = (part: string) => sorted.find(name => part.trimStart().startsWith(name));
  for (const sentence of text.replace(/^[△▲]\s*/, "").split(/[。！？；;!?]/)) {
    let name: string | undefined;
    for (const part of sentence.split(/[，,]/)) {
      const clause = part.trim();
      const subject = named(clause);
      if (subject) name = subject;
      else if (/^(?:他|她|它|众人|对方|两人|几人|大家)/.test(clause)) name = undefined;
      if (!name || gestures.has(name)) continue;
      const body = clause.slice(subject?.length ?? 0).trimStart();
      const hand = /点(?:了点)?头|摇(?:了摇)?头|挥(?:了挥)?手|招(?:了招)?手|鞠躬|抱拳/.exec(body);
      const cue = hand ? undefined : gestureCues.find(([, pattern]) => pattern.test(body));
      const match = hand ?? cue?.[1].exec(body);
      if (!match) continue;
      const before = body.slice(0, match.index);
      if (/(?:没有|没|不曾|并未|并不|不再|未|别|拒绝|示意|提醒|等待|等着|听见|看见|看到|对方|众人|身后|身旁)/.test(before)) continue;
      const preset = findMotionPreset(cue?.[0] ?? match[0].replace(/了[点摇挥招]/, ""));
      if (!preset) continue;
      if (preset.id !== "glance") {
        gestures.set(name, { name, preset });
        continue;
      }
      const mutual = /对视|相视/.test(body);
      const other = mutual ? body.match(/(?:与|和|跟|同|、)(.+?)(?:互相|相互)?(?:对视|相视)/)?.[1] : body.slice(match.index + match[0].length).replace(/^(?:看向|望向|看了|看着)/, "");
      const target = other && named(other);
      if ((!target && (mutual || /^[看望]/.test(match[0]))) || target === name) continue;
      gestures.set(name, { name, preset, target });
      if (mutual && target && !gestures.has(target)) gestures.set(target, { name: target, preset, target: name });
    }
  }
  return [...gestures.values()];
}

function scriptGesture(text: string, names: readonly string[]) {
  const gestures = scriptGestures(text, names);
  return gestures.find(gesture => gesture.preset.id !== "glance") ?? gestures[0];
}
const approachVerbs = /(走到|走向|走近|走上前|上前|凑近|凑到|靠近|逼近|冲到|冲向|扑向|扑到|来到|跑到|跑向|奔向|迎上)/;
const exitVerbs = /(转身离开|转身离去|转身就走|离开|离去|走了|走出|出门|退下|退出|拂袖而去|摔门而去|夺门而出|扬长而去|跑出|跑开|跑了)/;
/**
 * ACT: 舞台提示走位：动作行里“某人走到/走向/上前/逼近某人”“某人离开/转身离去/夺门而出”认成走位；
 * names 是场景里有的角色名（长名字优先匹配），动词前面最近的角色是走的人，动词后面的角色是走近的对象。冲、扑、跑、夺门按跑步速度。
 */
export function parseStageMove(text: string, names: readonly string[]): StageMove | undefined {
  const sorted = [...names].filter(Boolean).sort((a, b) => b.length - a.length);
  const found = (part: string) => { const hits = sorted.flatMap(name => { const at = part.lastIndexOf(name); return at >= 0 ? [{ name, at }] : []; }); return hits.sort((a, b) => b.at - a.at)[0]?.name; };
  for (const [kind, pattern] of [["exit", exitVerbs], ["approach", approachVerbs]] as const) {
    const match = pattern.exec(text);
    if (!match) continue;
    const before = text.slice(0, match.index), after = text.slice(match.index + match[0].length);
    // 走的人：动词前面、同一小句里最近的角色名。
    const clause = before.split(/[，。；！？,;!?]/).at(-1) ?? "";
    const mover = found(clause) ?? found(before);
    if (!mover) continue;
    const target = kind === "approach" ? sorted.filter(name => name !== mover).map(name => ({ name, at: after.indexOf(name) })).filter(hit => hit.at >= 0 && hit.at < 8).sort((a, b) => a.at - b.at)[0]?.name : undefined;
    return { mover, kind, ...(target ? { target } : {}), run: /冲|扑|跑|夺门/.test(match[0]) };
  }
  return undefined;
}

/**
 * ACT: 按剧本动作行给人加走位片段（并进“台词·”轨道，重新按对白分镜时一起重算）：动作行在成片里的时刻（它那一段全景镜头的开头）开始走。
 * 走近：停在对方面前1.6米；离开：背对其他人走开4米。步行1.35米/秒，跑3.5米/秒。人已经有别的动线（手排的、群演路人）就不动它；只给骨骼人物走位。
 */
export function withStageMoves(document: SceneDocument, cameras: readonly SceneCamera[], script: string): Pick<SceneDocument, "life" | "timeline"> | undefined {
  const life = getSceneLife(document.life);
  const people = document.objects.filter(object => object.visible && /^(riggedPerson|person)$/.test(object.asset.shape ?? ""));
  if (!people.length) return;
  const byName = (name: string) => people.find(object => object.name === name) ?? people.find(object => object.name.startsWith(name));
  const actors = extractSpeakers(script);
  const names = [...new Set([...actors, ...people.map(object => object.name)])].filter(name => byName(name));
  const directions = new Set(parseDialogue(script, actors).filter(line => line.speaker < 0 && !line.label && !narrator.test(line.text.split(/[：:]/, 1)[0]!)).map(line => line.text));
  const notes = cameras.flatMap(camera => camera.shots ?? []).filter(shot => shot.note && directions.has(shot.note)).sort((a, b) => a.start - b.start);
  const where = new Map(people.map(object => [object.id, { x: object.position.x, y: object.position.y, z: object.position.z }]));
  const moves: { objectId: string; clip: PerformanceClip }[] = [];
  const round = (value: number) => Math.round(value * 1000) / 1000;
  for (const shot of notes) {
    const text = shot.note!, at = shot.start;
    const tracked = people.find(object => object.id === shot.track?.objectId);
    const suffix = tracked?.name.match(/·.+$/)?.[0];
    const actorFor = (name: string) => {
      if (suffix) {
        const local = people.find(object => object.name === name + suffix);
        if (local) return local;
      }
      return tracked?.name.startsWith(name) ? tracked : byName(name);
    };
    const move = parseStageMove(text, names);
    const mover = move && actorFor(move.mover);
    for (const [index, { name, preset, target }] of scriptGestures(text, names).entries()) {
      const actor = actorFor(name);
      if (actor?.asset.shape !== "riggedPerson" || actor === mover) continue;
      const start = round(at + Math.min(0.45, index * 0.16));
      const seconds = Math.min(preset.seconds, shot.end - start);
      if (seconds < 0.5) continue;
      const partner = target && actorFor(target);
      const from = where.get(actor.id)!;
      const to = partner && where.get(partner.id);
      // 只转头和胸，保留原站位和朝向，避免近景里整个人突然背向摄影机。
      const yaw = to ? (Math.atan2(to.x - from.x, to.z - from.z) * 180 / Math.PI - actor.rotation.y + 540) % 360 - 180 : undefined;
      moves.push({ objectId: actor.id, clip: { id: crypto.randomUUID(), name: preset.name, kind: "pose", motion: preset.build(preset.seconds, yaw), start, sourceDuration: preset.seconds, sourceIn: 0, sourceOut: preset.seconds, rate: preset.seconds / seconds } });
    }
    // 只给骨骼人物（主演，按剧本新建的角色）走位：胶囊人群演按片段走位在整块布景里常接不上导航，还会丢掉说话时的晃动。
    if (!move || !mover || mover.asset.shape !== "riggedPerson") continue;
    const from = where.get(mover.id)!;
    let to: { x: number; y: number; z: number } | undefined;
    if (move.kind === "approach") {
      const others = people.filter(object => object.id !== mover.id);
      const target = move.target ? actorFor(move.target) : others.map(object => ({ object, at: where.get(object.id)! })).sort((a, b) => Math.hypot(a.at.x - from.x, a.at.z - from.z) - Math.hypot(b.at.x - from.x, b.at.z - from.z))[0]?.object;
      const point = target && where.get(target.id);
      if (!point) continue;
      const gap = Math.hypot(from.x - point.x, from.z - point.z);
      // 停在对方面前1.6米（说话的距离；再近导航起步会卡在对方身边，后面的离开走不动）；本来就在2.2米内不用走。
      if (gap < 2.2) continue;
      to = { x: point.x + (from.x - point.x) / gap * 1.6, y: from.y, z: point.z + (from.z - point.z) / gap * 1.6 };
    } else {
      // 背离的是对戏的人（说台词的角色），不是满屋的群演。
      const speakers = new Set(actors.map(name => actorFor(name)?.id));
      const others = people.filter(object => object.id !== mover.id && (speakers.size < 2 || speakers.has(object.id))).map(object => where.get(object.id)!);
      const center = others.length ? { x: others.reduce((sum, point) => sum + point.x, 0) / others.length, z: others.reduce((sum, point) => sum + point.z, 0) / others.length } : { x: from.x, z: from.z - 1 };
      const away = { x: from.x - center.x, z: from.z - center.z }, length = Math.hypot(away.x, away.z) || 1;
      to = { x: from.x + away.x / length * 4, y: from.y, z: from.z + away.z / length * 4 };
    }
    const seconds = round(Math.max(0.5, Math.hypot(to.x - from.x, to.z - from.z) / (move.run ? 3.5 : 1.35)));
    moves.push({ objectId: mover.id, clip: { id: crypto.randomUUID(), name: move.kind === "exit" ? "离开" : "走近", kind: "move", start: round(at), sourceDuration: seconds, sourceIn: 0, sourceOut: seconds, rate: 1, points: [[round(from.x), round(from.y), round(from.z)], [round(to.x), round(to.y), round(to.z)]] } });
    where.set(mover.id, to);
  }
  if (!moves.length) return;
  const tracks = [...(life.tracks ?? [])];
  const added: string[] = [];
  for (const objectId of new Set(moves.map(item => item.objectId))) {
    const index = tracks.findIndex(track => track.objectId === objectId);
    const person = people.find(object => object.id === objectId)!;
    const moveClips = moves.filter(item => item.objectId === objectId).map(item => item.clip);
    const existing = tracks[index];
    if (existing && !existing.name?.startsWith("台词·")) continue;
    if (moveClips.length + (existing?.clips?.length ?? 0) > 128) throw new Error(`${person.name}的动作超过单条轨道容量，请按场次分段预演`);
    if (!existing) {
      const track: PerformanceTrack = { id: crypto.randomUUID(), objectId, name: `台词·${person.name}`.slice(0, 160), points: [[person.position.x, person.position.y, person.position.z]], clips: moveClips };
      tracks.push(track); added.push(track.id);
      continue;
    }
    tracks[index] = existing.controller === "object" ? { id: existing.id, objectId, name: existing.name, points: existing.points, clips: moveClips } : { ...existing, clips: [...(existing.clips ?? []), ...moveClips].sort((a, b) => a.start - b.start) };
  }
  const folders = [...(document.timeline?.folders ?? [])];
  const talkFolder = folders.findIndex(folder => folder.name === "台词动作");
  if (added.length) {
    if (talkFolder >= 0) folders[talkFolder] = { ...folders[talkFolder]!, items: [...folders[talkFolder]!.items, ...added.map(id => `track:${id}`)] };
    else folders.push({ id: `talk-${crypto.randomUUID().slice(0, 8)}`, name: "台词动作", collapsed: true, items: added.map(id => `track:${id}`) });
  }
  return { life: { ...life, enabled: true, tracks }, timeline: { ...document.timeline, folders: folders.slice(-32) } };
}
