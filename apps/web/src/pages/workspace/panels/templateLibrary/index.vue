<template>
  <div class="templatePanel">
    <header class="tpHeader">
      <div>
        <h2 class="tpTitle">模板库</h2>
        <p class="tpSubtitle">5 类 {{ templates.length }} 个创作模板 · 收藏、复制、一键填入成片</p>
      </div>
      <div class="tpHeaderTools">
        <el-switch v-model="favoriteOnly" size="small" activeText="只看收藏" />
        <el-tag size="small" type="info">已收藏 {{ favoriteIds.length }} 个</el-tag>
      </div>
    </header>

    <el-radio-group v-model="activeCategory" size="small" class="tpCategories">
      <el-radio-button value="all">全部</el-radio-button>
      <el-radio-button v-for="item in templateCategories" :key="item.key" :value="item.key">{{ item.label }}</el-radio-button>
    </el-radio-group>

    <div v-if="visibleTemplates.length" class="tpGrid">
      <article v-for="item in visibleTemplates" :key="item.id" class="tpCard">
        <div class="tpCardHead">
          <el-tag size="small" type="primary">{{ categoryLabel(item.category) }}</el-tag>
          <button
            type="button"
            class="tpFavButton"
            :class="{ active: isFavorite(item.id) }"
            :aria-label="isFavorite(item.id) ? '取消收藏' : '收藏模板'"
            @click="toggleFavorite(item.id)">
            <component :is="isFavorite(item.id) ? StarFilled : Star" :size="16" />
          </button>
        </div>
        <h3 class="tpCardTitle">{{ item.title }}</h3>
        <p class="tpCardSummary">{{ item.summary }}</p>
        <pre class="tpCardContent">{{ item.content }}</pre>
        <div class="tpCardActions">
          <el-button size="small" :icon="Copy" @click="copyTemplate(item)">复制</el-button>
          <el-button size="small" type="primary" :icon="Send" @click="fillToPipeline(item)">填入成片</el-button>
        </div>
      </article>
    </div>
    <el-empty v-else description="当前分类暂无收藏模板" />
  </div>
</template>

<script setup lang="ts">
import { computed, inject, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconCopy as Copy, IconStar as Star, IconStarFilled as StarFilled, IconSend as Send } from "@tabler/icons-vue";
import { copyText } from "@/lib/agentText";

type TemplateCategoryKey = "script" | "hook" | "storyboard" | "cover" | "prompt";

interface TemplateItem {
  id: string;
  category: TemplateCategoryKey;
  title: string;
  summary: string;
  content: string;
}

const favoriteStorageKey = "template_favs";
const applyStorageKey = "template_apply";

const templateCategories: { key: TemplateCategoryKey; label: string }[] = [
  { key: "script", label: "剧本结构" },
  { key: "hook", label: "开头钩子" },
  { key: "storyboard", label: "分镜模板" },
  { key: "cover", label: "封面文案" },
  { key: "prompt", label: "提示词" },
];

