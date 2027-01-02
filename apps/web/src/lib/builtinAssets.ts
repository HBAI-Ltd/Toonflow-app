import { officialRoles } from "@/lib/officialRoles";
import cityAlleyScene from "@/assets/examples/cityAlleySceneValid.jpg";
import qingyunMountainScene from "@/assets/examples/qingyunMountainScene.jpg";
import silentEvidenceCover from "@/assets/examples/silentEvidenceCover.jpg";
import shenZhixiaPortrait from "@/assets/examples/shenZhixiaPortrait.jpg";
import guQingchenPortrait from "@/assets/examples/guQingchenPortrait.jpg";
import guNanxingPortrait from "@/assets/examples/guNanxingPortrait.jpg";
import yeXinglanPortrait from "@/assets/examples/yeXinglanPortrait.jpg";
import luChenyuPortrait from "@/assets/examples/luChenyuPortrait.jpg";
import shenWanqingPortrait from "@/assets/examples/shenWanqingPortrait.jpg";

export type BuiltinAssetCategory = "role" | "scene" | "cover";

export interface BuiltinAsset {
  id: string;
  name: string;
  category: BuiltinAssetCategory;
  kind: string;
  genre: string;
  description: string;
  image: string;
  tags: string[];
}

interface SceneSeed {
  name: string;
  genre: string;
  description: string;
  tags: string[];
  colors: [string, string];
  image?: string;
}

