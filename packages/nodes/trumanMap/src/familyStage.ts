import { chopsticks, fan, kerchief, supper } from "./familyAssets";
import type { ScriptStage, StageActor, StagePoint } from "./scriptStage";
import type { SkeletalMotion } from "./skeletalMotion";

export { familyAssets, familySet } from "./familyAssets";

type Joints = NonNullable<SkeletalMotion["keyframes"][number]["rotations"]>;
type Beat = [time: number, joints: Joints, seated?: number];
const rest: Joints = { leftUpperArm: [0, 0, 0], rightUpperArm: [0, 0, 0], leftForeArm: [0, 0, 0], rightForeArm: [0, 0, 0] };
const clasp: Joints = { head: [19, 0, 0], chest: [6, 0, 0], rightUpperArm: [-16, 25, 9], leftUpperArm: [-19, -25, -9], rightForeArm: [-54, 41, 10], leftForeArm: [-51, -41, -10] };
const dryEyes: Joints = { head: [8, -8, -4], chest: [7, 0, 0], rightUpperArm: [-54, 28, 28], rightForeArm: [-133, 0, 0] };
const cradle: Joints = { head: [15, -8, 5], chest: [8, 0, 0], rightUpperArm: [-36, 0, 1], leftUpperArm: [-47, 0, -1], rightForeArm: [-83, 55, 0], leftForeArm: [-72, -54, 0] };
const lap: Joints = { rightUpperArm: [-13, 0, 0], leftUpperArm: [-15, 0, 0], rightForeArm: [-53, 9, 1], leftForeArm: [-58, -10, -1] };
const talk: Joints = { chest: [4, 0, 0], head: [7, 9, 2], leftUpperArm: [-38, -14, 0], leftForeArm: [-77, 0, 0], leftHand: [-9, 69, 0] };

// 坐姿和手势共用同一条骨骼片段。按髋高和腿长放低骨盆，矮个孩子另外抬高脚底基点。
function gesture(beats: Beat[], seat = 0): SkeletalMotion {
  return { keyframes: beats.map(([time, joints, amount = seat]) => ({
    time, hipsOffset: [0, -0.365 * amount, 0],
    rotations: {
      leftThigh: [-88 * amount, 0, 0], leftShin: [88 * amount, 0, 0],
      rightThigh: [-88 * amount, 0, 0], rightShin: [88 * amount, 0, 0],
      head: [0, 0, 0], chest: [0, 0, 0], ...rest, ...joints,
    },
  })) };
}

function listen(direction: number, speaking: boolean): Beat[] {
  const beats: Beat[] = [[0, { ...lap, head: [4, direction, 0] }]];
  for (let i = 1; i < 8; i++) {
    const accent = speaking && i % 3 === 1;
    beats.push([i / 8, { ...lap, ...(accent ? talk : {}), chest: [accent ? 6 : 2, direction / 4, 0],
      head: [i % 2 ? 7 : 0, direction + Math.sin(i * 2) * 6, i % 3 - 1] }]);
  }
  beats.push([1, { ...lap, head: [3, direction, 0] }]);
  return beats;
}

type Shot = [StagePoint, StagePoint, number];
const familyWide: Shot = [[0.91, 1.44, 3.77], [0.8, 1.06, -0.43], 37];
const girlClose: Shot = [[1.33, 1.11, 0.65], [0.8, 0.96, -0.83], 51];
const fatherClose: Shot = [[1.17, 1.17, 0.64], [-0.2, 1.18, -0.27], 48];
const motherClose: Shot = [[-3.02, 1.29, 0.15], [-1.5, 1.13, -0.64], 49];
const corner: Shot = [[-2.18, 1.48, 1.89], [-2.83, 0.94, -1.94], 43];
const hug: Shot = [[-2.95, 1.21, -0.04], [-2.61, 0.975, -1.8], 44];
const closeChild: Shot = [[-1.95, 1.12, -0.77], [-2.82, 0.94, -1.94], 54];

