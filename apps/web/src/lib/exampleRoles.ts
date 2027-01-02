import shenZhixiaPortrait from "@/assets/examples/shenZhixiaPortrait.jpg";
import guQingchenPortrait from "@/assets/examples/guQingchenPortrait.jpg";
import guNanxingPortrait from "@/assets/examples/guNanxingPortrait.jpg";
import yeXinglanPortrait from "@/assets/examples/yeXinglanPortrait.jpg";
import luChenyuPortrait from "@/assets/examples/luChenyuPortrait.jpg";
import shenWanqingPortrait from "@/assets/examples/shenWanqingPortrait.jpg";
import jiangYutongPortrait from "@/assets/examples/jiangYutongPortrait.jpg";
import chenYanPortrait from "@/assets/examples/chenYanPortrait.jpg";
import linWenyinPortrait from "@/assets/examples/linWenyinPortrait.jpg";
import shenZhixiaThreeView from "@/assets/examples/shenZhixiaThreeView.jpg";
import guQingchenThreeView from "@/assets/examples/guQingchenThreeView.jpg";
import guNanxingThreeView from "@/assets/examples/guNanxingThreeView.jpg";
import yeXinglanThreeView from "@/assets/examples/yeXinglanThreeView.jpg";
import luChenyuThreeView from "@/assets/examples/luChenyuThreeView.jpg";
import shenWanqingThreeView from "@/assets/examples/shenWanqingThreeView.jpg";
import jiangYutongThreeView from "@/assets/examples/jiangYutongThreeView.jpg";
import chenYanThreeView from "@/assets/examples/chenYanThreeView.jpg";
import linWenyinThreeView from "@/assets/examples/linWenyinThreeView.jpg";

const expressionModules = import.meta.glob("../assets/examples/*Expression?.jpg", {
  eager: true,
  query: "?url",
  import: "default",
}) as Record<string, string>;

const expressionImages = Object.fromEntries(Object.entries(expressionModules).map(([path, src]) => {
  const fileName = path.split("/").pop()?.replace(".jpg", "") ?? "";
  return [fileName, src];
}));

export interface ExampleExpression {
  label: string;
  image: string;
}

export interface ExampleRole {
  key: string;
  name: string;
  genre: string;
  style: string;
  image: string;
  threeView: string;
  appearance: string;
  personality: string;
  tags: string[];
  expressions: ExampleExpression[];
}

type RoleSeed = Omit<ExampleRole, "expressions"> & { emotions: string[] };

