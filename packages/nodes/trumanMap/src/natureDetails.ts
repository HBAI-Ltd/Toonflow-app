import { part, type ModelPart, type Triple } from "./assetModelParts";
import type { ModelDefinition } from "./modelGeometry";
import { combineMeshes, foliage, groundParts, leaf, lobe, organicSweep } from "./natureParts";

// 沿脊柱放样。每一站独立控制背线、腹线、胸廓宽度，让腰窝和肩峰连续过渡。
type Station = [z: number, back: number, belly: number, width: number];
export function animalContour(name: string, color: string, stations: Station[]): ModelPart {
  const vertices: NonNullable<ModelPart["vertices"]> = [], indices: number[] = [];
  const sides = 24;
  for (const [row, [z, back, belly, width]] of stations.entries()) {
    for (let i = 0; i < sides; i++) {
      const angle = i * Math.PI * 2 / sides, v = Math.sin(angle);
      const x = Math.cos(angle) * width * (1 - .13 * v * v + .055 * v);
      vertices.push({ x, y: (back + belly + v * (back - belly)) / 2, z });
      if (!row) continue;
      const a = (row - 1) * sides + i, b = (row - 1) * sides + (i + 1) % sides;
      indices.push(a, b, a + sides, b, b + sides, a + sides);
    }
  }
  const last = vertices.length - sides;
  for (let i = 1; i < sides - 1; i++) indices.push(0, i + 1, i, last, last + i, last + i + 1);
  return part(name, "mesh", color, [0, 0, 0], [1, 1, 1], [0, 0, 0], { vertices, indices });
}

function hoofLeg(side: number, front: boolean, horse: boolean, coat: string) {
  const x = side * (front ? .187 : .205), z = front ? .515 : -.53;
  // 左右稍有错步，后肢在膝、飞节、球节间形成反向折线，前腕接近垂直。
  const reach = z + side * (front ? .058 : -.087);
  const path: Triple[] = [[x * .79, 1.38, z], [x, 1.16, z + (front ? -.035 : .04)],
    [x, .94, z + (front ? -.105 : .15)], [x, .74, z + (front ? -.035 : -.035)],
    [x, .56, z + (front ? .03 : -.145)], [x, .46, z + (front ? .027 : -.118)],
    [x, .23, reach - .034], [x, .173, reach - .043], [x, .082, reach]];
  const radii = (front ? [.104, .158, .108, .082, .062, .045, .036, .046, .038] : [.13, .174, .137, .088, .065, .05, .035, .046, .039])
    .map((r, i) => r * (horse ? 1 : i < 3 ? .86 : .7));
  const parts = [organicSweep(front ? "肩胛经肘与前腕至系部" : "后膝经飞节至球节", coat, path, radii)];
  for (const toe of horse ? [0] : [-1, 1]) {
    const shell = animalContour(horse ? "前倾单蹄" : "分趾蹄瓣", "#524b43", [
      [-.061, .052, .014, .021], [-.038, .086, 0, .061], [0, .102, 0, .076],
      [.044, .084, 0, .069], [.094, .038, 0, .048], [.108, .019, .004, .02],
    ]);
    shell.position = { x: x + toe * .025, y: 0, z: reach };
    if (!horse) shell.scale = { x: .31, y: .91, z: .76 };
    parts.push(shell);
  }
  return parts;
}

function antler(s: number) {
  const horn = "#aa9069";
  const path: Triple[] = [[s * .073, 2.09, .84], [s * .134, 2.25, .823], [s * .245, 2.43, .65],
    [s * .338, 2.58, .48], [s * .355, 2.78, .386], [s * .43, 2.92, .345]];
  const tines = [organicSweep("鹿角主梁", horn, path, [.039, .034, .031, .026, .017, .004])];
  for (let i = 1; i < 5; i++) {
    const p = path[i]!;
    tines.push(organicSweep("向前上弯的角叉", horn, [p, [p[0] + s * .055, p[1] + .067, p[2] + .115],
      [p[0] + s * .087, p[1] + .21, p[2] + .17]], [.022, .014, .003]));
  }
  return combineMeshes("鹿角主梁与眉叉", horn, tines);
}