function carryChild({ camera, cut, move, pose, prop }: ScriptStage, child: StageActor, father: StageActor, childSeat: StagePoint, fatherSeat: StagePoint) {
  camera([-2.41, 1.51, 1.21], [-2.11, 0.97, -1.79], 34);
  cut(0.31, [-2.48, 1.47, 1.37], [-2.36, 1.14, -1.53], 35, [0.77, 1.3, 1.52], [0.53, 0.99, -1.29], "linear");
  cut(0.72, [0.19, 1.25, 1.34], [0.28, 1.08, -0.57], 35);
  // 两条轨在抱起、行进和放下处共用时间，抱着走时保持身前半臂的距离。
  move(father.id, [{ t: 0 }, { t: 0.18, at: [-2.38, 0.005, -1.72], yaw: -119 }, { t: 0.28, yaw: -119 },
    { t: 0.39, at: [-2.26, 0.005, -1.78], yaw: 15 }, { t: 0.49, at: [-1.52, 0.005, -1.58], yaw: 79 },
    { t: 0.65, at: [0.43, 0.005, -1.38], yaw: 51 }, { t: 0.73, yaw: 25 }, { t: 0.82, at: [-0.23, 0.005, -0.94], yaw: -26 },
    { t: 0.91, at: fatherSeat, yaw: 65 }], "抱起行至桌边");
  move(child.id, [{ t: 0 }, { t: 0.24, at: [-2.79, 0.005, -1.91], yaw: 62 }, { t: 0.32, at: [-2.72, 0.36, -1.83], yaw: 63 },
    { t: 0.39, at: [-2.15, 0.49, -1.43], yaw: 166 }, { t: 0.49, at: [-1.13, 0.47, -1.51], yaw: 4 },
    { t: 0.65, at: [0.76, 0.44, -1.07], yaw: -8 }, { t: 0.73, at: childSeat, yaw: -19 }], "被抱上凳子");
  pose(father.id, "走路", 0, 0.18);
  pose(father.id, gesture([[0, {}], [0.19, { ...cradle, chest: [17, 0, 0] }, 1], [0.48, cradle], [1, cradle]]), 0.18, 0.49, "抱起");
  const arms: Joints = { ...cradle, head: [11, 0, 0] };
  pose(father.id, gesture([[0, arms], [0.2, { ...arms, leftThigh: [-27, 0, 0], leftShin: [18, 0, 0], rightThigh: [20, 0, 0] }],
    [0.44, { ...arms, rightThigh: [-27, 0, 0], rightShin: [18, 0, 0], leftThigh: [20, 0, 0] }], [0.66, arms], [0.95, { ...arms, chest: [20, 0, 0] }, 0.46], [1, rest]]), 0.49, 0.75, "放下");
  pose(father.id, "走路", 0.75, 0.9);
  pose(father.id, gesture([[0, {}], [0.54, talk, 1], [1, { ...talk, leftForeArm: [-54, 0, 0] }, 1]]), 0.9, 1, "坐下扇风");
  pose(child.id, gesture([[0, clasp], [0.24, clasp], [0.33, { ...cradle, head: [-13, 4, 5] }, 0.55],
    [0.64, { ...lap, head: [-9, -19, 2] }, 0.7], [0.73, lap, 1], [1, { ...lap, head: [-13, -24, 0] }, 1]]), 0, 1, "靠肩落座");
  const palm = prop(fan, "蒲扇", [0.15, 0.77, -0.36]);
  move(palm, [{ t: 0, scale: 0.001 }, { t: 0.89, scale: 0.001 }, { t: 0.93, at: [0.18, 0.98, -0.31], rotation: [7, 33, -36], scale: 1 },
    { t: 0.96, rotation: [17, 12, 5] }, { t: 0.99, rotation: [8, 24, -30] }, { t: 1, scale: 0.001 }], "摇蒲扇");
}

