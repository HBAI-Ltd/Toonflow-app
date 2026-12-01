<template>
  <div class="storyboardPanel">
    <header class="sbHeader">
      <div>
        <h2 class="sbTitle">分镜生成</h2>
        <p class="sbSubtitle">故事 → 8 列分镜表 → 情绪曲线 → 可导出脚本</p>
      </div>
      <div class="sbActions">
        <el-button size="small" :icon="Download" :disabled="!rows.length" @click="exportMarkdown">导出脚本</el-button>
        <el-button size="small" :icon="FolderOpened" :disabled="!rows.length" @click="saveToWorkspace">保存到项目</el-button>
        <el-button v-if="running" size="small" type="danger" @click="stop">停止</el-button>
      </div>
    </header>

    <div class="sbForm">
      <el-input v-model="story" type="textarea" :rows="4" resize="vertical" placeholder="输入故事梗概、章节片段或一句话创意" class="storyInput" />
      <div class="formRow">
        <el-select v-model="genre" size="small" class="formSelect" aria-label="题材">
          <el-option v-for="item in genres" :key="item" :label="item" :value="item" />
        </el-select>
        <el-select v-model="platform" size="small" class="formSelect" aria-label="平台">
          <el-option v-for="item in platforms" :key="item" :label="item" :value="item" />
        </el-select>
        <el-select v-model="shotCount" size="small" class="formSelect" aria-label="镜头数">
          <el-option label="自动" value="auto" />
          <el-option label="5 镜" value="5" />
          <el-option label="8 镜" value="8" />
          <el-option label="12 镜" value="12" />
          <el-option label="16 镜" value="16" />
        </el-select>
        <el-button type="primary" size="small" :loading="running" :icon="Wand" @click="generate">生成分镜</el-button>
      </div>
      <p class="formHint">{{ story.length }} 字 · 生成结果会写入项目 business/storyboard.json</p>
    </div>

    <el-alert v-if="streamText && running" type="info" :closable="false" class="streamNote" :title="streamText.slice(-160)" />
    <el-alert v-if="fallbackNote" type="warning" :closable="false" class="streamNote" :title="fallbackNote" />

    <section v-if="rows.length" class="sbSection">
      <h3>分镜表</h3>
      <el-table :data="rows" size="small" border class="sbTable">
        <el-table-column label="镜号" width="70">
          <template #default="{ row }"><el-input v-model="row.shot" size="small" /></template>
        </el-table-column>
        <el-table-column label="景别" width="90">
          <template #default="{ row }"><el-input v-model="row.shotSize" size="small" /></template>
        </el-table-column>
        <el-table-column label="运镜" width="90">
          <template #default="{ row }"><el-input v-model="row.camera" size="small" /></template>
        </el-table-column>
        <el-table-column label="画面内容" min-width="220">
          <template #default="{ row }"><el-input v-model="row.content" size="small" type="textarea" :autosize="{ minRows: 1, maxRows: 4 }" /></template>
        </el-table-column>
        <el-table-column label="角色" width="120">
          <template #default="{ row }"><el-input v-model="row.character" size="small" /></template>
        </el-table-column>
        <el-table-column label="对白" min-width="180">
          <template #default="{ row }"><el-input v-model="row.dialogue" size="small" type="textarea" :autosize="{ minRows: 1, maxRows: 4 }" /></template>
        </el-table-column>
        <el-table-column label="时长(秒)" width="90">
          <template #default="{ row }"><el-input v-model="row.duration" size="small" /></template>
        </el-table-column>
        <el-table-column label="情绪" width="100">
          <template #default="{ row }"><el-input v-model="row.emotion" size="small" /></template>
        </el-table-column>
      </el-table>
    </section>

    <div v-if="rows.length" class="sbColumns">
      <section class="sbSection">
        <h3>情绪曲线</h3>
        <div class="emotionCurve">
          <div v-for="(row, index) in rows" :key="`emotion-${index}`" class="emotionBarWrap" :title="`${row.shot} ${row.emotion}`">
            <div class="emotionBar" :style="{ height: `${emotionIntensity(row.emotion) * 80}px`, opacity: 0.7 + emotionIntensity(row.emotion) * 0.3 }" />
            <span class="emotionLabel">{{ row.shot }}</span>
          </div>
        </div>
      </section>

      <section class="sbSection">
        <h3>实景推荐</h3>
        <ul class="sceneList">
          <li v-for="scene in recommendedScenes" :key="scene.name" class="sceneItem">
            <span class="sceneName">{{ scene.name }}</span>
            <span class="sceneScore">{{ scene.score }} 分</span>
            <span class="sceneReason">{{ scene.reason }}</span>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconWand as Wand, IconDownload as Download, IconFolderOpen as FolderOpened } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { requestAgentText, parseMarkdownTable, downloadTextFile } from "@/lib/agentText";
import { addBusinessRecord, readBusinessRecords } from "@/lib/businessRecords";

interface ShotRow {
  shot: string;
  shotSize: string;
  camera: string;
  content: string;
  character: string;
  dialogue: string;
  duration: string;
  emotion: string;
}

