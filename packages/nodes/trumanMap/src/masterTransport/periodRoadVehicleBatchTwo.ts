import { ring, type ModelPart, type Triple } from "../assetModelParts";
import { polygon } from "../masterNature/shared";
import { ball, box, cylinder, strut, transportColors, wheel, type TransportDefinition } from "./parts";
import { panel } from "./everydayPassengerVehicleBatchOne";
import { periodBody, periodCabin, periodFenders, periodGear, periodSides, periodSteering, periodTrim } from "./periodRoadVehicleBatchOne";

function roadsterPanels(color: string) {
  // 长发动机盖中央隆起，两侧翼子板在前后轮上方各自抬高，车门处收腰。
  const crest = (t: number) => Math.exp(-t * t);
  const arches = (z: number) => crest((z + 1.17) / 0.59) + crest((z - 1.17) / 0.53);
  const halfWidth = (z: number) => 0.672 + 0.069 * arches(z);
  const deckHeight = (x: number, z: number) => {
    const belt = z < -0.35 ? 0.89 + 0.078 * (z + 0.35) : z < 0.85 ? 0.89 : 0.89 - 0.111 * (z - 0.85);
    const fender = 0.114 * arches(z) * crest((Math.abs(x) - 0.81) / 0.205);
    const scoop = 0.052 * crest(x / 0.29) * crest((z + 1.16) / 0.52);
    return belt + fender + scoop - 0.038 * x ** 8;
  };
  const hood = (x: number, v: number, lift = 0): Triple => {
    const z = -0.35 - (1.7 - 0.19 * x ** 4) * (1 - v);
    return [x * halfWidth(z), deckHeight(x, z) + lift, z];
  };
  const parts = [
    periodBody("窄底车架与下沉式座舱地板", [[-2.01, 0.46, 0.42, 0.53], [-1.54, 0.55, 0.37, 0.61], [-0.35, 0.58, 0.37, 0.69], [0.85, 0.58, 0.37, 0.69], [1.62, 0.54, 0.37, 0.58], [1.98, 0.46, 0.42, 0.52]], color),
    panel("与尖收船尾不同的长平机罩及短宽平尾车体", color, 24, 14, (u, v) => hood(2 * u - 1, v)),
    panel("双座后方短尾行李厢盖", color, 20, 9, (u, v) => {
      const x = 2 * u - 1, z = 0.85 + v * (1.15 - 0.14 * x ** 4);
      return [x * halfWidth(z), deckHeight(x, z), z];
    }),
    box("接合后甲板与座舱地板的后隔板", [0, 0.78, 0.87], [1.32, 0.21, 0.058], color),
  ];
  for (const end of [-1, 1]) {
    parts.push(panel(end < 0 ? "圆收低鼻进气前围" : "短尾行李厢垂直后围", color, 24, 6, (u, v) => {
      const x = 2 * u - 1, z = end < 0 ? -2.05 + 0.19 * x ** 4 : 2 - 0.14 * x ** 4;
      return [x * (halfWidth(z) - 0.052 * (1 - v) ** 3), 0.37 + (deckHeight(x, z) - 0.37) * v, z - end * 0.045 * (1 - v) ** 2];
    }));
    parts.push(panel("沿车头车尾包角的镀铬保险杠", transportColors.trim, 20, 3, (u, v) => {
      const x = 2 * u - 1;
      return [x * 0.704, 0.417 + 0.063 * v, end * (2.065 + 0.023 * Math.sin(Math.PI * v) - 0.21 * x ** 4) - (end < 0 ? 0.05 : 0)];
    }));
  }
  const stations: [number, number][] = [[-1.86, 0.37]];
  for (const center of [-1.17, 1.17]) {
    for (let i = 0; i <= 20; i++) {
      const angle = (i / 20 - 0.5) * Math.PI;
      stations.push([center + 0.36 * Math.sin(angle), 0.37 + 0.285 * Math.cos(angle)]);
    }
    if (center < 0) stations.push([-0.35, 0.37], [0, 0.37], [0.44, 0.37]);
  }
  stations.push([1.86, 0.37]);
  for (const side of [-1, 1]) {
    parts.push(
      panel("低腰敞篷跑车整体门槛和真实轮拱侧围", color, stations.length - 1, 6, (u, v) => {
        const [z, low] = stations[Math.round(u * (stations.length - 1))]!;
        const y = low + (deckHeight(1, z) - low) * v;
        const level = (y - 0.37) / (deckHeight(1, z) - 0.37);
        return [side * (halfWidth(z) + 0.026 * Math.sin(level * Math.PI) - 0.052 * (1 - level) ** 3), y, z];
      }),
      panel("座舱开口两侧圆滑回折的车门肩线", color, 12, 3, (u, v) => {
        const z = -0.35 + 1.2 * u, x = 1 - 0.14 * v;
        return [side * x * halfWidth(z), deckHeight(x, z), z];
      }),
      box("座椅外侧的软包内门板", [side * 0.596, 0.77, 0.25], [0.056, 0.24, 1.2], transportColors.dark),
    );
    for (let i = 0; i < 6; i++) {
      parts.push(panel("机盖两侧分列的散热百叶", "#384f49", 4, 1, (u, v) =>
        hood(side * (0.31 + 0.2 * u), 0.58 + i * 0.041 + 0.017 * v, 0.007 + 0.012 * v)));
    }
  }
  return parts;
}

