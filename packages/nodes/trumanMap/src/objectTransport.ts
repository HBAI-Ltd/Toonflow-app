import { part, type ModelPart, type Triple } from "./assetModelParts";
import { wheel } from "./masterTransport/parts";
import { panel } from "./masterTransport/everydayPassengerVehicleBatchOne";
import { objectBox, objectCylinder, objectBeam, objectCode, objectColors, objectPanel } from "./objectModelParts";

export const transportNames = ["厢式配送车", "城市出租车", "农用牵引车", "平台货车", "移动吊车", "消防救援车", "挖掘作业车", "道路压实车", "桨划艇", "帆船", "双体渡船", "港务工作船", "深潜器", "气垫运输艇", "滑翔机", "双翼邮递机", "旋翼救援机", "多旋翼货机", "巡航飞艇", "科研运载火箭"];

// 各截面按放样方向逆时针排列。履带首尾相接，车身和船壳则封闭两个端面。
function shell(name: string, color: string, sections: Triple[][], position: Triple = [0, 0, 0], loop = false) {
  const count = sections[0]!.length, indices: number[] = [];
  const vertices = sections.flatMap(section => section.map(([x, y, z]) => ({ x, y, z })));
  for (let i = 0; i < sections.length - (loop ? 0 : 1); i++) {
    const start = i * count, next = (i + 1) % sections.length * count;
    for (let j = 0; j < count; j++) {
      const k = (j + 1) % count;
      indices.push(start + j, start + k, next + j, next + j, start + k, next + k);
    }
  }
  if (!loop) for (const i of [0, sections.length - 1]) {
    const center = vertices.length, start = i * count;
    const mid = { x: 0, y: 0, z: 0 };
    for (const [x, y, z] of sections[i]!) {
      mid.x += x / count;
      mid.y += y / count;
      mid.z += z / count;
    }
    vertices.push(mid);
    for (let j = 0; j < count; j++) {
      const a = start + j, b = start + (j + 1) % count;
      if (i === 0) indices.push(center, b, a);
      else indices.push(center, a, b);
    }
  }
  return part(name, "mesh", color, position, [1, 1, 1], [0, 0, 0], { vertices, indices });
}

type BodySection = [y: number, width: number, front: number, back: number, radius: number];

function body(name: string, color: string, sections: BodySection[]) {
  return shell(name, color, sections.map(([y, width, front, back, radius]) => {
    const ring: Triple[] = [];
    const r = Math.min(width * 0.45, (back - front) * 0.45, radius);
    for (let corner = 0; corner < 4; corner++) {
      const x = (corner < 2 ? 1 : -1) * (width / 2 - r);
      const z = corner === 0 || corner === 3 ? back - r : front + r;
      for (let step = 0; step <= 6; step++) {
        const a = Math.PI / 2 * (corner + step / 6);
        ring.push([x + Math.sin(a) * r, y, z + Math.cos(a) * r]);
      }
    }
    return ring;
  }));
}

function tread(x: number, span: number, radius: number) {
  const sections: Triple[][] = [];
  for (const end of [1, -1]) for (let i = 0; i <= 24; i++) {
    const angle = Math.PI * i / 24;
    const point = (side: number, r: number): Triple => [side * 0.16, end * Math.cos(angle) * r, end * (span + Math.sin(angle) * r)];
    sections.push([point(-1, radius), point(1, radius), point(1, radius + 0.065), point(-1, radius + 0.065)]);
  }
  return shell("履带连片", objectColors.frame, sections, [x, radius + 0.065, 0], true);
}

