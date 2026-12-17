import { beam, part, ring, type ModelPart, type Triple } from "./assetModelParts";
import { bars, box, cord, cylinder, plate, rod } from "./masterObjects/parts";

export const industrialKinds = ["workstation", "server", "crate", "building", "platform", "rail", "bridge", "gantry", "vessel", "reactor", "bulkhead", "pipe"] as const;
type IndustrialKind = typeof industrialKinds[number];

const iron = "#414951", dark = "#1b222b", zinc = "#9da7ae", ochre = "#c48b31";
const cool = "#afdded", warm = "#ffb45e";
const sides = [-1, 1];

function lit(value: ModelPart, intensity = 1.35): ModelPart {
  return { ...value, emissive: value.color, emissiveIntensity: intensity, roughness: 0.29 };
}

export function industrialParts(kind: IndustrialKind, w: number, h: number, d: number, color: string): ModelPart[] {
  const parts: ModelPart[] = [];
  // 局部尺寸按各轴占比布局。圆管、斜撑和倒角用米计算，避免宽比变化时截面跟着拉扁。
  const metric = ([x, y, z]: Triple): Triple => [x * w, y * h, z * d];
  const unit = Math.min(w, h, d);
  function panel(name: string, at: Triple, size: Triple, tint = color, bevel = 0) {
    const value = box(name, metric(at), metric(size), tint);
    if (bevel) value.bevel = bevel * unit;
    return value;
  }
  const brace = (a: Triple, b: Triple, thickness: number, tint = iron) => beam("斜撑", tint, metric(a), metric(b), thickness * unit);

  if (kind === "workstation") {
    parts.push(
      panel("操作台面", [0, 0.553, 0], [1, 0.054, 1], color, 0.013),
      panel("背部线盒", [0, 0.42, -0.37], [0.9, 0.22, 0.19], iron),
      panel("侧柜", [-0.373, 0.28, 0], [0.22, 0.51, 0.78], color, 0.014),
      panel("侧柜底座", [-0.373, 0.022, 0], [0.21, 0.044, 0.74], dark),
      panel("支腿", [0.432, 0.272, 0], [0.046, 0.51, 0.74], color),
      panel("支腿脚垫", [0.432, 0.02, 0], [0.09, 0.04, 0.81], iron),
      panel("屏幕后机箱", [0, 0.698, -0.335], [0.958, 0.236, 0.303], color, 0.023),
      panel("键盘底托", [0.046, 0.592, 0.284], [0.334, 0.024, 0.238], dark, 0.008),
      ...bars("键排", 5, metric([0.046, 0.606, 0.284]), 0.17 * d, metric([0.31, 0.007, 0.03]), 2, iron),
      ...bars("抽屉把手", 3, metric([-0.373, 0.32, 0.396]), 0.32 * h, metric([0.095, 0.017, 0.024]), 1, iron),
    );
    // 屏幕下缘向操作员倾斜，沿法线留出独立的显示面。
    const angle = -12, rad = angle * Math.PI / 180;
    parts.push(box("显示器外框", metric([0, 0.801, -0.207]), [w * 0.934, h * 0.396, unit * 0.068], dark, [angle, 0, 0]));
    for (const side of sides) {
      const offset = unit * 0.036;
      parts.push(
        lit(box("监控屏", [w * side * 0.23, h * 0.801 - offset * Math.sin(rad), -d * 0.207 + offset * Math.cos(rad)],
          [w * 0.446, h * 0.356, unit * 0.008], "#1d4058", [angle, 0, 0]), 0.63),
        panel("控制面板", [side * 0.32, 0.593, 0.038], [0.249, 0.026, 0.164], iron),
      );
      for (let i = 0; i < 3; i++) {
        parts.push(lit(panel("按键", [side * 0.32 + (i - 1) * 0.06, 0.613, 0.042], [0.032, 0.015, 0.048], i ? cool : warm), 0.72));
      }
    }
  }

  if (kind === "server") {
    parts.push(
      panel("机柜外壳", [0, 0.515, -0.042], [1, 0.97, 0.916], color, 0.023),
      panel("机柜底座", [0, 0.032, -0.02], [0.92, 0.064, 0.906], dark),
      panel("机架内框", [0, 0.51, 0.417], [0.854, 0.876, 0.044], dark),
      panel("设备铭牌", [0, 0.969, 0.422], [0.58, 0.026, 0.018], zinc),
      ...bars("背板散热槽", 5, metric([0, 0.735, -0.493]), 0.24 * h, metric([0.76, 0.019, 0.014]), 1, dark),
    );
    for (const side of sides) {
      parts.push(panel("立轨", [side * 0.38, 0.51, 0.452], [0.037, 0.838, 0.041], zinc));
    }
    for (let i = 0; i < 8; i++) {
      const y = 0.142 + i * 0.104;
      parts.push(
        panel("插箱", [0, y, 0.453], [0.695, 0.093, 0.06], iron),
        panel("进风口", [-0.064, y, 0.484], [0.49, 0.057, 0.009], dark),
        panel("拉手", [0.31, y, 0.487], [0.02, 0.061, 0.026], zinc),
        lit(panel("运行指示", [0.232, y + 0.016, 0.486], [0.051, 0.009, 0.011], i % 3 ? cool : warm)),
      );
    }
  }

  if (kind === "building") {
    const fan = Math.min(w * 0.169, d * 0.234, h * 0.53);
    const bays = w > h * 1.55 ? [-0.216, 0.216] : [0];
    const opening = Math.min(w * (bays.length === 2 ? 0.326 : 0.557), h * 0.73);
    parts.push(
      panel("混凝土裙座", [0, 0.078, -0.019], [0.965, 0.156, 0.914], iron),
      panel("金属围护墙", [0, 0.494, -0.023], [0.941, 0.704, 0.895], color, 0.008),
      panel("檐下阴影缝", [0, 0.843, -0.023], [0.968, 0.038, 0.91], dark),
      panel("屋面压顶", [0, 0.872, -0.026], [1, 0.035, 0.948], zinc, 0.003),
      panel("屋面防水层", [0, 0.89, -0.026], [0.972, 0.012, 0.912], iron),
      panel("后墙高窗", [0, 0.664, -0.473], [0.876, 0.16, 0.015], "#324756"),
      ...bars("后窗竖梃", 4, metric([0, 0.664, -0.48]), w * 0.542, metric([0.014, 0.176, 0.012]), 0, zinc),
    );
    for (const s of sides) {
      const x = s * w * 0.247;
      parts.push(
        panel("侧面采光带", [s * 0.472, 0.626, -0.021], [0.018, 0.246, 0.828], "#324756"),
        ...bars("横向百叶", 3, metric([s * 0.483, 0.626, -0.021]), h * 0.228, metric([0.017, 0.02, 0.835]), 1, zinc),
        ...bars("分跨立柱", 5, metric([s * 0.482, 0.49, -0.021]), d * 0.848, metric([0.025, 0.69, 0.016]), 2, color),
        panel("排风机房", [s * 0.247, 0.927, -0.121], [0.234, 0.072, 0.32], color, 0.009),
        cylinder("排风筒", [x, h * 0.973, -0.121 * d], [fan, h * 0.03, fan], zinc),
        cylinder("风口", [x, h * 0.986, -0.121 * d], [fan * 0.86, h * 0.01, fan * 0.86], dark),
        box("风机支架", [x, h * 0.992, -0.121 * d], [fan * 0.93, h * 0.01, fan * 0.074], zinc),
        cylinder("风机轮毂", [x, h * 0.99, -0.121 * d], [fan * 0.236, h * 0.02, fan * 0.236], iron),
        cylinder("屋顶联管", [0, h * 0.927, (-0.121 + s * 0.085) * d], [unit * 0.042, w * 0.32, unit * 0.042], zinc, [0, 0, 90]),
      );
    }
    for (const offset of bays) {
      const x = offset * w;
      parts.push(
        box("装卸口门框", [x, h * 0.259, d * 0.439], [opening * 1.12, h * 0.518, d * 0.044], dark),
        box("卷帘门", [x, h * 0.251, d * 0.462], [opening, h * 0.471, d * 0.012], zinc),
        ...bars("卷帘接缝", 4, [x, h * 0.25, d * 0.468], h * 0.288, [opening, h * 0.009, d * 0.006], 1, iron),
        box("装卸雨棚", [x, h * 0.526, d * 0.461], [opening * 1.2, h * 0.034, d * 0.078], iron),
        lit(box("门楣灯", [x, h * 0.509, d * 0.475], [opening * 0.55, h * 0.014, d * 0.015], "#ffddae"), 0.74),
      );
    }
  }

  if (kind === "crate") {
    const ribs = Math.min(12, Math.max(3, Math.round(d * 3 / h)));
    parts.push(
      panel("箱体", [0, 0.5, 0], [0.935, 0.937, 0.946], color, 0.026),
      ...bars("上下包边", 2, metric([0, 0.5, 0]), 0.926 * h, metric([0.989, 0.074, 0.988]), 1, iron),
      ...bars("箱盖加强筋", ribs, metric([0, 0.994, 0]), 0.79 * d, metric([0.834, 0.012, 0.023]), 2, zinc),
    );
    for (const side of sides) {
      parts.push(
        ...bars("侧壁压筋", ribs, metric([side * 0.47, 0.5, 0]), d * 0.79, metric([0.036, 0.869, 0.032]), 2, color),
        panel("箱门衬板", [0, 0.5, side * 0.474], [0.842, 0.848, 0.027], iron),
        panel("物料牌", [0.105, 0.674, side * 0.496], [0.14, 0.113, 0.008], zinc),
      );
      for (const sign of sides) {
        parts.push(
          panel("角柱", [sign * 0.456, 0.5, side * 0.466], [0.088, 0.902, 0.065], iron),
          panel("双开门", [sign * 0.202, 0.5, side * 0.483], [0.384, 0.807, 0.021], color),
          panel("锁杆", [sign * 0.266, 0.5, side * 0.493], [0.026, 0.862, 0.014], zinc),
          panel("锁扣", [sign * 0.23, 0.361, side * 0.494], [0.122, 0.047, 0.012], dark),
          ...bars("吊装角件", 2, metric([sign * 0.434, 0.5, side * 0.453]), 0.89 * h, metric([0.132, 0.11, 0.094]), 1, ochre),
        );
      }
    }
  }

  if (kind === "rail") {
    const count = Math.min(64, Math.max(2, Math.round(d / 0.72)));
    parts.push(...bars("轨枕", count, metric([0, 0.15, 0]), d - d / count, [w, h * 0.3, d / count * 0.37], 2, color));
    for (const side of sides) {
      const x = side * 0.314;
      parts.push(panel("轨底", [x, 0.36, 0], [0.09, 0.12, 1], iron),
        panel("轨腰", [x, 0.61, 0], [0.028, 0.4, 1], dark),
        panel("轨面", [x, 0.9, 0], [0.06, 0.2, 1], zinc, 0.025));
    }
  }

  if (kind === "platform") {
    parts.push(panel("承台", [0, 0.46, 0], [0.967, 0.92, 0.967], dark),
      panel("承压层", [0, 0.85, 0], [0.988, 0.12, 0.988], iron),
      panel("外板", [0, 0.967, 0], [1, 0.066, 1], color, 0.012));
    for (const side of sides) {
      for (const axis of [0, 2] as const) {
        const length = axis === 0 ? w : d;
        // ACT: 一块平台含三个主体和四面各三件一组的分板，单模型最多 120 件。
        const count = Math.min(9, Math.max(2, Math.round(length / 4)));
        const size = (along: number, y: number, across: number): Triple => axis === 0 ? [along, y, across] : [across, y, along];
        for (let i = 0; i < count; i++) {
          const u = (i + 0.5) / count - 0.5;
          parts.push(panel("外板", size(u, 0.418, side * 0.485), size(0.93 / count, 0.78, 0.014), color, 0.008),
            panel("竖肋", size(u - 0.5 / count, 0.49, side * 0.49), size(0.08 / count, 0.9, 0.018), iron),
            lit(panel("引导灯", size(u, 0.85, side * 0.495), size(0.29 / count, 0.024, 0.005), i % 3 ? cool : warm)));
        }
      }
    }
  }

  if (kind === "bridge") {
    const count = Math.min(14, Math.max(4, Math.round(w / h)));
    const gauge = unit * 0.022;
    parts.push(panel("桥面", [0, 0.458, 0], [1, 0.084, 1], iron),
      ...bars("横梁", count + 1, metric([0, 0.387, 0]), w * 0.986, [unit * 0.11, h * 0.072, d * 0.952], 0, iron));
    for (const side of sides) {
      const z = side * 0.468;
      parts.push(
        panel("下弦梁", [0, 0.045, z], [1, 0.09, 0.063], iron),
        panel("上弦梁", [0, 0.415, z], [1, 0.151, 0.064]),
        panel("挡脚板", [0, 0.532, z], [1, 0.066, 0.029], ochre),
        ...bars("护栏柱", count + 1, metric([0, 0.747, z]), w * 0.985, [gauge, h * 0.494, gauge], 0, iron),
      );
      for (const y of [h * 0.731, h - gauge / 2]) parts.push(rod("护栏", [-w / 2, y, z * d], [w / 2, y, z * d], gauge, ochre));
      for (let i = 0; i < count; i++) {
        const x = 0.986 * (i / count - 0.5);
        parts.push(brace([x, i % 2 ? 0.054 : 0.391, z], [x + 0.986 / count, i % 2 ? 0.391 : 0.054, z], 0.049));
      }
    }
    const cable: Triple[] = [];
    for (let i = 0; i <= count * 2; i++) cable.push(metric([0.986 * (i / (2 * count) - 0.5), i % 2 ? 0.131 : 0.371, 0.312]));
    parts.push(cord("悬挂电缆", cable, gauge * 0.58, dark));
    for (const x of [-0.34, 0, 0.34]) {
      parts.push(panel("灯座", [x, 0.354, 0], [0.067, 0.132, 0.34], iron), lit(panel("桥底照明", [x, 0.286, 0], [0.061, 0.024, 0.306], cool), 2.4));
    }
  }

  if (kind === "gantry") {
    const hook = Math.min(h * 0.114, w * 0.085, d * 0.78);
    const falls = hook * 1.46;
    for (const side of sides) {
      const z = side * 0.367;
      parts.push(
        panel("主梁腹板", [0, 0.911, z], [1, 0.139, 0.134]),
        ...bars("主梁翼缘", 2, metric([0, 0.913, z]), h * 0.146, metric([1, 0.028, 0.266]), 1, iron),
        ...bars("加劲板", 8, metric([0, 0.915, z]), w * 0.951, [unit * 0.038, h * 0.139, d * 0.237], 0, color),
        panel("端梁", [side * 0.463, 0.898, 0], [0.074, 0.153, 0.847], iron),
        lit(panel("端灯", [side * 0.466, 0.819, 0], [0.039, 0.032, 0.271], warm)),
        cylinder("滑轮", [0, falls, side * 0.136 * hook], [hook * 0.41, hook * 0.093, hook * 0.41], iron, [90, 0, 0]),
      );
      for (const sign of sides) {
        parts.push(rod("吊索", [side * hook * 0.18, falls, sign * hook * 0.136], metric([side * 0.047, 0.797, sign * 0.244]), hook * 0.033, dark));
      }
    }
    parts.push(
      panel("行车", [0, 0.833, 0], [0.139, 0.105, 0.896], color, 0.018),
      panel("卷扬架", [0, 0.775, 0], [0.113, 0.057, 0.621], iron),
      box("吊块", [0, 1.285 * hook, 0], [hook * 0.618, hook * 0.576, hook * 0.236], ochre),
      cord("吊钩", [[0, 1.1, 0], [0, 0.789, 0], [-0.21, 0.532, 0], [-0.19, 0.187, 0], [0, 0.074, 0], [0.235, 0.198, 0], [0.286, 0.442, 0]]
        .map(([x, y]): Triple => [x! * hook, y! * hook, 0]), hook * 0.074, iron),
    );
  }

  if (kind === "vessel") {
    // 多段切角截面构成气密货舱，外围的桁架一直延伸到船首的开放式对接架。
    function hull(name: string, width: number, bottom: number, top: number, z: number, length: number, tint: string) {
      const x = width * w / 2, low = bottom * h, high = top * h, cut = (high - low) * 0.21;
      return plate(name, [0, 0, z * d], [
        [-x, low + cut], [-x * 0.68, low], [x * 0.68, low], [x, low + cut],
        [x, high - cut], [x * 0.68, high], [-x * 0.68, high], [-x, high - cut],
      ], length * d, tint, [0, 0, 0]);
    }
    parts.push(
      hull("货舱内胆", 0.686, 0.114, 0.73, -0.026, 0.827, dark),
      hull("尾段机舱", 0.914, 0.053, 0.78, -0.384, 0.173, iron),
      hull("对接舱门", 0.579, 0.196, 0.658, 0.388, 0.02, iron),
      hull("船桥基座", 0.618, 0.69, 0.921, -0.233, 0.226, color),
      hull("驾驶舱", 0.475, 0.884, 1, -0.204, 0.128, iron),
      lit(panel("观察窗", [0, 0.937, -0.14], [0.397, 0.043, 0.005], "#6392aa"), 0.7),
      panel("龙骨", [0, 0.058, -0.012], [0.436, 0.116, 0.87], iron),
      panel("背脊管廊", [0, 0.761, 0.153], [0.19, 0.089, 0.561], zinc),
      panel("前舱上梁", [0, 0.693, 0.49], [0.788, 0.058, 0.02], color),
      panel("前舱下梁", [0, 0.149, 0.472], [0.617, 0.068, 0.022], iron),
    );
    const count = Math.min(8, Math.max(4, Math.round(d / w * 1.45)));
    const bay = 0.712 / count;
    for (let i = 0; i < count; i++) {
      const z = -0.316 + i * bay;
      parts.push(
        hull("分舱外壳", 0.826, 0.068, 0.758, z + bay * 0.5, bay * 0.887, i % 3 === 0 ? color : iron),
        hull("防撞肋框", 0.936, 0.058, 0.773, z, 0.014, zinc),
      );
      for (const s of sides) {
        parts.push(
          brace([s * 0.448, 0.2, z], [s * 0.448, 0.633, z + bay], 0.031, color),
          panel("检修平台", [s * 0.473, 0.19, z + bay * 0.5], [0.054, 0.046, bay], iron),
          lit(panel("舷灯", [s * 0.451, 0.633, z + bay * 0.32], [0.033, 0.021, 0.018], i % 2 ? warm : cool)),
        );
      }
    }
    for (const s of sides) {
      const x = s * 0.236 * w;
      parts.push(
        cylinder("推进舱", [x, 0.414 * h, -0.475 * d], [0.366 * w, 0.046 * d, 0.413 * h], dark, [90, 0, 0]),
        lit(ring("推进舱内环", "#6caec8", 0.144, 0.034, 0, 0.004 * d, {
          position: { x, y: 0.414 * h, z: -0.498 * d }, scale: { x: w, y: 1, z: h }, rotation: { x: 90, y: 0, z: 0 },
        }), 0.76),
        panel("侧舷上梁", [s * 0.429, 0.624, 0.045], [0.041, 0.052, 0.762], iron),
        panel("顶舱滑轨", [s * 0.238, 0.771, 0.15], [0.031, 0.044, 0.548], iron),
        brace([s * 0.429, 0.624, 0.392], [s * 0.368, 0.693, 0.49], 0.042, color),
        brace([s * 0.454, 0.189, 0.392], [s * 0.3, 0.152, 0.472], 0.041),
        brace([s * 0.3, 0.152, 0.472], [s * 0.368, 0.693, 0.49], 0.042, color),
        brace([s * 0.101, 0.152, 0.472], [s * 0.152, 0.693, 0.49], 0.026, zinc),
        brace([s * 0.438, 0.19, 0.392], [s * 0.368, 0.693, 0.49], 0.025),
      );
    }
  }

  if (kind === "reactor") {
    const shell = (name: string, tint: string, profile: [number, number][]) =>
      part(name, "lathe", tint, [0, 0, 0], [w, h, d], [0, 0, 0], { profile: profile.map(([x, y]) => ({ x, y })) });
    parts.push(
      shell("塔座", iron, [[0, 0], [0.486, 0], [0.486, 0.05], [0.462, 0.062], [0.462, 0.247], [0.396, 0.289], [0.317, 0.289], [0.317, 0.404]]),
      shell("塔顶", iron, [[0.315, 0.808], [0.315, 0.907], [0.425, 0.907], [0.425, 0.943], [0.329, 0.965], [0.329, 1], [0, 1]]),
      lit(cylinder("发光内芯", metric([0, 0.621, 0]), metric([0.635, 0.472, 0.635]), warm), 2.1),
      shell("上部锁环", zinc, [[0.315, 0.834], [0.418, 0.857], [0.418, 0.888], [0.357, 0.896], [0.315, 0.896]]),
      shell("下部锁环", zinc, [[0.31, 0.319], [0.426, 0.334], [0.426, 0.37], [0.317, 0.388]]),
    );
    for (const y of [0.064, 0.239, 0.341, 0.883, 0.937]) {
      const radius = y < 0.3 ? 0.5 : 0.444;
      parts.push(ring("检修环道", y === 0.341 ? ochre : iron, radius, radius - 0.308, y * h, 0.017 * h, { scale: { x: w, y: 1, z: d } }));
    }
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      const face = (r: number, angle: number): [number, number] => [r * w * Math.sin(angle), -r * d * Math.cos(angle)];
      const edge = a + Math.PI / 8;
      parts.push(
        plate("分瓣护罩", [0, h * 0.613, 0], [face(0.31, edge - 0.285), face(0.381, edge - 0.285), face(0.399, edge), face(0.381, edge + 0.285), face(0.31, edge + 0.285)], h * 0.477, i % 2 ? color : zinc),
        cylinder("立管", metric([0.352 * Math.sin(a), 0.613, 0.352 * Math.cos(a)]), metric([0.032, 0.49, 0.032]), iron),
        panel("基座灯带", [0.46 * Math.sin(a), 0.15, 0.46 * Math.cos(a)], [0.032, 0.164, 0.032], dark),
        lit(panel("基座灯芯", [0.477 * Math.sin(a), 0.15, 0.477 * Math.cos(a)], [0.02, 0.155, 0.02], warm)),
      );
    }
    for (const y of [0.455, 0.579, 0.732]) parts.push(ring("环箍", iron, 0.403, 0.095, h * y, h * 0.008, { scale: { x: w, y: 1, z: d } }));
  }

  if (kind === "bulkhead") {
    // 单一凹轮廓绕门洞折回，内侧保持贯通。
    function arch(width: number, height: number, clear: number, lintel: number, z: number, depth: number, tint: string) {
      const path: [number, number][] = [
        [-width, 0], [-width, height - 0.15], [-width + 0.137, height], [width - 0.137, height], [width, height - 0.15], [width, 0],
        [clear, 0], [clear, lintel - 0.139], [clear - 0.13, lintel], [-clear + 0.13, lintel], [-clear, lintel - 0.139], [-clear, 0],
      ];
      return plate("舱门拱框", [0, 0, z * d], path.map(([x, y]) => [x * w, y * h]), depth * d, tint, [0, 0, 0]);
    }
    parts.push(arch(0.5, 1, 0.34, 0.8, 0, 0.74, iron));
    for (const s of sides) {
      parts.push(
        arch(0.476, 0.967, 0.35, 0.811, s * 0.406, 0.09, color),
        arch(0.38, 0.845, 0.34, 0.8, s * 0.465, 0.056, dark),
        panel("门楣", [0, 0.887, s * 0.461], [0.392, 0.067, 0.039], ochre),
        lit(panel("通行灯", [0, 0.887, s * 0.486], [0.219, 0.028, 0.028], cool), 2),
      );
      for (const side of sides) {
        parts.push(
          panel("防撞底座", [side * 0.427, 0.104, s * 0.417], [0.119, 0.208, 0.136], iron),
          panel("侧立柱", [side * 0.446, 0.45, s * 0.445], [0.052, 0.516, 0.095], iron),
          ...bars("侧标", 3, metric([side * 0.446, 0.34, s * 0.494]), h * 0.096, metric([0.054, 0.026, 0.012]), 1, ochre),
          brace([side * 0.447, 0.711, s * 0.455], [side * 0.298, 0.922, s * 0.455], 0.072),
        );
      }
    }
  }

  if (kind === "pipe") {
    const count = Math.min(6, Math.max(2, Math.round(w / h / 3)));
    const span = 0.895 * w;
    const diameter = Math.min(d * 0.268, h * 0.695);
    for (const side of [-1, 0, 1]) {
      const z = side * d * 0.322;
      parts.push(cylinder("管道", [0, h * 0.513, z], [diameter, w, diameter], side === 0 ? zinc : color, [0, 0, 90]));
      for (let i = 0; i < count; i++) {
        const x = (i / (count - 1) - 0.5) * span;
        parts.push(cylinder("法兰", [x, h * 0.513, z], [diameter * 1.15, unit * 0.111, diameter * 1.15], i % 2 ? iron : ochre, [0, 0, 90]));
      }
    }
    for (const s of sides) {
      const x = s * 0.329;
      const support = h * 0.513 - diameter / 2;
      parts.push(
        box("下托架", [x * w, support / 2, 0], [unit * 0.217, support, d], iron),
        panel("上盖梁", [x, 0.959, 0], [0.021, 0.082, 1], iron),
        ...bars("支柱", 2, metric([x, 0.507, 0]), d * 0.96, metric([0.018, 0.861, 0.04]), 2, iron),
      );
    }
  }

  // 重复布景时避免把浮点尾数写入每个部件，同时满足模型的最小尺寸。
  for (const value of parts) {
    for (const axis of ["x", "y", "z"] as const) {
      value.position[axis] = +value.position[axis].toFixed(6);
      value.scale[axis] = Math.max(0.001, +value.scale[axis].toFixed(6));
    }
    if (value.radius !== undefined) value.radius = Math.max(0.001, value.radius);
    if (value.depth !== undefined) value.depth = Math.max(0.001, value.depth);
    if (value.emissive) continue;
    value.metalness = value.color === zinc ? 0.63 : 0.26;
    value.roughness = value.color === dark ? 0.67 : 0.43;
  }
  return parts;
}
