import { basket, boar, branchMat, carrot, climbingTrees, groveFloor, hooves, pathZ, pitX, rabbitHole, rock, scrub, support, wildRabbit } from "./groveAssets";
import { crouchMotion } from "./motionPresets";
import type { ScriptStage, StageActor, StagePoint } from "./scriptStage";

export { groveAssets, groveSet } from "./groveAssets";

const ground = (x: number, y: number, z: number): StagePoint => [x, groveFloor + y, z];
const offset = ([x, y, z]: StagePoint, dx: number, dy: number, dz: number): StagePoint => [x + dx, y + dy, z + dz];
const blend = (a: StagePoint, b: StagePoint, t: number): StagePoint => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const basketAt = ground(-7, 0.01, -6.05);
const burrowAt = ground(-9.52, -0.42, -6.09);

function setGrove(s: ScriptStage) {
  // 人物表首位在中间，同行者沿通道左右错开。对面有洞穴时，背后留出灌木和动物的出场路线。
  for (const [i, p] of s.people.entries()) {
    const lane = Math.ceil(i / 2) * (i % 2 ? -1 : 1);
    s.place(p.id, ground(-7 + lane * 0.94, 0.01, -7.87 + Math.abs(lane) * 0.15), -lane * 21);
  }
  const hasRabbit = /野兔|兔子|兔洞|兔窝/.test(s.script);
  const hasBasket = /竹筐|筐子|竹篮/.test(s.script);
  const hasBoar = /野猪|山猪/.test(s.script);
  if (hasRabbit) s.prop(rabbitHole, rabbitHole.name, burrowAt, 90);
  const cover = s.prop(branchMat, branchMat.name, ground(pitX, -0.062, pathZ));
  const rabbit = hasRabbit ? s.prop(wildRabbit, wildRabbit.name, ground(-9.41, 0.04, -6.09), 90) : "";
  const cage = hasBasket ? s.prop(basket, basket.name, offset(basketAt, 0, 0.304, 0)) : "";
  const twig = hasBasket ? s.prop(support, support.name, offset(basketAt, -0.328, 0, 0.255)) : "";
  if (hasBasket) {
    s.move(cage, [{ t: 0, rotation: [0, 0, -38] }, { t: 1, rotation: [0, 0, -38] }], "斜支");
    if (/萝卜/.test(s.script)) s.prop(carrot, "筐底的萝卜", offset(basketAt, 0, 0.005, 0.16), 77);
  }
  const stone = hasBasket && /石头|石块/.test(s.script) ? s.prop(rock, rock.name, ground(-6.42, 0, -7.24)) : "";
  const hedge = hasBoar ? s.prop(scrub, scrub.name, ground(-4.6, 0, -11.7), -18, 1.35) : "";
  const at = ground(-4.48, 0, -13.34);
  const animal = hasBoar ? [boar, ...hooves].map((asset, i) => s.prop(asset, asset.name + (i ? i : ""), offset(at, 0, i ? 0 : 0.285, 0), -19)) : [];
  return { cover, rabbit, cage, twig, stone, hedge, animal, at, yaw: -19, food: "", lane: 0, perched: false, crouching: false };
}
type Blocking = ReturnType<typeof setGrove>;

// 四足动物在同一位移上分出背部起伏和两组对角步。停止时蹄着地，俯身只影响上半身。
function charge(s: ScriptStage, b: Blocking, end: StagePoint, yaw: number, start = 0, stop = 1) {
  if (!b.animal.length) return;
  const distance = Math.hypot(end[0] - b.at[0], end[2] - b.at[2]);
  const count = Math.min(56, Math.max(4, Math.ceil(distance / 1.25) * 4));
  for (const [i, id] of b.animal.entries()) {
    const frames = Array.from({ length: count + 1 }, (_, n) => {
      const t = n / count, phase = n * Math.PI / 2;
      const turn = b.yaw + (yaw - b.yaw) * Math.min(1, t * 3.5), angle = turn * Math.PI / 180;
      const stride = i ? Math.sin(phase) * (i === 1 ? 0.147 : -0.147) : 0;
      const step = n === 0 || n === count ? 0 : 0.06 * Math.max(0, (i === 1 ? -1 : 1) * Math.cos(phase));
      const lift = i ? step : 0.285 + 0.05 * Math.abs(Math.sin(phase));
      const at = offset(blend(b.at, end, t), stride * Math.sin(angle), lift, stride * Math.cos(angle));
      return { t: start + (stop - start) * t, at, yaw: turn };
    });
    s.move(id, frames, "疾奔");
  }
  b.at = end;
  b.yaw = yaw;
}

