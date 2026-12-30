import type { ModelPart } from "./assetModelParts";
import type { ModelDefinition } from "./modelGeometry";
import { ShapeBuilder, WORLD, Xf } from "./masterArchitecture/shapeKit";
import { builtCourse } from "./masterArchitecture/architectureProfiles";
import { Soup } from "./masterArchitecture/chineseRoofKit";

const sides = [-1, 1];

// 把同一截面的工作台、底座加工为带下口和承压面的连续外壳。保留原始定位与支承范围。
function castBase(p: ModelPart) {
  const { x, y, z } = p.scale;
  const soup = new Soup();
  if (!builtCourse(soup, "台基", 0, 0, 0, x, y, z, 0)) return p;
  const { bevel, ...source } = p;
  return { ...source, shape: "mesh" as const, scale: { x: 1, y: 1, z: 1 }, vertices: soup.vertices, indices: soup.indices };
}

function canopy(b: ShapeBuilder, p: ModelPart) {
  const xf = new Xf(p, false), { x: w, z: d } = p.scale;
  // 掀起的雨棚由两根弧梁和透光夹层组成，后柱上方留出支座。
  const height = (v: number) => .17 * d * (1 - 4 * v * v) + .04;
  for (let i = 0; i < 12; i++) {
    const a = i / 12 - .5, c = (i + 1) / 12 - .5;
    for (const s of sides) {
      const x = s * (w / 2 - .032);
      b.xline("steel", xf, [x, height(a), a * d], [x, height(c), c * d], .032);
      const u = height(a) + s * .017, v = height(c) + s * .017;
      b.xquad("screen", xf, [-w / 2, u, a * d], [w / 2, u, a * d], [w / 2, v, c * d], [-w / 2, v, c * d], [0, s, 0]);
    }
    if (i % 4 === 0) b.xbox("rail", xf, [0, height(a), a * d], [w, .051, .048]);
  }
  b.xbox("rail", xf, [0, height(.5), d / 2], [w, .065, .06]);
  for (const s of sides) {
    const x = s * (w / 2 - .032);
    if (p.name === "候车屋面") {
      b.xline("steel", xf, [0, -.25, .45], [x, height(-.2), -.2 * d], .035);
      b.xline("steel", xf, [0, -.25, .45], [x, height(.36), .36 * d], .035);
      b.xbox("steel", xf, [x * .76, -2.083, .09], [.065, .31, .2]);
    } else {
      b.xline("steel", xf, [s * w * .41, -.22, 0], [x, height(0), 0], .038);
    }
  }
}

function support(b: ShapeBuilder, p: ModelPart) {
  const xf = new Xf(p, false), { x, y, z } = p.scale;
  // 柱脚设置底板和斜加劲，柱顶翼缘承接横梁。
  const r = Math.min(x, z, .23);
  for (const s of sides) {
    b.xbox("rail", xf, [0, s * (y / 2 - r * .2), 0], [x + r, r * .4, z + r]);
    b.xbox("steel", xf, [s * x * .5, 0, 0], [r * .17, y, z * 1.3]);
    b.xline("steel", xf, [s * (x / 2 + .4 * r), -y / 2 + .35 * r, 0], [s * x / 2, -y / 2 + 2 * r, 0], .105 * r);
    if (p.name === "机架支柱" && y >= 2) {
      const dx = -Math.sign(p.position.x), dz = -Math.sign(p.position.z), arm = Math.min(y * .22, .92);
      const dir = s < 0 ? dx : dz;
      if (dir) b.xline("steel", xf, [0, y / 2 - arm, 0], [s < 0 ? dx * arm : 0, y / 2, s > 0 ? dz * arm : 0], .31 * r);
    }
  }
}

