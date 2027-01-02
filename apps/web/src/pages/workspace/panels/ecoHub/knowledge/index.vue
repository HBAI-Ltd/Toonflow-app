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
const favorites = ref<string[]>([]);
const selectedArticle = ref<KnowledgeArticle>();
const readerVisible = ref(false);

const filteredArticles = computed(() => {
  const query = keyword.value.trim().toLocaleLowerCase();
  return articles.filter(article => {
    if (activeCategory.value !== "all" && article.category !== activeCategory.value) return false;
    if (!query) return true;
    return [article.title, article.summary, ...article.tags].join(" ").toLocaleLowerCase().includes(query);
  });
});

function categoryCount(category: "all" | KnowledgeCategory) {
  return category === "all" ? articles.length : articles.filter(article => article.category === category).length;
}

function toggleFavorite(id: string) {
  favorites.value = favorites.value.includes(id)
    ? favorites.value.filter(item => item !== id)
    : [...favorites.value, id];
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