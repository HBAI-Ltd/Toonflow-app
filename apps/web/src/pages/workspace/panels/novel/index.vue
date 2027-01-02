<template>
  <div class="novelPanel">
    <header class="nvHeader">
      <div>
        <h2 class="nvTitle">小说改剧</h2>
        <p class="nvSubtitle">正文 → 改编评估与分集表 → 逐集剧本</p>
      </div>
      <div class="nvHeaderActions">
        <el-button size="small" :icon="History" @click="openHistory">历史改编</el-button>
        <el-button size="small" :icon="Download" :disabled="!episodes.length" @click="exportAllScripts">导出全部</el-button>
        <el-button size="small" :icon="FolderOpened" :disabled="!episodes.length || busy" @click="saveToWorkspace">保存到项目</el-button>
      </div>
    </header>

    <div v-if="runningEpisode !== undefined" class="runningBar">
      <span>第 {{ runningEpisode }} 集剧本生成中…</span>
      <el-button size="small" type="danger" @click="stopEpisode">停止</el-button>
    </div>

    <section class="nvSection">
      <div class="sectionHeader">
        <h3>小说正文</h3>
        <div class="headerTools">
          <span class="sectionHint">{{ novel.length }}/30000 字 · 至少 200 字</span>
          <el-button size="small" :icon="Upload" @click="openImportDialog">导入文件</el-button>
        </div>
      </div>
      <el-input v-model="novel" type="textarea" :rows="8" resize="vertical" maxlength="30000" show-word-limit placeholder="粘贴小说正文，长篇会按章节或段落抽取重点参与改编" />
      <el-alert
        v-if="novel.length > novelExcerptLimit"
        type="info"
        :closable="false"
        :title="`正文共 ${novel.length} 字，生成时会按章节或段落抽取重点，不会只读取开头。`" />
      <div class="styleRow">
        <span class="styleLabel">改编风格</span>
        <el-radio-group v-model="style" size="small">
          <el-radio-button value="faithful">忠于原著</el-radio-button>
          <el-radio-button value="balanced">平衡改编</el-radio-button>
          <el-radio-button value="punchy">强冲突快节奏</el-radio-button>
        </el-radio-group>
      </div>
      <div class="paramRow">
        <span class="styleLabel">生成参数</span>
        <el-input-number v-model="targetEpisodes" :min="6" :max="20" size="small" controls-position="right" class="paramNumber" aria-label="目标集数" />
        <span class="paramUnit">集</span>
        <el-select v-model="episodeDuration" size="small" class="paramSelect" aria-label="单集时长">
          <el-option v-for="duration in episodeDurations" :key="duration" :label="`${duration} 秒/集`" :value="duration" />
        </el-select>
        <el-select v-model="genre" size="small" class="paramSelect" aria-label="题材">
          <el-option v-for="item in genres" :key="item" :label="item" :value="item" />
        </el-select>
        <el-select v-model="audience" size="small" class="paramSelect" aria-label="受众">
          <el-option v-for="item in audiences" :key="item" :label="item" :value="item" />
        </el-select>
      </div>
      <el-input v-model="customRequirement" size="small" class="customInput" placeholder="自定义改编要求，如：加强女主视角、保留原著结局" />
      <div class="generateRow">
        <el-button type="primary" size="small" :loading="outlineRunning" :disabled="busy" :icon="Wand" @click="generateOutline">生成分集大纲</el-button>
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
          <span v-if="episodeRunning[episode.index]" class="episodeBadge">生成中</span>
          <span v-else-if="episodeError[episode.index]" class="episodeBadge error">失败</span>
        </button>
      </div>
    </section>

    <section v-if="activeEpisodeRow" class="nvSection">
      <div class="sectionHeader">
        <h3>第 {{ activeEpisodeRow.index }} 集剧本</h3>
        <div class="headerTools">
          <el-button
            size="small"
            type="primary"
            :loading="episodeRunning[activeEpisodeRow.index]"
            :disabled="runningEpisode !== undefined && runningEpisode !== activeEpisodeRow.index"
            :icon="Wand"
            @click="generateEpisode">
            {{ scripts[activeEpisodeRow.index] ? "重新生成" : "生成本集剧本" }}
          </el-button>
          <el-button v-if="episodeRunning[activeEpisodeRow.index]" size="small" type="danger" @click="stopEpisode">停止</el-button>
        </div>
      </div>
      <el-alert v-if="episodeError[activeEpisodeRow.index]" type="error" :closable="false" :title="episodeError[activeEpisodeRow.index]" />
      <div class="scriptToolbar">
        <el-button size="small" :icon="Edit" :disabled="!activeScript" @click="startEditScript">编辑剧本</el-button>
        <el-button size="small" :icon="Download" :disabled="!activeScript" @click="exportEpisodeScript">导出本集</el-button>
        <el-button size="small" :icon="Movie" @click="sendToStoryboard">发送到分镜</el-button>
        <template v-if="editingScript">
          <el-button size="small" type="primary" @click="saveScriptEdit">保存修改</el-button>
          <el-button size="small" @click="cancelScriptEdit">取消</el-button>
        </template>
      </div>
      <el-input v-if="editingScript" v-model="scriptDraft" type="textarea" :rows="16" resize="vertical" class="scriptEditor" />
      <el-table v-else-if="scriptRows.length" :data="scriptRows" size="small" border class="scriptTable">
        <el-table-column prop="shot" label="镜号" width="70" />
        <el-table-column prop="scene" label="场景" width="130" show-overflow-tooltip />
        <el-table-column prop="content" label="画面内容" min-width="220" show-overflow-tooltip />
        <el-table-column prop="character" label="角色" width="110" show-overflow-tooltip />
        <el-table-column prop="dialogue" label="对白" min-width="180" show-overflow-tooltip />
        <el-table-column prop="duration" label="时长(秒)" width="90" />
      </el-table>
      <pre v-else-if="activeScript" class="plainText scriptText">{{ activeScript }}</pre>
      <el-empty v-else description="生成本集剧本后显示场景表" />
    </section>

    <el-dialog v-model="importDialog" title="从项目导入小说" width="560px" append-to-body>
      <div class="importToolbar">
        <el-button size="small" text :disabled="!importPath" @click="loadImportEntries(importPath.split('/').slice(0, -1).join('/'))">返回上级</el-button>
        <span class="importPath">{{ importPath || "项目根目录" }}</span>
      </div>
      <p class="importHint">支持 TXT / Markdown / Word / PDF / EPUB / RTF / ODT / HTML；导入后保留前 30,000 字。</p>
      <div v-loading="importLoading" class="importList">
        <button v-for="entry in importEntries" :key="entry.path" type="button" class="importItem"
          :class="{ selected: importSelected === entry.path }"
          @click="entry.type === 'directory' ? loadImportEntries(entry.path) : importSelected = entry.path">
          <span class="importName">{{ entry.name }}</span>
          <span class="importKind">{{ entry.type === "directory" ? "目录" : "文件" }}</span>
        </button>
        <p v-if="!importLoading && !importEntries.length" class="importEmpty">当前目录没有可导入的文档</p>
      </div>
      <el-alert v-if="importError" type="error" :closable="false" :title="importError" />
      <template #footer>
        <el-button @click="importDialog = false">取消</el-button>
        <el-button type="primary" :disabled="!importSelected" :loading="importing" @click="confirmImport">导入</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="historyVisible" title="历史改编" width="min(720px, calc(100vw - 32px))" append-to-body>
      <div v-loading="historyLoading" class="historyList">
        <div v-for="record in historyRecords" :key="record.id" class="historyItem">
          <div class="historyMain">
            <strong>{{ record.title }}</strong>
            <span>{{ new Date(record.createdAt).toLocaleString() }} · {{ savedFields(record).episodes?.length ?? 0 }} 集</span>
          </div>
          <div class="historyActions">
            <el-button size="small" type="primary" text @click="loadRecord(record)">载入</el-button>
            <el-button size="small" type="danger" text @click="removeHistory(record)">删除</el-button>
          </div>
        </div>
        <p v-if="!historyLoading && !historyRecords.length" class="historyEmpty">暂无保存记录</p>
      </div>
      <el-alert v-if="historyError" type="error" :closable="false" :title="historyError" />
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, reactive, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconWand as Wand, IconCopy as Copy, IconFolderOpen as FolderOpened, IconUpload as Upload, IconHistory as History, IconDownload as Download, IconEdit as Edit, IconMovie as Movie } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { useTaskCenterStore } from "@/stores/taskCenter";
import { requestAgentText, copyText, downloadTextFile } from "@/lib/agentText";
import { parseMarkdownTable } from "@/lib/markdownTable";
import {
  buildAllExport,
  buildEpisodeExport,
  buildEpisodePromptText,
  buildOutlineDigest,
  buildOutlinePromptText,
  buildStoryboardStory,
  isNovelImportFile,
  normalizeNovelParams,
  parseScriptRows,
  restoreScripts,
  novelAudiences,
  novelEpisodeDurations,
  novelGenres,
  type NovelEpisode,
  type NovelPromptParams,
} from "@/lib/novelScript";
import { addBusinessRecord, readBusinessRecords, removeBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { createImportTask, waitImportTask } from "@/lib/screenplayImport";

type EpisodeRow = NovelEpisode;

interface NovelChapter {
  title: string;
  content: string;
}

interface SavedNovelFields {
  version?: number;
  novel?: string;
  style?: string;
  targetEpisodes?: number;
  episodeDuration?: number;
  genre?: string;
  audience?: string;
  customRequirement?: string;
  outline?: string;
  episodes?: EpisodeRow[];
  scripts?: Record<string, string>;
  savedAt?: number;
}

const novelExcerptLimit = 12000;
const episodeSourceLimit = 8000;
// ACT: 只识别常见“第X章/节/回/卷”标题；识别不到时回落到段落切分。
const chapterHeadingPattern = /^(?:#{1,6}\s*)?(第[0-9零一二三四五六七八九十百千两]+[章节回卷](?:[\s:：·、.-].*)?)\s*$/gm;

const styleText: Record<string, string> = {
  faithful: "尽量保留原著情节、人物关系与叙事顺序，只做镜头化改写",
  balanced: "保留主线，压缩支线，强化每集钩子与节奏",
  punchy: "大幅强化冲突、反转与爽点，每集前 10 秒必须抓人",
};

const genres = novelGenres;
const audiences = novelAudiences;
const episodeDurations = novelEpisodeDurations;

const workspace = useWorkspaceStore();
const novel = ref("");
const style = ref("balanced");
const targetEpisodes = ref(12);
const episodeDuration = ref(90);
const genre = ref("都市");
const audience = ref("全年龄");
const customRequirement = ref("");
const editingScript = ref(false);
const scriptDraft = ref("");
const switchWorkspacePanel = inject<((panel: string, tab?: string) => Promise<boolean>) | undefined>("switchWorkspacePanel", undefined);
const outlineText = ref("");
const episodes = ref<EpisodeRow[]>([]);
const activeEpisode = ref<number | undefined>();
const scripts = reactive<Record<number, string>>({});
const outlineRunning = ref(false);
const runningEpisode = ref<number | undefined>();
const episodeRunning = reactive<Record<number, boolean>>({});
const outlineError = ref("");
const episodeError = reactive<Record<number, string>>({});
const busy = computed(() => outlineRunning.value || runningEpisode.value !== undefined);
let outlineController: AbortController | undefined;
let episodeController: AbortController | undefined;

const historyVisible = ref(false);
const historyLoading = ref(false);
const historyRecords = ref<BusinessRecord[]>([]);
const historyError = ref("");

function savedFields(record: BusinessRecord) {
  return (record.fields ?? {}) as SavedNovelFields;
}

type ImportEntry = { name: string; path: string; type: "file" | "directory" };
const importDialog = ref(false);
const importPath = ref("");
const importEntries = ref<ImportEntry[]>([]);
const importSelected = ref("");
const importLoading = ref(false);
const importing = ref(false);
const importError = ref("");
let importRequest = 0;
const taskCenter = useTaskCenterStore();

const activeEpisodeRow = computed(() => activeEpisode.value === undefined ? undefined : episodes.value[activeEpisode.value]);
const activeScript = computed(() => activeEpisodeRow.value ? scripts[activeEpisodeRow.value.index] ?? "" : "");
const scriptRows = computed(() => parseScriptRows(activeScript.value));

function splitChapters(text: string): NovelChapter[] {
  const matches = [...text.matchAll(chapterHeadingPattern)];
  if (matches.length < 2) return [];
  return matches.map((match, index) => ({
    title: match[1].trim(),
    content: text.slice((match.index ?? 0) + match[0].length, matches[index + 1]?.index ?? text.length).trim(),
  })).filter(chapter => chapter.content);
}

function splitParagraphChunks(text: string, target: number): NovelChapter[] {
  const paragraphs = text.split(/\n+/).map(item => item.trim()).filter(Boolean);
  if (paragraphs.length <= 1) {
    const chunks: NovelChapter[] = [];
    for (let start = 0; start < text.length; start += target) {
      chunks.push({ title: `片段 ${chunks.length + 1}`, content: text.slice(start, start + target) });
    }
    return chunks;
  }
  const chunks: NovelChapter[] = [];
  let buffer = "";
  for (const paragraph of paragraphs) {
    if (buffer && buffer.length + paragraph.length + 2 > target) {
      chunks.push({ title: `片段 ${chunks.length + 1}`, content: buffer });
      buffer = "";
    }
    buffer += (buffer ? "\n\n" : "") + paragraph;
  }
  if (buffer) chunks.push({ title: `片段 ${chunks.length + 1}`, content: buffer });
  return chunks;
}

function excerptWithEnds(content: string, budget: number) {
  if (content.length <= budget) return content;
  const half = Math.max(1, Math.floor(budget / 2));
  return `${content.slice(0, half)}\n……\n${content.slice(-half)}`;
}

function buildCoverageExcerpt(text: string, budget: number) {
  if (text.length <= budget) return text;
  const chunks = splitParagraphChunks(text, 3000);
  if (chunks.length <= 1) return text.slice(0, budget);
  const pieces = Math.min(chunks.length, 12);
  const per = Math.max(2, Math.floor((budget - pieces * 30) / pieces));
  const step = (chunks.length - 1) / Math.max(1, pieces - 1);
  const result: string[] = [];
  for (let index = 0; index < pieces; index++) {
    const chunk = chunks[Math.round(index * step)]!;
    result.push(`【片段 ${index + 1}/${pieces}】\n${excerptWithEnds(chunk.content, per)}`);
  }
  return result.join("\n\n");
}

function buildOutlineSource() {
  const chapters = splitChapters(novel.value);
  if (chapters.length >= 2) {
    // 给章节标题留出预算，避免最后几章被整体截断。
    const per = Math.max(2, Math.floor((novelExcerptLimit - chapters.length * 30) / chapters.length));
    return `【按章节抽取，共 ${chapters.length} 章】\n` + chapters
      .map(chapter => `【${chapter.title}】\n${excerptWithEnds(chapter.content, per)}`)
      .join("\n\n");
  }
  return `【按段落抽取】\n${buildCoverageExcerpt(novel.value, novelExcerptLimit)}`;
}

function buildEpisodeSource(position: number) {
  const chapters = splitChapters(novel.value);
  const units = chapters.length >= 2 ? chapters : splitParagraphChunks(novel.value, 3000);
  if (!units.length) return novel.value.slice(0, episodeSourceLimit);
  const total = Math.max(1, episodes.value.length);
  const from = Math.floor(position * units.length / total);
  const to = Math.min(units.length, Math.max(from + 1, Math.ceil((position + 1) * units.length / total)));
  const start = Math.max(0, from - 1);
  const end = Math.min(units.length, to + 1);
  return units.slice(start, end)
    .map((unit, index) => `【${unit.title || `片段 ${start + index + 1}`}】\n${unit.content}`)
    .join("\n\n")
    .slice(0, episodeSourceLimit);
}

function clearEpisodeState() {
  Object.keys(episodeRunning).forEach(key => { delete episodeRunning[Number(key)]; });
  Object.keys(episodeError).forEach(key => { delete episodeError[Number(key)]; });
  runningEpisode.value = undefined;
}

function promptParams(): NovelPromptParams {
  return {
    styleLabel: styleText[style.value],
    targetEpisodes: targetEpisodes.value,
    episodeDuration: episodeDuration.value,
    genre: genre.value,
    audience: audience.value,
    customRequirement: customRequirement.value,
  };
}

function buildOutlinePrompt() {
  return buildOutlinePromptText({ source: buildOutlineSource(), params: promptParams() });
}

function parseEpisodes(text: string): EpisodeRow[] {
  const rows = new Map<number, EpisodeRow>();
  for (const cells of parseMarkdownTable(text)) {
    if (cells.length < 3 || !/^\d+$/.test(cells[0] ?? "")) continue;
    const index = Number(cells[0]);
    // AI 偶尔会重复输出集数，按集数去重，避免剧本互相覆盖和列表 key 冲突。
    if (rows.has(index)) continue;
    rows.set(index, { index, title: cells[1] || `第${cells[0]}集`, event: cells[2] || "" });
  }
  return [...rows.values()].sort((left, right) => left.index - right.index);
}

async function generateOutline() {
  if (novel.value.trim().length < 200) { ElMessage.warning("小说正文至少需要 200 字"); return; }
  if (episodes.value.length || Object.keys(scripts).length) {
    try {
      await ElMessageBox.confirm("重新生成大纲会清空当前分集和已生成剧本，是否继续？", "重新生成大纲", {
        type: "warning",
        confirmButtonText: "继续生成",
        cancelButtonText: "取消",
      });
    } catch {
      return;
    }
  }
  // 新大纲会替换分集，旧剧本与旧分集生成都必须失效，避免串到新集数。
  episodeController?.abort();
  episodeController = undefined;
  clearEpisodeState();
  editingScript.value = false;
  scriptDraft.value = "";
  Object.keys(scripts).forEach(key => { delete scripts[Number(key)]; });
  const taskController = new AbortController();
  outlineController = taskController;
  outlineRunning.value = true;
  outlineText.value = "";
  outlineError.value = "";
  episodes.value = [];
  activeEpisode.value = undefined;
  try {
    const text = await requestAgentText(buildOutlinePrompt(), {
      signal: taskController.signal,
      onDelta: delta => { if (outlineController === taskController) outlineText.value += delta; },
    });
    if (outlineController !== taskController) return;
    outlineText.value = text;
    episodes.value = parseEpisodes(text);
    if (!episodes.value.length) throw new Error("未从大纲中解析出分集表，请重试或换一种风格");
    activeEpisode.value = 0;
  } catch (error) {
    if (outlineController !== taskController) return;
    if (error instanceof Error && error.name === "AbortError") return;
    outlineError.value = `生成失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    if (outlineController === taskController) {
      outlineRunning.value = false;
      outlineController = undefined;
    }
  }
}

function buildEpisodePrompt(episode: EpisodeRow, position: number) {
  const previous = position > 0 ? episodes.value[position - 1] : undefined;
  return buildEpisodePromptText({
    episode,
    previous,
    previousScript: previous ? scripts[previous.index] ?? "" : "",
    outlineDigest: buildOutlineDigest(outlineText.value),
    source: buildEpisodeSource(position),
    params: promptParams(),
  });
}

async function generateEpisode() {
  const index = activeEpisode.value;
  if (index === undefined) return;
  const episode = episodes.value[index];
  if (!episode) return;
  const target = episode.index;
  if (episodeRunning[target]) return;
  if (runningEpisode.value !== undefined && runningEpisode.value !== target) {
    ElMessage.warning(`第 ${runningEpisode.value} 集正在生成，请先停止`);
    return;
  }
  if (scripts[target]) {
    try {
      await ElMessageBox.confirm(`第 ${target} 集已有剧本，重新生成会覆盖当前内容，是否继续？`, "重新生成剧本", {
        type: "warning",
        confirmButtonText: "重新生成",
        cancelButtonText: "取消",
      });
    } catch {
      return;
    }
  }
  episodeController?.abort();
  const taskController = new AbortController();
  episodeController = taskController;
  runningEpisode.value = target;
  episodeRunning[target] = true;
  episodeError[target] = "";
  editingScript.value = false;
  scriptDraft.value = "";
  let text = "";
  try {
    text = await requestAgentText(buildEpisodePrompt(episode, index), {
      signal: taskController.signal,
      onDelta: delta => { text += delta; },
    });
    if (episodeController !== taskController) return;
    scripts[target] = text;
    ElMessage.success(`第 ${target} 集剧本已生成`);
  } catch (error) {
    if (episodeController !== taskController) return;
    if (error instanceof Error && error.name === "AbortError") return;
    episodeError[target] = `第 ${target} 集生成失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    if (episodeController === taskController) {
      episodeRunning[target] = false;
      runningEpisode.value = undefined;
      episodeController = undefined;
    }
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
  editingScript.value = false;
  scriptDraft.value = "";
}

function startEditScript() {
  if (!activeEpisodeRow.value || !activeScript.value) return;
  scriptDraft.value = activeScript.value;
  editingScript.value = true;
}

function saveScriptEdit() {
  if (!activeEpisodeRow.value) return;
  scripts[activeEpisodeRow.value.index] = scriptDraft.value;
  editingScript.value = false;
  ElMessage.success("剧本修改已保存");
}

function cancelScriptEdit() {
  editingScript.value = false;
  scriptDraft.value = "";
}

function exportEpisodeScript() {
  if (!activeEpisodeRow.value || !activeScript.value) { ElMessage.warning("请先生成本集剧本"); return; }
  const { fileName, content } = buildEpisodeExport(activeEpisodeRow.value, activeScript.value);
  downloadTextFile(fileName, content);
  ElMessage.success("本集剧本已导出");
}

function exportAllScripts() {
  if (!episodes.value.length) { ElMessage.warning("请先生成分集大纲"); return; }
  const { fileName, content } = buildAllExport(episodes.value, scripts, outlineText.value);
  downloadTextFile(fileName, content);
  ElMessage.success("全部剧本已导出");
}

async function sendToStoryboard() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!activeEpisodeRow.value || activeEpisode.value === undefined) { ElMessage.warning("请先选择一集"); return; }
  const episode = activeEpisodeRow.value;
  const story = buildStoryboardStory(episode, buildEpisodeSource(activeEpisode.value));
  try {
    const record = await addBusinessRecord(directory, "storyboard", {
      title: `小说改剧·第${episode.index}集 ${episode.title}`,
      status: "todo",
      fields: { genre: genre.value, platform: "红果", story, origin: "novel", rows: [] },
    });
    window.dispatchEvent(new CustomEvent("toonflow:storyboard-import", {
      detail: { story, recordId: record.id, title: record.title, origin: "novel" },
    }));
    ElMessage.success("已发送到分镜生成");
    await switchWorkspacePanel?.("storyboard");
  } catch (error) {
    ElMessage.error(`发送失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

async function copyOutline() {
  await copyText(outlineText.value);
  ElMessage.success("大纲已复制");
}

function openImportDialog() {
  if (!workspace.project?.directory) { ElMessage.warning("请先选择工作目录"); return; }
  importDialog.value = true;
  importSelected.value = "";
  importError.value = "";
  void loadImportEntries("");
}

async function loadImportEntries(path: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  const request = ++importRequest;
  importLoading.value = true;
  try {
    const { entries } = await useWorkspaceFiles(directory).list(path);
    if (request !== importRequest || workspace.project?.directory !== directory) return;
    importPath.value = path;
    importEntries.value = entries
      .filter(entry => entry.type === "directory" || isNovelImportFile(entry.name))
      .sort((left, right) => left.type === right.type ? left.name.localeCompare(right.name) : left.type === "directory" ? -1 : 1);
    importSelected.value = "";
  } catch (error) {
    if (request !== importRequest || workspace.project?.directory !== directory) return;
    importError.value = `读取目录失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    if (request === importRequest) importLoading.value = false;
  }
}

async function confirmImport() {
  const directory = workspace.project?.directory;
  if (!directory || !importSelected.value) return;
  importing.value = true;
  importError.value = "";
  const taskId = `import:${Date.now()}`;
  const source = importSelected.value;
  taskCenter.start({ id: taskId, kind: "import", title: `导入小说：${source}`, target: { panel: "novel" } });
  try {
    const task = await createImportTask(directory, source);
    const result = await waitImportTask(task.id);
    if (workspace.project?.directory !== directory) {
      taskCenter.finish(taskId, "failed", { error: "项目已切换，已取消导入结果" });
      return;
    }
    if (result.status === "failed") throw new Error(result.error || "文件解析失败");
    const text = result.text ?? "";
    novel.value = text.slice(0, 30000);
    importDialog.value = false;
    taskCenter.finish(taskId, "done", { detail: `已导入 ${text.length} 字` });
    if (text.length > 30000) ElMessage.warning(`正文较长，已截取前 30000 字（原文 ${text.length} 字）`);
    else ElMessage.success(`已导入 ${source}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    importError.value = `导入失败：${message}`;
    taskCenter.finish(taskId, "failed", { error: message });
  } finally {
    importing.value = false;
  }
}

async function openHistory() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  historyVisible.value = true;
  historyLoading.value = true;
  historyError.value = "";
  try {
    historyRecords.value = (await readBusinessRecords(directory, "novel"))
      .sort((left, right) => right.createdAt - left.createdAt);
  } catch (error) {
    historyError.value = `读取历史记录失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    historyLoading.value = false;
  }
}

async function loadRecord(record: BusinessRecord) {
  if (novel.value.trim() || episodes.value.length) {
    try {
      await ElMessageBox.confirm("载入历史记录会覆盖当前草稿，是否继续？", "载入历史改编", {
        type: "warning",
        confirmButtonText: "载入",
        cancelButtonText: "取消",
      });
    } catch {
      return;
    }
  }
  const fields = savedFields(record);
  outlineController?.abort();
  episodeController?.abort();
  outlineController = undefined;
  episodeController = undefined;
  outlineRunning.value = false;
  clearEpisodeState();
  outlineError.value = "";
  novel.value = typeof fields.novel === "string" ? fields.novel : "";
  style.value = typeof fields.style === "string" ? fields.style : "balanced";
  const params = normalizeNovelParams(fields);
  targetEpisodes.value = params.targetEpisodes;
  episodeDuration.value = params.episodeDuration;
  genre.value = params.genre;
  audience.value = params.audience;
  customRequirement.value = params.customRequirement;
  editingScript.value = false;
  scriptDraft.value = "";
  outlineText.value = typeof fields.outline === "string" ? fields.outline : "";
  episodes.value = Array.isArray(fields.episodes)
    ? fields.episodes
      .filter(item => item && Number.isFinite(Number(item.index)))
      .map(item => ({ index: Number(item.index), title: String(item.title ?? ""), event: String(item.event ?? "") }))
      .sort((left, right) => left.index - right.index)
    : [];
  Object.keys(scripts).forEach(key => { delete scripts[Number(key)]; });
  Object.assign(scripts, restoreScripts(fields.scripts));
  activeEpisode.value = episodes.value.length ? 0 : undefined;
  historyVisible.value = false;
  ElMessage.success(`已载入：${record.title}`);
  if (!novel.value) ElMessage.warning("该记录未保存小说正文，只能查看大纲和剧本");
}

async function removeHistory(record: BusinessRecord) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    await ElMessageBox.confirm(`删除“${record.title}”？`, "删除历史改编", {
      type: "warning",
      confirmButtonText: "删除",
      cancelButtonText: "取消",
    });
  } catch {
    return;
  }
  try {
    await removeBusinessRecord(directory, "novel", record.id);
    historyRecords.value = historyRecords.value.filter(item => item.id !== record.id);
    ElMessage.success("已删除");
  } catch (error) {
    ElMessage.error(`删除失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

async function saveToWorkspace() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (busy.value) { ElMessage.warning("请等待生成完成后再保存"); return; }
  try {
    await addBusinessRecord(directory, "novel", {
      title: `小说改剧 ${new Date().toLocaleString()}`,
      status: "done",
      fields: {
        version: 1,
        novel: novel.value,
        style: style.value,
        targetEpisodes: targetEpisodes.value,
        episodeDuration: episodeDuration.value,
        genre: genre.value,
        audience: audience.value,
        customRequirement: customRequirement.value,
        outline: outlineText.value,
        episodes: episodes.value,
        scripts: { ...scripts },
        savedAt: Date.now(),
      },
    });
    ElMessage.success("改编结果已保存到项目 business/novel.json");
  } catch (error) {
    ElMessage.error(`保存失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

watch(() => workspace.project?.directory, () => {
  // 切换项目时中止旧生成并清空草稿，避免旧正文、剧本或导入结果串到新项目。
  outlineController?.abort();
  episodeController?.abort();
  outlineController = undefined;
  episodeController = undefined;
  outlineRunning.value = false;
  clearEpisodeState();
  novel.value = "";
  style.value = "balanced";
  targetEpisodes.value = 12;
  episodeDuration.value = 90;
  genre.value = "都市";
  audience.value = "全年龄";
  customRequirement.value = "";
  editingScript.value = false;
  scriptDraft.value = "";
  outlineText.value = "";
  episodes.value = [];
  activeEpisode.value = undefined;
  Object.keys(scripts).forEach(key => { delete scripts[Number(key)]; });
  outlineError.value = "";
  historyVisible.value = false;
  historyRecords.value = [];
  historyLoading.value = false;
  historyError.value = "";
  importRequest++;
  importDialog.value = false;
  importPath.value = "";
  importEntries.value = [];
  importSelected.value = "";
  importError.value = "";
  importing.value = false;
  importLoading.value = false;
}, { flush: "sync" });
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
  .nvHeaderActions { display: flex; gap: 8px; flex-wrap: wrap; }
}

.runningBar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--el-color-warning-light-9);
  color: var(--el-color-warning-dark-2);
  font-size: 12px;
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

  .styleRow,
  .paramRow { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  .styleLabel { font-size: 12px; color: var(--el-text-color-secondary); }
  .paramNumber { width: 96px; }
  .paramUnit { font-size: 12px; color: var(--el-text-color-secondary); }
  .paramSelect { width: 118px; }
  .generateRow { display: flex; gap: 8px; }
}

.customInput { width: 100%; }

.importToolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;

  .importPath { font-size: 12px; color: var(--el-text-color-secondary); }
}

.importHint {
  margin: 0 0 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--el-text-color-secondary);
}

.importList {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 320px;
  overflow: auto;
  min-height: 80px;
}

.importItem {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 10px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
  text-align: left;

  &:hover { background: var(--el-fill-color-light); }
  &.selected { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }

  .importName { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .importKind { font-size: 12px; color: var(--el-text-color-secondary); flex: none; }
}

.importEmpty {
  margin: 0;
  padding: 24px 0;
  text-align: center;
  font-size: 12px;
  color: var(--el-text-color-secondary);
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
    .episodeBadge {
      align-self: flex-start;
      font-size: 11px;
      color: var(--el-color-primary);

      &.error { color: var(--el-color-danger); }
    }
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

.scriptToolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.scriptEditor,
.scriptTable { width: 100%; }

.historyList {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 420px;
  overflow: auto;
  min-height: 80px;
}

.historyItem {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--el-border-color-light);
  border-radius: 8px;
}

.historyMain {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;

  strong { font-size: 13px; }
  span { font-size: 12px; color: var(--el-text-color-secondary); }
}

.historyActions {
  display: flex;
  gap: 4px;
  flex: none;
}

.historyEmpty {
  margin: 0;
  padding: 24px 0;
  text-align: center;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
</style>