function graze(s: ScriptStage, b: Blocking, from: number, to: number) {
  const body = b.animal[0];
  if (!body) return;
  // 林道朝 +Z，东岔朝 +X。XYZ 欧拉角在 Y=90° 时绕 Z 只能滚转，俯身须把局部 X 旋转换到世界轴。
  const east = b.yaw === 90;
  s.move(body, [0, 1, 0.79, 1, 0.81, 1, 0].map((dip, i) => ({
    t: from + (to - from) * i / 6, at: offset(b.at, 0, 0.285 - 0.06 * dip, 0),
    rotation: east ? [90, 90 - 17 * dip, -90] : [17 * dip, b.yaw, 0],
  })), "低头啃食");
  if (b.food) {
    s.move(b.food, [{ t: from, scale: 1 }, { t: to, scale: 0.001 }], "啃食");
    b.food = "";
  }
}

function toss(s: ScriptStage, b: Blocking, who: StageActor, target: StagePoint, from: number, to: number) {
  const angle = who.yaw * Math.PI / 180;
  const origin = offset(who.at, -0.25 * Math.cos(angle), who.scale * 1.27, 0.25 * Math.sin(angle));
  const label = "抛出的萝卜·" + who.name;
  const flight = (to - from) * s.seconds;
  b.food = s.prop(carrot, label, [origin[0], -1, origin[2]], 0, 1.24);
  // 先在手边出现，离手后按等时间间距采样抛物线，落点随追逐方向而变。
  s.move(b.food, [{ t: 0, scale: 0.001 }, { t: from - 0.025, at: origin, scale: 0.001 }, ...Array.from({ length: 9 }, (_, i) => {
    const t = i / 8;
    return { t: from + (to - from) * t, at: offset(blend(origin, target, t), 0, 4.905 * flight ** 2 * t * (1 - t), 0), rotation: [i * 45, 90, 0] as StagePoint, scale: 1 };
  })], "抛物线");
  s.pose(who.id, { keyframes: [
    { time: 0, rotations: { rightUpperArm: [-32, 0, -10], rightForeArm: [-74, 0, 0], chest: [0, 17, 0] } },
    { time: 0.43, rotations: { rightUpperArm: [-129, 0, -24], rightForeArm: [-29, 0, 0], chest: [0, -25, 0] } },
    { time: 0.69, rotations: { rightUpperArm: [38, 0, -37], rightForeArm: [-14, 0, 0], chest: [7, -39, 0] } },
    { time: 1, rotations: { rightUpperArm: [0, 0, 0], rightForeArm: [0, 0, 0], chest: [0, 0, 0] } },
  ] }, Math.max(0, from - 0.17), Math.min(1, from + 0.18), "甩手");
}

function portrait(s: ScriptStage, actor: StageActor, low = false) {
  const angle = actor.yaw * Math.PI / 180;
  const at = offset(actor.at, 0, actor.scale * (low ? 1.02 : 1.425), 0);
  const eye = (distance: number) => offset(at, Math.sin(angle + 0.33) * distance, low ? 0.12 : 0.045, Math.cos(angle + 0.33) * distance);
  s.camera(eye(1.62), at, 46);
}
function run(s: ScriptStage, actor: StageActor, destination: StagePoint, yaw: number, stop = 1) {
  s.move(actor.id, [{ t: 0 }, { t: 0.12 * stop, at: blend(actor.at, destination, 0.094), yaw }, { t: stop, at: destination, yaw }], "奔跑");
  s.pose(actor.id, "跑步", 0, stop);
}