function runningGear(parts: ModelPart[], frame: number, width: number, length: number) {
  const axles = [2, 3, 4, 5, 3][frame]!, span = length * 0.35;
  const tracked = frame === 3, spacing = span * 2 / (axles - 1);
  const radius = Math.min(tracked ? 0.344 : 0.397, spacing * 0.435);
  const y = radius + (tracked ? 0.065 : 0);
  for (let index = 0; index < axles; index++) {
    const z = index * spacing - span;
    objectCylinder(parts, "贯通传动桥", 0, y, z, 0.11, width, 0.11, objectColors.frame, [0, 0, 90]);
    if (index && !tracked) for (const side of [-1, 1]) {
      const x = side * width * .449, clear = spacing - 2 * (radius + .058);
      if (clear < .19) continue;
      const mid = z - spacing / 2;
      objectBox(parts, "轮拱间下沉门槛", x, .557, mid, .14, .478, clear, objectColors.body);
      objectBox(parts, "带防滑外缘的侧踏板", x + side * .067, .338, mid, .175, .065, clear - .045, objectColors.frame);
      objectBox(parts, "侧裙压筋", x + side * .074, .616, mid, .02, .035, clear - .065, objectColors.edge);
    }
    for (const side of [-1, 1]) {
      const x = side * width * 0.49;
      objectBeam(parts, "悬架支臂", [side * width * 0.35, y, z], [side * width * 0.3, 0.77, z + 0.08], 0.09);
      if (tracked) {
        objectCylinder(parts, "履带负重轮", x, y, z, radius * 2, 0.25, radius * 2, objectColors.body, [0, 0, 90]);
        objectCylinder(parts, "轮毂", x + side * 0.126, y, z, radius, 0.055, radius, objectColors.frame, [0, 0, 90]);
        continue;
      }
      const assembly = wheel([x, y, z], radius, 0.25);
      assembly[0]!.name = "行走轮";
      parts.push(...assembly);
      const arc = (r: number) => Array.from({ length: 15 }, (_, i) => {
        const angle = Math.PI * (0.06 + 0.88 * i / 14);
        return { x: Math.cos(angle) * r, y: Math.sin(angle) * r };
      });
      parts.push(part("轮拱挡泥板", "extrude", objectColors.body, [x - side * 0.035, y, z], [1, 1, 1], [0, 90, 0],
        { profile: [...arc(radius + 0.055), ...arc(radius + 0.022).reverse()], depth: 0.32 }),
        part("轮眉包边", "extrude", objectColors.frame, [x + side * .124, y, z], [1, 1, 1], [0, 90, 0],
          { profile: [...arc(radius + .063), ...arc(radius + .035).reverse()], depth: .026 }));
    }
  }
  if (tracked) for (const side of [-1, 1]) parts.push(tread(side * width * 0.49, span, radius));
}

function cabin(parts: ModelPart[], width: number, front: number, back: number, layout: number, taxi: boolean, marine = false) {
  const span = back - front, h = marine ? 1.41 : taxi ? 1.22 : 1.31;
  const top = marine ? 1.96 : taxi ? 1.78 : 1.9;
  const rake = taxi ? 0.22 : marine ? -0.045 : 0.14;
  const a = front + span * rake, b = back - span * (taxi ? 0.18 : 0.066);
  parts.push(body(marine ? "驾驶楼" : "驾驶舱下部", marine ? objectColors.body : objectColors.accent, [
    [marine ? 0.77 : 0.86, width * 0.95, front + 0.04, back - 0.04, 0.12],
    [h - 0.16, width, front - 0.04, back + 0.025, 0.14],
    [h - 0.055, width, front - 0.032, back + 0.025, 0.13],
    [h, width * 0.955, front, back, 0.11],
  ]));
  const glass = body(marine ? "驾驶楼窗" : "前挡风", objectColors.glass, [
    [h - 0.01, width * 0.94, front, back, 0.11],
    [top, width * 0.805, a, b, 0.095],
  ]);
  glass.opacity = .48;
  glass.roughness = .19;
  parts.push(glass);
  // 通过风挡可见的靠背与仪表台。前排随窗柱倾角后退，后排止于后风挡以内。
  for (const side of [-1, 1]) {
    const x = side * width * .202;
    const seatZ = front + span * (taxi ? .473 : .649);
    objectBox(parts, "驾驶席弧肩靠背", x, h + .103, seatZ, width * .25, .255, .109, objectColors.frame, [9, 0, 0]);
    objectBox(parts, "驾驶席头枕", x, h + .281, seatZ + .034, width * .146, .147, .116, objectColors.frame);
    if (taxi) objectBox(parts, "后座头枕", x, h + .128, front + span * .77, width * .14, .264, .126, objectColors.frame);
    objectBeam(parts, "贴窗雨刷", [x - width * .149, h + .038, front + (a - front) * .038 / (top - h) - .015],
      [x + width * .062, h + .104, front + (a - front) * .104 / (top - h) - .015], .018);
  }
  objectBox(parts, "风挡底部仪表台", 0, h + .019, front + span * .168, width * .806, .067, span * .185, objectColors.frame);
  parts.push(body(marine ? "驾驶楼飞檐" : "驾驶舱顶", objectColors.edge, [
    [top - 0.012, width * 0.86, a - 0.05, b + 0.04, 0.11],
    [top + 0.037, width * 0.86, a - 0.045, b + 0.04, 0.11],
    [top + 0.076, width * 0.8, a + 0.005, b - 0.008, 0.12],
    [top + 0.103, width * 0.6, a + 0.07, b - 0.08, 0.12],
  ]));
  for (const side of [-1, 1]) {
    const x = side * width;
    const post = marine ? "驾驶楼窗柱" : "驾驶室立柱";
    objectBeam(parts, post, [x * 0.454, h, front + 0.03], [x * 0.39, top, a + 0.03], 0.068);
    objectBeam(parts, post, [x * 0.454, h, back - 0.03], [x * 0.39, top, b - 0.03], 0.079);
    objectBeam(parts, taxi ? "乘员扶窗框" : post, [x * 0.47, h, (front + back) / 2], [x * 0.405, top, (a + b) / 2], 0.055);
    if (marine) continue;
    const mirror = front + span * 0.135;
    objectBeam(parts, "后视镜支臂", [x * 0.45, h + 0.04, mirror], [x * 0.56, h + 0.11, mirror], 0.035);
    objectBox(parts, "后视镜", x * 0.566, h + 0.12, mirror, 0.135, taxi ? 0.092 : 0.18, 0.075, objectColors.frame);
    objectBox(parts, "车门拉手", x * 0.502, h - 0.12, front + span * 0.38, 0.037, 0.045, 0.14, objectColors.edge);
    if (taxi) objectBox(parts, "后门拉手", x * 0.502, h - 0.12, back - span * 0.17, 0.037, 0.045, 0.14, objectColors.edge);
  }
  if (marine || !taxi) for (const offset of marine || layout === 3 ? [-0.15, 0.15] : [0]) {
    objectBeam(parts, marine ? "驾驶楼窗隔" : "前挡风分隔", [width * offset, h, front], [width * offset, top, a], 0.033);
  }
  if (taxi) {
    const z = (a + b) / 2;
    objectBox(parts, "车顶标识底托", 0, top + .12, z, .577, .05, .224, objectColors.frame);
    parts.push(body("出租车弧顶灯箱", objectColors.light, [
      [top + .139, .516, z - .104, z + .104, .039], [top + .236, .469, z - .085, z + .085, .055],
      [top + .279, .362, z - .027, z + .027, .026],
    ]));
    for (const side of [-1, 1]) {
      const x = side * width;
      objectBox(parts, "出租车腰线饰条", .499 * x, h - .08, (front + back) / 2, .017, .038, span - .178, objectColors.frame);
      for (let i = 0; i < 14; i++) objectBox(parts, "棋格识别带", .497 * x, h - .179 + .048 * (i % 2),
        front + .211 + (span - .422) * i / 13, .021, .049, .06, objectColors.frame);
    }
  }
}

