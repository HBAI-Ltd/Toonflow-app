import type { SkeletalMotion } from "./skeletalMotion";

/*
 * ACT: 常用肢体动作预设，供剧本自动编排和导演工具共用。
 * 给“导演工具”stageAct用：模型只说“挥手”，不用自己写骨骼关键帧。数值按 riggedPerson 绑定姿态（手臂自然下垂、正面+Z、
 * 左侧+X）和 skeletalMotionReview 实测的手、头位置调过：挥臂时手过头顶、抱拳两手在胸前相距约7厘米、指向手臂水平向前。
 * hold：保持型动作（举手、捂脸、跪下、倒地）把最后的姿势一直保持到这一段结束，再按需收回。
 * releaseFrames：能接着说话的姿势，标出最后几帧是回正。与对白相接时只推迟这些帧，保留起势速度。
 */

type Angles = [number, number, number];
type Frame = { time: number; rotations?: Record<string, Angles>; hipsOffset?: [number, number, number] };
export type MotionPreset = { id: string; name: string; aliases: readonly string[]; seconds: number; hold?: boolean; releaseFrames?: number; subActions?: readonly string[]; build: (seconds: number, yaw?: number) => SkeletalMotion };

// 基础待机带一点髋、胸扭转；双手要对称的动作把躯干摆正。
const upright = { hips: [0, 0, 0] as Angles, spine: [0, 0, 0] as Angles, chest: [0, 0, 0] as Angles };
const rest = (bones: readonly string[]) => Object.fromEntries(bones.map(bone => [bone, [0, 0, 0] as Angles]));
const raisedHand: Record<string, Angles> = { chest: [3, 5, 0], head: [2, -10, -2], rightUpperArm: [-56, 0, 0], rightForeArm: [-72, 0, 0], rightHand: [-19, 0, 3] };
const round = (value: number) => Math.round(value * 1000) / 1000;
export const footContactPhase = 0.46;

// 以角色自身的矢状面镜像右臂。锁骨归位，避免基础待机的肩部摆动带偏接触点。
function pairedArms(upper: Angles, fore: Angles, hand: Angles) {
  const mirror = ([x, y, z]: Angles): Angles => [x, -y, -z];
  return {
    ...upright, ...rest(["leftClavicle", "rightClavicle"]),
    rightUpperArm: upper, rightForeArm: fore, rightHand: hand,
    leftUpperArm: mirror(upper), leftForeArm: mirror(fore), leftHand: mirror(hand),
  };
}

// 一拍写从上个姿势到这里用的秒数。只重复中间的手势，起势、收势各一次，首尾严格落在编排时间上。
type Beat = [number, Record<string, Angles>];
function halfPose(rotations: Record<string, Angles>) {
  return Object.fromEntries(Object.entries(rotations).map(([name, angles]) => [name, angles.map(angle => angle / 2) as Angles]));
}
// 反应只发生一次。按整段比例给头、胸不同的启动和收势时刻，短镜头也能回到中性姿态。
function reaction(seconds: number, ...beats: Beat[]): SkeletalMotion {
  const neutral = rest(Object.keys(beats[0]![1]));
  return { keyframes: [
    { time: 0, rotations: neutral },
    ...beats.map(([phase, rotations]) => ({ time: round(phase * seconds), rotations })),
    { time: round(seconds), rotations: neutral },
  ] };
}

// 两人并肩朝向出口，内侧手先相接再向前带。手臂按绑定长度在距身体中线约 0.46 米处会合。
export function pullPartner(seconds: number, side: number, lead: boolean) {
  const arm = side > 0 ? "left" : "right";
  const reach = (swing: number, open: number, bend: number, look: number): Record<string, Angles> => ({
    ...upright, head: [7, look * side, 0],
    [arm + "Clavicle"]: [0, 0, 0], [arm + "UpperArm"]: [swing, 0, open * side],
    [arm + "ForeArm"]: [-bend, 0, 0], [arm + "Hand"]: [0, 0, 0],
  });
  return reaction(seconds,
    [0.18, lead ? reach(27, 11, 40, 42) : reach(-3, 2, 10, 8)],
    [0.39, reach(17, 19, 28, lead ? 34 : 30)],
    [0.54, reach(7, 19, 28, lead ? 4 : 32)],
    [0.72, reach(-19, 20, 37, lead ? 0 : 15)],
    [0.85, lead ? reach(21, 8, 31, 0) : reach(-32, 10, 43, 4)]);
}

// 沿用 riggedPerson 的大腿和小腿长度，屈膝时反算髋部位置，保持踝关节在原地。
export function crouchMotion(seconds: number, rising = false): SkeletalMotion {
  const duration = Math.min(seconds, 0.72);
  const keyframes: SkeletalMotion["keyframes"] = [];
  for (let i = 0; i <= 10; i++) {
    const t = rising ? 1 - i / 10 : i / 10;
    const amount = t * t * (3 - 2 * t);
    const thigh = 79 * amount, shin = 32 * amount;
    const a = thigh * Math.PI / 180, b = shin * Math.PI / 180;
    keyframes.push({
      time: round(i * duration / 10),
      hipsOffset: [0, round(0.41 * Math.cos(a) + 0.375 * Math.cos(b) - 0.785), round(0.375 * Math.sin(b) - 0.41 * Math.sin(a))],
      rotations: {
        ...upright, spine: [23 * amount, 0, 0], head: [-11 * amount, 0, 0],
        leftThigh: [-thigh, 0, 0], rightThigh: [-thigh, 0, 0],
        leftShin: [thigh + shin, 0, 0], rightShin: [thigh + shin, 0, 0],
        leftFoot: [-shin, 0, 0], rightFoot: [-shin, 0, 0],
        leftUpperArm: [-29 * amount, 0, 3 * amount], rightUpperArm: [-24 * amount, 0, -3 * amount],
        leftForeArm: [-29 * amount, 0, 0], rightForeArm: [-39 * amount, 0, 0],
      },
    });
  }
  if (round(seconds) > duration) keyframes.push({ ...keyframes.at(-1)!, time: round(seconds) });
  return { keyframes };
}

function gesture(seconds: number, intro: Beat[], cycle: Beat[], release: Beat): SkeletalMotion {
  const neutral = rest(Object.keys(intro[0]![1]));
  const keyframes: SkeletalMotion["keyframes"] = [{ time: 0, rotations: neutral }];
  const end = seconds - release[0];
  let time = 0;
  for (let index = 0; keyframes.length < 29; index++) {
    const [delta, rotations] = intro[index] ?? cycle[(index - intro.length) % cycle.length]!;
    if (time + delta > end - 0.12) break;
    time += delta;
    keyframes.push({ time: round(time), rotations });
  }
  if (time < end - 0.36) keyframes.push({ ...keyframes.at(-1)!, time: round(end - 0.3) });
  keyframes.push({ time: round(end), rotations: release[1] }, { time: round(seconds), rotations: neutral });
  return { keyframes };
}

