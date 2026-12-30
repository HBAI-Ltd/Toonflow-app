import { part } from "./assetModelParts";
import { animalContour } from "./natureDetails";
import type { ModelPart, Triple } from "./assetModelParts";
import { cap, organicSweep, taperedBranch, combineMeshes, leaf, lobe, needle } from "./natureParts";

export const creatureBodies = ["短躯地兽", "长脊地兽", "三节地兽", "双节甲兽", "长颈地兽", "背翼奇兽", "角壳奇兽", "蛇颈奇兽", "脊帆奇兽"];
export const creatureLimbs = ["双足", "四足", "六足", "八足", "四足双关节", "六足双关节", "双足前翼"];
export const creatureHeads = ["圆耳短吻", "双角长吻", "獠牙鬃颈", "三齿头冠", "分叉鹿角", "羽额长喙", "双冠颏须", "四角王冠", "宽额鳃颈", "卷角触须"];

function wing(name: string, root: Triple, side: number, raised: boolean): ModelPart {
  return combineMeshes(name, "#9aa385", Array.from({ length: 5 }, (_, feather) => leaf("独立翼羽", "#9aa385", [root[0] + side * feather * 0.13, root[1] + feather * (raised ? 0.1 : -0.035), root[2] - feather * 0.08], 0.28, 0.95 - feather * 0.08, [raised ? 35 : 80, side < 0 ? -90 : 90, side * (25 + feather * 8)])));
}