function roadBody(parts: ModelPart[], width: number, length: number, taxi: boolean) {
  const end = length / 2;
  parts.push(body(taxi ? "乘员舱座台" : "底盘包围", taxi ? objectColors.accent : objectColors.body, [
    [0.65, width * 0.77, -end + 0.12, end - 0.09, 0.12],
    [0.77, width * 0.8, -end, end, 0.15],
    [0.84, width * 0.944, -end, end, 0.17],
    [0.91, width * 0.949, -end + 0.02, end - 0.01, 0.18],
    ...(taxi ? [
      [0.985, width * 0.94, -end + 0.06, end - 0.035, 0.21],
      [1.05, width * 0.91, -end + 0.19, end - 0.075, 0.22],
      [1.13, width * 0.86, -end + 0.72, end - 0.34, 0.19],
    ] satisfies BodySection[] : []),
  ]));
  for (const endSign of [-1, 1]) {
    objectBox(parts, "保险杠", 0, 0.675, endSign * (end - 0.018), width * 0.8, 0.135, 0.17, objectColors.frame);
    const paint = taxi ? objectColors.accent : objectColors.body;
    parts.push(body("收进式围裙与下唇", paint, [
      [.342, width * .714, endSign * end - .076, endSign * end + .076, .065],
      [.436, width * .832, endSign * end - .083, endSign * end + .083, .067],
      [.648, width * .817, endSign * end - .062, endSign * end + .062, .055],
    ]));
    objectBox(parts, endSign < 0 ? "下进气口" : "牌照凹槽", 0, .501, endSign * (end + .078), width * .451, .15, .024, objectColors.frame);
    objectBox(parts, "号牌", 0, .517, endSign * (end + .094), .374, .109, .016, objectColors.edge);
    for (const side of [-1, 1]) {
      objectBox(parts, "端部反光片", side * width * .325, .48, endSign * (end + .079), width * .087, .061, .021, endSign < 0 ? objectColors.light : "#bb4641");
      objectBox(parts, "转向灯", side * width * .401, .84, endSign * (end - .006), .058, .091, .054, "#e8a447");
    }
    for (const side of [-1, 1]) objectBox(parts, endSign < 0 ? "前照灯" : "尾灯", side * width * 0.313, 0.838, endSign * end, width * 0.144, 0.107, 0.067, endSign < 0 ? objectColors.light : objectColors.accent);
  }
  objectBox(parts, "进气格栅", 0, 0.828, -end, width * 0.41, 0.156, 0.047, objectColors.frame);
  for (const y of [0.79, 0.835, 0.88]) objectBox(parts, "格栅横条", 0, y, -end - 0.025, width * 0.38, 0.014, 0.014, objectColors.edge);
}