const templates: TemplateItem[] = [
  {
    id: "script-three-act",
    category: "script",
    title: "三幕结构",
    summary: "把故事拆成建立、升级、反转三幕，快速搭建单集骨架。",
    content: "请把【故事】改写为三幕结构：第一幕建立主角欲望与危机，第二幕升级冲突与代价，第三幕反转与解决。每一幕给出关键事件、人物动作和结尾钩子。",
  },
  {
    id: "script-golden-15s",
    category: "script",
    title: "黄金 15 秒",
    summary: "前 3 秒冲突、10 秒悬念、15 秒反转，适合信息流开场。",
    content: "为【故事】写 15 秒开场：第 1 秒出现冲突，第 3 秒抛出悬念，第 10 秒出现反转钩子。输出画面、台词、音效和字幕节奏。",
  },
  {
    id: "script-episode-outline",
    category: "script",
    title: "单集大纲",
    summary: "生成 12 集短剧分集大纲，每集包含核心事件与结尾钩子。",
    content: "为【故事】写 12 集短剧分集大纲，每集包含核心事件、人物关系变化、情绪转折与结尾钩子，并标注每集建议时长。",
  },
  {
    id: "script-twelve-episodes",
    category: "script",
    title: "12 集连载节奏",
    summary: "按起承转合分配 12 集爆点与付费卡点。",
    content: "把【故事】规划为 12 集连载：第 1-3 集建立人物与主线，第 4-6 集升级冲突，第 7-9 集连续反转，第 10-12 集收束与留续季钩子。标出每集付费卡点和追更理由。",
  },
  {
    id: "script-ending-hook",
    category: "script",
    title: "结尾钩子",
    summary: "为单集结尾设计 3 个强追看钩子。",
    content: "为【本集结尾】设计 3 个追看钩子：分别使用身份反转、信息差揭示、危机逼近三种方式，每个钩子给出最后一句台词和定格画面。",
  },
  {
    id: "hook-conflict",
    category: "hook",
    title: "冲突开场",
    summary: "第一秒直接抛出人物冲突，适合强节奏短剧。",
    content: "为【故事】写一个冲突开场：第 1 秒出现人物对立或利益冲突，随后 5 秒交代双方身份和矛盾，结尾抛出必须继续看的问题。",
  },
  {
    id: "hook-suspense",
    category: "hook",
    title: "悬念开场",
    summary: "用异常事件或未解问题抓住观众。",
    content: "为【故事】写一个悬念开场：先展示一个反常结果，再倒序交代起因线索，但暂不揭晓答案；输出画面描述、旁白和字幕。",
  },
  {
    id: "hook-reversal",
    category: "hook",
    title: "反转开场",
    summary: "先给结论再反转，制造第一波讨论点。",
    content: "为【故事】设计 3 个开场反转：每个反转包含表面情境、真实身份或目的、反转揭示画面，控制在 10 秒以内。",
  },
  {
    id: "hook-identity-gap",
    category: "hook",
    title: "身份反差",
    summary: "用身份错位与处境落差制造代入感。",
    content: "为【角色】设计身份反差开场：先展示其被低估的处境，再给出隐藏身份或能力的线索，不要立刻揭晓全部底牌。",
  },
  {
    id: "storyboard-emotion-push",
    category: "storyboard",
    title: "情绪推镜",
    summary: "中景推进近景，表现角色情绪突变。",
    content: "中景推进到近景，角色【角色名】听到消息后表情从平静转为震惊，背景轻微虚化；标注台词、音效和镜头时长。",
  },
  {
    id: "storyboard-confrontation",
    category: "storyboard",
    title: "对峙镜头",
    summary: "双人对峙、过肩构图与压迫氛围。",
    content: "双人对峙中景，过肩构图，左右分屏式站位，背景压暗，紧张氛围；输出景别、运镜、台词、画面备注和时长。",
  },
  {
    id: "storyboard-reversal-closeup",
    category: "storyboard",
    title: "反转特写",
    summary: "特写细节后快速拉远揭示反转信息。",
    content: "特写角色眼睛，瞳孔收缩，快速拉远揭示身后【物体】；设计反转瞬间的定格画面、音效和字幕。",
  },
  {
    id: "storyboard-scene-establish",
    category: "storyboard",
    title: "场景建立",
    summary: "用全景建立空间关系，为后续冲突做铺垫。",
    content: "为【场景】设计建立镜头：全景交代时间、地点、人物站位和空间关系，再切到关键道具或人物动作特写。",
  },
  {
    id: "cover-title",
    category: "cover",
    title: "短剧标题",
    summary: "生成 10 个有冲突感的短剧标题。",
    content: "为【故事】起 10 个短剧标题，要求 12 字以内、有冲突感、适合信息流投放，并标出最推荐的 3 个。",
  },
  {
    id: "cover-big-text",
    category: "cover",
    title: "封面大字",
    summary: "主标题 + 副标题组合，突出反转或身份差。",
    content: "为【故事】写 5 组封面大字，主标题 6-8 字，副标题 10-14 字，突出反转或身份差，并说明画面主体和配色建议。",
  },
  {
    id: "cover-ad-hook",
    category: "cover",
    title: "投放钩子",
    summary: "前 3 秒必须出现冲突或身份反转的投放文案。",
    content: "为【故事】写 3 条投流开头文案，前 3 秒必须出现冲突或身份反转；每条给出前 3 秒画面、台词和字幕。",
  },
  {
    id: "cover-character-tag",
    category: "cover",
    title: "人物标签",
    summary: "为角色设计一句话记忆标签与宣传点。",
    content: "为【角色】设计 5 个一句话人物标签，突出身份反差、核心欲望和记忆点，适合放在海报和账号简介中。",
  },
  {
    id: "prompt-three-view",
    category: "prompt",
    title: "角色三视图",
    summary: "生成角色正面、侧面、背面设定图提示词。",
    content: "为角色【角色名】生成三视图：正面、侧面、背面；写实漫剧风格，统一服装与发型，纯色背景，全身站姿，高清角色设定图。",
  },
  {
    id: "prompt-expression-pack",
    category: "prompt",
    title: "角色表情包",
    summary: "生成 6 格角色表情拆分图提示词。",
    content: "为角色【角色名】生成 6 格表情：微笑、愤怒、惊讶、悲伤、害羞、坚定；同一角色，相同画风与服装，纯色背景，六宫格排版。",
  },
  {
    id: "prompt-scene-mood",
    category: "prompt",
    title: "场景氛围",
    summary: "用环境、构图和光线约束场景氛围。",
    content: "【地点】夜景，雨后湿润地面，霓虹反光，电影感构图，35mm，浅景深，竖屏 9:16，主体位于画面中心偏下。",
  },
  {
    id: "prompt-prop-closeup",
    category: "prompt",
    title: "关键道具",
    summary: "特写道具细节，用于线索揭示。",
    content: "特写道具【道具名】，背景虚化，材质细节清晰，冷色调，悬疑氛围，主体占画面 60%，无文字水印。",
  },
];