const genres = ["都市", "甜宠", "悬疑", "玄幻", "古风", "校园", "职场", "复仇", "重生", "穿越", "科幻", "灵异", "搞笑", "治愈", "热血", "宫斗", "民国", "悬疑推理", "家庭", "逆袭"];
const platforms = ["红果", "番茄", "抖音", "快手", "B 站"];
const shotSizeCycle = ["远景", "全景", "中景", "近景", "特写", "中景", "近景", "全景"];
const emotionIntensityMap: Record<string, number> = {
  平静: 0.2, 压抑: 0.35, 温馨: 0.45, 轻松: 0.4, 期待: 0.55, 紧张: 0.7, 悬疑: 0.75,
  悲伤: 0.6, 愤怒: 0.85, 热血: 0.9, 高潮: 1, 反转: 0.95, 恐惧: 0.8, 感动: 0.65,
};
const builtinScenes = [
  { name: "城市夜景天台", tags: ["都市", "悬疑", "复仇"] },
  { name: "校园走廊", tags: ["校园", "甜宠", "治愈"] },
  { name: "古风庭院", tags: ["古风", "宫斗", "玄幻"] },
  { name: "办公室会议室", tags: ["职场", "都市", "逆袭"] },
  { name: "雨夜街道", tags: ["悬疑", "复仇", "灵异"] },
  { name: "医院病房", tags: ["家庭", "治愈", "悲伤"] },
  { name: "婚礼现场", tags: ["甜宠", "家庭", "反转"] },
  { name: "废弃仓库", tags: ["悬疑", "复仇", "恐惧"] },
  { name: "民国公馆", tags: ["民国", "悬疑推理", "宫斗"] },
  { name: "科幻控制室", tags: ["科幻", "热血", "反转"] },
];

const workspace = useWorkspaceStore();
const story = ref("");
const genre = ref("都市");
const platform = ref("红果");
const shotCount = ref("auto");
const rows = ref<ShotRow[]>([]);
const running = ref(false);
const streamText = ref("");
const fallbackNote = ref("");
let controller: AbortController | undefined;

const recommendedScenes = computed(() => builtinScenes
  .map(scene => {
    const matched = scene.tags.includes(genre.value);
    const near = scene.tags.some(tag => relatedGenre(tag, genre.value));
    const score = matched ? 90 : near ? 74 : 56;
    const reason = matched ? `题材直接匹配「${genre.value}」` : near ? "题材相近，可做变体" : "通用场景，可作备用";
    return { ...scene, score, reason };
  })
  .sort((a, b) => b.score - a.score)
  .slice(0, 4));

function relatedGenre(a: string, b: string) {
  const groups = [["都市", "职场", "逆袭", "家庭"], ["悬疑", "灵异", "悬疑推理", "复仇"], ["古风", "宫斗", "民国", "玄幻"], ["甜宠", "校园", "治愈", "搞笑"]];
  return groups.some(group => group.includes(a) && group.includes(b));
}

function emotionIntensity(emotion: string) {
  for (const [key, value] of Object.entries(emotionIntensityMap)) {
    if (emotion.includes(key)) return value;
  }
  let hash = 0;
  for (const char of emotion) hash = (hash * 31 + char.charCodeAt(0)) % 7;
  return 0.35 + hash * 0.08;
}

function targetShots() {
  if (shotCount.value !== "auto") return Number(shotCount.value);
  return story.value.length > 800 ? 16 : story.value.length > 300 ? 12 : 8;
}

function buildPrompt() {
  return [
    "你是资深漫剧分镜师。请把下面的故事改编为可直接拍摄的分镜脚本。",
    `题材：${genre.value}；目标平台：${platform.value}；镜头数量：${targetShots()} 镜。`,
    `故事：${story.value.slice(0, 4000)}`,
    "只输出一个 markdown 表格，不要任何解释。表头必须严格为：",
    "| 镜号 | 景别 | 运镜 | 画面内容 | 角色 | 对白 | 时长(秒) | 情绪 |",
    "要求：",
    "1. 景别只用远景/全景/中景/近景/特写；运镜只用固定/推/拉/摇/移/跟。",
    "2. 对白没有时写「无」，旁白写「旁白：…」。",
    "3. 时长 1-8 秒；情绪从平静/温馨/紧张/悬疑/悲伤/愤怒/热血/期待中选择。",
    `4. 正好输出 ${targetShots()} 行数据。`,
  ].join("\n");
}

function parseRows(text: string): ShotRow[] {
  return parseMarkdownTable(text)
    .filter(cells => cells.length >= 6)
    .slice(0, 40)
    .map((cells, index) => ({
      shot: cells[0] || String(index + 1),
      shotSize: cells[1] || "中景",
      camera: cells[2] || "固定",
      content: cells[3] || "",
      character: cells[4] || "",
      dialogue: cells[5] || "无",
      duration: cells[6] || "3",
      emotion: cells[7] || "平静",
    }));
}

