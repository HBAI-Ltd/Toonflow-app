// ACT: 内置题材策略为静态知识库，自定义题材由 AI 生成后以同构记录保存。
export interface GenreStrategy {
  category: "现代" | "古代" | "幻想" | "其他";
  audience: string;
  platforms: string[];
  schedule: string;
  traffic: string;
  crisis: string;
  rival: string;
}

export const genreStrategies: Record<string, GenreStrategy> = {
  都市: { category: "现代", audience: "25-40 岁城市观众，通勤碎片观看", platforms: ["红果", "抖音"], schedule: "日更 1-2 集，晚 18-22 点上线", traffic: "前 3 秒抛出身份反差，投都市情感人群包", crisis: "避免炫富与地域歧视争议", rival: "重点监测同档期都市逆袭剧" },
  甜宠: { category: "现代", audience: "18-30 岁女性向观众", platforms: ["红果", "番茄"], schedule: "日更，周末加更告白/吻戏节点", traffic: "封面用高甜对视，投女性向恋爱人群", crisis: "警惕油腻台词与三观争议", rival: "拆解同季度甜宠爆款的人设差异" },
  悬疑: { category: "现代", audience: "20-40 岁推理爱好者", platforms: ["B站", "抖音"], schedule: "隔日更，保持讨论发酵时间", traffic: "投放反转片段但不剧透凶手", crisis: "防止抄袭指控，保留原创存证", rival: "监测同题材诡计撞车风险" },
  玄幻: { category: "幻想", audience: "18-35 岁男性向观众", platforms: ["抖音", "快手"], schedule: "日更，大境界突破节点周末双更", traffic: "突出特效打斗与升级爽点", crisis: "避免血腥暴力尺度超标", rival: "对比同题材特效与战力体系" },
  古风: { category: "古代", audience: "20-40 岁女性向与传统文化爱好者", platforms: ["红果", "B站"], schedule: "日更，节气/节日配合古风营销", traffic: "服化道特写 + 氛围空镜做素材", crisis: "注意历史虚无主义与服化道考据争议", rival: "监测同朝代背景剧集" },
  校园: { category: "现代", audience: "16-28 岁学生与刚毕业人群", platforms: ["B站", "番茄"], schedule: "避开考试周，寒暑假加更", traffic: "青春回忆杀 + 暗恋话题切片", crisis: "严禁校园霸凌美化与早恋争议", rival: "对比同档期青春剧的差异化人设" },
  职场: { category: "现代", audience: "22-40 岁上班族", platforms: ["红果", "抖音"], schedule: "工作日午休与晚间更新", traffic: "投加班/背锅/逆袭共情素材", crisis: "避免渲染过度内卷与职业歧视", rival: "拆解同类职场爽剧的反击节奏" },
  复仇: { category: "现代", audience: "25-45 岁爽剧用户", platforms: ["红果", "快手"], schedule: "日更，身份揭晓集配合投流冲榜", traffic: "投放「归来」与「打脸」高爽片段", crisis: "避免暴力复仇过度渲染", rival: "重点拆解同档期复仇剧的钩子密度" },
  重生: { category: "幻想", audience: "20-40 岁网文改编受众", platforms: ["红果", "番茄"], schedule: "日更，开篇重生点必须强钩子", traffic: "突出「再来一次」的信息差爽点", crisis: "注意宿命论与价值观导向", rival: "对比重生设定的信息差设计" },
  穿越: { category: "幻想", audience: "18-35 岁轻喜剧与脑洞用户", platforms: ["抖音", "B站"], schedule: "日更，古今碰撞梗做传播点", traffic: "投放现代梗在古代的反差片段", crisis: "避免歪曲历史与封建迷信导向", rival: "监测同类型古今梗撞梗" },
  科幻: { category: "幻想", audience: "18-40 岁科幻与二次元用户", platforms: ["B站", "抖音"], schedule: "隔日更，配合世界观解析短视频", traffic: "投设定向内容，强调世界观独创性", crisis: "避免 AI 恐慌与技术伦理争议", rival: "对比同题材视觉呈现成本" },
  灵异: { category: "幻想", audience: "20-35 岁惊悚爱好者", platforms: ["抖音", "快手"], schedule: "晚 20-24 点更新，配合夜间氛围", traffic: "投悬疑而非血腥素材，控制惊吓尺度", crisis: "严格遵守封建迷信审核红线", rival: "监测同类惊悚尺度与审核动态" },
  搞笑: { category: "其他", audience: "全年龄解压用户", platforms: ["抖音", "快手"], schedule: "日更，午休与晚间通勤时段", traffic: "直接投最搞笑的 15 秒片段", crisis: "避免低俗梗与冒犯特定群体", rival: "追踪热梗生命周期，及时换代" },
  治愈: { category: "其他", audience: "20-40 岁情绪疗愈需求用户", platforms: ["小红书", "B站"], schedule: "晚间更新，配合睡前场景", traffic: "投温暖台词与画面氛围素材", crisis: "避免贩卖焦虑后强行反转", rival: "对比同类治愈内容的情绪落点" },
  热血: { category: "其他", audience: "18-35 岁男性向与运动题材用户", platforms: ["抖音", "B站"], schedule: "日更，决战节点集中投流", traffic: "投高燃混剪与台词卡点", crisis: "避免暴力斗殴细节教学", rival: "对比同题材燃点分布密度" },
  宫斗: { category: "古代", audience: "25-45 岁女性向观众", platforms: ["红果", "番茄"], schedule: "日更，位份晋升节点加更", traffic: "投「黑化」与「反转」高光片段", crisis: "注意宫斗价值观与历史观审核", rival: "拆解同题材黑化节奏与台词" },
  民国: { category: "古代", audience: "25-45 岁年代剧爱好者", platforms: ["红果", "B站"], schedule: "日更，配合旗袍/上海滩视觉话题", traffic: "投年代氛围与身份错位素材", crisis: "严守历史背景真实性", rival: "监测同年代背景剧集服化道" },
  悬疑推理: { category: "现代", audience: "20-40 岁硬核推理用户", platforms: ["B站", "豆瓣"], schedule: "隔日更，保留观众推理讨论空间", traffic: "投线索细节向内容，不做剧透", crisis: "重点原创存证，防诡计撞车", rival: "建立同题材诡计库防撞" },
  家庭: { category: "现代", audience: "30-50 岁家庭观众", platforms: ["红果", "快手"], schedule: "晚间家庭时段更新", traffic: "投亲情共情与代际冲突素材", crisis: "避免婆媳对立过度激化", rival: "对比同类家庭剧和解落点" },
  逆袭: { category: "现代", audience: "20-45 岁下沉与都市爽剧用户", platforms: ["红果", "快手"], schedule: "日更，打脸节点配合投流放量", traffic: "投「被看不起→亮身份」经典结构", crisis: "避免拜金与成功学过度渲染", rival: "拆解同档期逆袭剧打脸间隔" },
};

export const genreCategories = ["全部", "现代", "古代", "幻想", "其他"];
export const genrePlatforms = ["全部", "红果", "番茄", "抖音", "快手", "B站", "小红书", "豆瓣"];