function serve({ camera, cut, prop, pose, move }: ScriptStage, mother: StageActor, seat: StagePoint) {
  const tray = prop(supper, "晚饭", [2.94, 1.05, -3.59]);
  camera([1.16, 1.61, 1.62], [2.74, 1.2, -2.11], 39);
  cut(0.41, [0.81, 1.41, 0.34], [1.02, 0.89, -0.39], 32);
  cut(0.69, [0.91, 1.26, 1.23], [1.26, 1.11, -0.65], 38);
  move(mother.id, [{ t: 0, at: [2.94, 0.005, -3.56], scale: 1, yaw: 0 }, { t: 0.22, at: [2.82, 0.005, -1.74], yaw: -18 },
    { t: 0.44, at: [1.47, 0.005, -0.91], yaw: -47 }, { t: 0.64, yaw: -49 }, { t: 0.75, at: [1.34, 0.005, -0.81], yaw: -77 },
    { t: 0.92, at: seat, yaw: -65 }], "从灶间端饭入座");
  move(tray, [{ t: 0, scale: 0.001 }, { t: 0.04, scale: 1, at: [2.94, 1.04, -2.95] }, { t: 0.22, at: [2.67, 1.06, -1.28], yaw: -18 },
    { t: 0.44, at: [1.18, 1.07, -0.57], yaw: -38 }, { t: 0.58, at: [0.87, 0.87, -0.29], yaw: -8 },
    { t: 0.64, at: [0.8, 0.765, -0.34], yaw: 0 }], "端饭落桌");
  const carry: Joints = { rightUpperArm: [-28, 12, 0], leftUpperArm: [-28, -12, 0], rightForeArm: [-61, 0, 0], leftForeArm: [-61, 0, 0] };
  const beats: Beat[] = [[0, carry]];
  for (let i = 1; i <= 6; i++) beats.push([0.065 * i, { ...carry, leftThigh: [i % 2 ? -25 : 18, 0, 0], rightThigh: [i % 2 ? 18 : -25, 0, 0], leftShin: [13, 0, 0], rightShin: [13, 0, 0] }]);
  pose(mother.id, gesture([...beats, [0.46, carry], [0.61, { ...carry, chest: [26, 0, 0], rightForeArm: [-27, 0, 0], leftForeArm: [-27, 0, 0] }],
    [0.73, { chest: [13, 0, 0], head: [13, 0, 0], leftUpperArm: [-49, -18, 0], leftForeArm: [-24, 0, 0] }, 0.48],
    [0.82, rest], [0.96, lap, 1], [1, lap, 1]]), 0, 1, "放下碗筷理衣领");
}

