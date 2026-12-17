import { beam, part, type ModelPart } from "./assetModelParts";

const charcoal = "#24282b", steel = "#8b9094";
const brushed = { roughness: 0.45, metalness: 0.46 };
const sides = [-1, 1];

// 贴墙面是局部 z=0，原点在外框中心。宽高由参考图的标注决定，框条厚度按实际米数封顶。
export function fixtureParts(kind: "screen" | "whiteboard" | "door" | "alarm" | "poster" | "vent" | "window", width: number, height: number, color: string): ModelPart[] {
  const parts: ModelPart[] = [];
  const side = Math.min(width, height);
  function panel(name: string, tint: string, x: number, y: number, z: number, w: number, h: number, depth: number, finish: Partial<ModelPart> = {}) {
    parts.push(part(name, "box", tint, [x, y, z], [Math.max(0.001, w), Math.max(0.001, h), depth], [0, 0, 0], finish));
  }
  function sheet(x: number, y: number, z: number, w: number, h: number, tint: string) {
    panel("资料", tint, x, y, z, w, h, 0.003);
    panel("标题栏", "#56616a", x, y + h * 0.34, z + 0.002, w * 0.86, h * 0.09, 0.001);
    for (const [i, length] of [0.8, 0.64, 0.74, 0.46].entries()) {
      panel("记录", "#929699", x + w * (length / 2 - 0.4), y + h * (0.14 - 0.11 * i), z + 0.002, w * length, h * 0.038, 0.001);
    }
    panel("定位夹", charcoal, x, y + h * 0.47, z + 0.005, w * 0.13, h * 0.055, 0.007);
  }

  if (kind === "screen") {
    const trim = Math.min(0.07, side * 0.045);
    panel("黑边", "#111417", 0, -trim * 0.35, 0.043, width * 0.96, height - trim, 0.026);
    panel("投影布", color, 0, -trim * 0.55, 0.059, width * 0.96 - 2 * trim, height - 3.4 * trim, 0.005, { emissive: color, emissiveIntensity: 0.18 });
    panel("幕盒", steel, 0, height / 2 - trim * 0.72, 0.065, width, trim * 1.44, 0.128, { ...brushed, bevel: 0.013 });
    panel("下坠杆", steel, 0, -height / 2 + trim * 0.25, 0.059, width * 0.984, trim * 0.5, 0.047, brushed);
    // 用几何轮廓表示投影标识，保持正反拍时的透视和遮挡。
    const r = side * 0.09;
    for (let i = 0; i < 3; i++) {
      const a = 2 * Math.PI * i / 3;
      const b = a + 2 * Math.PI / 3;
      parts.push(beam("投影标识", "#64737b", [r * Math.sin(a), r * (0.52 + Math.cos(a)), 0.063],
        [r * Math.sin(b), r * (0.52 + Math.cos(b)), 0.063], r * 0.26, 0.002));
    }
    for (let i = 0; i < 3; i++) {
      const a = 2 * Math.PI * i / 3;
      parts.push(beam("标识内框", "#64737b", [0, r * 0.52, 0.064], [r * 0.73 * Math.sin(a), r * (0.52 + 0.73 * Math.cos(a)), 0.064], r * 0.14, 0.002));
    }
  } else if (kind === "whiteboard") {
    const trim = Math.min(0.026, side * 0.034);
    panel("铝框", steel, 0, 0, 0.021, width, height, 0.042, { ...brushed, bevel: 0.008 });
    panel("磁性板面", color, 0, 0, 0.044, width - trim * 2, height - trim * 2, 0.005);
    panel("笔槽", steel, 0, -height / 2 + trim / 2, 0.066, width * 0.97, trim, 0.065, brushed);
    for (const x of sides) for (const y of sides) {
      panel("包角", charcoal, x * (width / 2 - trim), y * (height / 2 - trim), 0.048, trim * 2, trim * 2, 0.012);
    }
    sheet(-0.36 * width, height * 0.24, 0.049, width * 0.18, height * 0.37, "#d3d3cb");
    sheet(-0.34 * width, -height * 0.19, 0.049, width * 0.14, height * 0.32, "#c4c8c9");
    sheet(0.39 * width, 0, 0.049, width * 0.14, height * 0.68, "#cdd1d4");
    panel("平面图", "#d7dbda", 0.04 * width, 0.1 * height, 0.049, width * 0.44, height * 0.48, 0.003);
    for (const x of [-0.14, -0.055, 0.112, 0.21]) panel("轴线", "#909699", width * x, 0.1 * height, 0.051, 0.005, height * 0.37, 0.001);
    for (const y of [-0.08, 0.04, 0.15, 0.28]) panel("轴线", "#909699", width * 0.035, y * height, 0.052, width * 0.35, 0.005, 0.001);
  } else if (kind === "poster") {
    sheet(0, 0, 0.002, width, height, color);
  } else if (kind === "door") {
    const trim = Math.min(side * 0.05, 0.055);
    panel("门套", "#343335", 0, 0, 0.032, width, height, 0.064, brushed);
    panel("门缝", "#15181a", 0, -trim / 2, 0.065, width - trim * 1.7, height - trim, 0.003);
    panel("门板", color, 0, -trim / 2, 0.075, width - trim * 2, height - trim * 1.32, 0.018, { ...brushed, bevel: 0.005 });
    const w = width * 0.19, h = height * 0.286, y = height * 0.166;
    panel("观察窗框", steel, 0, y, 0.096, w + trim, h + trim, 0.031, brushed);
    panel("密封条", charcoal, 0, y, 0.112, w + trim * 0.28, h + trim * 0.28, 0.004);
    panel("夹丝玻璃", "#82918a", 0, y, 0.116, w, h, 0.004, { roughness: 0.23, emissive: "#768a83", emissiveIntensity: 0.15 });
    for (const sign of sides) for (let i = 0; i < 8; i++) {
      const row = y + h * (i / 10 - 0.45);
      parts.push(beam("夹丝", "#434f50", [-sign * w / 2, row, 0.119], [sign * w / 2, row + h * 0.25, 0.119], 0.002, 0.001));
    }
    panel("把手底座", steel, width * 0.35, -height * 0.066, 0.093, width * 0.058, height * 0.115, 0.017, brushed);
    parts.push(part("把手轴", "cylinder", steel, [width * 0.35, -height * 0.055, 0.125], [0.032, 0.056, 0.032], [90, 0, 0], brushed));
    panel("压把", steel, width * 0.282, -height * 0.055, 0.154, width * 0.168, 0.021, 0.03, { ...brushed, bevel: 0.007 });
    const reader = width * 0.59;
    panel("门禁面板", "#171b1d", reader, 0.048 * height, 0.023, 0.096, 0.209, 0.046, { bevel: 0.008 });
    panel("指示条", "#6fd7ba", reader, 0.048 * height + 0.02, 0.048, 0.071, 0.009, 0.004, { emissive: "#53ce99", emissiveIntensity: 1.1 });
    panel("按键区", "#42494e", reader, 0.048 * height - 0.041, 0.048, 0.065, 0.079, 0.005);
    panel("墙面按钮", "#892c23", reader + 0.135, 0.048 * height + 0.047, 0.028, 0.081, 0.112, 0.055, { bevel: 0.004 });
  } else if (kind === "alarm") {
    const z = width * 0.56;
    panel("警灯支架", charcoal, 0, -height * 0.31, z / 2, width * 0.68, height * 0.18, z);
    parts.push(part("灯座", "cylinder", charcoal, [0, -height * 0.375, z], [width, height * 0.25, width], [0, 0, 0], brushed));
    parts.push(part("警示灯罩", "cylinder", color, [0, height * 0.125, z], [width * 0.95, height * 0.75, width * 0.95], [0, 0, 0],
      { bevel: width * 0.125, roughness: 0.23, opacity: 0.58, emissive: color, emissiveIntensity: 1.36 }));
    parts.push(part("发光芯", "sphere", "#fff3c9", [0, height * 0.047, z], [width * 0.44, height * 0.37, width * 0.44], [0, 0, 0],
      { emissive: "#ffcca3", emissiveIntensity: 2.4 }));
    for (const row of [-1, 0, 1]) parts.push(part("反光圈", "cylinder", color, [0, height * (0.13 + row * 0.187), z], [width, height * 0.034, width], [0, 0, 0], { emissive: color, emissiveIntensity: 0.7 }));
  } else if (kind === "vent") {
    panel("风口边框", color, 0, 0, 0.014, width, height, 0.028, brushed);
    panel("风道", "#171a1d", 0, 0, 0.029, width * 0.9, height * 0.9, 0.004);
    for (let i = 0; i < 8; i++) {
      parts.push(part("百叶", "box", color, [0, height * ((i - 3.5) * 0.105), 0.036], [width * 0.9, Math.min(0.12, height * 0.069), 0.009], [24, 0, 0], brushed));
    }
  } else {
    const trim = Math.min(0.054, side * 0.06);
    panel("窗框", charcoal, 0, 0, 0.023, width, height, 0.046, brushed);
    panel("磨砂窗", color, 0, 0, 0.048, width - 2 * trim, height - 2 * trim, 0.008, { roughness: 0.34, emissive: color, emissiveIntensity: 0.27 });
    panel("中梃", charcoal, 0, 0, 0.061, trim, height, 0.023, brushed);
  }
  return parts;
}
