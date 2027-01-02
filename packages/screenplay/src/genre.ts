import type { GenreResult } from "./types";

export const genreKeywords: readonly { genre: string; keywords: readonly string[] }[] = [
  { genre: "都市", keywords: ["都市", "公司", "总裁", "写字楼", "城市"] },
  { genre: "玄幻", keywords: ["玄幻", "灵力", "修仙", "宗门", "渡劫"] },
  { genre: "古装", keywords: ["古装", "王爷", "皇帝", "朝堂", "江湖"] },
  { genre: "悬疑", keywords: ["悬疑", "案件", "线索", "凶手", "真相"] },
  { genre: "甜宠", keywords: ["甜宠", "宠溺", "心动", "告白", "恋爱"] },
  { genre: "复仇", keywords: ["复仇", "报仇", "背叛", "反击", "清算"] },
  { genre: "逆袭", keywords: ["逆袭", "崛起", "翻身", "打脸", "废柴"] },
  { genre: "战神", keywords: ["战神", "兵王", "归来", "统帅", "战场"] },
  { genre: "穿越", keywords: ["穿越", "重生", "回到", "前世", "系统"] },
  { genre: "校园", keywords: ["校园", "同学", "教室", "青春", "毕业"] },
  { genre: "职场", keywords: ["职场", "办公室", "上司", "晋升", "同事"] },
  { genre: "家庭", keywords: ["家庭", "父母", "婚姻", "孩子", "亲情"] },
  { genre: "年代", keywords: ["年代", "上世纪", "知青", "改革开放", "老宅"] },
  { genre: "民国", keywords: ["民国", "上海滩", "军阀", "租界", "旗袍"] },
  { genre: "科幻", keywords: ["科幻", "飞船", "人工智能", "星际", "实验室"] },
  { genre: "末世", keywords: ["末世", "丧尸", "废土", "生存", "灾难"] },
  { genre: "灵异", keywords: ["灵异", "鬼", "阴宅", "符咒", "诅咒"] },
  { genre: "宫斗", keywords: ["宫斗", "后宫", "嫔妃", "皇后", "争宠"] },
  { genre: "喜剧", keywords: ["喜剧", "搞笑", "沙雕", "乌龙", "笑点"] },
  { genre: "美食", keywords: ["美食", "厨师", "餐厅", "料理", "味道"] },
];

export function detectGenre(input: { text: string; aiJson?: unknown }): GenreResult {
  const ai = input.aiJson;
  if (ai && typeof ai === "object" && !Array.isArray(ai)) {
    const value = (ai as Record<string, unknown>).genre;
    if (typeof value === "string" && value.trim()) return { genre: value.trim(), source: "ai" };
  }

  const text = typeof input.text === "string" ? input.text : "";
  for (const entry of genreKeywords) {
    const hit = entry.keywords.find(keyword => text.includes(keyword));
    if (hit) return { genre: entry.genre, source: "localRule", matchedKeyword: hit };
  }
  return { genre: "其他", source: "localRule" };
}