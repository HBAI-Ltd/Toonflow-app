import { z } from "@toonflow/nodes-scaffold/runtime";
import { MathUtils, PerspectiveCamera, Vector3 } from "three";
import { asset, part, type ModelPart, type Triple } from "./assetModelParts";
import { filmFormats, getCameraFocalLength, getCameraFov } from "./cameraDocument";
import { chairParts, deskPropParts, tableParts } from "./roomFurniture";
import { fixtureParts } from "./roomFixtures";
import { industrialKinds, industrialParts } from "./industrialParts";
import { landmarkParts } from "./landmarkParts";
import { createSceneObject, type SceneDocument, type SceneObject } from "./sceneDocument";
import { sceneAtmosphereSchema } from "./sceneValidation";
import { getSceneTime } from "./worldTime";

const color = z.string().regex(/^#[\da-f]{6}$/i);
const roomLimit = 1600;
const meters = z.number().finite().min(-roomLimit).max(roomLimit);
const dimension = meters.min(0.1).max(90);
const xyz = z.array(meters).length(3);
const itemSize = meters.min(0.01);
const yaw = z.number().min(-360).max(360).default(0);
const place = { x: meters, z: meters, yaw, color: color.optional() };
const prop = z.strictObject({ ...place, kind: z.enum(["microphone", "console", "folder", "cup", "laptop"]) });
const seats = z.number().int().min(0).max(12).default(0);
const sides = ["front", "left", "right", "back"] as const;
const landmarks = ["dome", "tower", "hangar", "road", "ridge", "orbit", "planet"] as const;
const unit = z.number().min(0).max(1);

export const roomSchema = z.strictObject({
  environment: z.enum(["interior", "hall", "cavern", "outdoor"]).default("interior").describe("室内、大厅、洞窟、室外。挑高工业空间用hall。洞窟自动生成远处四周岩壁，近处岩壁和室外山脉用ridge"),
  width: meters.min(2), depth: meters.min(2), height: meters.min(2).max(400).describe("室内层高最多90米。室外和洞窟独立设定，最多400米"),
  openWalls: z.array(z.enum(sides)).max(4).default([]).describe("室内整面通透的观景窗，窗外用真实远景物体"),
  frameWindow: z.boolean().default(true).describe("单面观景窗有行星时，首机位自动兼顾内景和窗景，校正被墙顶挡住的天体。要求原始坐标时设false，给anchors时不自动调整"),
  haze: sceneAtmosphereSchema.pick({ start: true, distance: true, color: true }).optional().describe("远处空气透视的起点、消隐距离和雾色"),
  format: z.enum(["16:9", "2.39:1", "1.85:1", "4:3", "9:16"]).optional().describe("单格参考图画幅，缺省沿用当前成片"),
  wallColor: color.default("#a6a4a1"), floorColor: color.default("#676766"), ceilingColor: color.default("#a6a8ac"),
  panel: dimension.min(0.4).optional().describe("墙面分板和吊顶格栅间距，米。留空为平整面"),
  lights: z.array(z.array(meters).length(2)).max(24).default([]).describe("顶灯中心[x,z]，地面中心为原点，+X右，+Y高，-Z前"),
  fixtures: z.array(z.strictObject({
    kind: z.enum(["screen", "dashboard", "whiteboard", "door", "alarm", "poster", "vent", "window"]),
    wall: z.enum(["front", "left", "right", "back", "ceiling"]),
    at: meters.describe("中心在前后墙取世界x，左右墙取世界z，天花取x"),
    y: meters.describe("中心高度，天花取世界z"), width: dimension, height: dimension, color: color.optional(),
    text: z.string().trim().max(120).optional().describe("投影幕可辨认的标题，副标题换行，不猜文字"),
  })).max(32).default([]),
  tables: z.array(z.strictObject({
    ...place, width: dimension.min(0.4), depth: dimension.min(0.4), height: dimension.min(0.35).max(1.5).default(0.75),
    leftSeats: seats, rightSeats: seats, ends: z.boolean().default(false), chairColor: color.default("#303136"),
    props: z.array(prop).max(32).default([]).describe("相对桌面中心的局部x,z和朝向角度，自动落在桌面"),
  })).max(8).default([]),
  items: z.array(z.strictObject({
    name: z.string().trim().min(1).max(60), kind: z.enum(["box", "sphere", "cylinder", "chair", "strip", ...industrialKinds, ...landmarks]),
    seated: z.boolean().optional().describe("控制台是否配座。没有另布chair时默认配座，站立工位设为false"),
    fromGate: z.string().trim().min(1).max(60).optional().describe("轨道或道路从门洞起铺时填唯一的bulkhead或hangar名称。此时x,z或pin代表另一端，自动按门底高度接通并计算中点、朝向与长度"),
    x: meters.optional(), z: meters.optional(), y: meters.default(0), color: color.optional(), yaw,
    pin: z.array(unit).length(2).optional().describe("可代替x,z。物体底部中心在首张图的[u,v]，由校准相机反投影到指定y高度"),
    centerPin: xyz.optional().describe("悬空天体、空中物体优先用[u,v,景深米]对齐首图中心位置，自动算出底部x,y,z。景深为沿镜头前方的距离"),
    repeat: z.strictObject({ count: z.number().int().min(2).max(32), step: xyz }).optional().describe("总件数与相邻件的世界坐标增量[dx,dy,dz]，每件可独立编辑"),
    width: itemSize, height: itemSize, depth: itemSize.optional().describe("沿局部Z轴的尺寸。省略时按与width等深处理，长条和薄片应指定"),
  })).max(96).default([]).describe("底面中心，朝+Z，yaw绕Y轴角度。workstation单人控制台，building工业厂房、仓库和设备楼，platform设备平台、塔基，bridge、gantry、pipe横沿X，桥面在半高。road、vessel、rail长沿Z，rail包含双轨和轨枕。strip为发光灯带，orbit环形空间站。含配座、重复最多240件"),
  views: z.array(z.strictObject({
    eye: xyz, target: xyz, fov: z.number().min(10).max(110).describe("垂直视场角，度"),
    move: z.strictObject({
      seconds: z.number().min(0.2).max(120), to: xyz, via: xyz.optional(), aimEnd: xyz.optional(),
    }).optional().describe("需要运镜时直接在主机位填入时长、结束眼位to、可选弧线控制点via和末帧注视点aimEnd。自动生成平滑运镜并按机位顺序接入时间轴。静态参考机位不填"),
    anchors: z.array(z.array(meters).length(5)).min(4).max(24).optional().describe("对应点[X,Y,Z,u,v]，世界米，图内左上为0,0右下为1,1。四格按各自单格归一化"),
  })).min(1).max(4).describe("按参考图顺序，每格一机位，共用同一套空间。坐标均为[x,y,z]"),
});

type Room = z.output<typeof roomSchema>;

// ACT: 单图不确定绝对尺度。保留估计的米制几何，仅以跨深度对应点微调无侧倾相机。
function fitView(view: Room["views"][number], aspect: number, room: Room) {
  const eye = new Vector3().fromArray(view.eye);
  const direction = new Vector3().fromArray(view.target).sub(eye);
  if (direction.lengthSq() < 0.001) throw new Error("机位与目标点不能重合");
  const anchors = (view.anchors ?? []).map(([x, y, z, u, v]) => {
    if (u! < 0 || u! > 1 || v! < 0 || v! > 1) throw new Error("对应点图内坐标须在 0 到 1 之间");
    return { point: new Vector3(x, y, z), u: u!, v: v!, dx: 0, dy: 0 };
  });
  const camera = new PerspectiveCamera(view.fov, aspect, 0.01, 3000);
  const point = new Vector3();
  const values = [...view.eye, Math.atan2(-direction.x, -direction.z), Math.atan2(direction.y, Math.hypot(direction.x, direction.z)), view.fov];
  let shiftY = 0;
  const inside = (room.environment === "interior" || room.environment === "hall") && Math.abs(eye.x) < room.width / 2 && Math.abs(eye.z) < room.depth / 2 && eye.y > 0 && eye.y < room.height;
  function error(shift = anchors.length >= 6) {
    camera.position.fromArray(values);
    camera.rotation.set(values[4]!, values[3]!, 0, "YXZ");
    camera.fov = getCameraFov(getCameraFocalLength(values[5]!, aspect), aspect);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    let sum = 0, offset = 0;
    for (const anchor of anchors) {
      point.copy(anchor.point).project(camera);
      if (point.z > 1 || point.z < -1) return Infinity;
      anchor.dx = (point.x + 1) / 2 - anchor.u;
      anchor.dy = (1 - point.y) / 2 - anchor.v;
      offset += anchor.dy;
    }
    // 建筑摄影常保持竖线平行、地平线偏上。分离镜头移轴与相机俯仰。
    shiftY = shift ? MathUtils.clamp(offset / anchors.length, -0.35, 0.35) : 0;
    for (const { dx, dy } of anchors) {
      const distance = Math.hypot(dx, (dy - shiftY) / aspect);
      // 避免一个误认的角点把整个镜头拉偏。
      sum += distance < 0.035 ? distance ** 2 : 0.07 * distance - 0.035 ** 2;
    }
    return sum / Math.max(anchors.length, 1);
  }
  let best = error(false);
  const before = Math.sqrt(best);
  if (!Number.isFinite(best)) throw new Error("存在位于镜头背后的对应点，请核对视向和前后墙");
  let useShift = false;
  const stride = MathUtils.clamp(direction.length() * 0.035, 0.2, 12);
  const steps = [stride, stride / 2, stride, 0.025, 0.025, 2];
  const limits = [room.width / 2, room.height, room.depth / 2, Infinity, Math.PI / 2, 110];
  for (let pass = 0; anchors.length && pass < 120 && steps[0]! > 0.0003; pass++) {
    const prior = best;
    const adjusted = error();
    if (adjusted < best) { best = adjusted; useShift = true; }
    for (let i = 0; i < values.length; i++) {
      const value = values[i]!;
      let winner = value;
      for (const sign of [-1, 1]) {
        const trial = value + sign * steps[i]!;
        if (i < 3 && inside && (Math.abs(trial) >= limits[i]! || (i === 1 && trial <= 0))) continue;
        if ((i === 4 && Math.abs(trial) > limits[i]!) || (i === 5 && (trial < 10 || trial > 110))) continue;
        values[i] = trial;
        const score = error();
        if (score < best) { best = score; winner = trial; useShift = anchors.length >= 6; }
      }
      values[i] = winner;
    }
    if (prior === best) steps.forEach((step, i) => { steps[i] = step / 2; });
  }
  error(useShift);
  const position = { ...camera.position };
  const target = camera.getWorldDirection(point).multiplyScalar(direction.length()).add(camera.position);
  const frame = { position, target: { x: target.x, y: target.y, z: target.z }, focalLength: getCameraFocalLength(camera.fov, aspect), ...(shiftY ? { shiftY } : {}) };
  const fit = { fov: +camera.fov.toFixed(2), ...(anchors.length ? { anchors: anchors.length, before: +before.toFixed(5), after: +Math.sqrt(best).toFixed(5) } : {}) };
  if (shiftY) camera.setViewOffset(aspect, 1, 0, shiftY, aspect, 1);
  return { frame, fov: camera.fov, fit, camera };
}

const fixtureNames = { screen: "投影幕", dashboard: "监控屏", whiteboard: "白板", door: "门", alarm: "警示灯", poster: "墙面资料", vent: "通风口", window: "窗" };
const propNames = { microphone: "话筒", console: "控制台", folder: "文件夹", cup: "杯子", laptop: "电脑" };

export function buildReferenceRoom(base: SceneDocument, room: Room) {
  const { height } = room;
  let { width, depth } = room;
  const environment = room.environment === "interior" && room.openWalls.length && room.items.some(item => item.kind === "workstation" || item.kind === "planet") ? "hall" : room.environment;
  const enclosed = environment === "interior" || environment === "hall";
  // 岩壁自动围合在所有观察机位与运镜路径外，避免从洞外反拍时整幅只见背板。
  const thickness = Math.min(38, Math.min(width, depth) * 0.2);
  if (environment === "cavern") {
    for (const view of room.views) {
      for (const p of [view.eye, view.move?.via, view.move?.to]) {
        if (!p) continue;
        width = Math.max(width, (Math.abs(p[0]!) + thickness) * 2);
        depth = Math.max(depth, (Math.abs(p[2]!) + thickness) * 2);
      }
    }
  }
  if (enclosed && (Math.max(width, depth) > 95 || height > 90)) throw new Error("封闭室内单跨最多95米、层高最多90米，露天或洞窟使用outdoor或cavern");
  const autoSeat = !room.items.some(item => item.kind === "chair");
  const needsSeat = (item: typeof room.items[number]) => item.kind === "workstation" && (item.seated ?? autoSeat);
  if (room.items.reduce((sum, item) => sum + (needsSeat(item) ? 2 : 1) * (item.repeat?.count ?? 1), 0) > 240) throw new Error("含配座、重复的陈设超过240件，远处请合并为体块");
  const panel = room.panel && Math.max(room.panel, (width + depth) / 114);
  const format = room.format ?? base.film?.format ?? "16:9";
  const objects: SceneObject[] = [];
  function add(name: string, parts: ModelPart[], [x, y, z]: Triple, rotation = 0, role = "prop") {
    const model = asset("room" + crypto.randomUUID(), name, "现代", role === "wall" || role === "roof" ? "建筑" : "道具", parts);
    model.tags = ["referenceRoom", role];
    model.contentTransform = { offset: { x: 0, y: 0, z: 0 }, scale: 1 };
    const object = createSceneObject(model, { x, y, z });
    // 壁挂件使用中心锚点，不能把它的 y 再当成包围盒底面高度。
    delete object.height;
    object.gravityEnabled = false;
    object.rotation.y = rotation;
    objects.push(object);
    return object;
  }
  const walls = {
    front: { name: "前墙", x: 0, z: -depth / 2, angle: 0, span: width },
    back: { name: "后墙", x: 0, z: depth / 2, angle: 180, span: width },
    left: { name: "左墙", x: -width / 2, z: 0, angle: 90, span: depth },
    right: { name: "右墙", x: width / 2, z: 0, angle: -90, span: depth },
  };
  const main = room.views[0]!;
  const windowWall = enclosed && room.frameWindow && room.openWalls.length === 1 && !main.anchors && room.items.some(item => item.kind === "planet")
    ? walls[room.openWalls[0]!] : undefined;
  // 在窗面坐标里求视线。首镜掠过墙角时，先把窗口拉回主构图，保留原来的俯仰与注视距离。
  const eye = new Vector3().fromArray(main.eye);
  const axis = windowWall?.x ? "x" : "z";
  const lateral = axis === "x" ? "z" : "x";
  const inside = Math.abs(eye.x) < width / 2 && Math.abs(eye.z) < depth / 2 && eye.y > 0 && eye.y < height;
  const views = room.views.map((view, index) => {
    if (index || !windowWall || !inside) return fitView(view, filmFormats[format], room);
    const ray = new Vector3().fromArray(view.target).sub(eye);
    const along = Math.sign(ray[lateral]);
    const across = windowWall[axis] - eye[axis];
    const distance = Math.hypot(ray.x, ray.z);
    const far = along * windowWall.span * 0.5 - eye[lateral];
    if (!along || ray[axis] * across < 0 || Math.abs(ray[axis] * far) >= Math.abs(ray[lateral] * across) * 1.1) return fitView(view, filmFormats[format], room);
    const scale = distance / Math.hypot(across, far * 0.82);
    ray[axis] = across * scale;
    ray[lateral] = far * 0.82 * scale;
    return fitView({ ...view, target: ray.add(eye).toArray() }, filmFormats[format], room);
  });
  const trim = "#3e4144";
  const ground = add("地坪", [part("地面", "box", room.floorColor, [0, -0.04, 0], [Math.min(90, width), 0.09, Math.min(90, depth)], undefined, { roughness: enclosed ? 0.4 : 0.92 })], [0, 0, 0], 0, "floor");
  ground.scale.x = Math.max(1, width / 90);
  ground.scale.z = Math.max(1, depth / 90);
  ground.asset.tags!.push(environment);
  const roof = [part("顶面", "box", room.ceilingColor, [0, 0.04, 0], [width, 0.08, depth])];
  if (enclosed && panel) {
    for (let x = panel - width / 2; x < width / 2 - 0.01; x += panel) roof.push(part("纵缝", "box", trim, [x, 0, 0], [0.009, 0.01, depth]));
    for (let z = panel - depth / 2; z < depth / 2 - 0.01; z += panel) roof.push(part("横缝", "box", trim, [0, 0, z], [width, 0.01, 0.009]));
  }
  if (enclosed) add("天花", roof, [0, height, 0], 0, "roof");
  if (enclosed) for (const id of sides) {
    const wall = walls[id];
    if (room.openWalls.includes(id)) {
      const glass = [
        part("下槛", "box", trim, [0, 0.09, 0], [wall.span, 0.18, 0.2]),
        part("顶梁", "box", trim, [0, height - 0.16, 0], [wall.span, 0.32, 0.28]),
        part("扶手", "box", "#888d96", [0, 1.04, 0.56], [wall.span, 0.045, 0.05]),
        part("栏杆", "box", trim, [0, 0.3, 0.56], [wall.span, 0.034, 0.038]),
      ];
      const bays = Math.ceil(wall.span / 5);
      for (let i = 0; i <= bays * 3; i++) {
        const x = wall.span * (i / (bays * 3) - 0.5);
        if (i % 3 === 0) glass.push(part("立柱", "box", trim, [x, height / 2, 0], [0.125, height, 0.19]));
        glass.push(part("立杆", "box", "#707783", [x, 0.52, 0.56], [0.041, 1.04, 0.04]));
      }
      add(wall.name + "观景窗", glass, [wall.x, 0, wall.z], wall.angle, "window");
      continue;
    }
    const parts = [
      part("墙体", "box", room.wallColor, [0, height / 2, -0.04], [wall.span + 0.02, height, 0.08]),
      part("踢脚线", "box", trim, [0, 0.044, 0.008], [wall.span, 0.088, 0.016]),
      part("顶角线", "box", trim, [0, height - 0.02, 0.01], [wall.span, 0.04, 0.025]),
    ];
    if (panel) {
      parts.push(part("腰缝", "box", trim, [0, height * 0.36, 0], [wall.span, 0.005, 0.005]));
      for (let x = panel - wall.span / 2; x < wall.span / 2 - 0.01; x += panel) {
        parts.push(part("拼缝", "box", trim, [x, height / 2, 0], [0.004, height, 0.005]));
      }
      parts.push(part("角柱", "box", trim, [wall.span / 2 - 0.025, height / 2, 0.015], [0.05, height, 0.042]));
    }
    add(wall.name, parts, [wall.x, 0, wall.z], wall.angle, "wall");
  }
  const hall = environment === "hall";
  const size = hall ? 0.28 : Math.min(panel ?? 0.6, 1.2) * 0.95;
  const length = hall ? Math.min(3.2, depth / 3) : size;
  room.lights.forEach(([x, z], i) => {
    if (Math.abs(x!) > width / 2 || Math.abs(z!) > depth / 2) throw new Error("顶灯中心超出天花");
    const parts = [
      part("灯框", "box", trim, [0, -0.012, 0], [size, 0.024, length]),
      part("柔光板", "box", "#e6f1ff", [0, -0.026, 0], [size - 0.04, 0.01, length - 0.04], undefined, { emissive: "#d5e8ff", emissiveIntensity: 2.3 }),
    ];
    for (const sign of [-1, 1]) parts.push(part("隔栅", "box", "#c3c9cd", [sign * size / 6, -0.032, 0], [0.014, 0.01, length]));
    add("顶灯" + (i + 1), parts, [x!, height, z!], 0, "lamp");
  });
  room.fixtures.forEach(({ kind: fixture, wall, at, y, width: w, height: h, color, text }, index) => {
    const kind = hall && fixture === "screen" && room.items.some(item => item.kind === "workstation") ? "dashboard" : fixture;
    const name = fixtureNames[kind] + (index + 1);
    const parts = kind === "dashboard" ? [
      part("屏框", "box", "#202632", [0, 0, 0.06], [w, h, 0.12], undefined, { metalness: 0.46, bevel: 0.025 }),
      part("监控屏", "box", "#ffffff", [0, 0, 0.125], [w * 0.977, h * 0.96, 0.02], undefined, { emissive: color ?? "#a2dbff", emissiveIntensity: 1.35, roughness: 0.24 }),
    ] : fixtureParts(kind, w, h, color ?? (kind === "alarm" ? "#ed1812" : kind === "door" ? "#525154" : "#b2b6bd"));
    if (wall === "ceiling") {
      if (Math.abs(at) + w / 2 > width / 2 || Math.abs(y) + h / 2 > depth / 2) throw new Error(name + "超出天花");
      add(name, parts, [at, height - 0.008, y], 0, "roof").rotation.x = 90;
      return;
    }
    const side = walls[wall];
    if (Math.abs(at) + w / 2 > side.span / 2 + 0.001 || y < h / 2 || y + h / 2 > height + 0.001) throw new Error(name + "超出" + side.name + "，请核对中心与宽高");
    const position: Triple = side.x === 0 ? [at, y, side.z] : [side.x, y, at];
    const object = add(name, parts, position, side.angle, kind);
    if ((kind === "screen" || kind === "dashboard") && text) object.asset.tags!.push(text);
  });
  room.tables.forEach((table, index) => {
    const { x, z, width: w, depth: d, height: h, yaw } = table;
    const angle = MathUtils.degToRad(yaw);
    const position = (u: number, y: number, v: number): Triple => [x + u * Math.cos(angle) + v * Math.sin(angle), y, z - u * Math.sin(angle) + v * Math.cos(angle)];
    const name = "桌" + (index + 1);
    for (const side of [-1, 1]) for (const end of [-1, 1]) {
      const seats = side < 0 ? table.leftSeats : table.rightSeats;
      const [px, , pz] = position(side * (w / 2 + (seats ? 0.46 : 0)), 0, end * (d / 2 + (table.ends ? 0.49 : 0)));
      if (Math.abs(px) > width / 2 || Math.abs(pz) > depth / 2 || h > height) throw new Error(name + "或座位超出房间，请缩短或平移");
    }
    add(name, tableParts(w, d, h, table.color ?? "#885e4a"), [x, 0, z], yaw, "table");
    function chair(label: string, u: number, v: number, face: number) {
      add(name + label, chairParts(0.58, 0.61, 0.96, table.chairColor), position(u, 0, v), yaw + face, "chair");
    }
    for (const sign of [-1, 1]) {
      const count = sign < 0 ? table.leftSeats : table.rightSeats;
      if (count > 1 && d / count < 0.55) throw new Error(name + "侧面过窄，椅子相互重叠");
      for (let i = 0; i < count; i++) chair((sign < 0 ? "左座" : "右座") + (i + 1), sign * (w / 2 + 0.18), d * ((i + 0.5) / count - 0.5), -sign * 90);
      if (table.ends) chair(sign < 0 ? "前座" : "后座", 0, sign * (d / 2 + 0.21), sign < 0 ? 0 : 180);
    }
    table.props.forEach(({ kind, x, z, yaw: turn, color }, i) => {
      if (Math.abs(x) > w / 2 || Math.abs(z) > d / 2) throw new Error(propNames[kind] + "中心超出" + name + "桌面");
      const tint = color ?? (kind === "cup" ? "#d6d4ce" : kind === "folder" ? "#ab987b" : "#26282b");
      add(name + propNames[kind] + (i + 1), deskPropParts(kind, tint), position(x, h, z), yaw + turn);
    });
  });
  for (const item of [...room.items].sort((a, b) => Number(!!a.fromGate) - Number(!!b.fromGate))) {
    const { name, repeat, pin, centerPin, color = "#666669" } = item;
    let { depth: itemDepth = item.width, yaw } = item;
    let kind = item.kind;
    // ACT: 仅细化明确命名的整栋工业建筑与基座。保留其边界和锚点，门洞、墙板等局部件仍按原几何摆放。
    if (!enclosed && kind === "box" && Math.min(item.width, itemDepth) >= 5) {
      if (item.height >= 3 && /(?:厂房|库房|仓库|机房|设备楼|附属楼|车间|料棚|warehouse|factory)[A-Za-z\d一二三四]*$/i.test(name)) kind = "building";
      else if (item.height >= 1 && /(?:塔基|基座|台基|底座|外环台|平台)[上下A-Za-z\d一二三四]*$/.test(name)) kind = "platform";
    }
    let { x, y, z } = item;
    let gate: SceneObject | undefined;
    if (item.fromGate) {
      if ((kind !== "rail" && kind !== "road") || repeat || centerPin) throw new Error(name + "从门洞铺设只支持单条轨道或道路，另一端用x,z或pin指定");
      const matches = objects.filter(o => o.name === item.fromGate && ["bulkhead", "hangar"].includes(o.asset.tags?.[1] ?? ""));
      if (matches.length !== 1) throw new Error(name + "需要唯一的起点门洞，请核对名称 " + item.fromGate);
      gate = matches[0]!;
      y = gate.position.y;
    }
    if (centerPin) {
      if (pin) throw new Error(name + "的底部落点和悬空中心只能选一种");
      const u = centerPin[0]!, v = centerPin[1]!, distance = centerPin[2]!;
      if (u < 0 || u > 1 || v < 0 || v > 1 || distance <= 0) throw new Error(name + "的中心坐标须在0到1之间，景深须为正数");
      const camera = views[0]!.camera;
      const ray = new Vector3(u * 2 - 1, 1 - v * 2, 0).unproject(camera).sub(camera.position);
      const point = camera.position.clone().addScaledVector(ray, distance / ray.dot(camera.getWorldDirection(new Vector3())));
      x = point.x;
      y = point.y - item.height / 2;
      z = point.z;
    } else if (pin) {
      const camera = views[0]!.camera;
      const ray = new Vector3(pin[0]! * 2 - 1, 1 - pin[1]! * 2, 0).unproject(camera).sub(camera.position).normalize();
      const distance = (y - camera.position.y) / ray.y;
      if (!(distance > 0 && distance < roomLimit * 2)) throw new Error(name + "落点在地平线外，请核对底高或指定x,z");
      x = camera.position.x + ray.x * distance;
      z = camera.position.z + ray.z * distance;
    }
    if (x === undefined || z === undefined) throw new Error(name + "缺少x,z或首图落点pin");
    if (gate) {
      const start = gate.position;
      itemDepth = Math.hypot(x - start.x, z - start.z);
      if (itemDepth < 0.1 || itemDepth > roomLimit) throw new Error(name + "到门洞的距离应在0.1至" + roomLimit + "米之间");
      yaw = MathUtils.radToDeg(Math.atan2(x - start.x, z - start.z));
      x = (start.x + x) / 2;
      z = (start.z + z) / 2;
    }
    if (windowWall && inside && !pin && (kind === "planet" || kind === "orbit")) {
      const ray = new Vector3(x, y + item.height / 2, z).sub(eye);
      const distance = ray.length();
      const t = (windowWall[axis] - eye[axis]) / ray[axis];
      if (t > 0 && t < 1) {
        const hit = ray.clone().multiplyScalar(t).add(eye);
        const half = windowWall.span * 0.5;
        hit[lateral] = MathUtils.clamp(hit[lateral], -half * 0.76, half * 0.76);
        if (hit.y < 1 || hit.y > height - 0.45) hit.y = height * (kind === "planet" ? 0.56 : 0.68);
        const center = hit.sub(eye).setLength(distance).add(eye);
        x = center.x;
        y = center.y - item.height / 2;
        z = center.z;
      }
    }
    const landscape = landmarks.find(value => value === kind);
    const equipment = industrialKinds.find(value => value === kind);
    // 地标用十米归一化网格，工业件按实际米制编制。大尺度由物体承担，避免部件超过几何校验范围。
    const localLimit = landscape && kind !== "planet" ? 900 : 80;
    const factor = Math.max(1, Math.max(item.width, item.height, itemDepth) / localLimit);
    const w = item.width / factor, h = item.height / factor, d = itemDepth / factor;
    const step = repeat?.step ?? [0, 0, 0];
    if (repeat && !step.some(Boolean)) throw new Error(name + "重复摆放的步长不能全为零");
    for (let i = 0; i < (repeat?.count ?? 1); i++) {
      const parts = kind === "chair" ? chairParts(w, d, h, color)
        : kind === "sphere" || kind === "cylinder" ? [part(name, kind, color, [0, h / 2, 0], [w, h, d])]
        : kind === "box" || kind === "strip" ? [part(name, "box", color, [0, h / 2, 0], [w, h, d], undefined, kind === "strip" ? { emissive: color, emissiveIntensity: 2.6 } : { bevel: 0.012 })]
        : equipment ? industrialParts(equipment, w, h, d, color)
        : landmarkParts(landscape!, w, h, d, color, objects.length);
      const location: Triple = [x + i * step[0]!, y + i * step[1]!, z + i * step[2]!];
      if (Math.max(...location.map(Math.abs)) > roomLimit * 2) throw new Error(name + "超出布景范围，检查单位和重复间距");
      const object = add(repeat ? name + (i + 1) : name, parts, location, yaw, kind);
      object.scale = { x: factor, y: factor, z: factor };
      if (needsSeat(item)) {
        const angle = MathUtils.degToRad(item.yaw);
        const offset = itemDepth / 2 + 0.24;
        const seat: Triple = [location[0] + Math.sin(angle) * offset, location[1], location[2] + Math.cos(angle) * offset];
        add(object.name + "座椅", chairParts(0.57, 0.58, 1.02, "#303137"), seat, item.yaw + 180, "chair");
      }
    }
  }
  if (environment === "cavern") {
    for (const side of Object.values(walls)) {
      const span = side.span * 1.2;
      const rocks = landmarkParts("ridge", Math.min(900, span), height * 1.45, thickness, "#393641", objects.length);
      // 岩脊轮廓之间留有空隙，外层背板遮住反拍时透出的天际线。
      const backing = part("岩层背板", "box", "#232431", [0, 1, -0.01], [10, 2, 0.02]);
      const wall = add(side.name + "深处岩层", [backing], [side.x, 0, side.z], side.angle, "ridge");
      wall.scale = { x: span / 10, y: height, z: 1 };
      add(side.name + "岩脊", rocks, [side.x, 0, side.z], side.angle, "ridge").scale.x = Math.max(1, span / 900);
    }
  }
  let start = 0;
  const cameras = views.map(({ frame }, i) => {
    const camera = { id: "roomView" + crypto.randomUUID(), name: "参考·" + (i + 1), frame };
    const move = room.views[i]!.move;
    if (!move) return camera;
    const point = (v: number[]) => ({ x: v[0]!, y: v[1]!, z: v[2]! });
    const path = [frame.position, ...(move.via ? [point(move.via)] : []), point(move.to)];
    const end = start + move.seconds;
    const shot = { id: crypto.randomUUID(), start, end, frame, path, ...(move.aimEnd ? { aimEnd: point(move.aimEnd) } : {}) };
    start = end;
    return { ...camera, shots: [shot] };
  });
  const { position, target, shiftY } = cameras[0]!.frame;
  const night = environment === "cavern" || room.items.some(item => item.kind === "planet");
  const document: SceneDocument = {
    ...base, film: { ...base.film, format }, objects: [...base.objects, ...objects], cameras: [...(base.cameras ?? []), ...cameras],
    ...(!base.objects.length && night ? { time: { ...getSceneTime(base), hour: 0 } } : {}),
    view: { position, target, fov: views[0]!.fov, ...(shiftY ? { shiftY } : {}) }, gridVisible: false, display: { axesVisible: false, shadowsEnabled: true },
    ...(room.haze ? { atmosphere: { ...room.haze, enabled: true, intensity: 1, weatherInfluence: 0 } } : {}),
    weather: { condition: "clear", timeOfDay: night ? "night" : "day", wind: 0, intensity: 0, lighting: environment === "outdoor" ? {
      sunIntensity: 3.9, sunAzimuth: 201, sunElevation: 39, skyIntensity: 2.2, ambientIntensity: 0.72, ambientColor: "#c9dbff", exposure: 1.1,
    } : environment === "cavern" ? {
      sunIntensity: 2.5, sunAzimuth: 160, sunElevation: 62, sunColor: "#c7d8ff", skyIntensity: 1.15, ambientIntensity: 0.94, ambientColor: "#b8b5be", exposure: 1.19,
    } : hall ? {
      sunIntensity: 1.45, sunAzimuth: 0, sunElevation: 14, skyIntensity: 0.95, ambientIntensity: 1.35, ambientColor: "#e4edff", exposure: 1.19,
    } : {
      sunIntensity: 0, skyIntensity: 0.32, ambientIntensity: 0.82, ambientColor: "#fff6f2", exposure: 0.97, weatherInfluence: 0,
    } },
  };
  return { document, objects, cameras, fits: views.map(view => view.fit) };
}