const sceneSeeds: SceneSeed[] = [
  { name: "雨夜旧城·巷道", genre: "都市悬疑", description: "潮湿路面、霓虹反光和纵深巷道，适用于追逐、偶遇与调查场景。", tags: ["夜景", "霓虹", "16:9"], colors: ["#0f172a", "#2563eb"], image: cityAlleyScene },
  { name: "青云山·山门", genre: "古风仙侠", description: "云雾、石阶、远山与宗门殿宇，适用于拜师、上山和世界观交代镜头。", tags: ["晨景", "云海", "16:9"], colors: ["#14532d", "#0ea5e9"], image: qingyunMountainScene },
  { name: "都市天台夜景", genre: "都市", description: "霓虹天际线与空旷天台，适合对峙、独白和城市远景。", tags: ["天台", "夜景", "都市"], colors: ["#111827", "#7c3aed"] },
  { name: "地铁末班车", genre: "都市悬疑", description: "空旷车厢与冷白顶灯，适合尾随、偶遇和秘密交谈。", tags: ["地铁", "封闭空间", "悬疑"], colors: ["#1e293b", "#0ea5e9"] },
  { name: "医院走廊", genre: "家庭", description: "长走廊、病房门与冷色灯光，适合等待、揭露和情绪爆发。", tags: ["医院", "走廊", "冷色"], colors: ["#164e63", "#a5f3fc"] },
  { name: "校园教室", genre: "校园", description: "午后阳光穿过窗户，课桌与黑板构成青春感空间。", tags: ["教室", "校园", "日光"], colors: ["#78350f", "#fbbf24"] },
  { name: "古风庭院", genre: "古风", description: "回廊、石灯与花树，适合相遇、谈心与暗藏机锋。", tags: ["庭院", "古风", "花树"], colors: ["#3f6212", "#f59e0b"] },
  { name: "皇宫长廊", genre: "宫斗", description: "朱红廊柱与深长宫道，突出权力压迫与人物距离。", tags: ["宫廷", "长廊", "压迫感"], colors: ["#7f1d1d", "#f59e0b"] },
  { name: "民国公馆客厅", genre: "民国", description: "留声机、沙发与旧式吊灯，适合家族谈判与秘密交锋。", tags: ["公馆", "民国", "室内"], colors: ["#422006", "#d97706"] },
  { name: "戏班后台", genre: "民国", description: "戏服水袖、镜台与油彩，呈现台前幕后的反差。", tags: ["戏班", "后台", "年代"], colors: ["#581c87", "#f472b6"] },
  { name: "废弃仓库", genre: "悬疑", description: "高窗光束与堆叠木箱，适合追逐、藏匿和真相揭示。", tags: ["仓库", "光束", "悬疑"], colors: ["#292524", "#a8a29e"] },
  { name: "婚礼现场", genre: "甜宠", description: "花拱门与白纱通道，适合浪漫、反转和抢婚场面。", tags: ["婚礼", "花拱门", "明亮"], colors: ["#831843", "#fbcfe8"] },
  { name: "咖啡馆窗边", genre: "都市", description: "暖色灯光与落地窗，适合对话、重逢和轻悬疑铺垫。", tags: ["咖啡馆", "暖光", "对话"], colors: ["#451a03", "#fbbf24"] },
  { name: "办公室会议室", genre: "职场", description: "长桌、投影与玻璃隔断，适合职场交锋和秘密会议。", tags: ["办公室", "会议室", "职场"], colors: ["#0f172a", "#38bdf8"] },
  { name: "科幻控制室", genre: "科幻", description: "环形屏幕与冷蓝光，适合指挥、警报和倒计时场景。", tags: ["控制室", "科幻", "蓝光"], colors: ["#082f49", "#22d3ee"] },
  { name: "星际船舱", genre: "科幻", description: "金属舱壁与舷窗星河，适合航行、密谋和危机爆发。", tags: ["飞船", "星河", "未来"], colors: ["#020617", "#818cf8"] },
  { name: "秘密实验室", genre: "科幻", description: "培养舱与冷白灯，适合实验失控和身份揭示。", tags: ["实验室", "冷白", "悬疑"], colors: ["#064e3b", "#6ee7b7"] },
  { name: "森林秘境", genre: "奇幻", description: "发光植物与雾气，适合探索、觉醒和奇幻生物出场。", tags: ["森林", "奇幻", "雾"], colors: ["#14532d", "#4ade80"] },
  { name: "雪山营地", genre: "奇幻", description: "雪地帐篷与远处雪峰，适合冒险、求援和孤独感。", tags: ["雪山", "营地", "冒险"], colors: ["#1e3a8a", "#e0f2fe"] },
  { name: "海边栈道", genre: "治愈", description: "落日海面与木质栈道，适合告白、告别和回忆。", tags: ["海边", "落日", "治愈"], colors: ["#9a3412", "#fdba74"] },
  { name: "地下拳场", genre: "热血", description: "铁网围栏与聚光灯，适合对决、逆袭和情绪爆发。", tags: ["拳场", "聚光", "热血"], colors: ["#450a0a", "#ef4444"] },
  { name: "夜市摊位", genre: "市井", description: "烟火气摊位与彩色招牌，适合相遇、冲突和生活感。", tags: ["夜市", "烟火气", "市井"], colors: ["#713f12", "#fb923c"] },
  { name: "旧图书馆", genre: "悬疑", description: "高书架与斜射阳光，适合查找线索和秘密档案。", tags: ["图书馆", "书架", "线索"], colors: ["#3b2f2f", "#d6b98c"] },
  { name: "审讯室", genre: "悬疑", description: "单桌双椅与单向玻璃，适合心理博弈和证据对峙。", tags: ["审讯室", "对峙", "冷光"], colors: ["#1f2937", "#94a3b8"] },
  { name: "火车站月台", genre: "年代", description: "蒸汽与站台钟声，适合离别、重逢和追逐。", tags: ["火车站", "月台", "离别"], colors: ["#374151", "#fcd34d"] },
  { name: "乡村老屋", genre: "家庭", description: "木门、土墙与院落，适合亲情、回忆和旧事重提。", tags: ["老屋", "乡村", "家庭"], colors: ["#3f3f46", "#fde68a"] },
  { name: "雨夜车内", genre: "都市悬疑", description: "雨刷与车窗反光，适合秘密对话和跟踪视角。", tags: ["车内", "雨夜", "悬疑"], colors: ["#0f172a", "#64748b"] },
];