const switchWorkspacePanel = inject<((panel: string, tab?: string) => Promise<boolean>) | undefined>("switchWorkspacePanel", undefined);
const activeCategory = ref<"all" | TemplateCategoryKey>("all");
const favoriteOnly = ref(false);
const favoriteIds = ref<string[]>(readFavorites());

function readFavorites(): string[] {
  try {
    const raw = localStorage.getItem(favoriteStorageKey);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function persistFavorites() {
  try {
    localStorage.setItem(favoriteStorageKey, JSON.stringify(favoriteIds.value));
  } catch {
    ElMessage.warning("收藏已更新，但浏览器存储不可用");
  }
}

function isFavorite(id: string) {
  return favoriteIds.value.includes(id);
}

function toggleFavorite(id: string) {
  favoriteIds.value = isFavorite(id) ? favoriteIds.value.filter(item => item !== id) : [...favoriteIds.value, id];
  persistFavorites();
}

function categoryLabel(key: TemplateCategoryKey) {
  return templateCategories.find(item => item.key === key)?.label ?? key;
}

const visibleTemplates = computed(() => templates.filter(item => {
  if (activeCategory.value !== "all" && item.category !== activeCategory.value) return false;
  if (favoriteOnly.value && !isFavorite(item.id)) return false;
  return true;
}));

async function copyTemplate(item: TemplateItem) {
  const copied = await copyText(item.content);
  if (copied) ElMessage.success(`已复制模板：${item.title}`);
  else ElMessage.error("复制失败，请手动选择文本复制");
}

async function fillToPipeline(item: TemplateItem) {
  try {
    localStorage.setItem(applyStorageKey, JSON.stringify({ title: item.title, content: item.content, at: Date.now() }));
  } catch {
    ElMessage.error("无法写入模板数据，请检查浏览器存储权限");
    return;
  }
  ElMessage.success(`已填入一句话成片：${item.title}`);
  await switchWorkspacePanel?.("pipeline");
}
</script>

<style scoped lang="scss">
.templatePanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;

  .tpHeader {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;

    .tpTitle { margin: 0; font-size: 18px; font-weight: 600; }
    .tpSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
    .tpHeaderTools { display: flex; align-items: center; gap: 10px; }
  }

  .tpCategories { flex-wrap: wrap; }

  .tpGrid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    gap: 12px;

    .tpCard {
      border: 1px solid var(--el-border-color-light);
      border-radius: 10px;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      min-width: 0;

      .tpCardHead {
        display: flex;
        align-items: center;
        justify-content: space-between;

        .tpFavButton {
          border: none;
          background: transparent;
          color: var(--el-text-color-secondary);
          cursor: pointer;
          padding: 4px;
          display: inline-flex;
          align-items: center;

          &.active { color: var(--el-color-warning); }
        }
      }

      .tpCardTitle { margin: 0; font-size: 14px; }
      .tpCardSummary { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); }
      .tpCardContent {
        margin: 0;
        padding: 8px;
        border-radius: 6px;
        background: var(--el-fill-color-light);
        font-family: inherit;
        font-size: 12px;
        line-height: 1.6;
        white-space: pre-wrap;
        word-break: break-word;
        max-height: 132px;
        overflow: auto;
      }

      .tpCardActions { display: flex; justify-content: flex-end; gap: 8px; margin-top: auto; }
    }
  }
}
</style>
