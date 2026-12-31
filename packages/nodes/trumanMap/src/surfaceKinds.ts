import type { Material } from "three";

// 每张纹理覆盖的实际宽度（米）。铺装与岩石、立木与木板共享投影尺寸。
export const surfaceSizes = {
  plain: 0.8, wood: 1.65, bark: 0.7, stone: 1.32, brick: 0.96,
  plaster: 2.18, metal: 0.45, fabric: 0.08, leaf: 0.12, tile: 1.44, clay: 1.86,
  foliage: 1.48, earth: 1.26, asphalt: 0.86, concrete: 1.74,
  leather: 0.085, rubber: 0.13, plastic: 0.14, glass: 0.92, ceramic: 0.32, paint: 0.22,
};
export type SurfaceKind = keyof typeof surfaceSizes;
type Finish = SurfaceKind | "paving" | "pavingJoint" | "timber" | "joinery";
export const surfaceFinishes = new WeakMap<Material, Finish>();
export const untexturedPeople = new WeakSet<Material>();
export const surfaceRoughnessScales = new WeakMap<Material, number>();

// 仅用于没有 PBR 贴图的白模，保留源粗糙度及雨天变化的比例。金属度只补充到未指定的金属件。
export const surfaceResponse: Partial<Record<SurfaceKind | "paving", { roughness: number; metalness?: number }>> = {
  glass: { roughness: 0.18 }, ceramic: { roughness: 0.37 }, paint: { roughness: 0.41 },
  metal: { roughness: 0.55, metalness: 0.84 }, plastic: { roughness: 0.66 }, rubber: { roughness: 1.09 },
  leather: { roughness: 0.76 }, wood: { roughness: 0.84 }, fabric: { roughness: 1.1 },
  foliage: { roughness: 0.91 }, leaf: { roughness: 0.68 }, bark: { roughness: 1.1 },
  asphalt: { roughness: 1.14 }, earth: { roughness: 1.12 }, concrete: { roughness: 1.07 }, paving: { roughness: 0.76 },
};

export function surfaceTextureKind(finish: Finish, mapped: boolean): SurfaceKind {
  if (finish === "timber" || finish === "joinery") return "wood";
  if (finish === "pavingJoint") return "plain";
  if (finish === "paving" || (mapped && finish === "brick")) return "stone";
  if (mapped && finish === "tile") return "clay";
  return finish;
}

