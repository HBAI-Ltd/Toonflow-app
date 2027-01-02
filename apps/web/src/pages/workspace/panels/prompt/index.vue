<template>
  <div class="promptPanel">
    <header class="ptHeader">
      <div>
        <h2 class="ptTitle">提示词工坊</h2>
        <p class="ptSubtitle">分类模板 → AI 优化 → 沉淀到项目历史</p>
      </div>
      <el-button size="small" :icon="Refresh" :loading="historyLoading" @click="loadHistory">刷新历史</el-button>
    </header>

    <section class="ptSection">
      <div class="categoryTabs">
        <el-radio-group v-model="category" size="small">
          <el-radio-button v-for="item in categories" :key="item.key" :value="item.key">{{ item.label }}</el-radio-button>
        </el-radio-group>
      </div>
      <div class="templateGrid">
        <button v-for="template in currentTemplates" :key="template.name" type="button" class="templateCard" @click="applyTemplate(template)">
          <strong>{{ template.name }}</strong>
          <span>{{ template.prompt.slice(0, 52) }}…</span>
        </button>
      </div>
    </section>

    <section class="ptSection">
      <div class="sectionHeader">
        <h3>提示词编辑</h3>
        <div class="headerTools">
          <el-button size="small" :icon="Copy" :disabled="!promptText" @click="copyPrompt">复制</el-button>
          <el-button size="small" type="primary" :icon="Wand" :loading="optimizing" :disabled="!promptText.trim()" @click="optimize">AI 优化</el-button>
          <el-button v-if="optimizing" size="small" type="danger" @click="stop">停止</el-button>
        </div>
      </div>
      <el-input v-model="promptText" type="textarea" :rows="6" resize="vertical" placeholder="选择上方模板，或直接输入要优化的提示词" />
    </section>

    <section v-if="resultText" class="ptSection">
      <div class="sectionHeader">
        <h3>优化结果</h3>
        <el-button size="small" :icon="Copy" @click="copyResult">复制优化词</el-button>
      </div>
      <pre class="resultText">{{ resultText }}</pre>
    </section>

    <section class="ptSection">
      <h3>历史记录</h3>
      <el-table :data="history" size="small" border empty-text="优化成功后会出现在这里">
        <el-table-column prop="title" label="标题" min-width="200" show-overflow-tooltip />
        <el-table-column label="时间" width="170">
          <template #default="{ row }">{{ new Date(row.createdAt).toLocaleString() }}</template>
        </el-table-column>
        <el-table-column label="操作" width="150">
          <template #default="{ row }">
            <el-button size="small" text type="primary" @click="useHistory(row as BusinessRecord)">填入</el-button>
            <el-button size="small" text @click="copyHistory(row as BusinessRecord)">复制</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconWand as Wand, IconCopy as Copy, IconRefresh as Refresh } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { requestAgentText, copyText } from "@/lib/agentText";
import { addBusinessRecord, readBusinessRecords, type BusinessRecord } from "@/lib/businessRecords";

interface Template { name: string; prompt: string }
interface Category { key: string; label: string; templates: Template[] }

