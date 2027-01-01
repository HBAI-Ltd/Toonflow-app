import type { ModelPart, Triple } from "../assetModelParts";
import { Soup, shade } from "./chineseRoofKit";

// 沿高度改变截面。台阶和楼板保留原来的踏面、标高和接缝，柱脚、柱身和柱头则各有收分。
type Section = [height: number, setback: number, chamfer: number];
type Course = "pier" | "cornice" | "base" | "tread";
const postName = /柱|桥墩|桩基|塔墩|落地竖架|竖向支撑|门墩|门架|桥塔|铁桩|墩座|支腿|门侧塔|支撑脚|撑杆/;
const baseName = /基座|基础|阶床|承台|石庭|土坪|锚座|低台|石底|底坪|观潮环台|垫台|石脚|岩础|基台|基层|地基|围堰|边基|观众台|看台|底座|铺板|基石|底台|石台|踏台|踏道|塔基|祭坛|场坪|院坪|地盘|石阶|塔台|桥板|桥床|码头|池底|道床|护岸|坝顶|台面|台板|承托台|承压台|台基|台座|地台|地坪|桥台|桥面|平台|站台|露台|阳台|高台|月台|勒脚|踢脚线|廊台|厚台|地板底层/;
const corniceName = /檐|柱头|压顶|门楣|横额|顶板|顶盖|盖承框|覆草顶帽|石板|雨棚|顶篷|顶棚|门顶|廊顶|伞盖|屋顶|卷帘盒|墙头|帽梁|墙冠|屋面板|楼层带|屋顶板|挑板|腰线|天花板|顶线|屋盖|女儿墙顶/;
const stepName = /踏步|逐级|逐层|踏板|台阶|石级|陛阶|楼梯/;

function course(name: string, w: number, h: number, d: number): Course | undefined {
  const a = Math.min(w, d), b = Math.max(w, d);
  if (h < .055 || a < .065 || b < .15) return;
  if (postName.test(name) && h >= 1.35 && a >= .14 && b <= a * 2.6 && h > b * 1.75) return "pier";
  if (b < .8 || h > b * .65) return;
  if (stepName.test(name) && a >= .19 && h <= .45) return "tread";
  if (corniceName.test(name) && h < a * 1.3) return "cornice";
  if (baseName.test(name) && !/线缝|画线|标线|烟囱|缝隙|铁轨|黄线|地基土/.test(name)) return "base";
}

function sectionOf(kind: Course, a: number, h: number): Section[] {
  if (kind === "pier") {
    const radius = a * .11, foot = Math.min(h * .12, a * .68);
    return [[0, 0, radius], [foot * .66, 0, radius], [foot, radius, radius], [foot * 1.16, radius, radius * 1.75],
      [h - foot, radius, radius * 1.75], [h - foot * .78, .04 * a, radius], [h - foot * .34, .04 * a, radius], [h - foot * .24, 0, radius], [h, 0, radius]];
  }
  const r = Math.min(.115, h * .31, a * .13);
  if (kind === "tread") return [[0, r * .32, 0], [h - r, r * .32, 0], [h - r * .72, 0, 0], [h - r * .22, 0, 0], [h, r * .15, 0]];
  if (kind === "cornice") return [[0, r * 1.45, 0], [h * .25, r * 1.45, 0], [h * .52, r * .6, 0], [h * .64, r * .6, 0], [h * .67, 0, 0], [h, 0, 0]];
  return [[0, 0, 0], [r * .64, 0, 0], [r, r * .58, 0], [h - r, r * .58, 0], [h - r * .64, 0, 0], [h, 0, 0]];
}

// 每圈共用转角，向内收进的线脚沿四边连续，不在角部叠放四根方条。
function courses(soup: Soup, sections: Section[], width: number, height: number, depth: number, place: (x: number, y: number, z: number) => Triple) {
  const rings = sections.map(([y, inset, cut]) => {
    const x = width / 2 - inset, z = depth / 2 - inset;
    const points = cut > 0
      ? [[-x + cut, -z], [x - cut, -z], [x, -z + cut], [x, z - cut], [x - cut, z], [-x + cut, z], [-x, z - cut], [-x, -z + cut]]
      : [[-x, -z], [x, -z], [x, z], [-x, z]];
    return points.map(([u, v]) => soup.vertex(place(u!, y - height / 2, v!)));
  });
  const n = rings[0]!.length;
  for (let i = 1; i < rings.length; i++) {
    const low = rings[i - 1]!, high = rings[i]!;
    for (let j = 0; j < n; j++) {
      const k = (j + 1) % n, p = soup.point(low[j]!), q = soup.point(low[k]!);
      soup.quad(low[j]!, low[k]!, high[k]!, high[j]!, [q[2] - p[2], 0, p[0] - q[0]]);
    }
  }
  for (const ring of [rings[0]!, rings.at(-1)!]) {
    for (let j = 1; j < n - 1; j++) soup.tri(ring[0]!, ring[j]!, ring[j + 1]!, [0, ring === rings[0] ? -1 : 1, 0]);
  }
}

