import { ring, type ModelPart } from "./assetModelParts";
import { bars, box, cord, cup, cylinder, plate, rod } from "./masterObjects/parts";

const black = "#202226";
const steel = "#a5a7a8";
const chrome = { metalness: 0.65, roughness: 0.24 };

export function tableParts(width: number, depth: number, height: number, color: string): ModelPart[] {
  const thickness = Math.min(height * 0.065, 0.045);
  const under = height - thickness;
  const leg = Math.min(0.044, width * 0.08, depth * 0.08);
  const parts: ModelPart[] = [
    { ...box("桌面", [0, height - thickness * 0.39, 0], [width, thickness * 0.78, depth], color), bevel: 0.012, roughness: 0.37 },
    { ...box("封边底板", [0, under + thickness * 0.11, 0], [width * 0.997, thickness * 0.22, depth * 0.997], "#413731"), bevel: 0.004 },
  ];
  // 长边沿 X 或 Z 都将承重板留在短边内侧，四面留出座位的膝部空间。
  const span = Math.min(width, depth), length = Math.max(width, depth);
  const panel = (name: string, y: number, end: number, w: number, h: number, d: number, tint: string) =>
    width <= depth ? box(name, [0, y, end], [w, h, d], tint) : box(name, [end, y, 0], [d, h, w], tint);
  if (length > 1.8) {
    parts.push(panel("拼缝", height - 0.001, 0, 0.004, 0.003, length * 0.99, "#554137"));
    parts.push(panel("线槽", under - leg, 0, span * 0.18, leg * 2, length * 0.68, black));
  }
  for (const side of [-1, 1]) {
    const end = length * side * 0.34;
    parts.push(panel("支承横梁", under - leg / 2, end, span * 0.8, leg, leg * 1.25, black));
    parts.push(panel("挡板", under * 0.5, end, span * 0.64, under * 0.9, leg * 0.75, "#413f3c"));
    for (const sign of [-1, 1]) {
      const x = width <= depth ? sign * span * 0.32 : end, z = width <= depth ? end : sign * span * 0.32;
      parts.push({ ...box("钢支脚", [x, under * 0.51, z], [leg, under * 0.98, leg], black), bevel: 0.004, metalness: 0.32 });
      parts.push(cylinder("调平脚垫", [x, under * 0.012, z], [leg * 1.45, under * 0.024, leg * 1.45], "#161616"));
    }
  }
  return parts;
}

export function chairParts(width: number, depth: number, height: number, color: string): ModelPart[] {
  const radius = width * 0.021;
  const parts: ModelPart[] = [
    { ...box("软包坐面", [0, height * 0.44, depth * 0.09], [width * 0.85, height * 0.085, depth * 0.8], color), bevel: 0.036 },
    { ...box("坐面底壳", [0, height * 0.393, depth * 0.08], [width * 0.83, height * 0.034, depth * 0.75], black), bevel: 0.014 },
    { ...box("倾斜靠背", [0, height * 0.72, -depth * 0.36], [width * 0.85, height * 0.554, depth * 0.127], color, [-9, 0, 0]), bevel: 0.035 },
    { ...box("靠背护壳", [0, height * 0.708, -depth * 0.419], [width * 0.82, height * 0.532, depth * 0.044], black, [-9, 0, 0]), bevel: 0.013 },
  ];
  // 同一根钢管从扶手前端折向地面，经后横梁接到另一侧。
  const rail = (side: number): [number, number, number][] => {
    const x = side * width * 0.444;
    return [
      [x, height * 0.65, -depth * 0.28], [x, height * 0.65, depth * 0.24], [x, height * 0.64, depth * 0.32],
      [x, height * 0.59, depth * 0.365], [x, height * 0.39, depth * 0.38], [x, height * 0.08, depth * 0.43],
      [x, radius * 1.6, depth * 0.37], [x, radius, depth * 0.28], [x, radius, -depth * 0.32],
      [x * 0.96, radius, -depth * 0.4], [x * 0.8, radius, -depth * 0.435],
    ];
  };
  parts.push({ ...cord("弯管悬臂椅架", [...rail(-1), ...rail(1).reverse()], radius, steel), ...chrome });
  for (const side of [-1, 1]) {
    const x = side * width * 0.444;
    parts.push({ ...box("软垫扶手", [x, height * 0.666, 0], [width * 0.112, height * 0.046, depth * 0.53], color), bevel: 0.017 });
    parts.push({ ...cord("靠背连接架", [
      [x, height * 0.65, -depth * 0.25], [x, height * 0.65, -depth * 0.36], [x * 0.91, height * 0.65, -depth * 0.412],
      [x * 0.9, height * 0.453, -depth * 0.35], [x * 0.9, height * 0.39, -depth * 0.29], [x * 0.9, height * 0.39, depth * 0.376],
      [x, height * 0.39, depth * 0.38],
    ], radius * 0.86, steel), ...chrome });
  }
  return parts;
}

