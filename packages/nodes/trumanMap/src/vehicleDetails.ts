import type { ModelDefinition } from "./modelGeometry";
import { part, type ModelPart, type Triple } from "./assetModelParts";
import { bodyShell, cabin, captainSeats, bench, drivingControls, doorsAndMirrors, panel } from "./masterTransport/everydayPassengerVehicleBatchOne";
import { box, cylinder, strut, transportColors, wheel } from "./masterTransport/parts";

// 沿用原型的轴距和朝向，前后翼子板真正绕开车轮，侧窗和风挡围成可见座舱。
function citySedan() {
  const color = "#778b9a", belt = .945, width = 1.85;
  const parts = bodyShell({ front: -2.125, rear: 2.125, cowl: -1.08, width, bottom: .235, radius: .32,
    axles: [-1.35, 1.35], track: 1.625, tire: .22, belt, frontTop: .806, floorY: .335, floorZ: .04, floorLength: 2.17, color }, "双筋弧面前机盖");
  cabin(parts, { belt, roofY: 1.43, sideX: .866, roofX: .696, posts: [[-1.08, -.51], [.12, .15], [1.26, .809]], color, sillStart: -1.08, sillEnd: 1.26 });
  parts.push(panel("外缘收窄的行李厢盖", color, 14, 5, (u, v) => {
    const t = 2 * u - 1;
    return [.89 * t, belt + .036 * Math.sin(Math.PI * v) * (1 - t * t), 1.26 + .865 * v];
  }), box("后座隔板", [0, .67, 1.02], [1.36, .538, .042], "#394750"),
  box("后窗置物台", [0, .926, 1.14], [1.74, .038, .26], "#48555c"));
  captainSeats(parts, -.277, .36, .51, .415);
  bench(parts, .493, .49, .415, 1.236);
  drivingControls(parts, -.961, .81, 1.72, -.367);
  doorsAndMirrors(parts, width, belt, [-.057, .798], -.929);
  for (const side of [-1, 1]) {
    const x = side * .928;
    parts.push(strut("门缝", [x, .322, .12], [x, .91, .12], .014),
      strut("后门沿轮眉上挑的折边", [x, .346, .895], [x, .768, 1.127], .014),
      strut("后门收边", [x, .768, 1.127], [x, .91, 1.127], .014),
      strut("风挡雨刷", [side * .391 - .281, .986, -1.058], [side * .391 + .277, 1.02, -1.008], .024));
  }
  for (const p of parts) {
    p.position = { x: -p.position.x, y: p.position.y, z: -p.position.z };
    p.rotation = { x: -p.rotation.x, y: 180 + p.rotation.y, z: p.rotation.z };
  }
  return parts;
}