function ungulate(horse: boolean) {
  const coat = horse ? "#a68163" : "#ae916b", mane = horse ? "#514338" : "#856448";
  const parts = [animalContour("臀峰、收腰、肋弓与胸前", coat, [
    [-.811, 1.35, 1.24, .064], [-.77, 1.46, 1.06, .162], [-.66, 1.55, .985, .237],
    [-.54, 1.59, .95, .266], [-.36, 1.565, .95, .235], [-.21, 1.53, .904, .246],
    [0, 1.515, .85, .286], [.21, 1.555, .848, .292], [.4, 1.63, .857, .267],
    [.55, 1.61, .89, .256], [.69, 1.52, .955, .21], [.768, 1.38, 1.078, .098],
    [.787, 1.286, 1.158, .039],
  ])];
  const neck: Triple[] = [[0, 1.317, .415], [0, 1.53, .551], [0, 1.75, .656], [0, 1.941, .773], [0, 2.048, .878]];
  const neckPart = organicSweep("由肩峰向枕骨收拢的颈", coat, neck, horse ? [.325, .284, .236, .175, .128] : [.293, .244, .18, .136, .11]);
  neckPart.scale.x = .71;
  parts.push(neckPart, animalContour("下颌、额骨和向鼻端收束的面部", coat, [
    [.744, 2.084, 1.985, .056], [.814, 2.132, 1.871, .124], [.905, 2.143, 1.805, .146],
    [1.006, 2.092, 1.797, .134], [1.097, 2.011, 1.807, .108],
    [1.21, 1.928, 1.74, .089], [1.298, 1.856, 1.699, .088], [1.339, 1.792, 1.729, .073],
  ]), lobe("柔软鼻唇", horse ? "#726353" : "#524941", [0, 1.767, 1.312], [.241, .199, .197]));
  for (const s of [-1, 1]) {
    parts.push(...hoofLeg(s, true, horse, coat), ...hoofLeg(s, false, horse, coat),
      lobe("鼻孔", "#382e27", [s * .063, 1.793, 1.37], [.045, .061, .039], [0, s * 40, -s * 22]),
      lobe("眼睑", mane, [s * .123, 2.008, 1.015], [.04, .063, .098], [0, s * 16, 8]),
      lobe("眼球", "#302923", [s * .135, 2.004, 1.025], [.032, .048, .07], [0, s * 19, 8]),
      leaf("外耳廓", coat, [s * .08, 2.07, .856], horse ? .094 : .125, .224, [-16, s * 16, -s * (horse ? 17 : 51)]),
      leaf("耳窝", "#795842", [s * .08, 2.093, .868], .055, .16, [-16, s * 16, -s * (horse ? 17 : 51)]));
    if (!horse) parts.push(antler(s));
  }
  if (horse) {
    const locks: ModelPart[] = [], tail: ModelPart[] = [];
    for (let i = 0; i < 15; i++) {
      const t = i / 14, y = 1.54 + .51 * t + .075 * Math.sin(t * Math.PI), z = .274 + .499 * t;
      locks.push(organicSweep("鬃毛", mane, [[0, y - .047, z + .066], [0, y + .082, z], [.083, y + .028, z - .037], [.134, y - .09, z - .045]], [.041, .043, .032, .004]));
      const a = i * 2.4;
      tail.push(organicSweep("尾毛", mane, [[0, 1.414, -.683], [.038 * Math.cos(a), 1.206, -.848 + .042 * Math.sin(a)],
        [.09 + .056 * Math.cos(a), .694, -.933 + .064 * Math.sin(a)], [.031 + .077 * Math.cos(a), .324 + .068 * Math.sin(a), -1.064 + .101 * Math.sin(a)]], [.04, .039, .031, .005]));
    }
    parts.push(combineMeshes("沿颈脊下垂的马鬃", mane, locks), combineMeshes("下垂马尾", mane, tail));
  } else {
    parts.push(organicSweep("赤鹿短尾", "#dfceac", [[0, 1.44, -.68], [0, 1.36, -.835], [0, 1.219, -.864]], [.051, .056, .008]));
    for (const p of parts) {
      p.position.x *= .81; p.position.y *= .79; p.position.z *= .8;
      p.scale.x *= .81; p.scale.y *= .79; p.scale.z *= .8;
    }
  }
  return groundParts(parts);
}