function hull(parts: ModelPart[], x: number, width: number, depth: number) {
  // 顺船长同时调整水线宽度、龙骨上翘和舷弧，船艏细长，艉部保留艉板。
  const stations: [z: number, beam: number, keel: number, sheer: number][] = [
    [-0.5, 0.016, 0.58, 0.89], [-0.48, 0.093, 0.4, 0.855], [-0.435, 0.196, 0.235, 0.798],
    [-0.37, 0.31, 0.115, 0.745], [-0.29, 0.406, 0.05, 0.714], [-0.2, 0.466, 0.014, 0.699],
    [-0.105, 0.494, 0, 0.695], [0.02, 0.5, 0, 0.694], [0.17, 0.493, 0.015, 0.696],
    [0.285, 0.47, 0.069, 0.702], [0.37, 0.422, 0.145, 0.713], [0.4, 0.385, 0.205, 0.726],
  ];
  const sections: Triple[][] = [], rims: Triple[][] = [];
  for (const [station, beam, keel, sheer] of stations) {
    const z = station * depth, w = beam * width, h = sheer - keel;
    const side: Triple[] = [
      [w * 0.105, keel, z], [w * 0.4, keel + h * 0.094, z], [w * 0.675, keel + h * 0.242, z],
      [w * 0.81, keel + h * 0.388, z], [w * 0.945, keel + h * 0.737, z], [w, sheer, z],
    ];
    sections.push([...side, ...side.toReversed().map<Triple>(([u, v]) => [-u, v, z])]);
    rims.push([[-w, sheer - 0.036, z], [w, sheer - 0.036, z], [w + 0.02, sheer, z],
      [w + 0.009, sheer + 0.025, z], [-w - 0.009, sheer + 0.025, z], [-w - 0.02, sheer, z]]);
  }
  parts.push(shell("折面船壳", objectColors.body, sections, [x, 0, 0]), shell("舷缘压条", objectColors.edge, rims, [x, 0, 0]));
}

function flightSurface(parts: ModelPart[], span: number, height: number, z: number, chord: number, swept: boolean, upper = false) {
  // 左右翼用同一条有前缘弧度的翼型。翼尖向后收、翼根贴机身，副翼线随翼弦变化。
  const sample = (t: number, u: number, thickness: number): Triple => {
    const reach = Math.abs(t), width = chord * (1 - .28 * reach ** 2 - .24 * reach ** 10);
    return [span * t / 2, height + reach * (swept ? .22 : .048) + width * thickness, z + reach * (swept ? .7 : .057) + (u - .39) * width];
  };
  const outline = [[0, 0], [.025, -.034], [.135, -.052], [.34, -.049], [.7, -.032], [1, -.007], [1, .007], [.72, .05], [.32, .091], [.147, .084], [.043, .057]] as const;
  const sections = [-1, -.97, -.89, -.7, -.43, 0, .43, .7, .89, .97, 1].map(t => outline.map(([u, h]) => sample(t, u, h)));
  parts.push(shell(upper ? "上层机翼" : swept ? "后掠翼面" : "渐缩翼面", upper ? objectColors.wood : objectColors.edge, sections.toReversed()));
  for (const side of [-1, 1]) {
    parts.push(panel("外翼副翼分缝", objectColors.frame, 6, 1, (u, v) => sample(side * (.465 + u * .492), .737 + .023 * v, .048)));
    parts.push(part("翼尖航行灯", "sphere", side < 0 ? "#b04a40" : "#529372", sample(side, .266, .015), [.07, .056, .096]));
  }
}