function rescueTruck(parts: ModelPart[]) {
  const dark = transportColors.dark, trim = "#c6cdd0", red = "#b54735";
  for (const p of parts) {
    if (p.name === "消防器材舱" || p.name === "驾驶舱下部") { p.color = red; p.bevel = .08; }
    if (p.name === "车顶警示灯") p.color = "#4672ac";
    if (p.name === "梯端救援斗") { p.position.y = 7.31; p.scale.y = .16; p.color = red; }
  }
  parts.push(box("车头下裙", [0, 1, -3.534], [2.2, .51, .535], red),
    box("前鼻进气中网", [0, 1.53, -3.815], [1.41, .634, .04], dark),
    box("贯通防撞梁", [0, 1.025, -3.86], [2.34, .21, .16], trim),
    box("尾部泵房承重裙板", [0, .896, .8], [2.2, .237, 4.16], dark),
    box("收纳仓顶防滑工作台", [0, 2.157, .8], [2.275, .088, 4.27], trim));
  for (let i = 0; i < 5; i++) parts.push(box("进气导流百叶", [0, 1.295 + .109 * i, -3.846], [1.34, .036, .04], trim));
  for (const side of [-1, 1]) {
    const x = 1.11 * side;
    parts.push(box("前照灯", [side * .895, 1.331, -3.818], [.306, .205, .054], "#f8e7b8"),
      box("侧门车窗", [side * 1.006, 2.687, -2.8], [.03, .924, 1.75], "#658994"),
      box("车门中柱", [side * 1.035, 2.68, -2.517], [.054, 1, .075], dark),
      box("车门反光带", [x, 1.472, -2.815], [.028, .156, 1.927], trim),
      box("踏步", [side * 1.217, .917, -2.001], [.285, .095, .561], trim),
      strut("后视镜支架", [side, 2.89, -3.646], [side * 1.36, 2.79, -3.748], .039),
      box("外后视镜", [side * 1.36, 2.663, -3.748], [.185, .36, .084], dark));
    for (const z of [-1, 2.2]) parts.push(cylinder("液压支腿", [2.62 * side, .427, z], [.208, .702, .208], trim),
      cylinder("支腿承重盘", [2.62 * side, .046, z], [.4, .092, .4], dark));
    for (const z of [-.582, .8, 2.182]) {
      parts.push(box("器材卷帘门框", [x, 1.603, z], [.03, .957, 1.272], dark),
        box("铝合金卷帘门", [x * 1.015, 1.606, z], [.026, .883, 1.191], trim),
        box("卷帘拉手", [x * 1.036, 1.258, z], [.037, .051, .383], dark));
      for (let i = 0; i < 6; i++) parts.push(box("卷帘咬合缝", [x * 1.027, 1.328 + i * .124, z], [.013, .015, 1.187], "#829397"));
    }
    for (const z of [-4, -3.2]) parts.push(box("救援斗立柱", [side * .513, 7.79, z], [.053, .884, .053], trim));
    for (const y of [7.746, 8.2]) parts.push(box("救援斗侧护栏", [side * .513, y, -3.6], [.054, .052, .8], trim),
      box("救援斗横护栏", [0, y, -3.6 + side * .4], [1.026, .052, .054], trim));
    // 斜撑连续连接上、下弦，两端与转台和救援斗相接。
    const rail = (i: number, upper: number): Triple => [side * .45, 2.6 + 4.9 * i / 11 + upper * .283, 1.5 - 5 * i / 11 + upper * .276];
    parts.push(strut("云梯扶手", rail(0, 1), rail(11, 1), .051, trim),
      strut("云梯举升液压缸", [side * .45, 2.49, .94], rail(3, 0), .115, red));
    for (let i = 0; i < 11; i++) parts.push(strut("云梯桁架斜撑", rail(i, i % 2), rail(i + 1, 1 - i % 2), .038, trim));
  }
}

function fleetVehicle(source: ModelPart[], bus: boolean) {
  const parts = source.filter(p => p.name !== "橡胶轮胎" && p.name !== "金属轮毂" && p.name !== "车头灯").map(p => ({ ...p }));
  for (const p of parts) {
    if (p.shape !== "box") continue;
    p.bevel = Math.min(.154, Math.min(p.scale.x, p.scale.y, p.scale.z) * .385);
    if (/侧窗|挡风|前窗/.test(p.name)) p.color = "#526c77";
  }
  const end = bus ? 4.5 : 2.34, y = bus ? .99 : .863, x = bus ? 1.24 : 1.01;
  const dark = transportColors.dark;
  parts.push(box("保险杠", [0, y - .234, end], [x * 1.98, .149, .132], dark),
    box("散热格栅", [0, y, end - .014], [x * 1.18, .295, .066], dark));
  for (const row of [-1, 0, 1]) parts.push(box("前格栅镀铬条", [0, y + row * .077, end + .021], [x * 1.12, .026, .019], "#c2c7cd"));
  for (const side of [-1, 1]) {
    parts.push(box("双光束大灯", [side * x * .792, y, end - .022], [x * .31, .194, .127], "#ece4ba"),
      strut("外后视镜支架", [side * x * .932, 1.828, end - .162], [side * x * 1.177, 1.788, end - .087], .041),
      box("外后视镜", [side * x * 1.175, 1.693, end - .091], [.146, .286, .072], dark));
    for (const z of bus ? [-2.8, 2.8] : [-1.6, 1.55]) {
      const r = bus ? .5 : .39;
      parts.push(...wheel([side * (x + .018), r, z], r, bus ? .29 : .25));
      // 等厚圆弧沿车轴挤出，轮口两端与拱顶保持同样的径向间隙。
      const arch = (radius: number) => Array.from({ length: 16 }, (_, i) => ({
        x: radius * Math.cos(i * Math.PI / 15), y: radius * Math.sin(i * Math.PI / 15),
      }));
      parts.push(part("外翻轮眉", "extrude", dark, [side * (x + .078), r, z], [1, 1, 1], [0, 90, 0], {
        depth: .164, profile: [...arch(r + .061), ...arch(r + .029).reverse()],
      }));
    }
    if (bus) {
      parts.push(box("窗下腰带", [side * 1.243, 1.446, 0], [.026, .096, 8.644], "#ced8d3"));
      for (let i = 0; i < 7; i++) parts.push(box("公交车窗上悬框", [side * 1.284, 2.292, -3.6 + i * 1.16], [.022, .042, 1.03], dark));
    } else {
      parts.push(box("货厢门锁杆", [side * .271, 1.456, -2.35], [.041, 1.564, .038], dark));
      for (let i = 0; i < 6; i++) parts.push(box("货厢加强筋", [side * 1.036, 1.674, -2 + .51 * i], [.048, 1.22, .066], "#bfc4c2"));
    }
  }
  return parts;
}