export function deskPropParts(kind: "microphone" | "console" | "folder" | "cup" | "laptop", color: string): ModelPart[] {
  switch (kind) {
    case "microphone": return [
      { ...box("话筒底座", [0, 0.022, 0], [0.165, 0.044, 0.128], color), bevel: 0.008 },
      cylinder("支架接头", [0, 0.053, 0], [0.022, 0.02, 0.022], black),
      cord("鹅颈", [[0, 0.05, 0], [0, 0.14, 0.012], [0, 0.228, 0.067], [0, 0.264, 0.114]], 0.004, black),
      { ...rod("话筒", [0, 0.258, 0.107], [0, 0.3, 0.16], 0.026, color), bevel: 0.011 },
      box("按键", [0, 0.045, 0.04], [0.035, 0.004, 0.018], "#5d6264"),
    ];
    case "console": return [
      plate("坡面外壳", [0, 0, 0], [[-0.083, 0], [-0.083, 0.018], [0.058, 0.071], [0.083, 0.071], [0.083, 0]], 0.204, color, [0, 90, 0]),
      box("显示窗", [0, 0.056, -0.026], [0.157, 0.006, 0.064], "#39484d", [20.6, 0, 0]),
      ...bars("控制键", 5, [0, 0.032, 0.04], 0.144, [0.022, 0.007, 0.022], 0, "#666b6c").map(key => ({ ...key, rotation: { x: 20.6, y: 0, z: 0 } })),
    ];
    case "folder": return [
      box("封底", [0, 0.001, 0], [0.328, 0.002, 0.24], color),
      box("纸页", [0.004, 0.006, -0.004], [0.305, 0.008, 0.223], "#dcd9cb", [0, 2, 0]),
      box("封面", [-0.013, 0.011, 0.014], [0.302, 0.002, 0.211], color),
      box("标签", [-0.097, 0.0125, -0.044], [0.075, 0.001, 0.03], "#bcb9ac"),
    ];
    case "cup": return [cup("杯身", [0, 0, 0], 0.04, 0.102, color), ring("卷边", color, 0.042, 0.006, 0.101, 0.004)];
    case "laptop": return [
      { ...box("终端底座", [0, 0.008, 0], [0.278, 0.016, 0.19], color), bevel: 0.005 },
      ...bars("键盘", 4, [0, 0.018, -0.023], 0.076, [0.25, 0.004, 0.019], 2, black),
      box("触控板", [0, 0.016, 0.058], [0.084, 0.002, 0.047], "#50555b"),
      { ...box("屏幕外框", [0, 0.096, -0.107], [0.278, 0.171, 0.011], color, [-14, 0, 0]), bevel: 0.004 },
      box("屏幕", [0, 0.097, -0.101], [0.261, 0.15, 0.003], "#334450", [-14, 0, 0]),
    ];
  }
}