function classicRoadster(): ModelPart[] {
  const color = "#5c7464", trim = transportColors.trim;
  const glass = (u: number, v: number): Triple => {
    const x = 2 * u - 1;
    return [x * (0.56 - 0.04 * v), 0.91 + 0.44 * v, -0.35 + 0.3 * v - 0.047 * (1 - x * x)];
  };
  const parts = [
    ...periodGear(0.29, 1.40, -1.17, 1.17),
    ...roadsterPanels(color),
    ...periodSteering([-0.30, 1.14, 0.0], [-0.30, 0.90, -0.30], 0.15),
    cylinder("横置椭圆进气口深色格栅", [0, 0.604, -2.046], [0.795, 0.068, 0.215], "#233036", [90, 0, 0]),
    ring("椭圆散热格栅镀铬外圈", trim, 0.5, 0.043, 0, 0.05, { position: { x: 0, y: 0.604, z: -2.075 }, rotation: { x: 90, y: 0, z: 0 }, scale: { x: 0.83, y: 0.65, z: 0.247 } }),
    { ...box("开放座舱与前风挡根部实际相接的窄仪表台", [0, 0.838, -0.33], [1.2, 0.18, 0.2], transportColors.dark), bevel: 0.043 },
    { ...panel("低位敞篷座舱前方整幅后倾前风挡", transportColors.glass, 14, 3, glass), opacity: 0.4, roughness: 0.15 },
    panel("两根斜边柱之间连续承接玻璃的风挡上横梁", trim, 14, 1, (u, v) => glass(u, 0.965 + v * 0.06)),
  ];
  for (let i = -6; i <= 6; i++) parts.push(box("格栅内置镀铬竖条", [0.057 * i, 0.604, -2.084], [0.012, 0.21 * Math.sqrt(1 - (i / 6.8) ** 2), 0.014], trim));
  for (const side of [-1, 1]) {
    const x = side * 0.3;
    parts.push(
      ball("与前翼子板融合的圆形灯罩", [side * 0.543, 0.735, -1.85], [0.301, 0.281, 0.436], color),
      cylinder("前照灯镀铬灯圈", [side * 0.543, 0.735, -2.032], [0.243, 0.09, 0.243], trim, [90, 0, 0]),
      ball("前照灯微凸玻璃", [side * 0.543, 0.735, -2.078], [0.203, 0.069, 0.203], "#efe8d1"),
      cylinder("圆形琥珀转向灯", [side * 0.54, 0.553, -1.991], [0.085, 0.081, 0.085], "#d28c4e", [90, 0, 0]),
      cylinder("短尾双圆刹车灯", [side * 0.49, 0.622, 1.96], [0.133, 0.083, 0.133], "#a14740", [90, 0, 0]),
      box("前保险杠连接支座", [side * 0.4, 0.446, -2.024], [0.055, 0.06, 0.2], transportColors.dark),
      box("后保险杠连接支座", [side * 0.4, 0.446, 1.977], [0.055, 0.06, 0.2], transportColors.dark),
      strut("从仪表台承接到风挡上横框的短斜边柱", [side * 0.57, 0.89, -0.35], [side * 0.53, 1.36, -0.05], 0.035, trim),
      strut("风挡外侧的圆镜支臂", [side * 0.592, 0.9, -0.32], [side * 0.715, 1.008, -0.3], 0.018, trim),
      cylinder("双侧圆形后视镜", [side * 0.715, 1.008, -0.3], [0.117, 0.044, 0.117], trim, [90, side * -14, 0]),
      box("双座下方独立滑轨座架", [x, 0.747, 0.43], [0.34, 0.121, 0.38], transportColors.dark),
      { ...box("与乘员舱底部实际相接的单独桶形座垫", [x, 0.864, 0.43], [0.46, 0.165, 0.55], "#855437"), bevel: 0.066 },
      { ...box("接在各自座垫后缘的独立短靠背", [x, 1.126, 0.67], [0.445, 0.534, 0.14], "#855437", [12, 0, 0]), bevel: 0.064 },
      panel("皮面座椅两侧包裹腰肩的立体衬垫", "#a37150", 12, 6, (u, v) => {
        const t = 2 * u - 1;
        return [x + t * (0.205 - 0.044 * v), 0.935 + 0.415 * v - 0.024 * t ** 4, 0.556 + 0.088 * v - 0.084 * t ** 4];
      }),
      box("贴合低腰双门实体的外开门把手", [side * 0.72, 0.823, 0.62], [0.06, 0.03, 0.15], trim),
    );
  }
  return parts;
}

