import type { Box3 } from "three";
import type { ModelPart } from "../assetModelParts";
import { addBuildingDetails } from "./buildingDetailing";
import { shade } from "./chineseRoofKit";
import { worldBox } from "./chineseWallDressing";
import { dressColumns } from "./columnStructures";
import { pitchedRoofs } from "./roofRegistry";
import { dressRoundTowers } from "./towerDressing";
import { dressPanels } from "./panelDressing";
import { amphitheaterDetails, crystalHallDetails, speculativeDetails, transitDetails, walkwayDetails } from "./programDetails";
import { dressVolume, FacadeBuilder, facadeGroups, facadeStyle, type FacadeLook } from "./facadeKit";
import { canHollow, facesOf, findBodies, type Body } from "./legacyBuildings";
import { applyHollows, furnishHollows, type HollowPlan, type ShellInfo } from "./hollowing";
import { bodyHoles } from "./shellRegistry";
import type { Opening } from "./facadeKit";

// 程序化建筑族（7 个功能族 × 10 种用途 × 100 种布局）的统一细化：
// 每个体量块补门窗、勒脚、线脚（按功能族取形制），平屋顶补女儿墙和屋顶设备，坡屋顶换成屋面套件。
const BLOCK = /^楼翼\d+主体$|^退台上层房间$/;
const FAMILY_LOOK: FacadeLook[] = ["house", "classical", "shop", "industrial", "modern", "house", "tech"];

export function architectureTheme(design: number): "科幻" | "蒸汽朋克" | "奇幻" | "中式" | undefined {
  const family = Math.floor(design / 1000), program = Math.floor(design / 100) % 10;
  return family === 6 ? program === 0 || program === 4 || program === 8 || program === 9 ? "科幻" : program === 5 ? "蒸汽朋克" : "奇幻" : family === 5 && (program === 2 || program === 4) ? "中式" : undefined;
}

// 平顶的压檐以上做空心女儿墙。侧墙转角由托座承檐，公共与商业楼翼的正面起拱收头。
function parapets(parts: ModelPart[], family: number) {
  const b = new FacadeBuilder();
  b.group("fTrim", "女儿墙与檐下托座", "#b4b3a8", { roughness: .9 }).group("coping", "弧形压顶与滴水檐", "#737e80", { roughness: .63 });
  for (const roof of parts) {
    if (roof.name !== "平顶压檐" || roof.shape !== "box") continue;
    const { x, y, z } = roof.position, level = y + roof.scale.y / 2, w = roof.scale.x - .4, d = roof.scale.z - .4;
    if (w < 1 || d < 1) continue;
    const h = family === 1 ? .57 : family === 3 ? .26 : .39;
    for (const side of [-1, 1]) {
      const edgeX = x + side * w / 2, edgeZ = z + side * d / 2;
      b.box("fTrim", edgeX, level + h / 2, z, .145, h, d - .145);
      b.box("coping", edgeX, level + h + .045, z, .235, .09, d - .24);
      b.box("fTrim", x, level + h / 2, edgeZ, w + .145, h, .145);
      b.box("coping", x, level + h + .045, edgeZ, w + .235, .09, .24);
      for (const end of [-1, 1]) {
        b.box("fTrim", edgeX, level - .39, z + end * (d / 2 - .18), .32, .39, .21);
        b.box("coping", edgeX, level - .265, z + end * (d / 2 - .18), .43, .13, .29);
      }
    }
    if (family === 1 || family === 2) {
      const span = w * .55, bottom = level + h + .08;
      b.arch(x, bottom, z + d / 2 - .105, 0, span);
      for (const side of [-1, 1]) b.box("fTrim", x + side * span / 2, bottom + .055, z + d / 2, .19, .15, .23);
    }
  }
  parts.push(...b.parts());
}