function escapeXml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function createSvgDataUrl(svg: string) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function createSceneSvg(name: string, genre: string, colors: [string, string]) {
  const [from, to] = colors;
  return createSvgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="960" height="540" fill="url(#bg)"/><circle cx="760" cy="120" r="86" fill="rgba(255,255,255,0.16)"/><path d="M0 430 L180 320 L340 400 L520 280 L720 390 L960 300 L960 540 L0 540 Z" fill="rgba(15,23,42,0.55)"/><path d="M0 470 L220 390 L420 450 L640 360 L820 440 L960 400 L960 540 L0 540 Z" fill="rgba(15,23,42,0.8)"/><text x="56" y="110" fill="#ffffff" font-size="46" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-weight="700">${escapeXml(name)}</text><text x="58" y="158" fill="rgba(255,255,255,0.82)" font-size="22" font-family="Microsoft YaHei, PingFang SC, sans-serif">${escapeXml(genre)} · 内置场景示例</text></svg>`);
}

function createRoleSvg(name: string, genre: string, style: string) {
  return createSvgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="720" height="720" viewBox="0 0 720 720"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#172554"/><stop offset="1" stop-color="#0f766e"/></linearGradient></defs><rect width="720" height="720" fill="url(#bg)"/><circle cx="360" cy="250" r="126" fill="rgba(255,255,255,0.18)"/><path d="M180 610 C190 450 280 390 360 390 C440 390 530 450 540 610 Z" fill="rgba(255,255,255,0.18)"/><text x="360" y="665" text-anchor="middle" fill="#ffffff" font-size="42" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-weight="700">${escapeXml(name)}</text><text x="360" y="705" text-anchor="middle" fill="rgba(255,255,255,0.82)" font-size="20" font-family="Microsoft YaHei, PingFang SC, sans-serif">${escapeXml(genre)} · ${escapeXml(style)}</text></svg>`);
}

const exampleImageByName = new Map<string, string>([
  ["沈知夏", shenZhixiaPortrait],
  ["顾清尘", guQingchenPortrait],
  ["顾南星", guNanxingPortrait],
  ["叶星澜", yeXinglanPortrait],
  ["陆沉宇", luChenyuPortrait],
  ["沈婉清", shenWanqingPortrait],
]);

const roleAssets: BuiltinAsset[] = officialRoles.map(role => ({
  id: `role-${role.id}`,
  name: role.name,
  category: "role",
  kind: "角色立绘",
  genre: role.genre,
  description: `${role.appearance} ${role.personality}`,
  image: exampleImageByName.get(role.name) ?? createRoleSvg(role.name, role.genre, role.style),
  tags: [role.style, ...role.tags.slice(0, 2)],
}));

const sceneAssets: BuiltinAsset[] = sceneSeeds.map((scene, index) => ({
  id: `scene-${index + 1}`,
  name: scene.name,
  category: "scene",
  kind: "场景图",
  genre: scene.genre,
  description: scene.description,
  image: scene.image ?? createSceneSvg(scene.name, scene.genre, scene.colors),
  tags: scene.tags,
}));

const coverAssets: BuiltinAsset[] = [
  {
    id: "cover-silent-evidence",
    name: "《无声证物》·概念海报",
    category: "cover",
    kind: "封面海报",
    genre: "悬疑",
    description: "证物室中的女法医与冷蓝轮廓光。此图不含剧名文字，便于后续排版。",
    image: silentEvidenceCover,
    tags: ["竖版", "无字底图", "概念海报"],
  },
];

export const builtinAssetCategoryLabels: Record<"all" | BuiltinAssetCategory, string> = {
  all: "全部",
  role: "角色",
  scene: "场景",
  cover: "封面",
};

export const builtinAssets: BuiltinAsset[] = [...roleAssets, ...sceneAssets, ...coverAssets];