const categories: Category[] = [
  {
    key: "character",
    label: "角色设定",
    templates: [
      { name: "角色三视图", prompt: "为角色【角色名】生成三视图：正面、侧面、背面；写实漫剧风格，统一服装与发型，纯色背景，全身站姿。" },
      { name: "角色表情包", prompt: "为角色【角色名】生成 6 格表情：微笑、愤怒、惊讶、悲伤、害羞、坚定；同一角色，相同画风与服装。" },
      { name: "角色小传", prompt: "请为【角色名】写一份 200 字角色小传，包含身份、欲望、缺陷、口头禅和与主角的关系。" },
      { name: "角色服装设定", prompt: "为角色【角色名】设计 3 套服装：日常、正式、剧情关键场景；保持发型与体型一致，说明配色、材质和配饰。" },
      { name: "角色动态姿势", prompt: "为角色【角色名】设计 6 个动态姿势：行走、回头、抬手阻止、跌倒、指向、握拳；保持服装与五官一致，纯色背景。" },
    ],
  },
  {
    key: "scene",
    label: "场景画面",
    templates: [
      { name: "夜景氛围", prompt: "【地点】夜景，雨后湿润地面，霓虹反光，电影感构图，35mm，浅景深。" },
      { name: "室内场景", prompt: "【地点】室内，自然光从窗户斜射，生活化陈设，漫剧写实风格，宽画幅。" },
      { name: "关键道具", prompt: "特写道具【道具名】，背景虚化，质感细节清晰，冷色调，悬疑氛围。" },
      { name: "场景多角度", prompt: "为【场景】生成同一空间的三个视角：正面全景、侧面中景、俯视布局；保持光线、陈设与时间一致。" },
    ],
  },
  {
    key: "storyboard",
    label: "分镜镜头",
    templates: [
      { name: "情绪推镜", prompt: "中景推进到近景，角色【角色名】听到消息后表情从平静转为震惊，背景轻微虚化。" },
      { name: "对峙镜头", prompt: "双人对峙中景，过肩构图，左右分屏式站位，背景压暗，紧张氛围。" },
      { name: "反转特写", prompt: "特写角色眼睛，瞳孔收缩，快速拉远揭示身后【物体】，反转镜头。" },
      { name: "建立镜头", prompt: "为【场景】设计建立镜头：全景交代时间、地点、人物站位和空间关系，再切到关键道具或动作特写。" },
      { name: "动作衔接", prompt: "把【动作】拆成连续三镜：起势、动作过程、结果反应；保持人物方向、重心和道具状态连续，避免跳轴。" },
    ],
  },
  {
    key: "script",
    label: "剧本结构",
    templates: [
      { name: "三幕结构", prompt: "请把【故事】改写为三幕结构：第一幕建立欲望与危机，第二幕升级冲突与代价，第三幕反转与解决。" },
      { name: "黄金 15 秒", prompt: "为【故事】写 15 秒开场：第一秒冲突，第三秒抛出悬念，第十秒出现反转钩子。" },
      { name: "单集大纲", prompt: "为【故事】写 12 集短剧分集大纲，每集包含核心事件与结尾钩子。" },
      { name: "反转结构", prompt: "为【故事】设计三层反转：身份反转、动机反转、结果反转；每层说明前置伏笔、揭示时机和对人物关系的影响。" },
    ],
  },
  {
    key: "dialogue",
    label: "对白打磨",
    templates: [
      { name: "潜台词对白", prompt: "把下面这段对白改成有潜台词的口语对白，不要直接说出真实意图：【对白】" },
      { name: "角色区分度", prompt: "检查以下对白，为每个角色补上独特的语气、口头禅和说话节奏：【对白】" },
      { name: "钩子台词", prompt: "为【场景】写 3 句结尾钩子台词，每句不超过 20 字，必须制造追看欲望。" },
      { name: "情绪递进对白", prompt: "把【对白】改成情绪递进的三段：克制试探、情绪升温、爆发或收住；保留原意并标注每段潜台词。" },
    ],
  },
  {
    key: "cover",
    label: "封面文案",
    templates: [
      { name: "短剧标题", prompt: "为【故事】起 10 个短剧标题，要求 12 字以内、有冲突感、适合信息流投放。" },
      { name: "封面大字", prompt: "为【故事】写 5 组封面大字，主标题 6-8 字，副标题 10-14 字，突出反转或身份差。" },
      { name: "投放钩子", prompt: "为【故事】写 3 条投流开头文案，前 3 秒必须出现冲突或身份反转。" },
      { name: "人物标签", prompt: "为【角色】设计 5 个一句话人物标签，突出身份反差、核心欲望和记忆点，适合放在海报和账号简介中。" },
    ],
  },
  {
    key: "ops",
    label: "运营投放",
    templates: [
      { name: "投流脚本", prompt: "为【故事】写 60 秒投流素材脚本，包含前 3 秒钩子、15 秒冲突、结尾转化引导。" },
      { name: "评论区引导", prompt: "为【故事】写 5 条评论区置顶引导，制造讨论但不剧透结局。" },
      { name: "账号简介", prompt: "为专注【题材】的漫剧账号写 3 条简介，突出更新频率与追剧理由。" },
      { name: "投放复盘", prompt: "根据【投放数据】做复盘：分别拆解前 3 秒留存、完播、点击和转化，给出下轮素材与标题的 3 条优化动作。" },
    ],
  },
];