export function builtCourse(soup: Soup, name: string, x: number, y: number, z: number, w: number, h: number, d: number, yaw: number) {
  const kind = course(name, w, h, d);
  if (!kind) return false;
  const s = Math.sin(yaw * Math.PI / 180), c = Math.cos(yaw * Math.PI / 180);
  courses(soup, sectionOf(kind, Math.min(w, d), h), w, h, d, (u, v, n) => [x + c * u + s * n, y + v, z - s * u + c * n]);
  return true;
}

// 异形建筑的墙、桥和折板往往合为一张网格，无法用包围盒替代。
// 只在真实竖立面顶边下方放置两级悬挑线脚，跟随折线和圆弧走向，洞口和天井保持通透。
function rim(p: ModelPart) {
  if (!p.vertices || !p.indices || !/墙|幕壁|楼面|地坪|露台|高台|门洞|拱券|门廊|门楼|外立面|桥面|桥身|屋面|穹盖|盖板|顶板|平台|场坪|街面|屋盖|通道|院坪|台基|立面|地面轮廓|屋顶|石台|石阶|托梁|舱壁|栈道|看台|弧壁|穹顶|楼板|站台|低台|环台|坝体|堤顶|栏板/.test(p.name)) return;
  if (/家具|内衬|碎片|缝|玻璃|顶窗|贴花|地毯|墙纸|字画|画框|暗面|图案|灯|标线|地面铺装|瓦垄|楼层檐带|室内楼板|墙体外壳|踢脚|细部|饰带/.test(p.name)) return;
  const { x, y, z } = p.scale, soup = new Soup(), vertices = p.vertices;
  const wall = /墙|外立面|门洞|幕壁|舱壁|立面/.test(p.name);
  const minSpan = wall ? 1.35 : .64, minRise = wall ? 1.2 : .095;
  for (let i = 0; i < p.indices.length; i += 3) {
    const tri = [vertices[p.indices[i]!]!, vertices[p.indices[i + 1]!]!, vertices[p.indices[i + 2]!]!];
    // 上沿必须有两点等高，第三点位于其下；排除斜坡、水平铺装和玻璃。
    const high = Math.max(tri[0]!.y, tri[1]!.y, tri[2]!.y);
    const j = tri[0]!.y < high ? 0 : tri[1]!.y < high ? 1 : 2;
    const a = tri[(j + 1) % 3]!, b = tri[(j + 2) % 3]!, bottom = tri[j]!;
    const rise = (high - bottom.y) * y;
    if (rise < minRise || a.y !== b.y) continue;
    const dx = (b.x - a.x) * x, dz = (b.z - a.z) * z, len = Math.hypot(dx, dz);
    if (len < minSpan) continue;
    const nx = dz / len, nz = -dx / len;
    const delta = ((bottom.x - a.x) * x * nx + (bottom.z - a.z) * z * nz);
    if (Math.abs(delta) > .16 * rise) continue;
    const span = Math.min(rise * .6, wall ? .16 : .105), depth = span * .52;
    const band = (h: number, drop: number, projection: number) => {
      const offset = drop * delta / rise + projection * .4;
      soup.boxYaw((a.x + b.x) * x / 2 + nx * offset, high * y - drop, (a.z + b.z) * z / 2 + nz * offset, len, h, projection, Math.atan2(-dz, dx) * 180 / Math.PI);
    };
    band(span * .44, span * .29, depth);
    band(span * .35, span * .686, depth * .48);
  }
  const trim = soup.toPart(wall ? "墙头压线与门洞上楣" : "沿边挑檐与滴水线", shade(p.color, wall ? 1.09 : .84));
  if (trim) { trim.position = { ...p.position }; trim.rotation = { ...p.rotation }; }
  return trim;
}

/** 独立建筑构件沿用原始尺寸、旋转和材质。与合批版本共用同一套截面。 */
export function finishArchitecture(parts: ModelPart[]) {
  const trims: ModelPart[] = [];
  for (const [index, p] of parts.entries()) {
    if (p.shape === "mesh" && !p.opacity) {
      const edge = rim(p);
      if (edge) trims.push(edge);
    }
    if ((p.shape !== "box" && p.shape !== "cylinder") || p.bevel !== undefined || p.opacity !== undefined || /家具|器具|种植|花盆|栏杆立柱|座椅|灯柱|灯具|书架|桌|床头/.test(p.name)) continue;
    const { x, y, z } = p.scale, kind = course(p.name, x, y, z);
    if (!kind) continue;
    const a = Math.min(x, z), sections = sectionOf(kind, a, y);
    if (p.shape === "cylinder") {
      const profile = [{ x: 0, y: -.5 }, ...sections.map(([h, inset]) => ({ x: .5 - inset / a, y: h / y - .5 })), { x: 0, y: .5 }];
      parts[index] = { ...p, shape: "lathe", profile };
    } else {
      const soup = new Soup();
      courses(soup, sections, x, y, z, (u, v, n) => [u / x, v / y, n / z]);
      parts[index] = { ...p, shape: "mesh", vertices: soup.vertices, indices: soup.indices };
    }
  }
  parts.push(...trims);
}