export function createTransport(kind: number, design: number): ModelPart[] {
  const parts: ModelPart[] = [], { frame, layout, joint } = objectCode(design);
  if (kind < 8) {
    const length = kind < 3 ? 3.6 : 5.2, width = kind === 2 ? 1.65 : 1.95;
    if (frame === 4) { for (const end of [-1, 1]) { objectBox(parts, "铰接分体车架", 0, 0.67, end * length * 0.26, width * 0.78, 0.2, length * 0.42, objectColors.frame); if (!joint) for (const side of [-1, 1]) objectBox(parts, "分体边梁", side * width * 0.36, 0.82, end * length * 0.26, 0.11, 0.14, length * 0.4, objectColors.edge); else for (const side of [-1, 1]) objectBeam(parts, "分体空间斜梁", [side * width * 0.36, 0.8, end * length * 0.47], [-side * width * 0.36, 0.8, end * length * 0.07], 0.1); } objectCylinder(parts, "中置铰接回转节", 0, 0.72, 0, 0.48, 0.28); }
    else if (!joint) { for (const side of [-1, 1]) objectBox(parts, "纵向车架梁", side * width * 0.32, 0.67, 0, 0.13, 0.2, length, objectColors.frame); for (const z of [-length * 0.35, 0, length * 0.35]) objectBox(parts, "车架横梁", 0, 0.67, z, width * 0.86, 0.15, 0.12, objectColors.frame); }
    else { for (const side of [-1, 1]) objectBeam(parts, "空间桁架主梁", [side * width * 0.4, 0.62, -length * 0.46], [-side * width * 0.4, 0.82, length * 0.46], 0.16); objectBox(parts, "中央传动脊", 0, 0.7, 0, 0.25, 0.22, length * 0.92, objectColors.frame); }
    runningGear(parts, frame, width, length);
    roadBody(parts, width, length, kind === 1);
    const cabinZ = length * (kind === 1 ? [-0.07, 0.075, 0, -0.13] : [-0.3, 0.28, -0.05, -0.34])[layout]!;
    const half = length * (kind === 1 ? 0.275 : 0.135);
    cabin(parts, width * (kind === 1 ? 0.93 : 0.88), cabinZ - half, cabinZ + half, layout, kind === 1);
    // 对置舱把装卸口移到车头，双舱在车尾留出独立操作台。
    const front = layout === 1 ? -length * 0.47 : cabinZ + half + 0.075;
    const rear = layout === 1 ? cabinZ - half - 0.075 : length * (layout === 3 ? 0.33 : 0.47);
    const workZ = (front + rear) / 2, workLength = rear - front;
    if (kind === 0 || kind === 5) {
      const height = kind === 0 ? 2.1 : 1.57;
      parts.push(body(kind === 0 ? "封闭货舱" : "救援器材舱", kind === 0 ? objectColors.body : objectColors.accent, [
        [0.89, width * 0.89, front + 0.035, rear - 0.035, 0.08],
        [0.97, width * 0.92, front, rear, 0.09],
        [height - 0.13, width * 0.92, front, rear, 0.095],
        [height - 0.046, width * 0.89, front + 0.025, rear - 0.025, 0.095],
        [height, width * 0.8, front + 0.08, rear - 0.08, 0.11],
      ]));
      for (const side of [-1, 1]) {
        objectBox(parts, "货舱下护条", side * width * 0.46, 1, workZ, 0.04, 0.06, workLength - 0.14, objectColors.edge);
        for (let i = 1; i < 3 + layout; i++) objectBox(parts, "侧舱分缝", side * width * 0.46, (height + 0.91) / 2, front + workLength * i / (3 + layout), 0.018, height - 1.18, 0.018, objectColors.frame);
      }
      if (kind === 0) {
        const sign = layout === 1 ? -1 : 1;
        const z = sign < 0 ? front : rear;
        for (let i = 0; i < 2 + layout; i++) {
          const step = width * 0.79 / (2 + layout), x = (i - (layout + 1) / 2) * step;
          objectBox(parts, "货舱分隔门", x, 1.46, z, step - 0.02, 0.95, 0.06, objectColors.edge);
          objectBox(parts, "货门锁杆", x + step * 0.25, 1.46, z + sign * 0.043, 0.028, 0.88, 0.033, objectColors.frame);
        }
      }
    }
    if (kind === 2) {
      parts.push(body("发动机罩", objectColors.body, [
        [0.875, 0.82, front, rear, 0.13], [1.26, 0.87, front + 0.045, rear - 0.035, 0.135],
        [1.4, 0.77, front + 0.16, rear - 0.09, 0.14], [1.45, 0.55, front + 0.42, rear - 0.18, 0.14],
      ]));
      for (const side of [-1, 1]) for (let i = -2; i <= 2; i++) objectBox(parts, "散热百叶", side * 0.424, 1.16, workZ + i * 0.083, 0.028, 0.205, 0.034, objectColors.frame, [14, 0, 0]);
      objectCylinder(parts, "排气管", -0.36, 1.8, workZ, 0.075, 1.15);
      objectBox(parts, "牵引挂接器", 0, 0.64, length * 0.55, 0.3, 0.18, 0.45);
    }
    if (kind === 3) {
      objectBox(parts, "承货平台", 0, 0.96, workZ, width, 0.12, workLength, objectColors.wood);
      for (const side of [-1, 1]) for (let index = 0; index < 2 + layout; index++) objectBox(parts, "货台侧桩", side * width * 0.48, 1.22, front + 0.11 + index / (1 + layout) * (workLength - 0.22), 0.07, 0.55, 0.07);
    }
    if (kind === 4) { objectCylinder(parts, "吊臂回转台", 0, 1.09, workZ, 1.15, 0.4); objectBeam(parts, "主吊臂", [0, 1.3, workZ], [0, 3.8, workZ - 1.5], 0.28); objectBeam(parts, "起升绳", [0, 3.8, workZ - 1.5], [0, 1.65, workZ - 1.5], 0.035); objectBox(parts, "吊钩座", 0, 1.62, workZ - 1.5, 0.22, 0.18, 0.2); }
    if (kind === 5) {
      const start = front + 0.24, step = (workLength - 0.45) / 5;
      for (const side of [-1, 1]) {
        objectBox(parts, "云梯支座", side * 0.4, 1.625, start, 0.14, 0.16, 0.16, objectColors.frame);
        objectBeam(parts, "云梯侧轨", [side * 0.4, 1.7, start], [side * 0.4, 2.8, start + 5 * step], 0.07);
      }
      for (let i = 0; i < 5; i++) objectBox(parts, "云梯横档", 0, 1.7 + i * 0.22, start + i * step, 0.85, 0.055, 0.07, objectColors.edge);
    }
    if (kind === 6) { objectCylinder(parts, "挖臂回转座", 0, 1.125, workZ, 1.1, 0.47); objectBeam(parts, "动臂", [0, 1.4, workZ], [0, 2.75, -2.2], 0.24); objectBeam(parts, "斗杆", [0, 2.75, -2.2], [0, 1.1, -3.3], 0.2); objectBox(parts, "铲斗背", 0, 0.85, -3.3, 1, 0.6, 0.25); objectBox(parts, "铲斗底", 0, 0.6, -3.5, 1, 0.1, 0.65); }
    if (kind === 7) { objectCylinder(parts, "碾压滚筒", 0, 0.7, workZ, 1.4, width * 0.98, 1.4, objectColors.body, [0, 0, 90]); for (const side of [-1, 1]) objectBeam(parts, "滚筒支臂", [side * 0.9, 0.7, workZ], [side * 0.75, 1.1, cabinZ], 0.14); }
    if (layout === 3) {
      const base = kind === 1 ? 1.07 : 0.89;
      parts.push(body("后驾驶台", objectColors.body, [
        [base, width * 0.78, length * 0.345, length * 0.473, 0.094],
        [1.34, width * 0.8, length * 0.347, length * 0.47, 0.096],
        [1.47, width * 0.72, length * 0.36, length * 0.456, 0.073],
      ]));
      objectPanel(parts, "后控制台", [0, 1.59, length * 0.45], width * 0.65, 0.28, 3);
    }
  } else if (kind < 14) {
    const width = kind === 10 ? 3.3 : 1.8, depth = kind === 12 ? 4.1 : 4.7;
    const hulls = frame === 0 ? [0] : frame === 1 ? [-width * 0.3, width * 0.3] : frame === 2 ? [0, width * 0.65] : frame === 3 ? [-width * 0.6, 0, width * 0.6] : [-width * 0.55, width * 0.55];
    for (const x of hulls) hull(parts, x, width / (hulls.length === 1 ? 1 : 2.5), depth);
    if (frame === 4) for (const end of [-1, 1]) { objectBox(parts, "双体水翼承托", 0, 0.05, end * depth * 0.29, width * 1.24, 0.075, 0.3, objectColors.edge); for (const side of [-1, 1]) objectBox(parts, "水翼承重支鳍", side * width * 0.55, 0.24, end * depth * 0.29, 0.06, 0.4, 0.24); }
    for (const end of [-1, 1]) { objectBox(parts, "贯通甲板梁", 0, 0.73, end * depth * 0.3, width * 1.1, 0.12, 0.15); if (joint) objectBeam(parts, "甲板斜撑", [-width * 0.5, 0.5, end * depth * 0.3], [width * 0.5, 0.8, -end * depth * 0.3], 0.07); }
    for (let index = 0; index < 2 + layout; index++) objectBox(parts, "舱室分隔", 0, 0.83, (index / (1 + layout) - 0.5) * depth * 0.65, width * 0.86, 0.15, 0.25, objectColors.wood);
    parts.push(body("舱底甲板", objectColors.body, [
      [0.718, width * 0.94, -depth * 0.34, depth * 0.345, 0.18],
      [0.776, width * 1.03, -depth * 0.36, depth * 0.36, 0.23],
      [0.794, width * 1.015, -depth * 0.358, depth * 0.358, 0.23],
    ]));
    for (const side of [-1, 1]) {
      objectBeam(parts, "舷侧护栏", [side * width * 0.5, 1.08, -depth * 0.3], [side * width * 0.5, 1.08, depth * 0.3], 0.055);
      for (const end of [-1, 0, 1]) objectBeam(parts, "护栏立柱", [side * width * 0.5, 0.764, end * depth * 0.3], [side * width * 0.5, 1.08, end * depth * 0.3], 0.04);
      const x = side * width * .5;
      objectBeam(parts, "舷侧防护索", [x, .926, -depth * .3], [x, .926, depth * .3], .017);
      for (const end of [-1, 1]) {
        const z = end * depth * .218;
        objectBeam(parts, "护舷吊索", [x, 1.08, z], [x + side * .088, .797, z], .022);
        parts.push(part("垂挂护舷", "lathe", objectColors.edge, [x + side * .088, .631, z], [1, 1, 1], [0, 0, 0], {
          profile: [[0, -.21], [.054, -.206], [.076, -.155], [.076, .132], [.054, .175], [.018, .204], [0, .204]].map(([r, h]) => ({ x: r!, y: h! })),
        }));
      }
    }
    if (kind === 8) for (const side of [-1, 1]) { objectBeam(parts, "划桨", [side * 0.4, 0.95, 0], [side * 1.65, 0.35, -0.7], 0.055); objectBox(parts, "桨叶", side * 1.65, 0.35, -0.7, 0.35, 0.055, 0.6, objectColors.wood); }
    if (kind === 9) {
      const z = layout * .12;
      objectCylinder(parts, "主桅", 0, 2.3, z, .1, 3.4);
      objectBeam(parts, "横帆桁", [-1.1, 3.4, z], [1.1, 3.4, z], .06);
      const sail = (u: number, v: number): Triple => [(2 * u - 1) * (1.044 - .224 * v), 3.4 - 1.8 * v + .118 * v * Math.sin(u * Math.PI), z - .04 - .48 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v * .84)];
      parts.push(panel("迎风鼓起的主帆", objectColors.edge, 18, 13, sail));
      for (const i of [0, 1]) {
        objectBeam(parts, "帆脚索", sail(i, 1), [(i * 2 - 1) * width / 2, 1.08, depth * .3], .022);
        objectBeam(parts, "升帆索", [0, 3.98, z], sail(i, 0), .018);
      }
    }
    if (kind === 10) { objectBox(parts, "渡船贯通平台", 0, 0.88, 0, width, 0.13, depth * 0.75); objectBox(parts, "乘客雨棚", 0, 2.1, 0, width * 0.9, 0.1, depth * 0.55); for (const side of [-1, 1]) for (const end of [-1, 1]) objectBox(parts, "棚架立柱", side * width * 0.42, 1.48, end * depth * 0.23, 0.065, 1.2, 0.065); }
    if (kind === 11) {
      cabin(parts, 1.3, -1.375, -0.025, layout, false, true);
      objectCylinder(parts, "绞车基座", 0, 0.94, 1.1, 0.46, 0.32);
      objectBeam(parts, "绞车吊架", [0, 1.1, 1.1], [0, 2.3, 1.7], 0.12);
      objectBeam(parts, "吊架斜撑", [0, 0.96, 0.98], [0, 1.72, 1.41], 0.065);
    }
    if (kind === 12) { objectCylinder(parts, "耐压主舱", 0, 1.05, 0, 1.3, 3.4, 1.3, objectColors.body, [90, 0, 0]); objectCylinder(parts, "观察窗", 0, 1.05, -1.72, 0.75, 0.1, 0.75, objectColors.glass, [90, 0, 0]); objectBox(parts, "潜望塔", 0, 1.9, 0.2, 0.4, 0.75, 0.5); }
    if (kind === 13) { objectBox(parts, "环形气裙前沿", 0, 0.32, -depth * 0.43, width * 1.25, 0.42, 0.35, objectColors.frame); objectBox(parts, "运输上甲板", 0, 0.95, 0, width, 0.18, depth * 0.8); for (const side of [-1, 1]) objectCylinder(parts, "推进风扇", side * 0.65, 1.55, depth * 0.4, 0.9, 0.18, 0.9, objectColors.frame, [90, 0, 0]); }
  } else {
    const span = kind === 18 ? 4.8 : 5.5, length = kind === 19 ? 1.3 : 3.8;
    const fuselage = [[0, -0.5], [0.18, -0.493], [0.314, -0.473], [0.43, -0.435], [0.485, -0.38], [0.5, -0.3],
      [0.5, 0.07], [0.47, 0.18], [0.39, 0.297], [0.27, 0.407], [0.154, 0.485], [0.115, 0.5], [0, 0.5]] as const;
    parts.push(part("主承力机身", "lathe", objectColors.body, [0, 0.9, 0], [0.65, length, 0.7], [90, 0, 0],
      { profile: fuselage.map(([x, y]) => ({ x, y })) }));
    const wings = frame + 1;
    for (let index = 0; index < wings; index++) {
      const z = (index - (wings - 1) / 2) * .6;
      if (kind < 16) flightSurface(parts, span, 1, z, wings > 1 ? .528 : .914, !!joint);
      else for (const side of [-1, 1]) objectBeam(parts, joint ? "三角翼梁" : "直翼主梁", [side * 0.2, 1, z], [side * span * 0.5, 1 + (joint ? 0.22 : 0), z + (joint ? 0.7 : 0)], 0.16);
    }
    if (layout) objectBox(parts, "动力舱横架", 0, 0.9, -length * 0.43, layout * 0.7, 0.1, 0.16, objectColors.frame);
    for (let index = 0; index < 1 + layout; index++) {
      const x = (index - layout / 2) * .7, z = -length * .45;
      parts.push(part("带圆唇进气道的动力舱", "lathe", objectColors.accent, [x, .9, z], [1, 1, 1], [90, 0, 0], {
        profile: [[.122, -.169], [.125, -.257], [.133, -.274], [.145, -.279], [.16, -.271], [.173, -.232],
          [.175, -.115], [.166, .136], [.126, .275], [.107, .275], [.125, .104], [.122, -.169]].map(([r, y]) => ({ x: r!, y: y! })),
      }));
      objectCylinder(parts, "进气道深色内衬", x, .9, z - .213, .26, .039, .26, objectColors.frame, [90, 0, 0]);
      objectCylinder(parts, "风扇中心整流毂", x, .9, z - .252, .077, .067, .077, objectColors.edge, [90, 0, 0]);
      for (let i = 0; i < 5; i++) objectBox(parts, "风扇叶栅", x, .9, z - .234, .241, .016, .018, objectColors.body, [0, 0, i * 36]);
    }
    for (const side of [-1, 1]) {
      objectBeam(parts, "起落支撑", [side * 0.19, 0.77, 0.4], [side * 0.8, 0.12, 0.5], 0.06);
      const landing = wheel([side * 0.8, 0.12, 0.5], 0.12, 0.1);
      landing[0]!.name = "起落轮";
      parts.push(...landing);
    }
    objectBox(parts, "垂直尾翼", 0, 1.45, length * 0.4, 0.065, 0.85, 0.75, objectColors.edge);
    if (kind < 16) flightSurface(parts, span * .364, 1.246, length * .4, .471, false);
    if (kind === 14) parts.push(body("无动力座舱罩", objectColors.glass, [
      [1.13, 0.465, -1.1, 0, 0.2], [1.28, 0.51, -1.045, -0.05, 0.22],
      [1.43, 0.435, -0.895, -0.175, 0.19], [1.525, 0.27, -0.715, -0.295, 0.13], [1.56, 0.105, -0.56, -0.43, 0.05],
    ]));
    if (kind === 15) {
      flightSurface(parts, span, 1.9, 0, .748, !!joint, true);
      for (const side of [-1, 1]) for (const end of [-1, 1]) {
        const z = joint ? .382 : .03, h = joint ? .12 : .026;
        objectBeam(parts, "双翼撑杆", [side * 1.5, 1 + h, z + end * (wings % 2 ? 0 : .3)], [side * 1.5, 1.9 + h, z + end * .197], .045);
        objectBeam(parts, "双翼斜张线", [side * .198, 1.017, end * .085], [side * 1.5, 1.9 + h, z + end * .197], .014);
      }
    }
    if (kind === 16) { objectCylinder(parts, "主旋翼轴", 0, 1.62, 0, 0.18, 0.86); for (const side of [-1, 1]) objectBox(parts, "旋翼叶片", side * 1.3, 2.04, 0, 2.45, 0.05, 0.22, objectColors.frame); objectBox(parts, "救援担架舱", 0, 0.6, 0.35, 0.9, 0.35, 2); }
    if (kind === 17) for (const side of [-1, 1]) for (const end of [-1, 1]) { objectBeam(parts, "旋翼动力臂", [0, 1.1, 0], [side * 1.3, 1.2, end * 1.1], 0.12); objectCylinder(parts, "旋翼转轴", side * 1.3, 1.3, end * 1.1, 0.115, 0.22); objectBox(parts, "动力旋叶", side * 1.3, 1.4, end * 1.1, 1.1, 0.04, 0.14, objectColors.frame); }
    if (kind === 18) { parts.push(part("浮力气囊", "sphere", objectColors.edge, [0, 2.2, 0], [2.2, 1.65, 5.8])); for (const side of [-1, 1]) objectBeam(parts, "吊舱悬索", [side * 0.2, 1.2, 0], [side * 0.8, 1.8, 0], 0.035); }
    if (kind === 19) { objectCylinder(parts, "火箭主推进级", 0, 2.1, 0, 1.1, 3.5, 1.1, objectColors.edge); parts.push(part("整流罩", "cone", objectColors.body, [0, 4.2, 0], [1.1, 0.8, 1.1])); for (let index = 0; index < 3 + layout; index++) { const angle = index / (3 + layout) * Math.PI * 2; objectCylinder(parts, "助推单元", Math.cos(angle) * 0.74, 1.3, Math.sin(angle) * 0.74, 0.35, 2.3, 0.35, objectColors.accent); } }
  }
  return parts;
}