// ACT: 白模没有材质类别字段。优先识别部件的明确材质，再结合所属建筑区分同名的柱梁、屋面等。
export function surfaceFinish(part: string, asset: string, metalness = 0): Finish {
  part = part.trim();
  // 石板笔刷用单独的亮色几何表示接缝，精细铺装里由同一张表面的石板边缘接管。
  if (/(?:石板|花岗岩|板岩).*铺装/.test(asset)) {
    if (/铺装[纵横]缝$/.test(part)) return "pavingJoint";
    if (part.endsWith("连续铺装基面")) return "paving";
  }
  if (/铺装[纵横]?缝/.test(part)) return "plain";
  if (/连续(?:主题)?铺装基面/.test(part)) {
    if (/车道|道路|公路|沥青|街道/.test(asset)) return "asphalt";
    if (/土路|砂|沙地|碎石|砾石/.test(asset)) return "earth";
    return /步道|人行道/.test(asset) ? "concrete" : "plain";
  }
  // 先区分容器、框架、内衬等相邻部件，避免玻璃窗框、风扇叶片等误套主体材质。
  if (/皮革|皮面|皮质|皮垫|真皮|人造皮|鞍座|leather|suede/i.test(part)) return "leather";
  if (/橡胶|硅胶|胶套|防滑握|防滑垫|胶轮|轮胎|外胎|胎面|雨刷胶|rubber|tyre|tire/i.test(part)) return "rubber";
  if (/塑料|塑胶|树脂|亚克力|尼龙|塑壳|按键|按钮|旋钮|遥控器|键帽|plastic|polymer|acrylic|vinyl/i.test(part)) return "plastic";
  if (/陶瓷|瓷器|瓷[碗杯瓶盘罐壶]|釉[面色陶]|瓷砖|瓷质|搪瓷|ceramic|porcelain/i.test(part)) return "ceramic";
  if (/陶[土盆罐缸器]|红陶|瓦罐|陶砖|terracotta/i.test(part)) return "clay";
  if (/喷漆|车漆|漆面|漆器|烤漆|涂漆|釉漆|paint|lacquer/i.test(part)) return "paint";
  if (metalness >= 0.5 || /金属|钢[板轨架管丝缆索筋梁轮柱制]|不锈钢|铁[轨皮艺架制链]|铝[合材制框板]|铸铁|黄铜|铜[制管片材]|镀铬|拉丝|steel|metal|brass|alumin|chrome|copper|bronze/i.test(part)) return "metal";
  if (!/框|格栅|窗台|压条|支架|立柱|过梁|窗帘|frame/i.test(part)
    && /玻璃|镜片|镜面|透明[罩盖板]|挡风|风挡|舷窗|侧窗|车窗|前窗|后窗|观察窗|窗带|落地窗|屏幕|显示屏|glass|windshield|glazing|mirror/i.test(part)) return "glass";
  if (/风叶|风扇叶|叶轮|涡轮|桨叶|翼片|扇叶|螺旋桨/.test(part)) return "metal";
  if (/树皮|树干|树枝|主干|枝干|枝杈|侧枝|枯枝|木桩|树根|树墩|藤蔓|bark|trunk|branch/i.test(part)) return "bark";
  if (/枝叶|树冠|叶冠|叶簇|叶丛|叶团|层叠针叶|灌木|草丛|草坪|草地|绿篱|苔藓|foliage|canopy|shrub|grass|moss/i.test(part)) return "foliage";
  if (/叶[片柄脉瓣列枝]|[竹树草榈荷厚针复绿嫩羽阔形质]叶|花瓣|花萼|苞片|茎秆|叶尖|leaf|leaves|petal/i.test(part)) return "leaf";
  if (/织物|织带|布料|篷布|帷帐|锦缎|软垫|窗帘|地毯|衣料|床单|被褥|枕头|抱枕|坐垫|座垫|靠背|座席|帆布|fabric|cloth|linen|carpet|textile|cushion/i.test(part)) return "fabric";
  // 单块砖石及已建模的瓦垄不再叠加整面墙、整片屋顶的缝线。
  if (/沥青|柏油|行车道|机动车道|公路路面|asphalt|tarmac/i.test(part)) return "asphalt";
  if (/泥土|土层|土坡|土壤|黄土|沙丘|沙地|地表土|碎石|砾石|砂砾|砂土|gravel|soil|sand\b|dirt/i.test(part)) return "earth";
  if (/砖块|地砖|拼砖|错缝.*砖|铺石|踏步石|石[板材柱础头块阶梁座栏雕砌墙面灰]|大理石|花岗岩|青石|假山|岩[石壁层块柱台面]|层岩|碎岩|砂岩|山崖|礁石|卵石|台基|stone|rock|marble|granite/i.test(part)) return "stone";
  if (/砖墙|砖砌|墙砖|青砖|红砖|brick/i.test(part)) return "brick";
  if (/混凝土|水泥|砼|路缘|桥墩|concrete|cement/i.test(part)) return "concrete";
  if (/曲面瓦屋顶|瓦垄|瓦当|脊瓦|屋脊戗脊|灯杆顶盖/.test(part)) return "clay";
  if (/筒瓦|瓦片|屋瓦|瓦面|瓦顶|roof.?tile/i.test(part)) return "tile";
  if (/木构与门窗框|门扇窗格/.test(part)) return "joinery";
  if (/木灯杆|木灯柱|木立杆|木柱|檐柱|立木|竹竿|桌腿|椅腿|柜门/.test(part)) return "timber";
  if (/木|竹制|板条|檐枋|檐口缘板|门楣|桌面|家具|抽屉|柜体|床板|椅面|琴身|wood|oak|walnut|timber/i.test(part)) return "wood";
  if (/古建|古风|中式|江南|园林|院落|古镇|亭阁|祠堂|寺庙|徽派|四合院|临街|街楼|街塔楼|歇山|攒尖|牌坊|町屋|民居|木屋|吊脚楼/.test(asset)) {
    if (/屋面|屋顶/.test(part)) return "tile";
    if (/柱梁|窗框|门柱|廊柱|栏柱|窗格/.test(part)) return "timber";
    if (/栏杆|楼板|横梁/.test(part)) return "wood";
  }
  if (/城堡|古堡|城墙|石砌|教堂|哥特|罗马|希腊|神殿|地牢|金字塔|遗迹/.test(asset)
    && /墙体|柱梁|拱券|拱门|立柱|廊柱|线脚|窗框|基座/.test(part)) return "stone";
  if (/欧式|西式|洋房|庄园|别墅|都铎|乡村/.test(asset) && /坡屋面|屋顶|屋面/.test(part)) return "tile";
  if (/轿车|客车|卡车|汽车|列车|机车|巴士|货车|跑车|飞机|客机|直升机|游艇|轮船|vehicle|truck|coach|aircraft/i.test(asset)
    && /车身|车头|车尾|车门|车顶|顶盖|侧板|机罩|外壳|舱壁|机身|驾驶室|机翼|船体|body|hood|hull/i.test(part)) return "paint";
  if (/陶瓷|瓷器|瓷[碗杯瓶盘罐壶]/.test(asset) && /本体|杯身|碗身|瓶身|壶身|器身|口沿|底足|手柄/.test(part)) return "ceramic";
  if (/桌|椅|凳|柜|书架|床架|沙发|橱|table|chair|cabinet/i.test(asset)
    && /前腿|后腿|靠板|扶手|横梁|侧板|后板|层板|搁板|框架|支脚|床头/.test(part)) return "wood";
  if (/设备|窗框|栏杆|护栏|格栅|支架|螺[丝栓母]|铰链|合页|铰轴|转轴|导轨|拉索|管道|轮毂|轮轴|轮缘|曲柄|齿轮|弹簧|桁架|钢架|导柱|活塞|阀门|导杆|紧固件|把手|机械臂|刹车盘|rim|gear|bolt|hinge|rail/i.test(part)) return "metal";
  if (/门扇|门柱|窗格/.test(part)) return "timber";
  if (/地面铺装|铺装地面|站台面|^地面$|paving|floor/i.test(part)) return "paving";
  if (/楼板|楼梯|柱梁|屋面|屋顶|墙基|台阶/.test(part)) return "concrete";
  if (/踏步|铺装|地面/.test(part)) return "stone";
  if (/墙体|白墙|墙面|抹灰|山墙|山花板|天花板|线脚|护墙|灰泥|腻子|plaster|stucco|wall/i.test(part)) return "plaster";
  return "plain";
}