export function refineArchitecture(parts: ModelPart[], design: number, name: string) {
  const family = Math.floor(design / 1000), program = Math.floor(design / 100) % 10, theme = architectureTheme(design);
  // 窗带占位片先拿掉：它会被当成玻璃窗、被加上大窗框，也会占住正面窗位；没补成门窗就还回去
  // 屋面换成套件之前先量好每块屋面的外框，立柱按头顶的屋面成组
  const roofBoxes = parts.filter(value => pitchedRoofs.has(value)).map(value => worldBox(value)).filter((box): box is Box3 => !!box);
  const strips = parts.filter(value => value.name === "纵向采光窗带");
  for (const strip of strips) parts.splice(parts.indexOf(strip), 1);
  try { addBuildingDetails(parts, theme, undefined, "建筑", name); } catch { /* 保持原样 */ }
  try { parts.push(...dressColumns(parts, theme, { bases: theme === "中式", rails: family === 5 && program !== 3 && program !== 6, roofs: roofBoxes })); } catch { /* 保持原样 */ }
  try { const glass = facadeStyle(theme, "house", "#999999", 0); parts.push(...dressRoundTowers(parts, theme, { pane: glass.pane, frame: glass.frame })); } catch { /* 保持原样 */ }
  let dressed = false, plans: HollowPlan[] = [];
  try { const result = dressBlocks(parts, family, design, theme); dressed = result.dressed; plans = result.plans; } catch { dressed = false; }
  if (!dressed) parts.push(...strips);
  // 体量块改成空壳（墙上开真的门窗洞），室内家具最后摆
  let shell: ShellInfo | undefined;
  try { shell = applyHollows(parts, plans, theme, .2); } catch { shell = undefined; }
  // 交通族的站台、连桥、顶棚；幻想族的巨柱、种植台、菌冠、太空港舱体
  try {
    const extra = family === 4 ? transitDetails(parts, program) : family === 6 ? [...speculativeDetails(parts, program), ...(program === 3 ? crystalHallDetails(parts) : [])] : family === 5 && program === 6 ? amphitheaterDetails(parts) : [];
    parts.push(...extra, ...walkwayDetails(parts));
  } catch { /* 保持原样 */ }
  parapets(parts, family);
  // 幻想建筑族的舱体外壳：科幻、蒸汽朋克铺面板和灯带
  if (family === 6) { try { parts.push(...dressPanels(parts, theme, design)); } catch { /* 保持原样 */ } }
  try { if (shell) furnishHollows(parts, theme, name, shell); } catch { /* 保持原样 */ }
}

function dressBlocks(parts: ModelPart[], family: number, design: number, theme: string | undefined): { dressed: boolean; plans: HollowPlan[] } {
  const plans: HollowPlan[] = [], none = { dressed: false, plans };
  const blocks = parts.filter(value => value.shape === "box" && BLOCK.test(value.name) && value.rotation.y === 0 && value.rotation.x === 0 && value.rotation.z === 0);
  const named: Body[] = blocks.map(value => ({ part: value, box: worldBox(value) as Box3, vol: { cx: value.position.x, cz: value.position.z, yaw: 0, hx: value.scale.x / 2, hz: value.scale.z / 2, y0: value.position.y - value.scale.y / 2, y1: value.position.y + value.scale.y / 2 } }));
  // 命名体量块之外，舱体、岗亭、站房等实心体量按几何识别
  const bodies: Body[] = [...named, ...findBodies(parts).filter(body => !named.some(other => other.part === body.part))];
  if (!bodies.length) return none;
  const seed = design;
  const look: FacadeLook = theme === "科幻" ? "tech" : theme === "蒸汽朋克" ? "classical" : theme === "奇幻" ? "house" : FAMILY_LOOK[family] ?? "house";
  const wall = bodies[0]!.part.color;
  const style = facadeStyle(theme, look, wall, seed);
  const b = new FacadeBuilder();
  facadeGroups(b, style);
  // 体量里的楼层数：数该体量中心上的"可见楼层檐带"
  const bands = parts.filter(value => value.name === "可见楼层檐带");
  let any = false;
  for (const body of bodies) {
    const v = body.vol, count = 1 + bands.filter(band => Math.abs(band.position.x - v.cx) < .2 && Math.abs(band.position.z - v.cz) < .2).length;
    const { faces } = facesOf(body, parts, bodies, 0);
    // 体量局部：每块只给一扇门，朝正面
    const local = { ...style, wall: body.part.color, trim: shade(body.part.color, look === "tech" || look === "industrial" ? 1.2 : 1.14), plinth: shade(body.part.color, .7) };
    // 空壳：体量够大、不压住别的体量；已有的玻璃窗、门贴片（程序化块里没有）按旧库的办法处理
    const storeys = named.includes(body) ? count : Math.max(1, Math.round((v.y1 - v.y0) / style.storey));
    const hollow = canHollow(body, bodies), collect: Opening[] = [], volume = { ...v, storeys };
    const result = dressVolume(b, volume, faces, local, { door: true, seed, hollow, collect });
    if (result.windows + result.doors > 0) any = true;
    if (hollow) { plans.push({ body, storeys, openings: collect, removeParts: [], glassParts: [], style }); bodyHoles.set(body.part, collect); }
  }
  if (!any) return none;
  parts.push(...b.parts());
  return { dressed: true, plans };
}