export function createNatureCreature(design: number): ModelPart[] {
  const body = Math.floor(design / 70); const limb = Math.floor(design / 10) % 7; const face = design % 10;
  const parts: ModelPart[] = [];
  const long = body === 1 || body === 2 || body === 3;
  const bodyLength = long ? 2.05 : 1.55;
  if (body === 1 || body === 2 || body === 3) {
    const segments = body === 2 ? 3 : 2;
    for (let segment = 0; segment < segments; segment++) parts.push(lobe("相连躯干节段", "#9a9d7d", [0, 0.93, (segment - (segments - 1) / 2) * 0.58], [0.94, 0.86, body === 2 ? 0.87 : 1.3]));
  } else parts.push(animalContour("由后臀、肋腹转折至前胸的躯干", "#9c9c7d", [
    [-.691, 1.045, .907, .124], [-.587, 1.227, .709, .289], [-.444, 1.355, .606, .368],
    [-.268, 1.348, .596, .348], [-.11, 1.342, .557, .369], [.12, 1.393, .508, .421],
    [.29, 1.434, .544, .41], [.478, 1.408, .615, .359], [.634, 1.334, .748, .244], [.72, 1.197, .96, .127],
  ]));
  if (body === 3 || body === 6) {
    parts.push(cap("覆盖背甲", "#8a967b", [0, 1.1, 0], 0.65, 0.45, 0));
    for (let plate = 0; plate < 5; plate++) parts.push(lobe("背甲独立节片", "#a7ac88", [Math.sin(plate * Math.PI / 2) * 0.25, 1.48, (plate - 2) * 0.23], [0.32, 0.14, 0.32]));
  }
  const head: Triple = [0, body === 4 ? 2.1 : body === 7 ? 1.7 : 1.25, bodyLength / 2 + 0.2];
  if (body === 4 || body === 7) {
    const path: Triple[] = body === 4 ? [[0, 1, 0.5], [0, 1.62, 0.64], head] : [[0, 0.98, 0.5], [0.25, 1.23, 0.67], [-0.18, 1.55, 0.86], head];
    parts.push(organicSweep("弯曲长颈", "#a1a17f", path, path.map((_, i) => .166 - .023 * i)));
  } else parts.push(organicSweep("肩颈连接", "#a1a17f", [[0, .99, bodyLength * .25], [0, 1.13, bodyLength * .44], head], [.286, .206, .138]));
  if (body === 5) for (const side of [-1, 1]) { parts.push(taperedBranch("背翼翼骨", "#8d9271", [side * 0.25, 1.27, 0], [side * 0.95, 1.7, -0.2], 0.06), wing("背部羽翼", [side * 0.65, 1.55, -0.2], side, true)); }
  if (body === 8) for (let plate = 0; plate < 7; plate++) parts.push(needle("独立背帆棘", "#b0ac83", [0, 1.2, -0.6 + plate * 0.2], [0, 1.65 + Math.sin(plate / 6 * Math.PI) * 0.45, -0.6 + plate * 0.2], 0.24));
  const legCount = [2, 4, 6, 8, 4, 6, 2][limb]!;
  for (let leg = 0; leg < legCount; leg++) {
    const side = leg % 2 ? 1 : -1; const row = Math.floor(leg / 2); const rows = legCount / 2; const z = rows === 1 ? 0 : (row / (rows - 1) - 0.5) * bodyLength * 0.65;
    const shoulder: Triple = [side * .25, .94, z * .88]; const ankle: Triple = [side * 0.5, 0.13, z + (row % 2 ? 0.08 : -0.06)];
    const bent = limb === 4 || limb === 5, size = limb === 3 ? .72 : 1;
    const knee: Triple = [side * (bent ? .6 : .456), .55, z + (row % 2 ? .08 : -.10)];
    const hock: Triple = [side * .49, .31, ankle[2] - (bent ? .155 : .06)];
    const thigh: Triple = [side * .362, .81, z];
    parts.push(lobe("肩胛与髋侧肌群", "#a19e7a", thigh, [.39 * size, .67, .455 * size], [row % 2 ? -12 : 12, 0, side * 13]),
      organicSweep("肩胛至跗关节", "#a19e7a", [shoulder, thigh, knee, hock, ankle], [.074, .137, .091, .067, .059].map(r => r * size)),
      lobe("落地足掌", "#858e73", [ankle[0], .085, ankle[2] + .035], [.24 * size, .19, .31]));
    parts.push(combineMeshes("分趾足垫", "#818768", [-1, 0, 1].map(toe => lobe("脚趾", "#818768",
      [ankle[0] + toe * .067 * size, .058, ankle[2] + .148 - .022 * Math.abs(toe)], [.102 * size, .125, .163]))));
  }
  if (limb === 6) for (const side of [-1, 1]) { parts.push(taperedBranch("前肢翼骨", "#8f9677", [side * 0.3, 1.05, 0.42], [side * 0.9, 1.2, 0.65], 0.06), wing("前肢膜羽翼", [side * 0.67, 1.18, 0.5], side, false)); }
  parts.push(lobe("独立头骨", "#aaa786", head, face === 8 ? [0.9, 0.44, 0.43] : [0.52, 0.5, 0.55]), lobe("口鼻部", "#b3ae8a", [head[0], head[1] - 0.07, head[2] + (face === 1 || face === 5 ? 0.37 : 0.23)], face === 1 || face === 5 ? [0.29, 0.23, 0.65] : [0.34, 0.24, 0.29]));
  for (const side of [-1, 1]) {
    const eyeX = side * (face === 8 ? .25 : .137), eyeZ = head[2] + (face === 8 ? .113 : .143);
    parts.push(lobe("眼周隆起", "#a8a782", [eyeX, head[1] + .045, eyeZ], [.133, .108, .095]),
      lobe("眼睛", "#40483c", [eyeX + side * .025, head[1] + .042, eyeZ + .031], [.073, .076, .062]));
    if (face === 0) {
      parts.push(lobe("圆形耳廓", "#a8a782", [side * .17, head[1] + .162, head[2] - .042], [.24, .255, .102], [0, side * 23, -side * 19]),
        lobe("耳窝", "#827963", [side * .185, head[1] + .167, head[2] - .011], [.167, .176, .05], [0, side * 23, -side * 19]));
    } else parts.push(leaf("头部外耳", "#a8a782", [side * .14, head[1] + .135, head[2] - .05], .164, .315, [0, side * 35, side * -25]));
    if (face === 1 || face === 4 || face === 6) {
      const root: Triple = [side * 0.16, head[1] + 0.18, head[2] - 0.04]; const tip: Triple = [side * 0.3, head[1] + 0.73, head[2] - 0.12];
      parts.push(needle("成对额角", "#b8b18a", root, tip, 0.085));
      if (face === 4) for (let tine = 0; tine < 2; tine++) parts.push(needle("鹿角相连叉齿", "#b8b18a", [side * 0.22, head[1] + 0.35 + tine * 0.13, head[2] - 0.08], [side * (0.45 + tine * 0.08), head[1] + 0.5 + tine * 0.15, head[2] + 0.04], 0.045));
    }
    if (face === 2) parts.push(needle("上扬獠牙", "#d0c6a1", [side * 0.15, head[1] - 0.12, head[2] + 0.25], [side * 0.24, head[1] + 0.16, head[2] + 0.48], 0.065));
    if (face === 9) { parts.push(part("卷曲额角", "torus", "#b2ad87", [side * 0.3, head[1] + 0.16, head[2] - 0.06], [0.32, 0.36, 0.15], [0, side * 65, 0]), needle("细长触须", "#9ba17f", [side * 0.12, head[1] + 0.2, head[2] + 0.02], [side * 0.23, head[1] + 0.72, head[2] + 0.17], 0.025)); }
  }
  if (face === 2 || face === 3 || face === 7) for (let crest = 0; crest < (face === 7 ? 4 : 3); crest++) { const a = crest * Math.PI * 2 / (face === 7 ? 4 : 3); parts.push(needle(face === 2 ? "颈鬃棘" : "独立冠齿", "#b5ab83", [Math.cos(a) * 0.15, head[1] + 0.17, head[2] + Math.sin(a) * 0.13], [Math.cos(a) * 0.26, head[1] + 0.53, head[2] + Math.sin(a) * 0.24], 0.09)); }
  if (face === 5 || face === 6 || face === 8) for (let organ = 0; organ < 3; organ++) parts.push(leaf(face === 6 ? "下颏须" : face === 8 ? "颈侧鳃叶" : "羽额冠片", "#b2b393", [face === 8 ? 0.3 : (organ - 1) * 0.1, head[1] + (face === 6 ? -0.2 : 0.18), head[2] - organ * 0.075], 0.12, 0.3, [face === 6 ? 160 : 20, organ * 30, 0]));
  if (face === 5) {
    const y = head[1], z = head[2];
    parts.push(organicSweep("钩状喙鞘", "#baa579", [[0, y - .04, z + .215], [0, y - .017, z + .454],
      [0, y - .056, z + .626], [0, y - .153, z + .693]], [.112, .086, .048, .009]));
  } else {
    const chin = head[2] + (face === 1 ? .62 : .345);
    parts.push(lobe("鼻尖", "#655945", [0, head[1] - .042, chin], [.133, .085, .068]));
    parts.push(organicSweep("下颌与下唇", "#c3b595", [[0, head[1] - .11, head[2] + .03], [0, head[1] - .145, chin - .126],
      [0, head[1] - .139, chin - .056]], [.105, .063, .036]));
    for (const side of [-1, 1]) {
      parts.push(lobe("鼻孔", "#322e25", [side * .03, head[1] - .038, chin + .022], [.03, .025, .021]));
      const lip = head[1] - .112;
      parts.push(organicSweep("嘴角至上唇的弧线", "#635342", [[side * .12, lip + .02, chin - .14], [side * .096, lip, chin - .046], [0, lip, chin - .003]], [.005, .009, .006]));
    }
  }
  const tailLength = .28 * (2 + face % 3), rump = -bodyLength * .37;
  parts.push(organicSweep("渐细弯尾", "#9b9d7e", [[0, 1.04, rump], [.08, .94, rump - .26],
    [.17, .68, rump - .26 - tailLength * .7], [.2, .73, rump - .26 - tailLength]], [.102, .074, .047, .014]));
  return parts;
}