function atTable({ camera, text, pose, prop, move }: ScriptStage, child: StageActor, father: StageActor, posed: Set<string>) {
  function sit(person: StageActor, label: string, beats: Beat[]) {
    pose(person.id, gesture(beats, 1), 0, 1, label);
    posed.add(person.id);
  }
  if (/筷子|吃饭|吃着|夹菜/.test(text)) {
    const pair = prop(chopsticks, "竹筷", [0.62, 0.79, -0.47]);
    move(pair, [{ t: 0, scale: 0.001 }, { t: 0.14, at: [0.71, 0.875, -0.38], rotation: [-37, -12, 34], scale: 1 },
      { t: 0.39, at: [0.75, 1.106, -0.702], rotation: [29, -23, 68] }, { t: 0.49, at: [0.75, 1.09, -0.68] },
      { t: 0.66, at: [0.69, 0.87, -0.39], rotation: [-34, -12, 34] }, { t: 0.81, scale: 0.001 }], "夹菜");
    sit(child, "小口吃饭", [[0, lap], [0.14, { ...lap, chest: [21, 0, 0], rightUpperArm: [-32, 16, 0], rightForeArm: [-67, 0, 0] }],
      [0.37, { ...dryEyes, head: [18, -5, 0], rightForeArm: [-116, 4, 0] }], [0.5, { ...dryEyes, head: [8, -5, 0] }], [0.74, lap], [1, lap]]);
    camera(...girlClose);
  } else if (/点头|点了点头|摇头|摇摇头/.test(text)) {
    const nod = /点/.test(text);
    const beats: Beat[] = [[0, { ...lap, head: [-6, -19, 0] }]];
    for (const [i, d] of [1, -1, 1, -0.55, 0].entries()) beats.push([(i + 1) / 5, { ...lap, head: nod ? [d * 17, -19, 0] : [-6, -19 + d * 21, 0] }]);
    sit(child, nod ? "点头" : "摇头", beats);
    camera(...girlClose);
  } else if (/嘴角|发顶|头顶|摸头|拍头|擦嘴/.test(text)) {
    const top = /发顶|头顶|拍头|摸头/.test(text);
    // 在凳面上转身前倾，用靠孩子一侧的左手。留出手臂从画左伸向面部的空间。
    const [x, y, z] = father.at;
    const lean: StagePoint = [x + (top ? 0.24 : 0.19), y, z - (top ? 0.11 : 0.065)];
    move(father.id, [{ t: 0 }, { t: 0.13 }, { t: 0.43, at: lean, yaw: 100 }, { t: 0.73 },
      { t: 1, at: [x, y, z], yaw: father.yaw }], "侧身靠近");
    const reach: Joints = { ...lap, spine: [30, 0, 0], chest: [12, 0, 0], head: [-35, 14, -5],
      leftUpperArm: [top ? -137 : -126, 0, 0], leftForeArm: [-11, 0, 0], leftHand: [top ? 7 : 0, 0, 0] };
    const lift: Joints = { ...reach, leftForeArm: [top ? -22 : -12, top ? 0 : 8, 0] };
    const settle: Joints = { ...lap, spine: [0, 0, 0], leftHand: [0, 0, 0] };
    sit(father, top ? "拍发顶" : "擦嘴角", [[0, settle], [0.12, { ...settle, head: [10, 19, -6] }], [0.39, lift],
      [0.49, reach], [0.59, lift], [0.69, reach], [0.79, lift], [1, settle]]);
    const gaze: Joints = { ...lap, head: [-10, -26, 0] };
    sit(child, "抬脸", [[0, lap], [0.33, gaze], [0.5, { ...gaze, head: [top ? 3 : -9, -25, 1] }],
      [0.61, gaze], [0.71, { ...gaze, head: [top ? 5 : -8, -24, -2] }], [1, lap]]);
    camera([0.41, 1.14, 1.18], [0.33, 1.06, -0.58], 42);
  } else if (/晃.*腿|踢.*腿|摆.*腿/.test(text)) {
    const beats: Beat[] = [[0, lap]];
    for (let i = 1; i < 8; i++) beats.push([i / 8, { ...lap, head: [-12, -24, i % 2 ? 4 : -4],
      leftShin: [i % 2 ? 104 : 24, 0, 0], rightShin: [i % 2 ? 24 : 104, 0, 0],
      leftFoot: [i % 2 ? -9 : 24, 0, 0], rightFoot: [i % 2 ? 24 : -9, 0, 0] }]);
    sit(child, "晃腿", [...beats, [1, lap]]);
    // 机位进到桌腿之间，从斜前方看两只脚交替荡起。
    camera([1.24, 0.21, 0.09], [0.69, 0.32, -0.5], 25);
  } else if (/渐暗|淡出|黑场/.test(text)) {
    camera([0.72, 1.58, 4.32], [0.8, 1.14, -0.34], 34);
  } else camera(...familyWide);
}

