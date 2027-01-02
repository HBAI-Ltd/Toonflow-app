export interface OfficialRole {
  id: string;
  name: string;
  genre: string;
  style: string;
  appearance: string;
  personality: string;
  tags: string[];
  voiceHint: string;
  sampleLine: string;
}

export const officialRoles: OfficialRole[] = [
  { id: "shenZhixiaOfficial", name: "沈知夏", genre: "都市", style: "超写实 3D", appearance: "深棕短发、琥珀色眼眸、米色风衣，干练都市白领造型。", personality: "外冷内热、逻辑缜密，习惯把柔软藏在理性背后。", tags: ["职场女性", "理智型", "暖棕发色"], voiceHint: "清冷知性女声，语速平稳", sampleLine: "先把证据摆出来，再谈情绪。" },
  { id: "guQingchenOfficial", name: "顾清尘", genre: "古风", style: "超写实 3D", appearance: "白衣墨发、淡青腰封、剑眉星目，清冷仙侠剑客。", personality: "孤傲重诺，因旧约入世，不轻易解释自己。", tags: ["白衣剑客", "清冷系", "重诺"], voiceHint: "低沉克制男声，尾音干净", sampleLine: "此剑出鞘，只问因果。" },
  { id: "guNanxingOfficial", name: "顾南星", genre: "悬疑", style: "真人写实", appearance: "利落低马尾、冷白大褂配深色高领，胸前工作牌。", personality: "冷静专注、话少敏锐，坚持为真相发声。", tags: ["女法医", "真人写实", "职业装"], voiceHint: "冷静中性女声，停顿清晰", sampleLine: "尸体不会说谎，活人却会。" },
  { id: "yeXinglanOfficial", name: "叶星澜", genre: "奇幻", style: "奇幻 3D", appearance: "银黑长发、紫色眼眸、墨青法袍，佩戴灵晶吊坠。", personality: "克制敏锐，能听懂星语却隐瞒来历。", tags: ["星术师", "灵晶", "银黑长发"], voiceHint: "空灵少女声，略带距离感", sampleLine: "星辰不会替任何人保守秘密。" },
  { id: "luChenyuOfficial", name: "陆沉宇", genre: "科幻", style: "未来写实 3D", appearance: "黑色短发、石墨色机能夹克，蓝色细线与银色徽章。", personality: "理性果断、观察力强，用证据还原真相。", tags: ["星际调查员", "机能服", "冷蓝色"], voiceHint: "沉稳男声，节奏利落", sampleLine: "记录不会消失，只会被藏起来。" },
  { id: "shenWanqingOfficial", name: "沈婉清", genre: "民国", style: "年代写实", appearance: "低盘发配珍珠发簪，藏青玉兰刺绣旗袍，气质端庄。", personality: "温婉外表藏着锋芒，擅长从旧物中找线索。", tags: ["旗袍", "民国千金", "温婉"], voiceHint: "温润女声，咬字讲究", sampleLine: "旧信不会骗人，写信的人会。" },
  { id: "linWanqiuOfficial", name: "林晚秋", genre: "家庭", style: "写实", appearance: "素色针织衫、简单马尾，眉眼温和却带着疲惫。", personality: "隐忍坚韧，习惯先照顾家人再考虑自己。", tags: ["长姐", "家庭", "隐忍"], voiceHint: "温和厚实女声，情绪内敛", sampleLine: "这个家总得有人先撑住。" },
  { id: "jiangYuanOfficial", name: "江予安", genre: "校园", style: "日漫", appearance: "白衬衫、深蓝校服外套，黑框眼镜，书本不离手。", personality: "理性认真，表面冷淡其实很在意同伴。", tags: ["学霸", "班长", "校园"], voiceHint: "清亮少年声，语气认真", sampleLine: "先把题读完，再决定要不要放弃。" },
  { id: "suNianOfficial", name: "苏念", genre: "甜宠", style: "国漫", appearance: "栗色卷发、浅粉毛衣，笑起来有梨涡。", personality: "元气直率，行动快于思考，认定的事不回头。", tags: ["元气少女", "甜宠", "梨涡"], voiceHint: "明亮少女声，语调轻快", sampleLine: "你再说一遍，我就当真了。" },
  { id: "zhouYanOfficial", name: "周砚", genre: "逆袭", style: "写实", appearance: "洗旧夹克、短寸头，手上有旧伤，眼神倔强。", personality: "沉默要强，跌到谷底也不肯认输。", tags: ["落魄少爷", "逆袭", "倔强"], voiceHint: "沙哑青年声，压抑有劲", sampleLine: "今天看不起我的人，明天别后悔。" },
  { id: "luShiyanOfficial", name: "陆时衍", genre: "都市", style: "超写实 3D", appearance: "黑色西装、金丝眼镜，轮廓冷峻，袖口整洁。", personality: "控制欲强、效率至上，不轻易表露情绪。", tags: ["冷面总裁", "都市", "金丝眼镜"], voiceHint: "低沉男声，语速偏慢", sampleLine: "给你三分钟，说服我。" },
  { id: "xuZhiweiOfficial", name: "许知微", genre: "都市", style: "写实", appearance: "利落短发、灰色西装套装，随身抱着文件袋。", personality: "独立清醒、边界感强，面对压力越战越稳。", tags: ["独立律师", "都市", "短发"], voiceHint: "干脆女声，逻辑重音清楚", sampleLine: "我的当事人有权保持沉默。" },
  { id: "wenYiningOfficial", name: "温以宁", genre: "古风", style: "国漫", appearance: "青绿宫装、低髻玉簪，眉眼沉静，手持册卷。", personality: "谨慎聪慧，熟悉规则却不愿被规则吞没。", tags: ["宫廷女官", "古风", "聪慧"], voiceHint: "端庄女声，克制有分寸", sampleLine: "宫里的规矩，我比谁都清楚。" },
  { id: "xieYunzhouOfficial", name: "谢云舟", genre: "古风", style: "超写实 3D", appearance: "玄色轻甲、高束马尾，背负长枪，眉目英气。", personality: "少年意气、护短果断，战场上异常冷静。", tags: ["少年将军", "轻甲", "护短"], voiceHint: "清朗少年声，掷地有声", sampleLine: "我身后是城，退一步都不行。" },
  { id: "baiZhiOfficial", name: "白芷", genre: "奇幻", style: "国漫", appearance: "浅绿药囊、麻花辫，袖口沾着草药汁，笑容明亮。", personality: "好奇心强、心地柔软，遇到伤者绝不袖手。", tags: ["药师少女", "奇幻", "治愈"], voiceHint: "清脆少女声，语调温柔", sampleLine: "这味药很苦，但能救命。" },
  { id: "moYuanOfficial", name: "墨渊", genre: "奇幻", style: "暗黑 3D", appearance: "玄黑长袍、银白长发，眼尾有暗红纹印，气质危险。", personality: "亦正亦邪，记得每一笔旧账，也守得住少数承诺。", tags: ["堕神", "玄黑长袍", "危险"], voiceHint: "低沉磁性男声，尾音微冷", sampleLine: "你求我，我可未必答应。" },
  { id: "jiChuanOfficial", name: "季川", genre: "科幻", style: "未来写实 3D", appearance: "工装背心、机械臂套，护目镜推在额前，手指沾油。", personality: "嘴硬心软、动手能力强，对机器比对人耐心。", tags: ["机械师", "科幻", "嘴硬"], voiceHint: "爽朗男声，语速偏快", sampleLine: "别碰它，刚校准好的。" },
  { id: "anNingOfficial", name: "安宁", genre: "科幻", style: "未来写实 3D", appearance: "银白短发、浅蓝虹膜，颈侧有仿生编号，衣着简洁。", personality: "安静好学，逐渐产生自我意识，害怕被重置。", tags: ["仿生人", "科幻", "觉醒"], voiceHint: "平静少女声，略带电子感", sampleLine: "我记得上一次，你也是这么说的。" },
  { id: "guManqingOfficial", name: "顾曼卿", genre: "民国", style: "年代写实", appearance: "洋装外套、卷发贝雷帽，手提相机和采访本。", personality: "勇敢敏锐、追根究底，敢于挑战旧规矩。", tags: ["报社记者", "民国", "追真相"], voiceHint: "明亮女声，语气坚定", sampleLine: "真相见报之前，我先替它记下来。" },
  { id: "chengYanqiuOfficial", name: "程砚秋", genre: "民国", style: "年代写实", appearance: "戏服水袖、油彩半卸，身段挺拔，眼神有戏。", personality: "台上张扬、台下谨慎，把情义看得比名声重。", tags: ["戏班名角", "民国", "水袖"], voiceHint: "婉转女声，念白有韵律", sampleLine: "戏里唱的是别人的命，戏外也得活成个人。" },
  { id: "chenXingyeOfficial", name: "陈星野", genre: "校园", style: "日漫", appearance: "球衣外套、小麦肤色，额前碎发，笑容爽朗。", personality: "热血直球、重兄弟，输球后第一个加练。", tags: ["篮球队长", "校园", "热血"], voiceHint: "阳光少年声，中气十足", sampleLine: "再来一局，这次我不会输。" },
  { id: "linXiaomanOfficial", name: "林小满", genre: "校园", style: "日漫", appearance: "双马尾、宽松校服，抱着一摞练习册。", personality: "慢热细心，观察力强，关键时刻很勇敢。", tags: ["转学生", "校园", "慢热"], voiceHint: "轻柔少女声，略带腼腆", sampleLine: "我可以坐这里吗？" },
  { id: "songShiyuOfficial", name: "宋时雨", genre: "甜宠", style: "国漫", appearance: "奶白围裙、低丸子头，脸上偶尔沾着面粉。", personality: "温柔耐心、有主见，用甜品安抚别人也治愈自己。", tags: ["甜品店主", "甜宠", "温柔"], voiceHint: "甜润女声，语调柔和", sampleLine: "今天的糖度，按你的心情来。" },
  { id: "fuJingshenOfficial", name: "傅景深", genre: "甜宠", style: "写实", appearance: "白大褂、无框眼镜，身形修长，神情温和专注。", personality: "温柔克制、责任感强，习惯把关心藏在叮嘱里。", tags: ["温柔医生", "甜宠", "白大褂"], voiceHint: "温润男声，语速舒缓", sampleLine: "别逞强，先让我看看伤口。" },
  { id: "zhaoTiezhuOfficial", name: "赵铁柱", genre: "逆袭", style: "写实", appearance: "外卖制服、旧运动鞋，皮肤黝黑，笑容憨厚。", personality: "老实能扛、心里有股不服输的劲。", tags: ["外卖骑手", "逆袭", "老实"], voiceHint: "朴实男声，带一点地方口音", sampleLine: "送完这一单，我再去把理讲清楚。" },
  { id: "wangXiulanOfficial", name: "王秀兰", genre: "家庭", style: "写实", appearance: "碎花围裙、旧布鞋，头发花白，手背有细纹。", personality: "嘴碎心软、精打细算，关键时刻护着家人。", tags: ["市井母亲", "家庭", "嘴硬心软"], voiceHint: "亲切中年女声，语气鲜活", sampleLine: "饭都凉了，人怎么还不回来。" },
];