function buildLocalRows(note: string) {
  const sentences = story.value.split(/[。！？!?\n]+/).map(item => item.trim()).filter(Boolean);
  const characters = [...new Set(story.value.match(/[\u4e00-\u9fa5]{2,4}(?=说|道|问|喊)/g) ?? [])].slice(0, 3);
  const emotions = ["平静", "期待", "紧张", "温馨", "悬疑", "热血", "反转", "感动"];
  const count = targetShots();
  rows.value = Array.from({ length: count }, (_, index) => ({
    shot: String(index + 1),
    shotSize: shotSizeCycle[index % shotSizeCycle.length]!,
    camera: index % 4 === 0 ? "推" : index % 5 === 0 ? "跟" : "固定",
    content: sentences[index % Math.max(1, sentences.length)] || story.value.slice(0, 40) || "待补充画面",
    character: characters[index % Math.max(1, characters.length)] || "主角",
    dialogue: index % 3 === 0 ? "无" : `旁白：${story.value.slice(index * 8, index * 8 + 18) || "故事继续推进"}`,
    duration: String(2 + (index % 4)),
    emotion: emotions[index % emotions.length]!,
  }));
  fallbackNote.value = note;
}

async function generate() {
  if (!story.value.trim()) { ElMessage.warning("请先输入故事内容"); return; }
  running.value = true;
  rows.value = [];
  streamText.value = "";
  fallbackNote.value = "";
  controller = new AbortController();
  try {
    const text = await requestAgentText(buildPrompt(), {
      signal: controller.signal,
      onDelta: delta => { streamText.value += delta; },
    });
    const parsed = parseRows(text);
    if (!parsed.length) throw new Error("AI 未返回可解析的分镜表格");
    rows.value = parsed;
    ElMessage.success(`已生成 ${parsed.length} 镜`);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return;
    buildLocalRows(`AI 生成失败，已用本地规则生成 ${targetShots()} 镜草稿：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    running.value = false;
    controller = undefined;
  }
}

function stop() {
  controller?.abort();
}

function exportMarkdown() {
  const header = `# ${genre.value} · ${platform.value} 分镜脚本\n\n| 镜号 | 景别 | 运镜 | 画面内容 | 角色 | 对白 | 时长(秒) | 情绪 |\n| --- | --- | --- | --- | --- | --- | --- | --- |`;
  const body = rows.value.map(row => `| ${row.shot} | ${row.shotSize} | ${row.camera} | ${row.content.replace(/\|/g, "／")} | ${row.character} | ${row.dialogue.replace(/\|/g, "／")} | ${row.duration} | ${row.emotion} |`).join("\n");
  downloadTextFile(`分镜脚本-${new Date().toISOString().slice(0, 10)}.md`, `${header}\n${body}\n`);
}

async function saveToWorkspace() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  try {
    await addBusinessRecord(directory, "storyboard", {
      title: `${genre.value}分镜 ${new Date().toLocaleString()}`,
      status: "done",
      fields: { genre: genre.value, platform: platform.value, story: story.value, rows: rows.value },
    });
    ElMessage.success("分镜已保存到项目 business/storyboard.json");
  } catch (error) {
    ElMessage.error(`保存失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

async function loadLatest() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    const records = await readBusinessRecords(directory, "storyboard");
    const latest = [...records].reverse().find(record => Array.isArray(record.fields.rows));
    if (!latest) return;
    rows.value = Array.isArray(latest.fields.rows) ? latest.fields.rows as ShotRow[] : [];
    story.value = String(latest.fields.story ?? "");
    genre.value = String(latest.fields.genre ?? genre.value);
    platform.value = String(latest.fields.platform ?? platform.value);
  } catch { /* 首次打开没有历史分镜，忽略 */ }
}

onMounted(loadLatest);
</script>

<style scoped lang="scss">
.storyboardPanel {
  height: 100%;
  overflow: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sbHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;

  .sbTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .sbSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
  .sbActions { display: flex; gap: 8px; }
}

.sbForm {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;

  .formRow { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .formSelect { width: 130px; }
  .formHint { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.streamNote { margin: 0; }

.sbSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;
  min-width: 0;

  h3 { margin: 0 0 10px; font-size: 14px; }
}

.sbTable { width: 100%; }

.sbColumns {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: 12px;
}

.emotionCurve {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  min-height: 100px;
  overflow-x: auto;
  padding-bottom: 4px;

  .emotionBarWrap {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    flex: 0 0 28px;
  }

  .emotionBar {
    width: 16px;
    border-radius: 4px 4px 0 0;
    background: linear-gradient(180deg, var(--el-color-primary-light-3), var(--el-color-primary));
    transition: height 0.25s ease;
  }

  .emotionLabel { font-size: 10px; color: var(--el-text-color-secondary); }
}

.sceneList {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;

  .sceneItem {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 2px 8px;
    padding: 8px 10px;
    border-radius: 8px;
    background: var(--el-fill-color-light);

    .sceneName { font-size: 13px; font-weight: 600; }
    .sceneScore { font-size: 12px; color: var(--el-color-primary); }
    .sceneReason { grid-column: 1 / -1; font-size: 12px; color: var(--el-text-color-secondary); }
  }
}
</style>
