<template>
  <div class="novelPanel">
    <header class="nvHeader">
      <div>
        <h2 class="nvTitle">小说改剧</h2>
        <p class="nvSubtitle">正文 → 改编评估与分集表 → 逐集剧本</p>
      </div>
      <el-button size="small" :icon="FolderOpened" :disabled="!episodes.length" @click="saveToWorkspace">保存到项目</el-button>
    </header>

    <section class="nvSection">
      <div class="sectionHeader">
        <h3>小说正文</h3>
        <span class="sectionHint">{{ novel.length }}/30000 字 · 至少 200 字</span>
      </div>
      <el-input v-model="novel" type="textarea" :rows="8" resize="vertical" maxlength="30000" show-word-limit placeholder="粘贴小说正文，AI 只读取前 12000 字用于改编" />
      <div class="styleRow">
        <span class="styleLabel">改编风格</span>
        <el-radio-group v-model="style" size="small">
          <el-radio-button value="faithful">忠于原著</el-radio-button>
          <el-radio-button value="balanced">平衡改编</el-radio-button>
          <el-radio-button value="punchy">强冲突快节奏</el-radio-button>
        </el-radio-group>
        <el-button type="primary" size="small" :loading="outlineRunning" :icon="Wand" @click="generateOutline">生成分集大纲</el-button>
        <el-button v-if="outlineRunning" size="small" type="danger" @click="stop">停止</el-button>
      </div>
      <el-alert v-if="outlineError" type="error" :closable="false" :title="outlineError" />
    </section>

    <section v-if="outlineText" class="nvSection">
      <div class="sectionHeader">
        <h3>分集大纲</h3>
        <el-button size="small" text :icon="Copy" @click="copyOutline">复制</el-button>
      </div>
      <el-collapse>
        <el-collapse-item title="查看完整改编评估" name="outline">
          <pre class="plainText">{{ outlineText }}</pre>
        </el-collapse-item>
      </el-collapse>
      <div v-if="episodes.length" class="episodeList">
        <button
          v-for="(episode, index) in episodes"
          :key="episode.index"
          type="button"
          class="episodeItem"
          :class="{ active: activeEpisode === index, done: Boolean(scripts[episode.index]) }"
          @click="selectEpisode(index)">
          <span class="episodeNo">第 {{ episode.index }} 集</span>
          <span class="episodeTitle">{{ episode.title }}</span>
          <span class="episodeEvent">{{ episode.event }}</span>
        </button>
      </div>
    </section>

    <section v-if="activeEpisodeRow" class="nvSection">
      <div class="sectionHeader">
        <h3>第 {{ activeEpisodeRow.index }} 集剧本</h3>
        <div class="headerTools">
          <el-button size="small" type="primary" :loading="episodeRunning" :icon="Wand" @click="generateEpisode">
            {{ scripts[activeEpisodeRow.index] ? "重新生成" : "生成本集剧本" }}
          </el-button>
          <el-button v-if="episodeRunning" size="small" type="danger" @click="stopEpisode">停止</el-button>
        </div>
      </div>
      <el-alert v-if="episodeError" type="error" :closable="false" :title="episodeError" />
      <pre v-if="scripts[activeEpisodeRow.index]" class="plainText scriptText">{{ scripts[activeEpisodeRow.index] }}</pre>
      <el-empty v-else description="生成本集剧本后显示场景表" />
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconWand as Wand, IconCopy as Copy, IconFolderOpen as FolderOpened } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { requestAgentText, parseMarkdownTable, copyText } from "@/lib/agentText";
import { addBusinessRecord } from "@/lib/businessRecords";

interface EpisodeRow {
  index: number;
  title: string;
  event: string;
}

const styleText: Record<string, string> = {
  faithful: "尽量保留原著情节、人物关系与叙事顺序，只做镜头化改写",
  balanced: "保留主线，压缩支线，强化每集钩子与节奏",
  punchy: "大幅强化冲突、反转与爽点，每集前 10 秒必须抓人",
};

const workspace = useWorkspaceStore();
const novel = ref("");
const style = ref("balanced");
const outlineText = ref("");
const episodes = ref<EpisodeRow[]>([]);
const activeEpisode = ref<number | undefined>();
const scripts = reactive<Record<number, string>>({});
const outlineRunning = ref(false);
const episodeRunning = ref(false);
const outlineError = ref("");
const episodeError = ref("");
let outlineController: AbortController | undefined;
let episodeController: AbortController | undefined;

const novelExcerpt = computed(() => novel.value.slice(0, 12000));
const activeEpisodeRow = computed(() => activeEpisode.value === undefined ? undefined : episodes.value[activeEpisode.value]);