function branchCrown(p: ModelPart, phase: number) {
  const { x, y, z } = p.position, r = p.scale.x * .52;
  const wood: ModelPart[] = [], leaves: ModelPart[] = [], blades: ModelPart[] = [];
  const h = p.scale.y;
  leaves.push(foliage([x, y, z], [r * 1.77, h * 1.32, r * 1.62], phase));
  for (let i = 0; i < 11; i++) {
    const a = phase + i * 2.4, k = i / 11, reach = r * (1 - .53 * k);
    const dx = reach * Math.cos(a), dz = reach * Math.sin(a);
    const tip: Triple = [x + dx, y + h * (k - .25), z + dz];
    wood.push(organicSweep("二级分枝", "#88735a", [[x, y, z], [x + dx * .55, y + (k - .48) * .46 * h, z + dz * .62], tip], [.022, .014, .005]));
    leaves.push(foliage(tip, [r * 1.27, h * (1.08 + .25 * Math.sin(a)), r * 1.18], a));
    for (let j = -1; j <= 1; j++) {
      blades.push(leaf("新梢向光叶", "#9cae78", tip, r * .27, r * .66, [73 + j * 19, 90 - a * 180 / Math.PI + j * 36, 11 * j], "YXZ"));
    }
  }
  return [combineMeshes("树冠内部的分叉枝干", "#88735a", wood), combineMeshes("分层叶群", p.color, leaves), combineMeshes("侧缘新叶", "#a1b381", blades)];
}

export function flareRoots(root: Triple, spread: number, color: string) {
  const [x, y, z] = root;
  const roots = Array.from({ length: 9 }, (_, i) => {
    const a = i * 2.4, r = spread * (.8 + .17 * Math.sin(i * 7));
    const at = (k: number, height: number, turn: number): Triple => [x + Math.cos(a + turn) * r * k, y + height * r, z + Math.sin(a + turn) * r * k];
    return organicSweep("树根", color, [at(.04, .92, 0), at(.17, .42, 0), at(.43, .11, .15), at(.68, .05, .21), at(1, .012, .11)], [.104, .135, .092, .045, .01].map(t => t * r));
  });
  return combineMeshes("隆起根颈向地面分叉延展的侧根", color, roots);
}

export function refineNature(model: ModelDefinition, id: string, type: "植物" | "动物"): ModelDefinition {
  if (id === "masterNatureRedDeer" || id === "masterNatureHorse") return { ...model, parts: ungulate(id === "masterNatureHorse") };
  if (type === "植物") {
    const trunk = model.parts.find(p => /^(根颈逐渐收分的完整果树主干|羽叶木本从地表起的完整主干|由地表起的完整木质主干|成年针叶乔木完整直立承重干)$/.test(p.name));
    if (trunk?.vertices && !model.parts.some(p => p.name.includes("支撑根"))) {
      const start = trunk.vertices.at(-2)!, tip = trunk.vertices.at(-1)!;
      const height = (tip.y - start.y) * trunk.scale.y;
      if (height > .8) model.parts.push(flareRoots([trunk.position.x + start.x * trunk.scale.x, 0, trunk.position.z + start.z * trunk.scale.z], height * .19, trunk.color));
    }
    if (model.parts.some(p => p.name === "细叶构成的冠层体积")) {
      const parts = model.parts.flatMap((p, i) => p.name === "细叶构成的冠层体积" ? branchCrown(p, i * 2.4) : [p]);
      return { ...model, parts };
    }
  }
  return model;
}