/** 保持型：起势后一直保持到 seconds（可选最后收回）。 */
function pose(frames: Frame[], seconds: number, release?: Frame): SkeletalMotion {
  const last = frames.at(-1)!;
  const keyframes: Frame[] = [...frames];
  const end = Math.max(last.time + 0.1, seconds - (release ? 0.5 : 0));
  keyframes.push({ ...last, time: round(end) });
  if (release) keyframes.push({ ...release, time: round(end + 0.5) });
  return { keyframes: keyframes as SkeletalMotion["keyframes"] };
}

// 白模单手取放。对准掌心而非腕关节，先以最小俯身角够到物体，再由肩肘两节反解手腕。
// 站姿、正前方小道具。坐姿和双手重物需要不同支撑，交给显式编排。
export function palmOffset(support: boolean, height: number): Angles {
  // 掌心托住底面，抓取时手指包在物体侧面。
  return support ? [-0.012, height / 2 + 0.035, 0.09] : [0.046, -0.028, 0.075];
}
export const gripPhase = 0.41;
export function gripMotion(seconds: number, forward: number, centerY: number, palm: Angles, putBack: boolean, support: boolean): SkeletalMotion {
  const legs = rest(["leftThigh", "rightThigh", "leftShin", "rightShin", "leftFoot", "rightFoot"]);
  const upper = Math.hypot(0.255, 0.005), lower = Math.hypot(0.22, 0.005);
  const first = Math.atan2(0.005, 0.255), second = Math.atan2(0.005, 0.22);
  const deg = 180 / Math.PI;
  const reach = (z: number, y: number, look: number, drop = 0): Record<string, Angles> => {
    for (let bend = 0; bend <= 72; bend += 2) {
      const angle = bend / deg;
      const down = 1.03 - drop + 0.35 * Math.cos(angle) - (y - palm[1]);
      const front = z - palm[2] - 0.35 * Math.sin(angle);
      const span = Math.hypot(down, front);
      if (span > upper + lower - 0.006 || span < 0.13) continue;
      const elbow = Math.acos((span * span - upper * upper - lower * lower) / (2 * upper * lower));
      const shoulder = Math.atan2(front, down) - Math.atan2(lower * Math.sin(elbow), upper + lower * Math.cos(elbow));
      return {
        ...upright, spine: [bend, 0, 0], head: [look - bend * 0.82, -14, 0],
        rightClavicle: [0, 0, 0], rightUpperArm: [(first - shoulder) * deg - bend, 0, 0],
        rightForeArm: [(second - first - elbow) * deg, 0, 0], rightHand: [(shoulder + elbow - second) * deg - 90, support ? -90 : 0, 0],
      };
    }
    throw new Error("掌心够不到道具。让人物站在台边，把物件放到手边，检查台面高度和人物比例");
  };
  const drop = Math.max(0, Math.min(0.17, 0.81 - centerY + palm[1]));
  const knee = Math.acos(1 - drop / 0.785) * deg;
  const touch = reach(forward, centerY, 32, drop);
  const heldY = Math.min(1.43, Math.max(1.28, centerY + 0.22));
  const hold = reach(0.38, heldY, 12);
  const middle = reach(forward * 0.64 + 0.12, Math.max(heldY - 0.12, centerY + 0.08), 24);
  const poses: Beat[] = [[0, rest(Object.keys(touch))], [0.23, middle], [gripPhase, touch], [1 - gripPhase, touch], [0.76, middle], [1, hold]];
  // 屈膝时髋高随膝角的余弦变化，不能线性下沉，否则取低处的物件时双脚会穿入地面。
  const between = Object.fromEntries(Object.entries(touch).map(([name, turn]) => [
    name, turn.map((value, i) => (value + middle[name]![i]!) / 2) as Angles,
  ]));
  if (drop > 0.018) {
    poses.splice(2, 0, [0.32, between]);
    poses.splice(-2, 0, [0.675, between]);
  }
  if (putBack) poses.reverse();
  return { keyframes: poses.map(([t, rotations]) => {
    const flex = rotations === touch ? knee : rotations === between ? knee / 2 : 0;
    const lowerBody: Record<string, Angles> = flex ? {
      leftThigh: [-flex, 0, 0], rightThigh: [-flex, 0, 0], leftShin: [2 * flex, 0, 0], rightShin: [2 * flex, 0, 0],
      leftFoot: [-flex, 0, 0], rightFoot: [-flex, 0, 0],
    } : legs;
    return { time: round((putBack ? 1 - t : t) * seconds), hipsOffset: [0, 0.785 * (Math.cos(flex / deg) - 1), 0], rotations: { ...lowerBody, ...rotations } };
  }) };
}