const workspace = useWorkspaceStore();
const category = ref("character");
const promptText = ref("");
const resultText = ref("");
const optimizing = ref(false);
const historyLoading = ref(false);
const history = ref<BusinessRecord[]>([]);
let controller: AbortController | undefined;

const currentTemplates = computed(() => categories.find(item => item.key === category.value)?.templates ?? []);

function applyTemplate(template: Template) {
  promptText.value = template.prompt;
  resultText.value = "";
}

function buildOptimizePrompt() {
  return [
    "你是漫剧提示词专家。请优化下面的提示词，使其更适合图像或文本模型执行。",
    `原始提示词：${promptText.value}`,
    "输出三段 markdown：",
    "## 优化后提示词",
    "给出一段可直接复制的完整提示词。",
    "## 拆解",
    "说明主体、风格、构图、光线、镜头、负面约束分别是什么。",
    "## 使用建议",
    "说明适用模型、推荐参数和常见失败原因。",
    "不要输出与这三段无关的内容。",
  ].join("\n");
}

async function optimize() {
  if (!promptText.value.trim()) return;
  optimizing.value = true;
  resultText.value = "";
  controller = new AbortController();
  try {
    resultText.value = await requestAgentText(buildOptimizePrompt(), {
      signal: controller.signal,
      onDelta: delta => { resultText.value += delta; },
    });
    await saveHistory();
    ElMessage.success("优化完成，已保存到历史");
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return;
    ElMessage.error(`优化失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    optimizing.value = false;
    controller = undefined;
  }
}

function stop() {
  controller?.abort();
}

function optimizedPrompt() {
  const matched = resultText.value.match(/##\s*优化后提示词\s*([\s\S]*?)(?=\n##\s|$)/);
  return (matched?.[1] ?? resultText.value).trim();
}

async function saveHistory() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await addBusinessRecord(directory, "prompt", {
    title: promptText.value.slice(0, 24),
    status: "done",
    fields: { source: promptText.value, result: resultText.value, optimized: optimizedPrompt() },
  });
  await loadHistory();
}

async function loadHistory() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  historyLoading.value = true;
  try {
    history.value = (await readBusinessRecords(directory, "prompt")).slice(-20).reverse();
  } catch (error) {
    ElMessage.error(`历史加载失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    historyLoading.value = false;
  }
}

async function copyPrompt() {
  await copyText(promptText.value);
  ElMessage.success("提示词已复制");
}

async function copyResult() {
  await copyText(optimizedPrompt());
  ElMessage.success("优化词已复制");
}

function useHistory(record: BusinessRecord) {
  promptText.value = String(record.fields.source ?? "");
  resultText.value = String(record.fields.result ?? "");
}

async function copyHistory(record: BusinessRecord) {
  await copyText(String(record.fields.optimized ?? record.fields.result ?? ""));
  ElMessage.success("已复制");
}

onMounted(loadHistory);
</script>

<style scoped lang="scss">
.promptPanel {
  height: 100%;
  overflow: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ptHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .ptTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .ptSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.ptSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;

  h3 { margin: 0; font-size: 14px; }

  .sectionHeader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    .headerTools { display: flex; gap: 8px; }
  }
}

.categoryTabs { overflow-x: auto; }

.templateGrid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 8px;

  .templateCard {
    display: flex;
    flex-direction: column;
    gap: 4px;
    text-align: left;
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid var(--el-border-color-light);
    background: transparent;
    cursor: pointer;

    &:hover { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }

    strong { font-size: 13px; }
    span { font-size: 12px; color: var(--el-text-color-secondary); }
  }
}

.resultText {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: inherit;
  font-size: 13px;
  line-height: 1.7;
  max-height: 420px;
  overflow: auto;
}
</style>