function tank(p: ModelPart) {
  const { bevel, ...source } = p;
  const bowl = /喷碗|水池|饮水碗/.test(p.name);
  const sections = bowl
    ? [[0, -.5], [.26, -.5], [.39, -.27], [.47, .14], [.5, .43], [.48, .5], [.44, .46], [.41, .2], [.34, -.06], [.24, -.21], [0, -.25]]
    : [[0, -.5], [.23, -.5], [.36, -.48], [.45, -.435], [.485, -.37], [.485, -.31], [.5, -.3], [.5, -.28], [.485, -.27],
      [.485, .27], [.5, .28], [.5, .3], [.485, .31], [.485, .37], [.45, .435], [.36, .48], [.23, .5], [0, .5]];
  return { ...source, shape: "lathe" as const, profile: sections.map(([x, y]) => ({ x: x!, y: y! })) };
}

function casing(b: ShapeBuilder, p: ModelPart) {
  const xf = new Xf(p, false), { x, y, z } = p.scale;
  const r = Math.min(x, y, z) * .1;
  for (const side of sides) {
    b.xbox("steel", xf, [side * x / 2, -.12 * y, 0], [.018, .41 * y, z * .69]);
    for (let i = 0; i < 6; i++) b.xbox("rail", xf, [side * (x / 2 + .012), (.024 - i * .057) * y, 0], [.03, y * .026, z * .63]);
    b.xbox("rail", xf, [0, side * (y / 2 - r * .82), 0], [x * 1.018, r * .39, z * 1.025]);
  }
  return { ...p, bevel: r };
}

export function refineFacility(model: ModelDefinition): ModelDefinition {
  const b = new ShapeBuilder().group("rail", "机架翼缘和加强箍", "#909e9d", { metalness: .45 })
    .group("steel", "支座与斜撑", "#455960", { metalness: .38 })
    .group("screen", "弧形采光雨棚", "#91b7be", { roughness: .26, opacity: .62 });
  const parts: ModelPart[] = [];
  for (let p of model.parts) {
    const { x, y, z } = p.scale;
    if (p.shape === "box") {
      if (/^(候车屋面|亭顶)$/.test(p.name)) {
        canopy(b, p);
        continue;
      }
      if (p.name === "吊索" && model.name.startsWith("桥式起重机")) {
        const { x: u, z: v } = p.position, h = p.position.y - y * .5;
        b.xring("steel", WORLD, [u, h, v], .077, .022, "z");
        b.xpath("rail", WORLD, [[u, h - .068, v], [u, h - .13, v], [u - .064, h - .19, v], [u - .02, h - .25, v], [u + .048, h - .24, v], [u + .07, h - .18, v]], .022);
      } else if (/^(机器安装床身|主体承载板|底部承重台盘|医用整机低位移动底盘|开放设备架的落地底盘|患者床落地配重底台|落地基础|顶部安装梁)$/.test(p.name)) p = castBase(p);
      else if (/机架支柱|机架四角承重柱|门式侧架立柱|起重立架|压机门架|信号杆|候车立柱|承重立柱|中央承重柱|导向立柱|后置承重脊/.test(p.name) && y >= .55 && y > 2 * Math.max(x, z)) support(b, p);
      else if (/^(变压器主箱|服务立机|饮水台|信号灯箱|发动机本体|耐火炉体|主轴箱|行走吊车|活塞机头|机柜外壳)$/.test(p.name)) p = casing(b, p);
      else if (/^(纵向池壁|横向池壁|桥架轨道|纵向机架底梁|端部横向承梁)$/.test(p.name)) {
        const xf = new Xf(p, false);
        for (const s of sides) b.xbox("rail", xf, [0, s * y * .46, 0], [x + .06, Math.min(.08, .18 * y), z + .06]);
      }
    } else if (p.shape === "cylinder" && /^(立式储罐|压缩储气罐|上层喷碗|喷泉水池|饮水碗|泵壳|涡轮外壳)$/.test(p.name)) p = tank(p);
    else if (p.shape === "lathe" && p.name === "敞口圆罐壁" && p.profile) {
      const xf = new Xf(p, false), r = Math.max(...p.profile.map(v => v.x)), h = Math.max(...p.profile.map(v => v.y));
      for (const k of [-.81, .68, .97]) b.xring("rail", xf, [0, h * k, 0], r + .008, .039);
    }
    parts.push(p);
  }
  return { ...model, parts: [...parts, ...b.parts()] };
}