const roleSeeds: RoleSeed[] = [
  {
    key: "shenZhixia",
    name: "沈知夏",
    genre: "都市",
    style: "超写实 3D",
    image: shenZhixiaPortrait,
    threeView: shenZhixiaThreeView,
    appearance: "深棕色短发、琥珀色眼眸、米色风衣，都市白领造型。",
    personality: "外冷内热、逻辑缜密，习惯把柔软藏在理性背后的职场女性。",
    tags: ["都市丽人", "职场女性", "暖棕发色"],
    emotions: ["平静", "微笑", "专注", "惊讶", "怒意", "担忧"],
  },
  {
    key: "guQingchen",
    name: "顾清尘",
    genre: "古风",
    style: "超写实 3D",
    image: guQingchenPortrait,
    threeView: guQingchenThreeView,
    appearance: "白衣墨发、淡青腰封、剑眉星目，仙侠剑客造型。",
    personality: "清冷孤傲、重诺守信，因旧约入世的年轻剑客。",
    tags: ["白衣剑客", "仙侠", "清冷系"],
    emotions: ["平静", "浅笑", "怒意", "警觉", "悲伤", "冷峻"],
  },
  {
    key: "guNanxing",
    name: "顾南星",
    genre: "悬疑",
    style: "真人写实",
    image: guNanxingPortrait,
    threeView: guNanxingThreeView,
    appearance: "利落低马尾、冷白大褂内搭深色高领，胸前工作牌。",
    personality: "冷静缜密、话少专注，坚持为真相发声的年轻女法医。",
    tags: ["真人写实", "女法医", "冷色职业装"],
    emotions: ["专注", "释然", "怀疑", "震惊", "克制怒意", "疲惫难过"],
  },
  {
    key: "yeXinglan",
    name: "叶星澜",
    genre: "奇幻",
    style: "奇幻 3D",
    image: yeXinglanPortrait,
    threeView: yeXinglanThreeView,
    appearance: "银黑长发、紫色眼眸、墨青法袍，佩戴灵晶吊坠。",
    personality: "克制而敏锐，能听懂古老星语，却难以坦白自己的真实来历。",
    tags: ["星术师", "灵晶", "银黑长发"],
    emotions: ["平静", "浅笑", "施法专注", "担忧惊讶", "克制怒意", "悲伤"],
  },
  {
    key: "luChenyu",
    name: "陆沉宇",
    genre: "科幻",
    style: "未来写实 3D",
    image: luChenyuPortrait,
    threeView: luChenyuThreeView,
    appearance: "黑色短发、石墨色机能夹克，蓝色细线与银色徽章点缀。",
    personality: "理性果断、观察力强，在星际案件中坚持用证据还原真相。",
    tags: ["星际调查员", "机能服", "冷蓝色光"],
    emotions: ["平静", "自信浅笑", "严肃", "惊讶", "怀疑", "忧虑"],
  },
  {
    key: "shenWanqing",
    name: "沈婉清",
    genre: "民国",
    style: "年代写实",
    image: shenWanqingPortrait,
    threeView: shenWanqingThreeView,
    appearance: "低盘发与珍珠发簪，藏青玉兰刺绣旗袍，气质端庄。",
    personality: "温婉外表下藏着锋芒，擅长从旧书信与人际关系中寻找线索。",
    tags: ["民国悬疑", "玉兰旗袍", "大家闺秀"],
    emotions: ["平静", "会心浅笑", "怀疑", "错愕", "克制怒意", "担忧"],
  },
  {
    key: "jiangYutong",
    name: "江雨桐",
    genre: "都市",
    style: "真人写实",
    image: jiangYutongPortrait,
    threeView: jiangYutongThreeView,
    appearance: "黑色及肩发、墨绿长风衣与白衬衫，随身带着采访录音笔。",
    personality: "敏锐直率、富有同理心，面对压力仍坚持核实信息的调查记者。",
    tags: ["真人写实", "调查记者", "都市悬疑"],
    emotions: ["专注", "自信微笑", "担忧", "震惊", "严肃怒意", "难过"],
  },
  {
    key: "chenYan",
    name: "陈砚",
    genre: "悬疑",
    style: "真人写实",
    image: chenYanPortrait,
    threeView: chenYanThreeView,
    appearance: "利落短发、深藏青夹克与灰衬衫，造型克制实用。",
    personality: "沉稳耐心、重视程序与证据，擅长从重复走访中发现矛盾的刑警。",
    tags: ["真人写实", "刑警", "现代悬疑"],
    emotions: ["平静", "安抚浅笑", "严肃", "恍然", "克制怒意", "疲惫"],
  },
  {
    key: "linWenyin",
    name: "林文茵",
    genre: "民国",
    style: "真人写实",
    image: linWenyinPortrait,
    threeView: linWenyinThreeView,
    appearance: "低盘发、灰蓝旗袍与浅灰针织开衫，朴素的教师形象。",
    personality: "温和坚韧、爱护学生，在动荡环境中尽力保存资料与真相。",
    tags: ["真人写实", "民国教师", "年代剧情"],
    emotions: ["温和", "开心", "担忧怀疑", "惊讶", "克制怒意", "悲伤"],
  },
];

export const exampleRoles: ExampleRole[] = roleSeeds.map(role => ({
  ...role,
  expressions: role.emotions.map((label, index) => ({
    label,
    image: expressionImages[`${role.key}Expression${index + 1}`],
  })),
}));

export const exampleRoleGenres = ["全部题材", ...Array.from(new Set(exampleRoles.map(role => role.genre)))];