function buildOutlinePrompt() {
  return [
    "你是资深漫剧改编编剧。请把下面的小说正文改编为短剧分集方案。",
    `改编风格：${styleText[style.value]}。`,
    `正文：${novelExcerpt.value}`,
    "输出两部分：",
    "一、改编评估：主线、主要人物、核心冲突、改编难点，各 1-2 句。",
    "二、分集表：只输出 markdown 表格，表头为：",
    "| 集数 | 标题 | 核心事件 | 结尾钩子 |",
    "要求：每集核心事件具体可拍，钩子必须是悬念或反转；集数按内容需要 6-20 集。",
  ].join("\n");
}

function parseEpisodes(text: string): EpisodeRow[] {
  return parseMarkdownTable(text)
    .filter(cells => cells.length >= 3 && /^\d+$/.test(cells[0] ?? ""))
    .map(cells => ({ index: Number(cells[0]), title: cells[1] || `第${cells[0]}集`, event: cells[2] || "" }));
}

async function generateOutline() {
  if (novel.value.trim().length < 200) { ElMessage.warning("小说正文至少需要 200 字"); return; }
  outlineRunning.value = true;
  outlineText.value = "";
  outlineError.value = "";
  episodes.value = [];
  activeEpisode.value = undefined;
  outlineController = new AbortController();
  try {
    outlineText.value = await requestAgentText(buildOutlinePrompt(), {
      signal: outlineController.signal,
      onDelta: delta => { outlineText.value += delta; },
    });
    episodes.value = parseEpisodes(outlineText.value);
    if (!episodes.value.length) throw new Error("未从大纲中解析出分集表，请重试或换一种风格");
    activeEpisode.value = 0;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return;
    outlineError.value = `生成失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    outlineRunning.value = false;
    outlineController = undefined;
  }
}

function buildEpisodePrompt(episode: EpisodeRow) {
  return [
    `你是漫剧编剧，请写出第 ${episode.index} 集完整剧本。`,
    `本集标题：${episode.title}；核心事件：${episode.event}。`,
    `改编风格：${styleText[style.value]}。`,
    `小说正文（只读前 12000 字，用于保持人物与设定一致）：${novelExcerpt.value}`,
    "输出一个 markdown 表格，表头为：",
    "| 镜号 | 场景 | 画面内容 | 角色 | 对白 | 时长(秒) |",
    "要求：20-40 个镜头；对白口语化；场景用「地点-时间」；时长 1-8 秒。",
  ].join("\n");
}

async function generateEpisode() {
  const index = activeEpisode.value;
  if (index === undefined) return;
  const episode = episodes.value[index];
  if (!episode) return;
  episodeRunning.value = true;
  episodeError.value = "";
  const target = episode.index;
  episodeController = new AbortController();
  let text = "";
  try {
    text = await requestAgentText(buildEpisodePrompt(episode), {
      signal: episodeController.signal,
      onDelta: delta => { text += delta; },
    });
    scripts[target] = text;
    ElMessage.success(`第 ${target} 集剧本已生成`);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return;
    episodeError.value = `第 ${target} 集生成失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    episodeRunning.value = false;
    episodeController = undefined;
  }
}

function stop() {
  outlineController?.abort();
}

function stopEpisode() {
  episodeController?.abort();
}

function selectEpisode(index: number) {
  activeEpisode.value = index;
}

async function copyOutline() {
  await copyText(outlineText.value);
  ElMessage.success("大纲已复制");
}

async function saveToWorkspace() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  try {
    await addBusinessRecord(directory, "novel", {
      title: `小说改剧 ${new Date().toLocaleString()}`,
      status: "done",
      fields: { style: style.value, outline: outlineText.value, episodes: episodes.value, scripts: { ...scripts } },
    });
    ElMessage.success("改编结果已保存到项目 business/novel.json");
  } catch (error) {
    ElMessage.error(`保存失败：${error instanceof Error ? error.message : String(error)}`);
  }
}
</script>

<style scoped lang="scss">
.novelPanel {
  height: 100%;
  overflow: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.nvHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .nvTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .nvSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.nvSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;

  .sectionHeader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    h3 { margin: 0; font-size: 14px; }
    .sectionHint { font-size: 12px; color: var(--el-text-color-secondary); }
    .headerTools { display: flex; gap: 8px; }
  }

  .styleRow { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
  .styleLabel { font-size: 12px; color: var(--el-text-color-secondary); }
}

.episodeList {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 8px;

  .episodeItem {
    display: flex;
    flex-direction: column;
    gap: 2px;
    text-align: left;
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid var(--el-border-color-light);
    background: transparent;
    cursor: pointer;

    &:hover { border-color: var(--el-color-primary); }
    &.active { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
    &.done .episodeNo { color: var(--el-color-success); }

    .episodeNo { font-size: 11px; color: var(--el-text-color-secondary); }
    .episodeTitle { font-size: 13px; font-weight: 600; }
    .episodeEvent { font-size: 12px; color: var(--el-text-color-secondary); }
  }
}

.plainText {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: inherit;
  font-size: 13px;
  line-height: 1.7;
  max-height: 420px;
  overflow: auto;
}

.scriptText { max-height: 520px; }
</style>