function locomotive(parts: ModelPart[]) {
  const trim = "#c39d62", dark = "#404447";
  for (const z of [-.576, .178, 1.142, 2.327]) parts.push(cylinder("锅炉箍带", [0, 1.65, z], [1.706, .07, 1.706], trim, [90, 0, 0]));
  parts.push(cylinder("烟箱门框", [0, 1.65, 2.655], [1.582, .123, 1.582], dark, [90, 0, 0]),
    cylinder("烟箱检修盖", [0, 1.65, 2.721], [1.296, .116, 1.296], "#665647", [90, 0, 0]),
    cylinder("烟囱翻唇", [0, 3.536, 1.9], [.652, .118, .652], trim),
    cylinder("车头信号灯", [0, 2.496, 2.63], [.339, .263, .339], "#eeddaa", [90, 0, 0]));
  for (let i = 0; i < 12; i++) parts.push(cylinder("烟箱门栓", [.565 * Math.cos(i * Math.PI / 6), 1.65 + .565 * Math.sin(i * Math.PI / 6), 2.801], [.066, .052, .066], trim, [90, 0, 0]));
  for (const side of [-1, 1]) {
    parts.push(box("驾驶室侧窗框", [side * 1.032, 2.287, -2], [.052, .892, 1.402], trim),
      box("驾驶室侧窗", [side * 1.061, 2.287, -2], [.042, .777, 1.28], dark),
      box("驾驶室窗中柱", [side * 1.084, 2.287, -2], [.044, .81, .071], trim));
    for (const z of [-1.8, 0, 1.8]) for (let i = 0; i < 6; i++) parts.push(box("驱动轮轮辐", [side * 1.159, .58, z], [.042, 1.013, .042], trim, [i * 30, 0, 0]));
  }
}

export function refineVehicles(model: ModelDefinition, id: string): ModelDefinition {
  let parts = [...model.parts];
  if (id === "civicSedan") parts = citySedan();
  if (id === "civicCityBus" || id === "civicDeliveryVan") parts = fleetVehicle(parts, id === "civicCityBus");
  if (id === "steamLocomotive") locomotive(parts);
  if (id === "masterTransport0166") rescueTruck(parts);
  // 共用车轮剖面采用轮径及胎宽作为缩放基准，制动盘装在辐条内侧。
  for (const p of parts.filter(p => p.shape === "lathe" && /^(行走轮|轮胎)$/.test(p.name) && p.scale.x >= .2 && p.position.x !== 0)) {
    const { x, y, z } = p.position, sign = Math.sign(x), r = p.scale.x, w = p.scale.y;
    parts.push(cylinder("通风制动盘", [x - sign * w * .31, y, z], [r * .947, w * .126, r * .947], "#788389", [0, 0, 90]),
      cylinder("轮毂端盖", [x + sign * w * .56, y, z], [r * .234, w * .065, r * .234], "#41505b", [0, 0, 90]));
  }
  return { ...model, parts };
}