export const periodRoadVehicleBatchTwo: TransportDefinition[] = [
  { name: "双尖尾鳍宽体四门轿车", theme: "现代", tags: ["汽车", "影视", "生活常见", "年代车", "尾鳍四门轿车", "宽大前后围", "后翼子板上扬尾鳍", "长三厢乘员车体"], create: () => {
    const color = "#7a9b9c", parts: ModelPart[] = [
      ...periodGear(0.37, 1.93, -1.65, 1.7),
      ...periodSides("宽尾鳍轿车保留真实轮拱的整体侧围", [[-2.85, 1.04], [-1.25, 1.15], [1.65, 1.15], [2.85, 1.08]], [-1.65, 1.7], 0.37, 0.93, color),
      periodBody("带宽平前机盖和长后备箱的整体三厢下车身", [[-2.85, 0.77, 0.52, 1.04], [-1.25, 0.83, 0.52, 1.15], [1.65, 0.83, 0.52, 1.15], [2.85, 0.80, 0.52, 1.08]], color),
      ...periodCabin("低腰宽体四门座舱", [[-1.25, 1.15], [-0.72, 1.85], [0.9, 1.84], [1.65, 1.15]], [[[-1.1, 1.25], [-0.66, 1.73], [0.15, 1.73], [0.15, 1.25]], [[0.28, 1.25], [0.28, 1.73], [0.82, 1.73], [1.40, 1.25]]], 0.80, "#d8d7ca"),
      ...periodTrim(-2.85, 2.85, 0.97, 1.03, 0.91, 1.20),
    ];
    for (const side of [-1, 1]) {
      const fin = polygon("从后翼子板实体连续升起的尖高尾鳍", color, [[1.1, 1.08], [2.45, 1.50], [2.85, 1.37], [2.85, 1.0]], 0.10, [side * 0.91 - 0.05, 0, 0]); fin.rotation = { x: -90, y: 0, z: -90 }; parts.push(fin,
        cylinder("宽前围四圆灯中的内侧实体灯座", [side * 0.34, 1.03, -2.87], [0.22, 0.12, 0.22], transportColors.trim, [90, 0, 0]),
        box("四门车前门与腰线接合的独立把手", [side * 0.95, 1.075, 0.04], [0.07, 0.04, 0.20], transportColors.trim),
        box("四门车后门与腰线接合的独立把手", [side * 0.95, 1.075, 1.2], [0.07, 0.04, 0.20], transportColors.trim),
      );
    }
    return parts;
  } },
  { name: "圆拱车顶后置发动机双门小轿车", theme: "现代", tags: ["汽车", "影视", "生活常见", "年代车", "圆顶双门小轿车", "后置发动机舱", "高拱分段车顶", "短前行李舱"], create: () => {
    const color = "#afa78c", parts: ModelPart[] = [
      ...periodGear(0.285, 1.34, -1.20, 1.20),
      ...periodSides("圆顶小轿车保留实际轮拱的窄腰侧围", [[-2.0, 0.79], [-1.2, 0.90], [1.4, 0.90], [2.0, 0.75]], [-1.20, 1.20], 0.285, 0.70, color),
      ...periodFenders([-1.20, 1.20], 0.285, 1.34, color),
      periodBody("短前行李舱和后发动机舱下部的连续圆收车体", [[-2.0, 0.48, 0.40, 0.79], [-1.2, 0.55, 0.40, 0.90], [1.4, 0.55, 0.40, 0.90], [2.0, 0.48, 0.40, 0.75]], color),
      ...periodCabin("由前风挡连续拱起并圆收到后机盖的窄双门舱", [[-1.2, 0.90], [-0.75, 1.45], [-0.1, 1.58], [0.65, 1.46], [1.4, 0.90]], [[[-1.08, 1.02], [-0.68, 1.35], [-0.05, 1.45], [0.05, 1.45], [0.05, 1.02]], [[0.17, 1.02], [0.17, 1.45], [0.58, 1.35], [1.12, 1.02]]], 0.60, color),
      ...periodTrim(-2.0, 2.0, 0.70, 0.79, 0.30, 0.66),
    ];
    for (let index = 0; index < 5; index++) { const z = 1.48 + index * 0.10, top = 0.90 - (z - 1.4) * 0.25; parts.push(box("后发动机盖上与盖板实际接合的外凸散热百叶片", [0, top - 0.003, z], [0.76, 0.035, 0.035], transportColors.trim)); }
    for (const side of [-1, 1]) parts.push(box("短双门侧围实体上的单独外把手", [side * 0.72, 0.85, 0.30], [0.07, 0.035, 0.16], transportColors.trim));
    return parts;
  } },
  { name: "短平尾长机罩古典双座敞篷跑车", theme: "现代", tags: ["汽车", "影视", "生活常见", "年代车", "古典双座敞篷跑车", "短平后行李箱", "低腰长机罩", "独立双座低前风挡"], create: classicRoadster },
  { name: "长机罩短尾斜背肌肉双门轿跑车", theme: "现代", tags: ["汽车", "影视", "生活常见", "年代车", "肌肉双门轿跑车", "长鼻短尾", "后移低矮乘员舱", "宽肩斜背后窗"], create: () => {
    const color = "#9a7656", parts: ModelPart[] = [
      ...periodGear(0.33, 1.65, -1.48, 1.32),
      ...periodSides("肌肉轿跑宽肩门板和实际开敞轮拱侧围", [[-2.5, 0.86], [-0.75, 1.01], [1.50, 1.01], [2.3, 0.94]], [-1.48, 1.32], 0.33, 0.80, color),
      periodBody("低长前机罩连接短后行李台的整幅轿跑车体", [[-2.5, 0.68, 0.44, 0.86], [-0.75, 0.72, 0.44, 1.01], [1.50, 0.73, 0.44, 1.01], [2.3, 0.68, 0.44, 0.94]], color),
      periodBody("在长机罩上实际连根隆起的短中央动力包", [[-1.85, 0.22, 0.90, 0.96], [-0.90, 0.30, 0.98, 1.08]], color),
      ...periodCabin("后移短顶宽肩斜背双门舱", [[-0.60, 1.01], [-0.15, 1.43], [0.55, 1.43], [1.50, 1.01]], [[[-0.47, 1.10], [-0.09, 1.35], [0.43, 1.35], [0.43, 1.10]], [[0.55, 1.10], [0.55, 1.34], [1.22, 1.10]]], 0.69, color),
      ...periodTrim(-2.50, 2.30, 0.82, 0.78, 0.46, 0.81),
    ];
    for (const side of [-1, 1]) parts.push(cylinder("宽前围内侧的第二枚真实圆灯座", [side * 0.26, 0.78, -2.52], [0.19, 0.13, 0.19], transportColors.trim, [90, 0, 0]), box("长双门后缘与门皮相接的短外把手", [side * 0.825, 0.94, 0.72], [0.07, 0.035, 0.17], transportColors.trim));
    return parts;
  } },
  { name: "低鼻平顶折线楔形双座跑车", theme: "现代", tags: ["汽车", "影视", "生活常见", "年代车", "折线楔形跑车", "七十年代楔形车体", "低鼻宽肩平车顶", "矩形前后灯"], create: () => {
    const color = "#b7a77e", parts: ModelPart[] = [
      ...periodGear(0.29, 1.65, -1.25, 1.25),
      ...periodSides("楔形跑车低前鼻连续升起的轮拱侧壳", [[-2.2, 0.55], [-0.60, 0.76], [0.90, 0.83], [2.10, 0.73]], [-1.25, 1.25], 0.29, 0.81, color),
      periodBody("从低前鼻到高后肩保持清楚折棱的宽楔形车身", [[-2.20, 0.70, 0.36, 0.55], [-0.60, 0.72, 0.36, 0.76], [0.90, 0.72, 0.36, 0.83], [2.10, 0.70, 0.36, 0.73]], color),
      ...periodCabin("极低短平顶与宽斜前风挡楔形座舱", [[-0.60, 0.76], [-0.10, 1.08], [0.75, 1.08], [1.25, 0.80]], [[[-0.43, 0.86], [-0.07, 1.0], [0.65, 1.0], [0.94, 0.86]]], 0.64, transportColors.dark),
      box("低鼻下方与前围实际相接的窄横保险杠", [0, 0.41, -2.23], [1.7, 0.09, 0.10], transportColors.dark),
      box("方切后围下沿连续的独立窄横保险杠", [0, 0.41, 2.13], [1.7, 0.09, 0.10], transportColors.dark),
    ];
    for (const side of [-1, 1]) parts.push(box("前鼻实体内缘承接的矩形前灯组", [side * 0.45, 0.47, -2.22], [0.40, 0.11, 0.06], transportColors.trim), box("宽平后围上的矩形尾灯组", [side * 0.49, 0.62, 2.12], [0.40, 0.12, 0.06], transportColors.signal), box("低楔侧门上的短嵌入式把手座", [side * 0.835, 0.72, 0.55], [0.06, 0.035, 0.16], transportColors.dark));
    return parts;
  } },
  { name: "前开单门三轮泡泡微型汽车", theme: "现代", tags: ["汽车", "影视", "生活常见", "年代车", "三轮泡泡微型汽车", "前开单门", "双前轮单后轮", "高窄一体弧顶座舱"], create: () => {
    const color = "#8baca5", parts: ModelPart[] = [
      cylinder("两枚前轮之间连续贯通的横向车桥", [0, 0.22, -0.56], [0.07, 1.18, 0.07], transportColors.dark, [0, 0, 90]),
      ...[-1, 1].flatMap(side => wheel([side * 0.59, 0.22, -0.56], 0.22, 0.17)),
      ...wheel([0, 0.24, 0.75], 0.24, 0.17),
      cylinder("贯穿单后轮并实际接到两侧叉臂的短横轴", [0, 0.24, 0.75], [0.06, 0.30, 0.06], transportColors.dark, [0, 0, 90]),
      ...periodSides("泡泡车双前轮轮拱与窄后舱连续侧围", [[-1.15, 0.72], [-0.60, 0.84], [0.20, 0.84], [1.10, 0.65]], [-0.56], 0.22, 0.54, color),
      periodBody("在中央后轮之前抬起底板以留出真实轮舱的窄车体", [[-1.15, 0.36, 0.30, 0.72], [-0.60, 0.47, 0.30, 0.84], [0.20, 0.47, 0.30, 0.84], [0.40, 0.40, 0.57, 0.80], [1.10, 0.25, 0.57, 0.65]], color),
      ...periodCabin("前开门上方连续高拱的泡泡座舱", [[-1.10, 0.72], [-0.93, 1.30], [-0.10, 1.48], [0.60, 1.30], [1.08, 0.65]], [[[-0.80, 0.92], [-0.76, 1.23], [-0.15, 1.37], [0.10, 1.32], [0.10, 0.92]], [[0.23, 0.90], [0.23, 1.28], [0.51, 1.21], [0.74, 0.90]]], 0.50, color),
      box("与座舱腰围实际接合的关闭式正前单门", [0, 0.65, -1.13], [1.02, 0.56, 0.06], "#d7d4c3"),
      cylinder("正前单门左缘与车体相接的纵向铰轴", [-0.48, 0.66, -1.13], [0.065, 0.55, 0.065], transportColors.trim),
      box("前开门右侧的独立外把手", [0.38, 0.65, -1.18], [0.14, 0.035, 0.05], transportColors.trim),
    ];
    for (const side of [-1, 1]) parts.push(strut("从横向前桥实际接入承载底板的悬架杆", [side * 0.30, 0.22, -0.56], [side * 0.30, 0.57, -0.50], 0.05), strut("在单后轮两侧上接抬高底板的真实叉臂", [side * 0.13, 0.24, 0.75], [side * 0.13, 0.60, 0.55], 0.05), cylinder("前开门两侧接入门体的圆形前照灯", [side * 0.42, 0.55, -1.17], [0.16, 0.08, 0.16], transportColors.trim, [90, 0, 0]), box("窄后围上实际接合的独立尾灯", [side * 0.17, 0.63, 1.11], [0.10, 0.09, 0.05], transportColors.signal));
    return parts;
  } },
];