export const motionPresets: readonly MotionPreset[] = [
  {
    id: "handshake", name: "握手", aliases: ["握手", "握了握手", "握住对方的手", "handshake"], seconds: 2.2,
    // ACT: 标准身高的两人正对、相隔 1 米同步起势。掌心留在各自中线右侧约 2.5 厘米。
    build: seconds => reaction(seconds,
      [0.13, { ...upright, chest: [1, 5, 0], head: [7, -5, 0], rightClavicle: [0, 0, 0], rightUpperArm: [-24, 9, 3], rightForeArm: [-48, 0, 0], rightHand: [0, -8, -6], rightFingers: [0, 0, 0] }],
      [0.29, { spine: [6, 0, 0], chest: [2, 11, 0], head: [-2, -11, 1], rightUpperArm: [-65, 24, 18], rightForeArm: [-35, 0, 0], rightHand: [0, -25, -26] }],
      [0.36, { head: [3, -11, 0], rightFingers: [0, 0, 46] }],
      [0.48, { head: [-6, -11, 0], rightUpperArm: [-69, 24, 18] }],
      [0.61, { rightUpperArm: [-59, 24, 18] }],
      [0.73, { rightUpperArm: [-65, 24, 18], rightFingers: [0, 0, 0] }],
      [0.87, { spine: [3, 0, 0], chest: [2, 6, 0], head: [-3, -6, 0], rightUpperArm: [-25, 10, 4], rightForeArm: [-44, 0, 0], rightHand: [0, -10, -9] }]),
  },
  {
    id: "pushDoor", name: "推门", aliases: ["推门", "推开门", "推大门", "抵门"], seconds: 2.8,
    // 双手先贴住约 0.49 米外的门，肘部吸收冲击后再借躯干前倾送出。
    build: seconds => reaction(seconds,
      [0.13, { ...pairedArms([-34, 0, -9], [-68, 0, 0], [-35, 40, 0]), head: [7, 0, 0] }],
      [0.29, { ...pairedArms([-71, 0, 0], [-47, 0, 0], [-61, 90, 0]), spine: [6, 0, 0], chest: [2, 0, 0], head: [-2, 0, 0] }],
      [0.43, { ...pairedArms([-64, 0, -5], [-77, 0, 0], [-54, 90, 0]), spine: [11, 0, 0], chest: [5, 0, 0], head: [-3, 0, 4] }],
      [0.54, { ...pairedArms([-69, 0, -2], [-51, 0, 0], [-62, 90, 0]), spine: [5, 0, 0], chest: [3, 0, 0], head: [-5, 0, 0] }],
      [0.72, { ...pairedArms([-85, 0, 0], [-46, 0, 0], [-64, 90, 0]), spine: [15, 0, 0], chest: [8, 0, 0], head: [-16, 0, -3] }],
      [0.84, { ...pairedArms([-74, 0, -4], [-33, 0, 0], [-47, 61, 0]), spine: [11, 0, 0], chest: [6, 0, 0], head: [-19, 0, 0] }]),
  },
  {
    id: "reverseClap", name: "反掌", aliases: ["反掌", "反手鼓掌", "手背对手背", "手背相击"], seconds: 3.6,
    build: seconds => {
      const open = pairedArms([-58, 25, 10], [-88, -35, 0], [-50, -132, -12]);
      const closed = pairedArms([-66, 55, 29], [-89, -35, 0], [-72, -105, -13]);
      const count = Math.max(1, Math.min(8, Math.round(seconds / 0.78)));
      const beats: Beat[] = [[0.16, { ...open, head: [-4, 0, 3] }]];
      for (let i = 0; i < count; i++) {
        const phase = 0.16 + i * 0.7 / count;
        beats.push([phase + 0.24 / count, closed], [phase + 0.34 / count, closed], [phase + 0.7 / count, { ...open, head: [-4, 0, 3 + 7 * (i + 1) / count] }]);
      }
      return reaction(seconds, ...beats);
    },
  },
  {
    id: "seal", name: "掐诀", aliases: ["掐诀", "掐咒", "掐法诀", "掐起法咒", "掐法咒", "掐印", "结印"], seconds: 1.85,
    build: seconds => {
      const raised = (angle: number) => pairedArms([angle, 52, 30], [-90, 0, 0], [-47, 68, -22]);
      const brace: Record<string, Angles> = {
        leftThigh: [-15, 0, 0], leftShin: [12, 0, 0], leftFoot: [3, 0, 0],
        rightThigh: [4, 0, 0], rightShin: [14, 0, 0], rightFoot: [-18, 0, 0],
      };
      const neutral = rest([...Object.keys(raised(0)), ...Object.keys(brace), "head"]);
      const back: Angles = [0, -0.018, -0.12];
      return { keyframes: [
        { time: 0, hipsOffset: [0, 0, 0], rotations: neutral },
        { time: round(seconds * 0.12), hipsOffset: [0, -0.004, -0.034], rotations: { ...pairedArms([-12, 6, -15], [-46, 0, 0], [0, 0, 0]), leftThigh: [-3, 0, 0], leftFoot: [3, 0, 0], rightThigh: [3, 0, 0], rightShin: [27, 0, 0], rightFoot: [-30, 0, 0], chest: [-6, 0, 0], head: [-7, 0, 0] } },
        { time: round(seconds * 0.27), hipsOffset: back, rotations: { ...brace, ...pairedArms([-33, 20, 12], [-96, 0, 0], [-42, 50, 0]), head: [6, 0, 0] } },
        { time: round(seconds * 0.42), hipsOffset: back, rotations: { ...raised(-51), head: [13, 0, 0] } },
        { time: round(seconds * 0.55), hipsOffset: back, rotations: { ...raised(-65), head: [8, 0, 0] } },
        { time: round(seconds * 0.73), hipsOffset: back, rotations: { ...raised(-62), head: [0, -8, 0] } },
        { time: round(seconds * 0.81), hipsOffset: back, rotations: { ...pairedArms([-42, 23, 12], [-91, 0, 0], [-21, 17, 0]), chest: [4, -12, 0], head: [-4, -35, 0] } },
        { time: round(seconds * 0.9), hipsOffset: [0, -0.005, -0.042], rotations: { ...brace, leftThigh: [-5, 0, 0], leftShin: [4, 0, 0], rightShin: [25, 0, 0], rightFoot: [-29, 0, 0], head: [1, -26, 0], rightUpperArm: [-12, 0, 0], leftUpperArm: [9, 0, 0] } },
        { time: round(seconds), hipsOffset: [0, 0, 0], rotations: neutral },
      ] };
    },
  },
  {
    id: "wake", name: "惊醒", aliases: ["惊醒", "猛然醒来", "猛地睁眼", "惊坐起"], seconds: 1.8,
    build: seconds => reaction(seconds,
      [0.12, { spine: [9, 0, 0], chest: [11, -2, 1], head: [22, 0, 4], leftUpperArm: [3, 0, 4], rightUpperArm: [4, 0, -3], leftForeArm: [-12, 0, 0], rightForeArm: [-10, 0, 0] }],
      [0.24, { chest: [6, 0, 0], head: [-18, 4, 0], rightForeArm: [-44, 0, 0] }],
      [0.36, { spine: [-3, 0, 0], chest: [-5, 2, 0], head: [4, 3, 0], leftUpperArm: [-10, 0, 13], rightUpperArm: [-16, 0, -11], leftForeArm: [-48, 0, 0], rightForeArm: [-72, 0, 0] }],
      [0.51, { spine: [2, 0, 0], chest: [2, 2, 0], head: [3, 6, 0] }],
      [0.73, { chest: [2, -8, 0], head: [-4, -30, 2], leftForeArm: [-29, 0, 0], rightForeArm: [-36, 0, 0] }]),
  },
  {
    id: "shelter", name: "遮雨", aliases: ["遮雨", "挡雨", "抬手遮挡", "遮阳"], seconds: 2.8,
    build: seconds => reaction(seconds,
      [0.12, { ...upright, head: [-22, 6, -3], rightClavicle: [0, 0, -3], rightUpperArm: [-25, 2, -9], rightForeArm: [-49, 0, 0], rightHand: [-6, 0, 0] }],
      [0.26, { head: [-4, 0, -4], rightClavicle: [0, 0, -8], rightUpperArm: [-135, 64, -2], rightForeArm: [-55, 0, 0], rightHand: [0, 0, 0] }],
      [0.37, { chest: [6, 3, 0], head: [4, 9, -7], rightUpperArm: [-138, 65, -4] }],
      [0.76, { chest: [3, -5, 0], head: [-8, -13, -1], rightUpperArm: [-134, 64, -2] }],
      [0.91, { head: [-3, -7, 0], rightUpperArm: [-48, 13, -10], rightForeArm: [-66, 0, 0] }]),
  },
  {
    id: "alert", name: "戒备", aliases: ["戒备", "警戒", "警觉", "防备"], seconds: 2.6,
    build: seconds => reaction(seconds,
      [0.11, { chest: [-3, -6, -1], head: [-3, 12, 0], leftUpperArm: [-9, 0, 11], rightUpperArm: [-5, 0, -18], leftForeArm: [-35, 0, 0], rightForeArm: [-41, 0, 0] }],
      [0.28, { chest: [11, -25, 3], head: [-9, 23, -3], leftUpperArm: [-48, -16, 1], rightUpperArm: [-13, 27, -14], leftForeArm: [-57, 0, 0], rightForeArm: [-87, 0, 0] }],
      [0.47, { chest: [8, -21, 1], head: [-7, 19, -2], leftUpperArm: [-36, -17, 4], leftForeArm: [-62, 0, 0] }],
      [0.8, { chest: [9, -19, 2], head: [-5, 21, 1], rightForeArm: [-73, 0, 0] }]),
  },
  {
    id: "watch", name: "抬腕", subActions: ["lookDown"], aliases: ["抬腕", "看表", "看腕表", "看手表"], seconds: 2.4,
    build: seconds => reaction(seconds,
      [0.15, { ...upright, head: [7, 12, 0], leftClavicle: [0, 0, 0], leftUpperArm: [-21, -14, 8], leftForeArm: [-71, 0, 0], leftHand: [0, 0, 0] }],
      [0.29, { chest: [4, -4, 0], head: [24, 13, -4], leftUpperArm: [-64, -52, -8], leftForeArm: [-86, 27, 0], leftHand: [8, 5, 0] }],
      [0.45, { chest: [5, -5, 1], head: [29, 11, -6], leftUpperArm: [-65, -63, -12], leftForeArm: [-93, 27, 0] }],
      [0.74, { head: [26, 9, -4], leftUpperArm: [-63, -61, -10] }],
      [0.86, { chest: [3, -2, 0], head: [-3, 4, 0], leftUpperArm: [-46, -36, -8], leftForeArm: [-79, 18, 0] }]),
  },
  {
    id: "waveHigh", name: "挥臂", aliases: ["挥臂", "高举挥手", "用力挥手", "大幅挥手", "举过头顶挥手"], seconds: 2.4, subActions: ["liftHand"],
    build: seconds => gesture(seconds, [
      [0.12, { chest: [2, 4, 2], head: [-3, -3, -4], rightClavicle: [0, 0, -4], rightUpperArm: [-12, 0, -14], rightForeArm: [-25, 0, 0], rightHand: [0, 0, 8] }],
      [0.21, { rightUpperArm: [3, 0, -116], rightForeArm: [-21, 0, -18], rightHand: [0, 0, 12] }],
      [0.13, { chest: [0, 3, 4], head: [2, -3, -7], rightUpperArm: [11, 0, -149], rightForeArm: [-12, 0, -28], rightHand: [0, 0, -9] }],
    ], [
      [0.24, { rightUpperArm: [9, 0, -138], rightForeArm: [-12, 0, 21], rightHand: [0, 0, 13] }],
      [0.28, { rightUpperArm: [11, 0, -148], rightForeArm: [-12, 0, -25], rightHand: [0, 0, -10] }],
    ], [0.23, { chest: [1, 1, 1], head: [3, 0, -2], rightUpperArm: [-18, 0, -60], rightForeArm: [-30, 0, -8], rightHand: [0, 0, -12] }]),
  },
  {
    id: "wave", name: "挥手", aliases: ["挥手", "招呼", "打招呼", "摆手", "再见", "wave"], seconds: 1.68, subActions: ["liftHand", "withdraw"],
    // 日常招呼以肘为支点，掌心朝向对方。手在眼前约四十厘米，近景和主观机位都能看清。
    build: (seconds, yaw = 0) => {
      const turn = Math.max(-42, Math.min(42, yaw));
      const beat = (swing: number): Record<string, Angles> => ({
        spine: [0, turn * 0.3, 0], chest: [1, turn * 0.67, 0], head: [-2, turn * 0.03, -3],
        rightClavicle: [0, 0, 0], rightUpperArm: [-96 + swing * 2, 23 + swing * 3, 8 + swing],
        rightForeArm: [-48 + swing * 3, 8, 1 + swing * 9], rightHand: [-14, -56, swing * 15],
      });
      return gesture(seconds, [
        [0.14, { ...beat(0), rightUpperArm: [-29, 6, 3], rightForeArm: [-47, 0, 0], rightHand: [-9, -18, 0] }],
        [0.18, { rightUpperArm: [-79, 20, 7], rightForeArm: [-55, 4, 0], rightHand: [-11, -54, 0] }],
        [0.13, beat(-1)],
      ], [[0.22, beat(1)], [0.24, beat(-1)]],
      [0.18, { rightUpperArm: [-43, 6, 3], rightForeArm: [-48, 0, 0], rightHand: [-6, -20, 0] }]);
    },
  },
  {
    id: "beckon", name: "招手", aliases: ["招手", "叫过来", "示意过来", "beckon"], seconds: 1.8,
    build: seconds => gesture(seconds, [
      [0.13, { chest: [4, 6, 0], head: [-4, -5, -3], rightUpperArm: [-16, 0, -5], rightForeArm: [-24, 0, 0], rightHand: [6, 0, 0] }],
      [0.21, { rightUpperArm: [-60, 0, 0], rightForeArm: [-51, 0, 0], rightHand: [18, 0, 0] }],
    ], [
      [0.20, { chest: [1, 3, 0], head: [5, -3, -2], rightUpperArm: [-43, 0, 0], rightForeArm: [-112, 0, 0], rightHand: [-24, 0, 0] }],
      [0.31, { chest: [4, 6, 0], head: [-3, -5, -3], rightUpperArm: [-58, 0, 0], rightForeArm: [-57, 0, 0], rightHand: [12, 0, 0] }],
    ], [0.20, { rightUpperArm: [-18, 0, 0], rightForeArm: [-48, 0, 0], rightHand: [2, 0, 0] }]),
  },
  {
    id: "laugh", name: "笑出声", aliases: ["笑", "笑了", "笑出声", "大笑", "哈哈大笑", "笑起来", "欢笑"], seconds: 1.45,
    build: seconds => {
      const open = { ...pairedArms([-14, 0, -11], [-36, 0, 0], [0, 0, 0]), head: [-12, 4, 3] as Angles };
      return reaction(seconds, [0.19, open],
        [0.31, { spine: [8, 3, 0], head: [4, 4, 5] }], [0.42, open],
        [0.54, { spine: [10, 0, 3], head: [7, 0, 1] }], [0.66, open],
        [0.78, { spine: [5, -2, 1], head: [1, 3, -2] }]);
    },
  },
  {
    id: "brace", releaseFrames: 2, name: "撑膝", aliases: ["撑膝", "扶膝", "撑膝喘气", "扶膝喘息", "双手撑膝", "双手撑膝喘气", "双手扶膝", "撑着膝盖", "扶着膝盖"],
    seconds: 2.05, subActions: ["bend", "pant", "lookDown"],
    build: seconds => {
      // 脚底留在原处，屈髋屈膝后手指贴着膝前。肩部随气息起伏，保持双手的支撑位置。
      const breath = (time: number, lift: number): Frame => ({
        time: round(time * seconds), hipsOffset: [0, -0.144, -0.093],
        rotations: {
          ...pairedArms([-60 + 3 * lift, 0, 17], [-8, 0, 0], [24, 0, 0]),
          hips: [34 - 3 * lift, 0, 0], spine: [33 - 3 * lift, 0, 0], chest: [5 + lift, 0, 0], head: [-31 - 9 * lift, 1, 0],
          leftThigh: [-76 + 3 * lift, 0, 4], rightThigh: [-76 + 3 * lift, 0, -4],
          leftShin: [70, 0, 0], rightShin: [70, 0, 0], leftFoot: [-28, 0, 0], rightFoot: [-28, 0, 0],
        },
      });
      const low = breath(0.19, 0);
      const neutral = rest(Object.keys(low.rotations!));
      const mid: Frame = { time: round(seconds * 0.095), hipsOffset: [0, -0.036, -0.055],
        rotations: halfPose(low.rotations!) };
      return { keyframes: [{ time: 0, rotations: neutral, hipsOffset: [0, 0, 0] }, mid, low, breath(0.34, 1),
        breath(0.51, 0), breath(0.68, 0.93), breath(0.8, 0.1), { ...mid, time: round(seconds * 0.9) },
        { time: round(seconds), rotations: neutral, hipsOffset: [0, 0, 0] }] };
    },
  },
  {
    id: "pushOff", name: "蹬地", aliases: ["蹬地", "蹬腿发力", "蓄力起步"], seconds: 0.48,
    build: seconds => {
      const ready: Record<string, Angles> = {
        hips: [15, 0, 0], spine: [21, 0, 0], head: [-23, 0, 0],
        rightThigh: [-41, 0, 0], leftThigh: [-41, 0, 0], rightShin: [54, 0, 0], leftShin: [54, 0, 0],
        rightFoot: [-28, 0, 0], leftFoot: [-28, 0, 0],
        leftUpperArm: [21, 0, 8], leftForeArm: [-58, 0, 0], rightUpperArm: [-59, 0, -6], rightForeArm: [-77, 0, 0],
      };
      const neutral = rest(Object.keys(ready));
      const mid: Frame = { time: round(seconds * 0.27), rotations: halfPose(ready), hipsOffset: [0, -0.021, 0] };
      return { keyframes: [{ time: 0, rotations: neutral, hipsOffset: [0, 0, 0] }, mid,
        { time: round(seconds * 0.54), rotations: ready, hipsOffset: [0, -0.086, 0] },
        { ...mid, time: round(seconds * 0.77) },
        { time: round(seconds), rotations: neutral, hipsOffset: [0, 0, 0] }] };
    },
  },
  {
    id: "pant", releaseFrames: 1, name: "喘气", aliases: ["喘气", "喘息", "气喘吁吁", "弯腰喘气"], seconds: 1.8, subActions: ["bend"],
    build: seconds => {
      const rest = { ...pairedArms([-28, 0, 11], [-12, 0, 0], [8, 0, 0]), spine: [24, 0, 0] as Angles,
        chest: [10, 0, 0] as Angles, head: [-12, 0, 0] as Angles };
      const inhale = { chest: [3, 0, 0] as Angles, head: [-23, 0, 0] as Angles };
      return reaction(seconds, [0.21, rest], [0.39, inhale], [0.53, rest], [0.69, inhale], [0.79, rest]);
    },
  },
  {
    id: "tapFoot", name: "脚尖轻推", aliases: ["脚尖轻推", "轻踢", "踢球", "踢一下", "用脚碰", "用脚轻轻一碰", "脚尖轻碰", "用脚拨"], seconds: 0.92,
    build: seconds => {
      const shift = (t: number, weight: number, thigh: number, shin: number, foot: number): Frame => ({
        time: round(t * seconds), hipsOffset: [0.055 * weight, 0, 0],
        rotations: { leftThigh: [0, 0, -3.5 * weight], leftFoot: [0, 0, 3.5 * weight],
          rightThigh: [thigh, 0, -4 * weight], rightShin: [shin, 0, 0], rightFoot: [foot, 0, 0],
          chest: [4 * weight, -8 * weight, 5 * weight], head: [19 * weight, -8 * weight, -3 * weight],
          leftUpperArm: [-15 * weight, 0, 17 * weight], rightUpperArm: [14 * weight, 0, -16 * weight] },
      });
      return { keyframes: [shift(0, 0, 0, 0, 0), shift(0.27, 0.95, 7, 19, -9), shift(footContactPhase, 1, -21, 12, 23),
        shift(0.59, 1, -25, 9, 26), shift(0.8, 0.7, -11, 10, 0), shift(1, 0, 0, 0, 0)] as SkeletalMotion["keyframes"] };
    },
  },
  {
    id: "bend", releaseFrames: 1, name: "弯腰", aliases: ["弯腰", "弯下腰", "俯身"], seconds: 1.55,
    build: seconds => {
      const lean: Record<string, Angles> = { spine: [27, 0, 0], chest: [15, 0, 0], head: [-20, 0, 0],
        rightUpperArm: [-34, 0, 11], leftUpperArm: [-34, 0, -11], rightForeArm: [-12, 0, 0], leftForeArm: [-12, 0, 0] };
      return reaction(seconds,
        [0.25, lean], [0.41, { chest: [3, 0, 0], head: [-28, -4, 0] }],
        [0.6, { chest: [10, 0, 0], head: [-15, -3, 0] }],
        [0.8, { chest: [5, 0, 0], head: [-31, 0, 0] }]);
    },
  },
  {
    id: "bow", name: "鞠躬", aliases: ["鞠躬", "躬身", "欠身", "行礼", "bow"], seconds: 2,
    build: seconds => pose([
      { time: 0, rotations: { ...upright, head: [0, 0, 0] } },
      { time: 0.5, rotations: { ...upright, spine: [25, 0, 0], chest: [15, 0, 0], head: [10, 0, 0] } },
    ], Math.max(1.2, seconds), { time: 0, rotations: { ...upright, head: [0, 0, 0] } }),
  },
  {
    id: "salute", name: "抱拳", aliases: ["抱拳", "拱手", "作揖", "抱拳行礼", "salute"], seconds: 1.8,
    build: seconds => pose([
      { time: 0, rotations: { ...upright, ...rest(["leftUpperArm", "leftForeArm", "rightUpperArm", "rightForeArm"]) } },
      { time: 0.4, rotations: { ...upright, spine: [8, 0, 0], leftUpperArm: [-30, 0, -70], leftForeArm: [-90, 0, 0], rightUpperArm: [-30, 0, 70], rightForeArm: [-90, 0, 0] } },
    ], Math.max(1, seconds), { time: 0, rotations: { ...upright, ...rest(["leftUpperArm", "leftForeArm", "rightUpperArm", "rightForeArm"]) } }),
  },
  {
    id: "scan", name: "环顾", aliases: ["环顾", "环视", "扫视四周", "观察周围", "左右张望"], seconds: 2.6,
    build: seconds => reaction(seconds,
      [0.15, { head: [-4, 31, -2], chest: [-1, 4, 0] }],
      [0.32, { head: [-2, 29, 0], chest: [-2, 12, 0] }],
      [0.53, { head: [2, -26, 3], chest: [0, 1, 0] }],
      [0.66, { head: [0, -35, 1], chest: [0, -14, 0] }],
      [0.79, { head: [-1, -30, 1], chest: [0, -13, 0] }]),
  },
  {
    id: "lookBack", name: "回头", aliases: ["回头", "回首"], seconds: 2.2, hold: true,
    build: (seconds, yaw = 108) => {
      // 头先动，肩背跟上，到切反打时仍保持视线。
      const turn = Math.max(-108, Math.min(108, yaw));
      return { keyframes: [
        { time: 0, rotations: rest(["head", "chest", "spine"]) },
        { time: round(seconds * 0.15), rotations: { head: [2, turn * 0.47, -2], chest: [0, turn * 0.08, 0], spine: [0, 0, 0] } },
        { time: round(seconds * 0.36), rotations: { head: [-2, turn * 0.58, 0], chest: [1, turn * 0.26, 0], spine: [0, turn * 0.16, 0] } },
        { time: round(seconds), rotations: { head: [-1, turn * 0.53, 1], chest: [1, turn * 0.3, 0], spine: [0, turn * 0.17, 0] } },
      ] };
    },
  },
  {
    id: "glance", name: "转头", aliases: ["转头", "扭头", "对视", "侧目"], seconds: 1.65,
    build: (seconds, yaw = 46) => {
      const turn = Math.max(-65, Math.min(65, yaw));
      return reaction(seconds,
        [0.17, { head: [2, turn * 0.66, -2], chest: [0, turn * 0.06, 0] }],
        [0.32, { head: [-1, turn * 0.72, 0], chest: [0, turn * 0.28, 0] }],
        [0.71, { head: [1, turn * 0.74, 1], chest: [1, turn * 0.26, 0] }],
        [0.91, { head: [0, turn * 0.09, 0], chest: [0, turn * 0.11, 0] }]);
    },
  },
  {
    id: "leanIn", releaseFrames: 2, name: "探身", aliases: ["探身", "探头", "上身前倾", "凑近看", "凑上前看", "探过身"], seconds: 1.38, subActions: ["lookDown", "bend"],
    build: (seconds, yaw = 0) => {
      const turn = Math.max(-38, Math.min(38, yaw));
      const lean: Record<string, Angles> = {
        ...pairedArms([-31, 0, 8], [-17, 0, 0], [0, 0, 0]),
        spine: [19, turn * 0.3, 0], chest: [14, turn * 0.28, 2], head: [-9, turn * 0.42, -5],
      };
      return reaction(seconds, [0.16, halfPose(lean)], [0.42, lean], [0.68, { head: [-6, turn * 0.42 + 5, 1] }], [0.85, halfPose(lean)]);
    },
  },
  {
    id: "inspect", name: "伏案查看", subActions: ["lookDown"], aliases: ["伏案查看", "伏案工作", "桌面操作", "检查物件", "检查", "低头检查", "摆弄物件", "查看物件"], seconds: 2.55,
    build: seconds => {
      // ACT: 坐姿时以约 0.8 米高、距身体 0.5 米的工作面为准。只做查看和手部操作，不夹取或移动物件。
      const lean = { ...pairedArms([-65, 21, 8], [-62, 0, 12], [16, 0, 0]), spine: [9, 0, 0] as Angles, chest: [11, 0, 0] as Angles };
      return reaction(seconds,
        [0.14, { ...pairedArms([-32, 9, 2], [-88, 0, 2], [14, 0, 0]), spine: [5, 0, 0], head: [17, 3, 0] }],
        [0.31, { ...lean, head: [23, 2, -3] }],
        [0.52, { ...lean, head: [20, -7, 5], rightUpperArm: [-64, 23, 6], rightForeArm: [-68, 0, 14], rightHand: [26, 0, -6] }],
        [0.7, { ...lean, head: [22, 3, -2], rightUpperArm: [-63, 24, 9], rightForeArm: [-72, 0, 9], rightHand: [31, 0, 7] }],
        [0.84, { ...lean, head: [18, 4, -2] }]);
    },
  },
  {
    id: "lookDown", releaseFrames: 1, name: "低头", aliases: ["低头", "垂头", "低下头", "垂首"], seconds: 1.8,
    build: seconds => reaction(seconds,
      [0.15, { head: [18, 2, -1], chest: [4, 0, 0], spine: [2, 0, 0] }],
      [0.37, { head: [27, 1, -2], chest: [12, 0, 0], spine: [7, 0, 0] }],
      [0.74, { head: [23, -4, -1], chest: [11, 0, 0], spine: [6, 0, 0] }]),
  },
  {
    id: "relief", name: "松气", aliases: ["松气", "松了口气", "松一口气", "松口气", "松了一口气", "如释重负", "叹气", "叹息", "舒气", "呼气"], seconds: 1.45,
    build: seconds => reaction(seconds,
      [0.22, { head: [-9, 0, -2], spine: [-4, 0, 0], chest: [-5, 1, 0], leftClavicle: [0, 0, 15], rightClavicle: [0, 0, -15] }],
      [0.36, { head: [-11, 2, -1], spine: [-5, 0, 0], chest: [-4, 0, 0] }],
      [0.67, { head: [17, 4, 3], spine: [6, 0, 0], chest: [8, 0, 0], leftClavicle: [0, 0, -7], rightClavicle: [0, 0, 7] }],
      [0.87, { head: [8, 5, 2], spine: [4, 0, 0], chest: [4, 0, 0] }]),
  },
  {
    id: "lookUp", releaseFrames: 1, name: "抬头", aliases: ["抬头", "仰头", "抬起头", "仰望"], seconds: 1.65,
    build: seconds => reaction(seconds,
      [0.2, { head: [-20, 0, 1], chest: [-1, 0, 0] }],
      [0.36, { head: [-18, 1, 0], chest: [-5, 0, 0] }],
      [0.74, { head: [-16, 2, 0], chest: [-4, 0, 0] }]),
  },
  {
    id: "surprise", name: "一愣", aliases: ["一愣", "愣住", "一怔", "怔住", "一惊", "错愕", "惊讶", "诧异"], seconds: 1.35,
    build: seconds => reaction(seconds,
      [0.13, { head: [-3, 0, -2], chest: [-3, 0, 0], leftClavicle: [0, 0, 5], rightClavicle: [0, 0, -5] }],
      [0.23, { head: [4, 0, -1], chest: [-7, 1, 0], leftClavicle: [0, 0, 7], rightClavicle: [0, 0, -7] }],
      [0.63, { head: [6, 1, -1], chest: [-5, 1, 0] }],
      [0.83, { head: [3, 0, 0], chest: [-2, 0, 0], leftClavicle: [0, 0, 2], rightClavicle: [0, 0, -2] }]),
  },
  {
    id: "clap", name: "拍手", aliases: ["拍手", "鼓掌", "拍掌", "clap"], seconds: 1.7,
    build: seconds => {
      const open = pairedArms([-31, 15, 7], [-88, 0, 0], [0, 0, -9]);
      const closed = pairedArms([-31, 35, 28], [-88, 0, 12], [0, 0, -45]);
      return gesture(seconds, [[0.33, open]], [[0.13, closed], [0.04, closed], [0.16, open]], [0.26, open]);
    },
  },
  {
    id: "conduct", name: "打拍子", aliases: ["打拍子", "打拍", "打节拍", "数拍子", "指挥节拍", "带拍"], seconds: 2.35,
    build: seconds => {
      const beat = (upper: number, fore: number, wrist: number, side: number): Record<string, Angles> => ({
        chest: [3, 4, 0], rightClavicle: [0, 0, -3], rightUpperArm: [upper, 7, side],
        rightForeArm: [fore, 0, 6], rightHand: [wrist, 0, 3],
      });
      const raised = beat(-48, -97, -6, -5);
      const down = beat(-29, -61, 17, 1);
      return gesture(seconds, [[0.32, raised]], [
        [0.18, down], [0.13, beat(-33, -78, 9, -6)], [0.28, raised],
      ], [0.28, beat(-24, -52, 11, -4)]);
    },
  },
  {
    id: "nod", name: "点头", aliases: ["点头", "答应", "同意", "nod"], seconds: 1.2,
    build: seconds => gesture(seconds, [
      [0.10, { head: [-4, 0, 0], spine: [-1, 0, 0] }],
      [0.18, { head: [18, 0, 0], spine: [2, 0, 0] }],
    ], [
      [0.26, { head: [-2, 0, 0], spine: [1, 0, 0] }],
      [0.20, { head: [12, 0, 0], spine: [2, 0, 0] }],
    ], [0.13, { head: [-1, 0, 0], spine: [0, 0, 0] }]),
  },
  {
    id: "shake", name: "摇头", aliases: ["摇头", "拒绝", "否认", "shake"], seconds: 1.4,
    build: seconds => reaction(seconds,
      [0.16, { head: [3, 38, -5], chest: [0, 5, 0] }],
      [0.25, { head: [2, 42, -4], chest: [0, 7, 0] }],
      [0.48, { head: [0, -39, 4], chest: [1, -6, 0] }],
      [0.58, { head: [1, -41, 3], chest: [2, -7, 0] }],
      [0.8, { head: [3, 19, -2], chest: [1, 3, 0] }]),
  },
  {
    id: "point", name: "指向", aliases: ["指向", "指着", "指", "手指", "point"], seconds: 2,
    build: (seconds, yaw = 0) => {
      const turn = Math.max(-42, Math.min(42, yaw));
      const aim: Record<string, Angles> = { chest: [4, turn * 0.7, -2], head: [-6, turn * 0.3, 2], rightClavicle: [0, 6, 0],
        rightUpperArm: [-96, turn * 0.3, 9], rightForeArm: [-4, 0, 0], rightHand: [0, 0, 0] };
      return reaction(seconds,
        [0.12, { ...upright, head: [-4, turn * 0.7, -1], rightClavicle: [0, 0, 0], rightUpperArm: [-12, 0, -7], rightForeArm: [-46, 0, 0], rightHand: [0, 0, 0] }],
        [0.31, aim], [0.75, { ...aim, rightUpperArm: [-93, turn * 0.3, 9] }],
        [0.9, { chest: [2, turn * 0.45, 0], rightUpperArm: [-31, 0, 1], rightForeArm: [-38, 0, 0] }]);
    },
  },
  {
    id: "reach", name: "伸手", aliases: ["伸手", "拦住", "拦下", "阻拦", "拦手", "挡住", "伸出手"], seconds: 1.25,
    build: seconds => {
      const contact: Record<string, Angles> = { spine: [9, 0, 0], chest: [6, 10, -1], head: [-12, -7, 0],
        rightClavicle: [0, 5, 0], rightUpperArm: [-88, 0, 5], rightForeArm: [-10, 0, 0], rightHand: [-54, 0, 4] };
      return reaction(seconds,
        [0.13, { ...upright, head: [3, 0, 0], rightClavicle: [0, 0, 0], rightUpperArm: [-22, 0, -8], rightForeArm: [-56, 0, 0], rightHand: [-8, 0, 0] }],
        [0.34, contact], [0.68, { ...contact, rightForeArm: [-13, 0, 0] }],
        [0.84, { chest: [2, 4, 0], rightUpperArm: [-34, 0, 0], rightForeArm: [-38, 0, 0], rightHand: [-6, 0, 0] }]);
    },
  },
  {
    id: "punch", name: "出拳", aliases: ["出拳", "揍", "打斗", "挥拳", "打架", "过招", "punch", "fight"], seconds: 1.4,
    build: seconds => {
      const guard = { leftUpperArm: [-30, 0, -10] as Angles, leftForeArm: [-120, 0, 0] as Angles, rightUpperArm: [-30, 0, 10] as Angles, rightForeArm: [-120, 0, 0] as Angles, chest: [0, 0, 0] as Angles };
      const right = { ...guard, chest: [0, -20, 0] as Angles, rightUpperArm: [-88, 0, 15] as Angles, rightForeArm: [-5, 0, 0] as Angles };
      const left = { ...guard, chest: [0, 20, 0] as Angles, leftUpperArm: [-88, 0, -15] as Angles, leftForeArm: [-5, 0, 0] as Angles };
      const keyframes: Frame[] = [{ time: 0, rotations: rest(["leftUpperArm", "leftForeArm", "rightUpperArm", "rightForeArm", "chest"]) }, { time: 0.25, rotations: guard }];
      let time = 0.25;
      for (let index = 0; time + 0.45 <= Math.max(1, seconds) - 0.3 && keyframes.length < 28; index++) {
        keyframes.push({ time: round(time + 0.15), rotations: index % 2 ? left : right }, { time: round(time + 0.4), rotations: guard });
        time += 0.4;
      }
      keyframes.push({ time: round(time + 0.3), rotations: rest(["leftUpperArm", "leftForeArm", "rightUpperArm", "rightForeArm", "chest"]) });
      return { keyframes: keyframes as SkeletalMotion["keyframes"] };
    },
  },
  {
    id: "liftHand", name: "抬手", aliases: ["抬手", "抬起手", "抬起右手", "悬手", "手悬在半空"], seconds: 1.05, hold: true,
    build: seconds => ({ keyframes: [
      { time: 0, rotations: rest(Object.keys(raisedHand)) },
      { time: round(seconds * 0.4), rotations: { head: [4, -11, 2], rightUpperArm: [-15, 0, -9], rightForeArm: [-64, 0, 0] } },
      { time: round(seconds * 0.75), rotations: raisedHand },
      { time: round(seconds), rotations: raisedHand },
    ] }),
  },
  {
    id: "withdraw", name: "收手", aliases: ["收手", "缩手", "缩回手", "收回手", "放下手", "垂手", "放下右手"], seconds: 0.8,
    build: seconds => ({ keyframes: [
      { time: 0, rotations: raisedHand },
      { time: round(seconds * 0.32), rotations: { head: [10, -12, 1], rightUpperArm: [-18, 0, -4], rightForeArm: [-89, 0, 0] } },
      { time: round(seconds), rotations: rest(Object.keys(raisedHand)) },
    ] }),
  },
  {
    id: "raise", name: "举手", aliases: ["举手", "举起手", "raise"], seconds: 2, hold: true,
    build: seconds => pose([
      { time: 0, rotations: { rightUpperArm: [0, 0, 0] } },
      { time: 0.35, rotations: { rightUpperArm: [0, 0, -170] } },
    ], Math.max(0.8, seconds), { time: 0, rotations: { rightUpperArm: [0, 0, 0] } }),
  },
  {
    id: "cover", name: "捂脸", aliases: ["捂脸", "哭", "哭泣", "掩面", "抽泣", "cry"], seconds: 2.5, hold: true,
    build: seconds => pose([
      { time: 0, rotations: { ...upright, ...rest(["leftUpperArm", "leftForeArm", "rightUpperArm", "rightForeArm", "head"]) } },
      { time: 0.5, rotations: { ...upright, leftUpperArm: [-80, 0, -75], leftForeArm: [-125, 0, 0], rightUpperArm: [-80, 0, 75], rightForeArm: [-125, 0, 0], head: [12, 0, 0] } },
    ], Math.max(1, seconds), { time: 0, rotations: rest(["leftUpperArm", "leftForeArm", "rightUpperArm", "rightForeArm", "head"]) }),
  },
  {
    id: "shrug", name: "耸肩", aliases: ["耸肩", "摊手", "无奈", "shrug"], seconds: 1.4,
    build: seconds => pose([
      { time: 0, rotations: rest(["leftClavicle", "rightClavicle", "leftUpperArm", "rightUpperArm", "leftForeArm", "rightForeArm"]) },
      { time: 0.4, rotations: { leftClavicle: [0, 0, 15], rightClavicle: [0, 0, -15], leftUpperArm: [-15, 0, 20], rightUpperArm: [-15, 0, -20], leftForeArm: [-80, 0, 0], rightForeArm: [-80, 0, 0] } },
    ], Math.max(0.8, seconds), { time: 0, rotations: rest(["leftClavicle", "rightClavicle", "leftUpperArm", "rightUpperArm", "leftForeArm", "rightForeArm"]) }),
  },
  {
    id: "kneel", name: "跪下", aliases: ["跪下", "跪", "下跪", "跪着", "跪拜", "kneel"], seconds: 4, hold: true,
    build: seconds => pose([
      { time: 0, hipsOffset: [0, 0, 0], rotations: { ...upright, ...rest(["leftThigh", "rightThigh", "leftShin", "rightShin", "leftFoot", "rightFoot"]) } },
      // 收小腿时先抬脚尖，跪下时再向后伸脚背，给脚掌留出落地空间。
      { time: 0.13, hipsOffset: [0, -0.01, 0], rotations: { leftShin: [34, 0, 0], rightShin: [34, 0, 0], leftFoot: [-29, 0, 0], rightFoot: [-29, 0, 0] } },
      { time: 0.3, hipsOffset: [0, -0.05, 0], rotations: { ...upright, leftThigh: [0, 0, 0], rightThigh: [0, 0, 0], leftShin: [75, 0, 0], rightShin: [75, 0, 0], leftFoot: [0, 0, 0], rightFoot: [0, 0, 0] } },
      { time: 0.7, hipsOffset: [0, -0.384, 0], rotations: { ...upright, leftThigh: [0, 0, 0], rightThigh: [0, 0, 0], leftShin: [90, 0, 0], rightShin: [90, 0, 0], leftFoot: [51, 0, 0], rightFoot: [51, 0, 0] } },
    ], Math.max(1, seconds)),
  },
  {
    id: "fall", name: "倒地", aliases: ["倒地", "倒下", "躺下", "躺着", "晕倒", "昏倒", "中枪倒地", "死去", "fall", "lie"], seconds: 4, hold: true,
    build: seconds => pose([
      { time: 0, hipsOffset: [0, 0, 0], rotations: { ...upright, ...rest(["leftThigh", "rightThigh", "leftShin", "rightShin"]) } },
      // 腿先软下去（大腿前抬、屈膝），再往后坐倒、躺平；中间帧都按蒙皮最低点不穿地面调过。
      { time: 0.35, hipsOffset: [0, -0.15, 0], rotations: { hips: [-20, 0, 0], spine: [10, 0, 0], chest: [0, 0, 0], leftThigh: [-80, 0, 0], rightThigh: [-80, 0, 0], leftShin: [70, 0, 0], rightShin: [70, 0, 0] } },
      { time: 0.6, hipsOffset: [0, -0.5, 0], rotations: { hips: [-45, 0, 0], spine: [5, 0, 0], chest: [0, 0, 0], leftThigh: [-40, 0, 0], rightThigh: [-40, 0, 0], leftShin: [30, 0, 0], rightShin: [30, 0, 0] } },
      { time: 0.9, hipsOffset: [0, -0.71, 0], rotations: { hips: [-90, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], leftThigh: [0, 0, 0], rightThigh: [0, 0, 0], leftShin: [0, 0, 0], rightShin: [0, 0, 0] } },
    ], Math.max(1.2, seconds)),
  },
];