export function directFamily(stage: ScriptStage): boolean {
  const { people, state, text, actor, dialogue, voice, seconds, move, pose, prop, place } = stage;
  const child = people.find(p => p.look === "girl") ?? people.find(p => p.child);
  const adults = people.filter(p => !p.child && p !== child);
  const mother = adults.find(p => p.look === "mother") ?? adults.find(p => /娘子|娘亲|妈妈|母亲/.test(p.name)) ?? adults[0];
  const father = adults.find(p => p !== mother && p.look === "scholar") ?? adults.find(p => p !== mother);
  if (!child || !mother || !father) return false;
  const seatedY = Math.max(0, 0.465 - child.scale * 0.465);
  const childSeat: StagePoint = [0.8, seatedY, -0.83];
  const motherSeat: StagePoint = [1.8, 0.005, -0.27];
  const fatherSeat: StagePoint = [-0.2, 0.005, -0.27];
  const warning = /面壁|罚站|墙角/.test(stage.script);
  if (!state.has("familyTable")) {
    state.set("familyTable", !warning);
    state.set("motherSeat", !warning);
    place(child.id, warning ? [-2.82, 0.005, -1.94] : childSeat, warning ? -151 : -19);
    place(mother.id, warning ? [-1.5, 0.005, -0.64] : motherSeat, warning ? -116 : -65);
    place(father.id, warning ? [-0.5, 0.005, -1.37] : fatherSeat, warning ? -86 : 65);
  }
  const table = state.get("familyTable");
  const seated = state.get("motherSeat");
  const posed = new Set<string>();
  function perform(person: StageActor, label: string, beats: Beat[], seat = 0, from = 0, to = 1) {
    posed.add(person.id);
    pose(person.id, gesture(beats, seat), from, to, label);
  }
  function hold(person: StageActor, label: string, joints: Joints, seat = 0) {
    perform(person, label, [[0, joints], [1, joints]], seat);
  }
  const camera = stage.camera, cut = stage.cut;
  if (stage.heading || /画面一转|切入|转场/.test(text)) {
    if (table) camera(...familyWide);
    else if (stage.heading) camera([-0.7, 1.72, 4.18], [-1.07, 1.14, -1.15], 31);
    else camera([-2.82, 1.12, 0.29], [-2.82, 0.85, -1.94], 37);
  } else if (voice && table) {
    camera([0.98, 1.42, 0.19], [0.77, 0.84, -0.32], 44);
    cut(0.27, ...girlClose);
    if (seconds > 5) cut(0.68, ...familyWide);
  } else if (dialogue) {
    if (table) {
      if (actor === father) {
        camera(...fatherClose);
        if (seconds >= 5) cut(0.46, ...girlClose);
        if (seconds >= 9) cut(0.68, [0.42, 1.19, 1.59], [0.24, 1.08, -0.61], 39);
      } else if (actor === mother) {
        camera([0.62, 1.19, 0.63], [1.8, 1.16, -0.27], 45);
        if (seconds >= 5) cut(0.54, ...girlClose);
      } else {
        camera(...girlClose);
        if (seconds >= 5) cut(0.7, ...fatherClose);
      }
    } else if (actor === mother) {
      camera(...motherClose);
      if (seconds >= 5) cut(0.36, ...corner);
      if (seconds >= 9) cut(0.58, [-2.99, 1.16, -1.38], [-1.52, 1.22, -0.66], 52);
      perform(mother, "含泪叮嘱", listen(-12, true), 1);
    } else {
      camera(...closeChild);
      perform(child, "小声回答", [[0, clasp], [0.38, { ...clasp, head: [9, 0, 3] }], [0.6, { ...clasp, head: [24, 3, 0] }], [1, clasp]]);
    }
  } else if (/面壁|罚站|墙角/.test(text)) {
    camera(...corner);
    perform(child, "垂头", [[0, {}], [0.45, { head: [24, 0, 0], chest: [7, 0, 0] }], [1, clasp]]);
  } else if (/抹眼泪|抹泪|拿帕/.test(text)) {
    camera([-3.61, 1.21, -0.77], [-1.54, 1.1, -0.65], 39);
    perform(mother, "抹泪", [[0, lap], [0.26, dryEyes], [0.44, { ...dryEyes, head: [15, -6, -3] }], [0.65, dryEyes], [1, lap]], 1);
    const cloth = prop(kerchief, "素帕", [-1.89, 0.63, -0.57]);
    move(cloth, [{ t: 0, scale: 0.001 }, { t: 0.07, scale: 0.62 }, { t: 0.26, at: [-1.76, 1.09, -0.65], yaw: -115 },
      { t: 0.44, at: [-1.73, 1.07, -0.61] }, { t: 0.65, at: [-1.76, 1.09, -0.65] }, { t: 0.94, at: [-1.84, 0.64, -0.6] }, { t: 1, scale: 0.001 }], "拭泪");
  } else if (/绞|认错/.test(text) && !table) {
    move(child.id, [{ t: 0 }, { t: 0.18, yaw: -151 }, { t: 0.72, yaw: -302 }], "转身");
    perform(child, "绞手", [[0, clasp], [0.47, { ...clasp, rightForeArm: [-66, 40, 7] }], [0.77, clasp], [1, { ...clasp, head: [22, -8, 0] }]]);
    camera([-3.43, 1.17, -0.63], [-2.78, 0.82, -1.89], 38);
    cut(0.63, [-2.05, 0.72, -1.18], [-2.73, 0.56, -1.8], 59);
  } else if (/松开|松手|转身.*(?:厨房|灶房)/.test(text)) {
    camera(...hug);
    perform(mother, "放开起身", [[0, cradle, 1], [0.48, { ...rest, chest: [15, 0, 0] }, 0.75], [1, {}, 0]], 0, 0, 0.31);
    pose(mother.id, "走路", 0.31, 1);
    move(mother.id, [{ t: 0 }, { t: 0.13, at: [-2.47, 0.005, -1.76] }, { t: 0.29, at: [-2.16, 0.005, -1.61], yaw: -265 },
      { t: 0.53, at: [-0.88, 0.005, -1.87], yaw: -270 }, { t: 0.86, at: [2.67, 0.005, -1.79], yaw: -230 },
      { t: 0.97, at: [2.94, 0.005, -3.4], yaw: -180 }, { t: 1, scale: 0.001 }], "转身去灶间");
    cut(0.3, [0.29, 1.44, 3.92], [0.4, 1.16, -1.95], 30);
    state.set("embrace", false);
    state.set("kitchen", true);
  } else if (/起身.*走|搂进|拥抱|搂住/.test(text)) {
    camera([-2.14, 1.47, 1.85], [-2.2, 1, -1.31], 35);
    perform(mother, "离凳", [[0, lap, 1], [0.5, { chest: [20, 0, 0] }, 0.63], [1, {}, 0]], 0, 0, 0.17);
    pose(mother.id, "走路", 0.17, 0.43);
    move(mother.id, [{ t: 0 }, { t: 0.16, at: [-1.73, 0.005, -0.83], yaw: -133 }, { t: 0.43, at: [-2.32, 0.005, -1.58], yaw: -121 },
      { t: 0.68, at: [-2.34, 0.005, -1.61] }, { t: 0.89, at: [-2.54, 0.005, -1.85], yaw: -110 }], "走近俯身");
    perform(mother, "拂衣拥抱", [[0, { head: [19, 0, 0] }, 0], [0.19, { ...cradle, rightForeArm: [-45, 12, 0] }, 1],
      [0.29, { ...cradle, rightForeArm: [-22, 0, 0] }, 1], [0.4, { ...cradle, rightForeArm: [-44, 12, 0] }, 1], [0.72, cradle, 1], [1, cradle, 1]], 0, 0.43, 1);
    perform(child, "靠近", [[0, clasp], [0.54, { ...clasp, head: [-16, 0, 0] }], [1, { chest: [17, 0, 0], head: [-8, 39, 6] }]]);
    cut(0.43, [-3.37, 1.27, -0.43], [-2.59, 1, -1.74], 38);
    state.set("embrace", true);
  } else if (state.get("embrace")) {
    camera(...hug);
    perform(mother, "怀抱", [[0, cradle], [0.62, { ...cradle, head: [24, 13, -9] }], [1, cradle]], 1);
    perform(child, "依偎", [[0, { chest: [17, 0, 0], head: [-8, 39, 6] }], [1, { chest: [21, 0, 0], head: [-12, 33, 11] }]]);
  } else if (/抱到|抱起.*桌|扇风/.test(text)) {
    carryChild(stage, child, father, childSeat, fatherSeat);
    posed.add(child.id);
    posed.add(father.id);
    state.set("familyTable", true);
  } else if (/端着|端来|端出|上菜|放到.*面前/.test(text)) {
    serve(stage, mother, motherSeat);
    posed.add(mother.id);
    state.set("kitchen", false);
    state.set("motherSeat", true);
  } else if (table) {
    atTable(stage, child, father, posed);
  } else return false;

  if (!posed.has(child.id)) {
    if (table) perform(child, "桌边", listen(-18, dialogue && actor === child && !voice), 1);
    else hold(child, "低头", clasp);
  }
  if (!posed.has(mother.id) && !state.get("kitchen")) {
    if (seated) perform(mother, "侧身听", listen(-14, dialogue && actor === mother), 1);
    else hold(mother, "看向孩子", { ...lap, head: [5, -12, 0] }, 1);
  }
  if (!posed.has(father.id)) {
    if (table) perform(father, "桌边交谈", listen(13, dialogue && actor === father), 1);
    else hold(father, "侧目", { head: [12, -9, 0] });
  }
  return true;
}
