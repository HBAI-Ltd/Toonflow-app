<template>
  <div class="knowledgePanel">
    <section class="knowledgeHero">
      <div class="heroTitle"><span class="heroIcon">知</span><h2>漫剧创作知识库</h2><el-tag effect="dark">{{ articles.length }} 篇示例</el-tag></div>
      <p>剧本、分镜、美术、音频、运营、合规、AI 工具七大方向，随用随查。</p>
      <el-input v-model="keyword" size="large" clearable placeholder="搜索知识：钩子、竖屏、音色、投流…" aria-label="搜索知识库" />
    </section>

    <nav class="categoryList" aria-label="知识分类">
      <button v-for="category in categories" :key="category.value" type="button" :class="{ active: activeCategory === category.value }" :aria-pressed="activeCategory === category.value" @click="activeCategory = category.value">
        {{ category.label }} {{ categoryCount(category.value) }}
      </button>
    </nav>

    <section class="articleList" aria-label="内置知识示例">
      <article v-for="article in filteredArticles" :key="article.id" class="articleCard">
        <div class="articleMain">
          <span class="articleIcon">{{ categoryMeta[article.category].short }}</span>
          <div class="articleCopy">
            <h3>{{ article.title }}</h3>
            <p>{{ article.summary }}</p>
            <div class="articleTags"><span v-for="tag in article.tags" :key="tag">{{ tag }}</span></div>
          </div>
          <button type="button" class="favoriteButton" :class="{ favorite: favorites.includes(article.id) }" :aria-label="favorites.includes(article.id) ? `取消收藏：${article.title}` : `收藏：${article.title}`" :aria-pressed="favorites.includes(article.id)" @click="toggleFavorite(article.id)">{{ favorites.includes(article.id) ? "★" : "☆" }}</button>
        </div>
        <button type="button" class="readButton" @click="openArticle(article)">阅读全文</button>
      </article>
      <el-empty v-if="!filteredArticles.length" description="没有匹配的知识，可更换关键词或分类" />
    </section>

    <section class="projectRecords">
      <header class="panelHeader">
        <h3>项目知识记录</h3>
        <span class="panelHint">读取 business/knowledge.json；与上方内置示例分开统计</span>
        <el-button size="small" text :loading="loading" @click="load">刷新</el-button>
      </header>
      <el-alert v-if="error" type="warning" :closable="false" show-icon :title="error" />
      <el-table v-else-if="records.length" :data="records" size="small" border>
        <el-table-column prop="title" label="标题" minWidth="200" showOverflowTooltip />
        <el-table-column prop="status" label="状态" width="100" />
        <el-table-column label="更新时间" width="170">
          <template #default="{ row }">{{ formatTime(row.updatedAt) }}</template>
        </el-table-column>
      </el-table>
      <el-empty v-else-if="!loading" description="暂无项目知识记录" />
      <div v-else class="panelLoading">正在读取记录…</div>
    </section>

    <el-dialog v-model="readerVisible" :title="selectedArticle?.title" width="min(720px, calc(100vw - 32px))" class="readerDialog">
      <template v-if="selectedArticle">
        <div class="readerMeta">
          <el-tag size="small">{{ categoryMeta[selectedArticle.category].label }}</el-tag>
          <span v-for="tag in selectedArticle.tags" :key="tag">{{ tag }}</span>
          <span>内置示例正文</span>
        </div>
        <p class="readerSummary">{{ selectedArticle.summary }}</p>
        <div class="readerContent">
          <section v-for="section in selectedArticle.sections" :key="section.heading">
            <h4>{{ section.heading }}</h4>
            <p v-for="paragraph in section.paragraphs" :key="paragraph">{{ paragraph }}</p>
          </section>
        </div>
      </template>
      <template #footer>
        <el-button @click="readerVisible = false">关闭</el-button>
        <el-button type="primary" @click="selectedArticle && toggleFavorite(selectedArticle.id)">{{ selectedArticle && favorites.includes(selectedArticle.id) ? "取消收藏" : "收藏" }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { formatTime } from "@toonflow/contracts";
import { useWorkspaceStore } from "@/stores/workspace";
import { readBusinessRecords, type BusinessRecord } from "@/lib/businessRecords";

const categoryMeta = {
  script: { label: "剧本创作", short: "剧" },
  storyboard: { label: "分镜技巧", short: "镜" },
  art: { label: "美术风格", short: "美" },
  audio: { label: "音频制作", short: "音" },
  growth: { label: "运营增长", short: "营" },
  compliance: { label: "合规版权", short: "规" },
  ai: { label: "AI 工具", short: "AI" },
} as const;

type KnowledgeCategory = keyof typeof categoryMeta;

interface KnowledgeArticle {
  id: string;
  title: string;
  summary: string;
  tags: string[];
  category: KnowledgeCategory;
  sections: { heading: string; paragraphs: string[] }[];
}

const articles: KnowledgeArticle[] = [
  {
    id: "hook-formula",
    title: "漫剧开场钩子的五种写法",
    summary: "从反常、危机、悬念、冲突和结果前置出发，选择适合题目的开场。",
    tags: ["钩子", "开场", "留存"],
    category: "script",
    sections: [
      { heading: "先建立问题，再交代背景", paragraphs: ["开场不必先讲完整世界观。优先让观众看到反常行为、迫近危险或强烈冲突，再用最短对白补齐理解当前事件所需的信息。", "例如把“主角自幼拜师”改为“主角在拜师宴上被师尊当众逐出”，先产生为什么，再进入解释。"] },
      { heading: "五种可直接改写的钩子", paragraphs: ["结果前置：先展示高光或灾难，再回到事件发生前；反常细节：熟悉场景出现不合理现象；即时危机：倒计时、追捕或揭穿；关系冲突：背叛、退婚、身份对立；信息缺口：观众知道真相而角色不知道。", "钩子必须与主线因果相关。只用奇观吸引注意、下一场却完全无关，会造成明显的期待落差。"] },
    ],
  },
  {
    id: "payoff-rhythm",
    title: "爽点密度与情绪节奏设计",
    summary: "用铺垫、压制、释放和余波安排兑现，而不是机械地每隔几秒堆砌反转。",
    tags: ["节奏", "爽点", "结构"],
    category: "script",
    sections: [
      { heading: "爽点来自有准备的兑现", paragraphs: ["先明确角色想要什么、受阻于谁、失败会失去什么，再让主角利用已展示过的能力或线索完成反击。没有铺垫的突然胜利，很难形成真实释放。", "可以把连续段落分为目标、受阻、加压、选择、兑现和余波。小兑现服务当前场景，大兑现服务阶段目标。"] },
      { heading: "密度要服从题材", paragraphs: ["“每 8—12 秒一个刺激点”只能作为竖屏短剧的检查启发，不是所有作品的硬性公式。悬疑需要留白，情感戏需要反应时间。", "检查时删去不改变人物关系、信息或风险的重复对白；如果连续多场只有压制没有进展，应提前安排一次局部兑现。"] },
    ],
  },
  {
    id: "scene-continuity",
    title: "分镜中的轴线、视线与连贯动作",
    summary: "让镜头切换保持空间关系清楚，减少观众对人物位置和动作方向的误读。",
    tags: ["轴线", "视线", "动作衔接"],
    category: "storyboard",
    sections: [
      { heading: "先确定空间，再切特写", paragraphs: ["对话或追逐开始时，用一个能交代人物位置的建立镜头固定方向。后续近景和特写应保持一致的视线关系，直到剧情明确改变站位。", "需要越轴时，可以插入移动镜头、中性正面镜头或重新建立空间的全景，避免直接跳切造成方向反转。"] },
      { heading: "动作交接保留关键帧", paragraphs: ["开门、转身、出拳、递物等连续动作，可在不同景别中保留同一个动作阶段。上一镜抬起手，下一镜不要突然已经完成结果。", "分镜表至少写清景别、人物位置、视线方向、动作起止和对白落点，再交给生成或绘制环节。"] },
    ],
  },
  {
    id: "vertical-storyboard",
    title: "竖屏构图的信息层级",
    summary: "优先保证脸部、关键道具和字幕区域，避免把横向场面硬裁成竖屏。",
    tags: ["竖屏", "构图", "字幕安全区"],
    category: "storyboard",
    sections: [
      { heading: "主体放在视觉中心附近", paragraphs: ["竖屏横向空间有限，双人对话可用前后景、过肩或分切镜头，不必强行让两人并肩占满画面。关键表情和动作应避开顶部账号信息与底部字幕区域。", "全景只在交代环境或动作关系时使用；情绪变化通常更适合近景和特写。"] },
      { heading: "为声音与字幕预留空间", paragraphs: ["分镜阶段标出字幕、标题和平台控件可能覆盖的区域。关键证据、手机屏幕文字和道具线索不能放在这些位置。", "生成后应按实际播放尺寸检查，而不是只在大屏剪辑软件里确认构图。"] },
    ],
  },
  {
    id: "character-consistency",
    title: "角色视觉锚点与一致性档案",
    summary: "用少量稳定特征跨镜头维持身份，而不是每次重写全部外貌描述。",
    tags: ["角色一致性", "视觉锚点", "参考图"],
    category: "art",
    sections: [
      { heading: "选择不容易被角度破坏的特征", paragraphs: ["发型轮廓、瞳色、固定配饰、服装主色和标志性纹样适合作为锚点。过多且互相冲突的细节会增加生成不稳定的概率。", "为角色保存正面、侧面、半身和表情参考，并记录每个参考图对应的服装与剧情阶段。"] },
      { heading: "变化必须有剧情依据", paragraphs: ["受伤、换装、年龄变化和伪装应建立新的状态，而不是覆盖原始角色档案。这样可以在回忆、后续场次和不同宣传物料中复用正确版本。", "发现某一镜偏移时，优先检查是否误用了其他状态参考，再调整提示词，不要同时改动全部锚点。"] },
    ],
  },
  {
    id: "scene-style-bible",
    title: "场景风格统一：光线、色彩与材质",
    summary: "用可复用的场景规则区分地点和情绪，避免每个镜头像来自不同作品。",
    tags: ["场景", "色彩", "风格"],
    category: "art",
    sections: [
      { heading: "为主要地点建立固定规则", paragraphs: ["每个核心场景记录时代、地点、主色、光源方向、材质和关键陈设。雨夜街巷与白天室内不应只靠“同一风格”这种宽泛描述维持一致。", "情绪变化优先通过灯光、天气和构图完成，保留场景本身的空间识别特征。"] },
      { heading: "参考图需要标注用途", paragraphs: ["色彩参考、构图参考和材质参考不要混为一张“风格图”。明确每张参考只借鉴什么，能减少无关元素被带入镜头。", "项目内使用参考素材前，还应确认其来源和授权范围。"] },
    ],
  },
  {
    id: "voice-emotion",
    title: "音色选择与对白情绪校准",
    summary: "先区分角色声线和表演情绪，再处理语速、停顿与响度。",
    tags: ["音色", "对白", "情绪"],
    category: "audio",
    sections: [
      { heading: "声线稳定，情绪随场次变化", paragraphs: ["角色的年龄感、音色和口齿特征应保持稳定；愤怒、克制、悲伤等变化主要通过表演参数、停顿和重音处理。", "试音时使用同一段包含叙述、质问和低声情绪的台词，便于比较不同音色，而不是只听一句问候。"] },
      { heading: "停顿也是剧本信息", paragraphs: ["在转折、隐瞒和回答前保留短暂停顿，能让观众理解角色的心理变化。但停顿过长会拖慢短剧节奏，应结合镜头反应修剪。", "生成失败或发音异常的句子应单独重试并保留原文，不要自动重复提交整段任务。"] },
    ],
  },
  {
    id: "sound-mix",
    title: "人声、音乐与音效的基础混音顺序",
    summary: "先保证对白清楚，再用音效和音乐补充空间、动作与情绪。",
    tags: ["混音", "BGM", "音效"],
    category: "audio",
    sections: [
      { heading: "按叙事重要性分配声音", paragraphs: ["对白承载主要信息时，音乐和环境音应退让；动作场面可以让音效主导，但不能掩盖关键台词。", "先统一各段人声的响度和噪声，再加入环境底噪，最后处理音乐起伏，避免每切一个镜头就出现明显音量跳变。"] },
      { heading: "检查手机外放", paragraphs: ["最终至少用手机外放和耳机分别检查。低频过多、齿音刺耳或背景音乐盖住对白，在不同设备上的表现会不同。", "音乐和音效同样需要确认授权，不能因为出现在工具素材库就默认可以商用。"] },
    ],
  },
  {
    id: "campaign-test",
    title: "投流素材的单变量测试",
    summary: "一次只验证一个主要变量，并区分点击意图与正片承接。",
    tags: ["投流", "测试", "封面"],
    category: "growth",
    sections: [
      { heading: "明确本轮验证的问题", paragraphs: ["测试开场钩子时，尽量保持封面、时长、受众和投放条件一致；测试封面时，则不要同时更换整条剪辑。否则数据变化无法归因。", "点击高但留存低，可能是素材承诺与正片不一致；点击低而留存好，则应优先检查封面和前两秒的信息表达。"] },
      { heading: "小样本不下确定结论", paragraphs: ["消耗、曝光和转化样本不足时，只记录现象，不急于宣称某一种公式必然有效。不同题材、受众和投放阶段也不能直接套用同一阈值。", "投放前确认素材中的人物、音乐、字体和片段具有合法使用权。"] },
    ],
  },
  {
    id: "series-retention",
    title: "系列化内容的承接与回看",
    summary: "让新观众能进入、老观众有回报，而不是只依靠上一集结尾的悬念。",
    tags: ["系列", "留存", "追剧"],
    category: "growth",
    sections: [
      { heading: "前情只补当前必需信息", paragraphs: ["用最短画面或对白提示上一集的关键结果，避免重复完整剧情。新观众应能理解本集目标，老观众则能发现伏笔的推进。", "每集至少推进一个具体关系、线索或风险，不要让整集只停留在提问。"] },
      { heading: "结尾悬念要有兑现计划", paragraphs: ["记录悬念提出集数、计划兑现集数和对应答案。连续抛出问题却不回答，会消耗观众信任。", "系列角色的服装、道具和关系状态应与项目世界状态保持一致。"] },
    ],
  },
  {
    id: "rights-checklist",
    title: "发布前的素材授权与合规检查",
    summary: "分别核查人物、声音、音乐、字体、图片和品牌元素，不只看平台审核结果。",
    tags: ["版权", "授权", "发布"],
    category: "compliance",
    sections: [
      { heading: "保留素材来源和授权证据", paragraphs: ["为角色参考图、真人肖像、声音克隆、音乐、字体和外部视频记录来源、授权范围、期限和商用条件。平台提供生成能力，不等于所有输出都当然拥有完整权利。", "使用真实人物或克隆声音前，应取得明确授权，不得利用技术冒充他人或制作误导性内容。"] },
      { heading: "内容审核与权利审核分开", paragraphs: ["平台内容审核通过，不代表第三方版权、肖像或音乐权利已经清晰。涉及医疗、金融、案件和历史等内容时，还应核对事实表达，避免把虚构剧情包装成真实结论。", "具体规则以发布地区、平台和最新法律法规为准；高风险项目应咨询专业人士。"] },
    ],
  },
  {
    id: "ai-task-recovery",
    title: "AI 生成失败、中断与重复提交处理",
    summary: "无法确认上游结果时先核对任务状态，不自动重发可能已经执行的请求。",
    tags: ["AI 工具", "失败恢复", "幂等"],
    category: "ai",
    sections: [
      { heading: "区分校验失败和未知执行状态", paragraphs: ["参数错误、未配置模型或余额不足通常可以在提交前或请求响应中确认；网络中断和流式连接失败则可能发生在上游已接收之后。", "后者应显示状态未知或待核对，并保留请求标识，由用户核对后决定是否重试。不要在页面刷新或组件重挂载时自动重复提交。"] },
      { heading: "保存已经确认的部分", paragraphs: ["文本流中断时，可以保留已接收内容并明确标记未完成；图片或视频任务则以真实任务状态和产物为准，不用占位图冒充成功。", "重试前检查当前项目、步骤和参数是否已经变化，避免把旧项目的结果写入新项目。"] },
    ],
  },
  {
    id: "dialogue-subtext",
    title: "对白潜台词与信息差设计",
    summary: "让角色说的和想的形成张力，用信息差推动观众继续看下去。",
    tags: ["对白", "潜台词", "信息差"],
    category: "script",
    sections: [
      { heading: "表层台词与真实意图分开", paragraphs: ["角色在隐瞒、试探或威胁时，很少直接说出真实目的。把“我怀疑你”改写成关心天气、追问旧物或突然沉默，往往更有戏剧张力。", "每段关键对白至少明确角色想得到什么、害怕暴露什么，以及对方已经知道多少。"] },
      { heading: "用信息差制造追看", paragraphs: ["观众知道而角色不知道，会产生担忧；角色知道而观众不知道，会产生好奇；双方都知道但不说破，会产生对峙感。三种信息差应交替使用，避免长时间停留在同一种。", "信息差揭示后要带来关系或行动变化，否则只是无效悬念。"] },
    ],
  },
  {
    id: "shot-size-rhythm",
    title: "景别变化与镜头节奏",
    summary: "用远景、中景、近景和特写的交替控制信息量与情绪强度。",
    tags: ["景别", "节奏", "分镜"],
    category: "storyboard",
    sections: [
      { heading: "景别服务信息与情绪", paragraphs: ["远景交代空间和人物关系，中景承载动作与对话，近景突出反应，特写强调细节和情绪爆点。连续使用同一景别容易让剪辑显得平。", "进入情绪高潮前可以先用中景铺垫，再切近景或特写；反转揭示时则可用特写细节接拉远。"] },
      { heading: "镜头时长服从内容", paragraphs: ["台词镜头要留出呼吸和反应时间，动作镜头则要保证动作起止可读。不要为了卡点把关键反应切掉，也不要用过长空镜拖慢节奏。", "检查分镜时朗读对白并估算时长，比只看秒数更容易发现节奏问题。"] },
    ],
  },
  {
    id: "prop-visual-anchor",
    title: "关键道具的视觉锚点",
    summary: "让线索道具在形状、材质和颜色上保持稳定，避免观众认不出伏笔。",
    tags: ["道具", "伏笔", "视觉锚点"],
    category: "art",
    sections: [
      { heading: "道具需要可识别的稳定特征", paragraphs: ["关键道具应确定轮廓、材质、颜色和标志性纹样，并在不同景别与光线下保持一致。不要在每个镜头重新设计一个相似但不同的物件。", "首次出现时给足清晰特写，后续可以只露局部，但必须保留至少一个稳定识别特征。"] },
      { heading: "道具状态跟随剧情变化", paragraphs: ["破损、沾血、被打开或更换位置都应作为状态变化记录，避免前后矛盾。回忆镜头与当前镜头可以使用不同状态，但要能区分时间。", "道具与角色、场景的关系应写入世界状态，方便分镜和美术环节引用。"] },
    ],
  },
  {
    id: "dubbing-status-flow",
    title: "配音计划状态流转与交付",
    summary: "用待生成、已对位、已混音、已交付四个状态管理配音进度。",
    tags: ["配音", "状态流转", "交付"],
    category: "audio",
    sections: [
      { heading: "状态只能向前推进", paragraphs: ["每条对白配音从待生成开始，依次进入已对位、已混音和已交付。进入终态后不应回退，需要返工时应新建一条返工记录并说明原因。", "推进状态前要确认对应音频、镜头时长和字幕位置已经同步更新。"] },
      { heading: "先对位再混音", paragraphs: ["先检查台词是否完整、语速是否自然、停顿是否落在镜头反应点上，再进入混音。直接混音后再改台词会导致重复返工。", "交付前抽查手机外放与耳机效果，确认对白清楚且没有被配乐或音效盖住。"] },
    ],
  },
  {
    id: "voice-consistency",
    title: "音色一致性检查与多语言规划",
    summary: "提前为角色建立音色映射、情绪梯度和多语言版本，减少后期补录。",
    tags: ["音色", "一致性", "多语言"],
    category: "audio",
    sections: [
      { heading: "先映射再生成配音", paragraphs: ["每个有台词的角色都应有明确的音色映射。出现配音条目却找不到角色映射时，应先补齐映射再继续生成。", "音色映射要记录声音指纹和情绪梯度，避免同一角色在不同集数出现明显声线变化。"] },
      { heading: "多语言版本预留情绪梯度", paragraphs: ["计划出海的项目应在音色映射阶段就标注支持语言，并为每种语言保留情绪梯度说明。只写语言名称而不写表演要求，容易导致外语版本情绪扁平。", "多语言配音与字幕时间轴应分别校验，不能假设不同语言时长完全一致。"] },
    ],
  },
  {
    id: "comment-ops",
    title: "评论区运营与话题引导",
    summary: "用可讨论的问题和角色立场引导评论，而不是直接剧透或硬广。",
    tags: ["评论区", "话题", "互动"],
    category: "growth",
    sections: [
      { heading: "问题要具体且可站队", paragraphs: ["“你觉得好看吗”很难引发讨论；换成“如果你是主角，会原谅他还是当场揭穿”更容易得到立场表达。问题应与当前剧情冲突直接相关。", "置顶评论可以补充细节或抛出二选一，但不要提前泄露下一集反转。"] },
      { heading: "区分自然讨论与引导话术", paragraphs: ["记录哪些话题带来真实讨论，哪些只带来重复刷屏。过度使用固定句式会让评论区显得机械化，也会降低观众信任。", "对负面反馈先区分剧情理解障碍、节奏问题和素材问题，再决定修改方向。"] },
    ],
  },
  {
    id: "release-calendar",
    title: "排播档期与系列节奏",
    summary: "把更新频率、关键剧情节点和投放资源放在同一张排期表里。",
    tags: ["排播", "档期", "系列"],
    category: "growth",
    sections: [
      { heading: "关键节点优先锁定", paragraphs: ["先确定首播、付费卡点、大反转和季终日期，再倒推素材制作与审核时间。不要等成片完成后再临时决定排播。", "同一账号的多部作品要错开重点更新日，避免内部流量互相挤压。"] },
      { heading: "为不确定性留缓冲", paragraphs: ["审核、素材授权和生成失败都可能推迟上线，排期应预留可调整的缓冲集。不要把全部宣传资源压在单集上。", "每集发布后记录完播、互动和追更反馈，用于调整后续排播节奏。"] },
    ],
  },
  {
    id: "ai-label-policy",
    title: "AI 生成标识与平台备案",
    summary: "区分内容审核、AI 标识和权利授权，发布前分别检查。",
    tags: ["AI 标识", "备案", "发布"],
    category: "compliance",
    sections: [
      { heading: "按平台要求显式标识", paragraphs: ["使用 AI 生成或合成的人物、画面、声音时，应按发布平台要求添加显著标识，并在需要时保留生成记录和素材来源。", "不要通过裁切、遮挡或二次剪辑去除必须保留的 AI 标识。"] },
      { heading: "标识不等于授权", paragraphs: ["添加 AI 标识不能替代肖像、声音、音乐和字体授权。涉及真人原型或声音克隆时，应保留明确授权证据。", "不同地区和平台规则不同，正式发布前应核对最新平台规范。"] },
    ],
  },
  {
    id: "json-output-validation",
    title: "AI 结构化输出与校验兜底",
    summary: "把 AI 返回的 JSON 当作外部输入处理，解析、校验、降级都不能省。",
    tags: ["AI 工具", "JSON", "校验"],
    category: "ai",
    sections: [
      { heading: "解析成功不等于结构有效", paragraphs: ["模型可能返回缺少字段、类型错误或多余内容。解析 JSON 后必须逐字段校验、裁剪数值范围，并为缺失字段提供安全默认值或明确报错。", "关键等级字段应采用严格白名单，例如只接受 green 和 yellow，其余一律按 red 处理。"] },
      { heading: "失败时保留可追溯信息", paragraphs: ["解析失败时展示原文片段并提示重试，不要把异常内容写入正式记录。保存失败时保留当前页面结果并明确告知用户。", "对需要落库的多条结果，全部保存成功后再更新本地列表，避免界面与持久化状态不一致。"] },
    ],
  },
];

const categories: { label: string; value: "all" | KnowledgeCategory }[] = [
  { label: "全部", value: "all" },
  ...(Object.entries(categoryMeta).map(([value, meta]) => ({ label: meta.label, value: value as KnowledgeCategory }))),
];

const workspace = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const loading = ref(false);
const error = ref("");
const keyword = ref("");
const activeCategory = ref<"all" | KnowledgeCategory>("all");
const favorites = ref<string[]>(readFavorites());
const selectedArticle = ref<KnowledgeArticle>();
const readerVisible = ref(false);

function readFavorites() {
  try {
    const raw = localStorage.getItem("knowledge_favs");
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function persistFavorites() {
  try {
    localStorage.setItem("knowledge_favs", JSON.stringify(favorites.value));
  } catch {
    // 收藏仅在本地保存，浏览器存储不可用时忽略。
  }
}

const filteredArticles = computed(() => {
  const query = keyword.value.trim().toLocaleLowerCase();
  return articles.filter(article => {
    if (activeCategory.value !== "all" && article.category !== activeCategory.value) return false;
    if (!query) return true;
    const content = article.sections.flatMap(section => [section.heading, ...section.paragraphs]);
    return [article.title, article.summary, ...article.tags, ...content].join(" ").toLocaleLowerCase().includes(query);
  });
});

function categoryCount(category: "all" | KnowledgeCategory) {
  return category === "all" ? articles.length : articles.filter(article => article.category === category).length;
}

function toggleFavorite(id: string) {
  favorites.value = favorites.value.includes(id)
    ? favorites.value.filter(item => item !== id)
    : [...favorites.value, id];
  persistFavorites();
}

function openArticle(article: KnowledgeArticle) {
  selectedArticle.value = article;
  readerVisible.value = true;
}

async function load() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  loading.value = true;
  error.value = "";
  try {
    records.value = await readBusinessRecords(directory, "knowledge");
  } catch (cause) {
    error.value = cause instanceof Error ? `读取知识库记录失败：${cause.message}` : "读取知识库记录失败";
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<style scoped lang="scss">
.knowledgePanel {
  display: grid;
  gap: 14px;
  align-content: start;
  min-height: 100%;
  padding: 4px 2px 24px;
}

.knowledgeHero {
  padding: 20px;
  border: 1px solid var(--el-border-color-light);
  border-radius: 12px;
  background:
    radial-gradient(circle at 92% 0, color-mix(in srgb, var(--el-color-primary) 16%, transparent), transparent 46%),
    var(--el-bg-color);

  .heroTitle {
    display: flex;
    align-items: center;
    gap: 9px;
    flex-wrap: wrap;

    h2 { margin: 0; font-size: 20px; }
  }

  .heroIcon {
    display: inline-grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 8px;
    color: var(--el-color-primary);
    background: var(--el-color-primary-light-9);
    font-size: 14px;
    font-weight: 700;
  }

  p { margin: 9px 0 16px; color: var(--el-text-color-secondary); font-size: 13px; line-height: 1.6; }
}

.categoryList {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;

  button {
    padding: 7px 13px;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 999px;
    color: var(--el-text-color-regular);
    background: var(--el-fill-color-blank);
    font-size: 12px;
    cursor: pointer;

    &:hover { color: var(--el-color-primary); border-color: var(--el-color-primary-light-5); }
    &.active { color: #fff; border-color: var(--el-color-primary); background: var(--el-color-primary); }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
  }
}

.articleList { display: grid; gap: 10px; }

.articleCard {
  overflow: hidden;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 10px;
  background: var(--el-bg-color);
}

.articleMain {
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr) 36px;
  gap: 13px;
  padding: 16px 16px 12px;
}

.articleIcon {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 9px;
  color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
  font-size: 13px;
  font-weight: 700;
}

.articleCopy {
  min-width: 0;

  h3 { margin: 1px 0 7px; font-size: 16px; line-height: 1.45; }
  p { margin: 0; color: var(--el-text-color-secondary); font-size: 13px; line-height: 1.65; }
}

.articleTags, .readerMeta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;

  span:not(.el-tag) {
    padding: 2px 8px;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 999px;
    color: var(--el-text-color-secondary);
    font-size: 11px;
  }
}

.favoriteButton {
  align-self: start;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 6px;
  color: var(--el-text-color-placeholder);
  background: transparent;
  font-size: 23px;
  line-height: 1;
  cursor: pointer;

  &:hover, &.favorite { color: var(--el-color-warning); background: var(--el-fill-color-light); }
  &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
}

.readButton {
  display: block;
  width: calc(100% - 32px);
  margin: 0 16px 16px;
  padding: 9px 12px;
  border: 0;
  border-radius: 7px;
  color: var(--el-text-color-secondary);
  background: var(--el-fill-color-light);
  font-size: 13px;
  cursor: pointer;

  &:hover { color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
  &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
}

.projectRecords {
  display: grid;
  gap: 12px;
  margin-top: 8px;
  padding-top: 18px;
  border-top: 1px solid var(--el-border-color-lighter);
}

.panelHeader {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;

  h3 { margin: 0; font-size: 15px; }
  .panelHint { flex: 1; color: var(--el-text-color-secondary); font-size: 12px; }
}

.panelLoading { color: var(--el-text-color-secondary); font-size: 13px; }
.readerSummary { margin: 14px 0; color: var(--el-text-color-secondary); font-size: 13px; line-height: 1.7; }
.readerContent {
  max-height: min(58vh, 620px);
  padding-right: 6px;
  overflow: auto;

  section + section { margin-top: 20px; }
  h4 { margin: 0 0 8px; font-size: 15px; }
  p { margin: 8px 0 0; font-size: 14px; line-height: 1.9; color: var(--el-text-color-regular); }
}

@media (max-width: 600px) {
  .knowledgeHero { padding: 15px; }
  .articleMain { grid-template-columns: 34px minmax(0, 1fr) 32px; gap: 10px; padding: 13px 12px 10px; }
  .articleIcon { width: 32px; height: 32px; }
  .articleCopy h3 { font-size: 15px; }
  .readButton { width: calc(100% - 24px); margin: 0 12px 12px; }
}
</style>