export function findMotionPreset(word: string) {
  const text = word.trim().toLowerCase();
  return motionPresets.find(preset => preset.id.toLowerCase() === text) ?? motionPresets.find(preset => preset.aliases.some(alias => alias === text)) ?? motionPresets.find(preset => preset.aliases.some(alias => alias !== "笑" && text.includes(alias)));
}

// 用对白括号中的表演标注控制第一拍。只覆盖有动作的骨骼，其余关节沿用交谈动画。
export function speechStyle(cue: string) {
  const soft = /低声|轻声|小声|耳语|喃喃|嘀咕|歉意/.test(cue);
  const quick = /急声|急促|语速[很飞极]?快|打断|怒喝|喊道/.test(cue);
  const hesitant = /试探|疑惑|担心|迟疑|紧张|苦笑/.test(cue);
  const rate = soft ? 0.8 : quick ? 1.22 : hesitant ? 0.9 : 1;
  const explicit = cue.match(/点头|摇头|耸肩|摊手|无奈|低头|抬头|一愣|错愕|惊讶|诧异/)?.[0];
  const preset = explicit && findMotionPreset(explicit);
  function accent(seconds: number) {
    if (seconds < 0.5) return;
    if (preset) {
      const motion = preset.build(preset.seconds);
      const scale = Math.min(1, seconds / preset.seconds);
      return { keyframes: motion.keyframes.map(frame => ({ ...frame, time: round(frame.time * scale) })) };
    }
    if (soft) return reaction(seconds,
      [0.25, { head: [8, 4, -2], chest: [4, 0, 0], rightUpperArm: [-4, 0, 2], rightForeArm: [-10, 0, 0] }],
      [0.67, { head: [5, 7, -1], chest: [6, 0, 0], rightUpperArm: [-10, 0, 3], rightForeArm: [-27, 0, 0] }]);
    if (quick) return reaction(seconds,
      [0.14, { head: [-5, 0, 1], chest: [6, 0, 0] }],
      [0.34, { head: [4, 0, 0], chest: [8, 0, 0] }],
      [0.64, { head: [0, 1, -1], chest: [3, 0, 0] }]);
    if (hesitant) return reaction(seconds,
      [0.23, { head: [3, -7, 8], chest: [-1, -2, 0] }],
      [0.61, { head: [-1, -2, 6], chest: [2, 0, 0] }]);
  }
  return { rate, accent, soft };
}