export function directGrove(s: ScriptStage): boolean {
  const { state, people, text, actor } = s;
  if (!state.has("grove")) state.set("grove", setGrove(s));
  const b: Blocking = state.get("grove");
  const lead = people[0];
  const who = actor ?? lead;
  const action = !s.dialogue;
  const crouch = action && /蹲|埋伏|藏在/.test(text);
  if (crouch) b.crouching = true;
  const surprised = action && /野猪|山猪/.test(text) && /冲了?出|钻了?出|蹿了?出|冒了?出/.test(text);
  if (surprised) b.crouching = false;
  const press = action && /按住|摁住|扑上/.test(text);
  const stone = action && /石头|石块/.test(text) && /压|放/.test(text);
  if (b.crouching) for (const p of people) {
    if (press && p === who || stone && p === who) continue;
    if (crouch && b.rabbit) {
      const yaw = Math.atan2(burrowAt[0] - p.at[0], burrowAt[2] - p.at[2]) * 180 / Math.PI;
      s.move(p.id, [{ t: 0 }, { t: 0.32, yaw }], "转向洞口");
    }
    const pose = crouchMotion(1.6);
    if (!crouch) pose.keyframes = [{ ...pose.keyframes.at(-1)!, time: 0 }, { ...pose.keyframes.at(-1)!, time: 1 }];
    s.pose(p.id, pose, 0, 1, "蹲伏");
  }
  if (s.heading || /切回|正常视角/.test(text)) {
    if (s.heading) s.camera(ground(-1.8, 5.6, 1), ground(-7, 0.41, -7), 32);
    else s.camera(ground(-8.47, 0.31, -4.35), ground(-7, 0.74, -7.85), 35);
  } else if (s.dialogue && who) {
    portrait(s, who, b.crouching);
    if (!b.crouching) s.pose(who.id, /扔|跑|往|出发/.test(text) ? "指向" : /[？！!?]/.test(text) ? "点头" : "转头", 0.06, 0.72);
    if (b.animal.length && b.at[2] < -10 && !b.crouching && s.seconds > 3.5) {
      // 回答前切到对方正在防备的危险，言语不断，野兽在远处试探、刨蹄、逼近。
      charge(s, b, ground(-6.18, 0, -9.61), -25, 0.44, 0.85);
      s.cut(0.54, ground(-7.19, 0.52, -7.88), ground(-5.99, 0.61, -10.04), 40);
    } else if (s.seconds > 4 && people.length >= 2) {
      const at = offset(who.at, 0, 0.71, 0);
      s.cut(0.52, offset(at, 1.1, 0.7, 3.58), at, 32);
    }
  } else if (crouch) {
    s.camera(ground(-8.59, 1.03, -4.46), ground(-7.18, 0.65, -7.7), 34);
    s.cut(0.51, ground(-7.94, 0.47, -3.59), ground(-8.17, 0.31, -6.13), 29);
  } else if (b.rabbit && /兔/.test(text) && /钻|蹦|跳|窜/.test(text)) {
    s.move(b.rabbit, [
      { t: 0, at: ground(-9.41, 0.04, -6.09) }, { t: 0.2, at: ground(-8.75, 0.03, -6.08) },
      { t: 0.36, at: ground(-8.52, 0.01, -6.04), yaw: 68 }, { t: 0.47, yaw: 90 },
      { t: 0.61, at: ground(-8.12, 0.23, -6.04), rotation: [-15, 90, 0] }, { t: 0.72, at: ground(-7.78, 0.01, -6.04), yaw: 90 },
      { t: 0.84, at: ground(-7.42, 0.19, -6.06) }, { t: 1, at: offset(basketAt, -0.07, 0, 0), yaw: 90, scale: 0.75 },
    ], "出洞连跳");
    s.camera(ground(-8.09, 0.41, -3.61), ground(-8.08, 0.31, -6.07), 31);
  } else if (b.cage && /扣住|盖住|扣下|罩住/.test(text)) {
    s.move(b.cage, [{ t: 0 }, { t: 0.25, rotation: [0, 0, -38] }, { t: 0.46, at: basketAt, yaw: 0 }, { t: 0.53, at: offset(basketAt, 0, 0.064, 0) }, { t: 0.65, at: basketAt }], "落筐");
    s.move(b.twig, [{ t: 0 }, { t: 0.19, rotation: [0, 0, 58] }, { t: 0.36, at: offset(basketAt, -0.55, 0.015, 0.45), rotation: [0, 0, 89] }], "竹枝滑开");
    if (b.rabbit) s.move(b.rabbit, [{ t: 0 }, { t: 0.46, scale: 0.57 }], "伏地");
    s.camera(ground(-7.62, 0.42, -4.48), offset(basketAt, 0, 0.31, 0), 40);
  } else if (press && who) {
    run(s, who, offset(basketAt, -0.24, 0, -0.39), 26, 0.37);
    s.pose(who.id, crouchMotion(2), 0.37, 1, "扑下按筐");
    s.camera(ground(-8.3, 1.01, -4.25), ground(-7.34, 0.55, -6.67), 38);
  } else if (surprised && b.hedge) {
    s.move(b.hedge, [0, 11, -12, 13, -19, 12, 0].map((angle, i) => ({ t: i * 0.072, rotation: [0, -18, angle] })), "窸窣晃动");
    charge(s, b, ground(-5.52, 0, -10.85), -22, 0.29, 0.95);
    people.forEach(p => s.pose(p.id, "一愣", 0.62, 1));
    s.camera(ground(-6.21, 0.78, -9.76), ground(-4.6, 0.63, -11.7), 34);
    s.cut(0.29, ground(-6.86, 0.46, -8.34), ground(-5.51, 0.68, -10.71), 33);
  } else if (stone && who && b.stone) {
    run(s, who, offset(basketAt, 0.42, 0, -0.23), -52, 0.39);
    s.pose(who.id, "cc0PickUp", 0.39, 1);
    s.move(b.stone, [{ t: 0.19 }, { t: 0.39, at: offset(basketAt, 0.31, 0.57, -0.24) }, { t: 0.62, at: offset(basketAt, 0.08, 0.72, -0.1) }, { t: 0.78, at: offset(basketAt, 0, 0.43, 0) }], "压筐");
    s.camera(ground(-5.4, 0.85, -5.3), ground(-6.65, 0.6, -6.57), 32);
  } else if (/滑下|下树|从树上.*下来/.test(text)) {
    const clap = /拍手|拍掌|鼓掌/.test(text) ? who : undefined;
    // 合掌需要起势和收势，短镜也要留足一轮。
    const arrive = clap ? Math.max(0.54, Math.min(0.75, 1 - 1.17 / s.seconds)) : 0.79;
    people.forEach((p, i) => {
      const at = p.at;
      const target = ground(pitX + (i === 0 ? 0 : i % 2 ? -1.38 : 1.38), 0.01, pathZ - 1.72);
      s.move(p.id, [{ t: 0, yaw: 172 }, { t: arrive * 0.4, at: [at[0], groveFloor + 0.09, at[2]] }, { t: arrive * 0.55, yaw: 0 }, { t: arrive, at: target, yaw: 0 }], "下树围拢");
      s.pose(p.id, "cc0ClimbUp", 0, arrive * 0.4);
      s.pose(p.id, "跑步", arrive * 0.55, arrive);
      s.pose(p.id, p === clap ? "拍手" : "低头", arrive, 1);
    });
    b.perched = false;
    s.camera(ground(11.3, 3.7, 9.73), ground(pitX, 1.91, 4.6), 23, ground(10.8, 2.75, 9.28), ground(pitX, 0.51, 4.7), "linear");
    if (clap) {
      const hands = offset(clap.at, 0, 1.23 * clap.scale, 0.1);
      s.cut(arrive, offset(hands, -0.42, 0.1, 1.84), hands, 41);
    } else s.cut(arrive, ground(10, 0.09, 6.63), ground(pitX, 0.8, 4.3), 27);
  } else if (/掉进|跌入|坠入|落入|摔进|掉入|枯枝.*断/.test(text) && /坑/.test(text)) {
    const floor = ground(pitX, -1.76, pathZ);
    s.move(b.cover, [{ t: 0 }, { t: 0.13, rotation: [0, 0, -7] }, { t: 0.26, at: offset(floor, 0.32, 0.79, 0), rotation: [0, 0, -38] }, { t: 0.49, at: offset(floor, 0, -0.086, 0), yaw: 0 }], "枯枝坠下");
    for (const [i, id] of b.animal.entries()) {
      const at = offset(floor, 0, i ? 0 : 0.29, 0);
      s.move(id, [{ t: 0 }, { t: 0.13, at: offset(at, -0.37, 1.8, 0), yaw: 90 }, { t: 0.36, at: offset(at, -0.1, 0.98, 0), rotation: [0, 90, -36] },
        { t: 0.54, at, yaw: 85 }, { t: 0.63, at: offset(at, 0, 0.13, 0), yaw: 79 }, { t: 0.76, at, yaw: 66 }, { t: 1, yaw: 33 }], "落坑");
    }
    b.at = floor;
    if (b.food) s.move(b.food, [{ t: 0 }, { t: 0.49, at: offset(floor, 0.89, 0, 0.72), yaw: 55 }], "落地");
    s.camera(ground(10.6, 1.45, 9.85), ground(10.23, 0.56, 6), 32);
    s.cut(0.32, ground(10.92, 3.06, 6.43), ground(10.38, -0.49, 6), 36);
  } else if (/爬上|爬树|上树|蹿上/.test(text) && /树/.test(text)) {
    const start = lead?.at ?? ground(3.9, 0, pathZ);
    people.forEach((p, i) => {
      const [x, , z] = climbingTrees[[1, 0, 2][i % 3]!]!;
      const delay = (i % 3) * 0.056;
      const foot = ground(x, 0.01, z + 0.56), top = ground(x, 2.15, z + 0.71);
      s.move(p.id, [{ t: 0 }, { t: 0.25 + delay, at: ground(6.51 + (i % 3 - 1) * 0.37, 0.01, 3.73 + i % 3 * 0.31), yaw: 115 }, { t: 0.52 + delay, at: foot, yaw: 169 },
        { t: 0.84 + delay, at: top, yaw: 180 }, { t: 1, yaw: i === 0 ? 0 : i % 2 ? 40 : -52 }], "攀上横枝");
      s.pose(p.id, "跑步", 0, 0.52 + delay);
      s.pose(p.id, "cc0ClimbUp", 0.52 + delay, 0.84 + delay);
    });
    b.perched = true;
    // 林道一侧的近林从 z≈10 开始，横移留在空带内，再随攀爬抬镜。
    s.camera(offset(start, -0.49, 2.39, 3.74), offset(start, -0.42, 0.63, 0.57), 25, ground(8.2, 2.42, 9.17), ground(8.84, 0.7, 4.25), "linear");
    s.cut(0.5, ground(11.43, 1.21, 9.77), ground(10.83, 0.76, 4.67), 22, ground(11.38, 2.16, 9.67), ground(10.93, 2.71, 4.63), "linear");
  } else if (b.perched && who && /抛|掷|扔/.test(text)) {
    toss(s, b, who, ground(pitX, 0.24, pathZ), 0.25, 0.87);
    charge(s, b, ground(pitX - 0.68, 0.17, pathZ), 90, 0.48, 1);
    s.camera(offset(who.at, 1.27, 0.61, 2.17), offset(who.at, 0, 0.85, 0), 42);
    s.cut(0.27, ground(9.7, 1.27, 11.79), ground(9.7, 1.69, 5.42), 31);
  } else if (b.perched && /坑边|冲到|一指/.test(text)) {
    charge(s, b, ground(7.4, 0, pathZ), 90, 0, 0.69);
    s.camera(ground(4.6, 0.41, 8.7), ground(2.71, 0.61, 6), 33, ground(8.3, 0.37, 8.77), ground(7.55, 0.6, 6), "linear");
    if (who) {
      // 从伸臂侧拍，手指和脸在画面上分开。先切到人，再抬手。
      const aim = offset(who.at, -0.09, 1.3 * who.scale, 0.2);
      s.pose(who.id, "指向", 0.5, 1);
      s.cut(0.46, offset(aim, -1.51, 0.07, 1.04), aim, 41);
    }
  } else if (/岔路|路口/.test(text)) {
    people.forEach((p, i) => run(s, p, ground(-7 + (i === 0 ? 0 : i % 2 ? -0.74 : 0.74), 0.01, pathZ + (i - 1) * 0.37), 23, 0.61));
    charge(s, b, ground(-7, 0, 2.53), 0, 0.33, 1);
    s.camera(ground(-5.7, 5.96, 9.49), ground(-6.02, 0.27, 4.91), 31);
    if (who) {
      s.pose(who.id, "指向", 0.61, 1);
      s.cut(0.62, ground(-7.45, 0.77, 7.65), ground(-6.8, 0.94, 5.72), 40);
    }
  } else if (/拐|转向|东边狂奔/.test(text)) {
    b.lane = 1;
    people.forEach((p, i) => run(s, p, ground(3.9 - i * 0.61, 0.01, pathZ + (i - 1) * 0.69), 90));
    charge(s, b, ground(-6.93, 0, 5.91), 58, 0, 0.33);
    charge(s, b, ground(0.62, 0, pathZ), 90, 0.33, 1);
    s.camera(ground(-3.99, 3.2, 9.96), ground(-5.14, 0.68, 5.72), 26);
    s.cut(0.42, ground(-2.58, 0.59, 10.11), ground(-3.82, 0.67, 6), 26, ground(3.66, 0.37, 9.86), ground(2.3, 0.61, 6), "linear");
  } else if (/狂奔|撒丫子|追逐|紧追|追赶/.test(text) && !b.lane) {
    people.forEach((p, i) => run(s, p, ground(-7 + (i === 0 ? 0 : i % 2 ? -0.81 : 0.81), 0.01, 2.61 + i * 0.36), 0, p === who && /萝卜/.test(text) ? 0.66 : 0.82));
    charge(s, b, ground(-7.02, 0, 0.37), 0);
    if (who && /萝卜/.test(text)) toss(s, b, who, ground(-7.02, 0.016, 1.58), 0.83, 0.995);
    s.camera(ground(-6.21, 0.61, -3), ground(-7, 0.76, -7.21), 33, ground(-7.09, 0.39, 1.97), ground(-7, 0.72, -2.34), "linear");
    s.cut(0.4, ground(-3.31, 1.11, -3.51), ground(-7, 0.68, -4.02), 24, ground(-3.45, 0.75, 1.48), ground(-7.05, 0.68, 0.59), "linear");
    s.cut(0.77, ground(-4.4, 0.48, 1.71), ground(-7, 0.86, 1.81), 30);
  } else if (who && /萝卜/.test(text) && /扔|甩|抛|掷/.test(text)) {
    const landing = ground(2.37, 0.02, pathZ);
    toss(s, b, who, landing, 0.28, 0.58);
    charge(s, b, ground(1.24, 0, pathZ), 90, 0, 0.46);
    graze(s, b, 0.52, 1);
    const arc = offset(blend(who.at, landing, 0.5), 0, 0.92, 0);
    s.camera(offset(arc, 0.65, 0.27, 3.56), arc, 28);
    s.cut(0.59, offset(landing, 0.7, 0.36, 1.73), offset(landing, -0.25, 0.3, 0), 36);
  } else if (/刹住|刹步|嗅|啃食|啃完/.test(text)) {
    graze(s, b, 0.06, 0.8);
    s.camera(offset(b.at, 1.45, 0.36, 2.03), offset(b.at, 0, 0.45, 0.78), 36);
  } else if (who) {
    portrait(s, who, b.crouching);
    if (!b.crouching) s.pose(who.id, /吓|慌|惊|一抖/.test(text) ? "一愣" : "转头");
  } else return false;
  return true;
}
