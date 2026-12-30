<template>
  <section class="remakeStudio" :aria-label="project?.name || '视频复刻'">
    <header v-if="project" class="toolbar">
      <nav aria-label="工作区">
        <button type="button" :aria-pressed="view === 'create'" @click="changeView('create')"><studioIcon name="magic" />整片创作</button>
        <button v-if="shot" type="button" :aria-pressed="view === 'edit'" :disabled="reviewing || phase === 'plan'" @click="changeView('edit')">
          <studioIcon name="layers" />镜头编辑
        </button>
        <button v-if="project.movies?.length" type="button" :aria-pressed="view === 'movie'" :disabled="reviewing || phase === 'plan'" @click="changeView('movie')">
          <studioIcon name="video" />视频与对比
        </button>
      </nav>
      <div class="modelStrip" role="group" aria-label="项目模型">
        <modelPicker kind="text" :label="view === 'edit' ? '反推提示词' : '改编模型'" :modelValue="project.textModel" :disabled="busy"
          @change="chooseModel('textModel', $event)" />
        <modelPicker kind="video" label="视频" :modelValue="project.videoModel" :disabled="busy"
          @change="chooseModel('videoModel', $event)" />
      </div>
      <el-button v-if="shot && !reviewing && view !== 'batch'" class="makeMovie" :type="canProduce ? 'primary' : 'default'"
        :disabled="busy || !!saveError" @click="openProduction">
        <studioIcon name="film" />{{ readyCount === project.shots.length ? "合成完整视频" : "制作成片" }}
      </el-button>
    </header>
    <div v-if="progress" class="notice" role="status">
      <span>{{ progress }}</span>
      <el-button v-if="phase && phase !== 'download'" text @click="stop">{{ phase === "generate" || phase === "batch" ? "停止等待" : "停止" }}</el-button>
    </div>
    <div v-if="saveError || error" class="notice errorBar" role="alert">
      <span>{{ [saveError && "项目未保存，" + saveError, error].filter(Boolean).join("。") }}</span>
      <el-button v-if="saveError" size="small" :disabled="!!saving" @click="persist">重试保存</el-button>
      <el-button v-else-if="!project" size="small" @click="open">重新加载</el-button>
      <el-button v-else text size="small" @click="error = ''">关闭</el-button>
    </div>
    <div v-if="project" ref="desk" class="desk" :class="{ editing: view === 'edit', producing: view === 'batch' }">
      <creationPanel ref="creator" :project="project" :active="active" :run="run" :busy="busy" :saveError="!!saveError"
        :visible="view !== 'edit'" :frozen="view === 'batch'" @analyze="analyze" @play="pausePreviews" @preview="showReference"
        @plan="changeView('create')" @stop="stop" @typing="scheduleSave" @flush="flush" @change="persist" @apply="applyPlan" />
      <div v-if="!reviewing" ref="mainArea" class="mainArea" :class="{ focused: view === 'batch' || view === 'movie' }">
        <productionReview v-if="view === 'batch'" :prepared="cached" :project="project" :active="active"
          @close="changeView(previousView)" @edit="editProblem" @start="startProduction" @change="persist" />
        <movieCompare v-else-if="view === 'movie' && project.movies?.length" ref="comparison" :project="project" :busy="busy"
          :active="active" @play="creator?.pause()" @download="downloadMovie" />
        <div v-else-if="view === 'create'" class="importStage">
          <div v-if="project.source" class="sourcePreview">
            <header><h2>参考视频</h2>
              <span v-if="shot">{{ project.width }} × {{ project.height }}　{{ time(project.duration) }}</span>
              <el-button v-else-if="!busy" type="primary" :disabled="!!saveError" @click="analyze()">开始拆镜</el-button>
              <el-button v-if="shot" text size="small" :disabled="phase === 'plan'" @click="changeView('edit')">编辑镜头<studioIcon name="next" /></el-button>
            </header>
            <div class="reference">
              <mediaView ref="reference" video :active="active" :path="project.source" label="参考视频" @play="creator?.pause()" />
            </div>
            <el-progress v-if="phase === 'analyze'" aria-label="正在拆镜" :percentage="percent" :showText="false" />
          </div>
          <template v-else>
            <input ref="fileInput" type="file" hidden accept="video/*,.mkv,.m4v,.ts" @change="pick" />
            <button type="button" class="fileDrop" :class="{ dragging }" :disabled="busy || !!saveError"
              @click="fileInput?.click()" @dragover.prevent="dragging = !busy && !saveError" @dragleave="dragging = false" @drop.prevent="drop">
              <studioIcon name="upload" />
              <span>{{ dragging ? "松开即可上传" : "拖入参考视频或点击上传" }}</span>
              <small>支持 MP4、MOV、WebM 等格式<template v-if="media?.maxSourceBytes">，最大 {{ media.maxSourceBytes / 1024 / 1024 }} MB</template></small>
            </button>
          </template>
        </div>
        <div v-else-if="shot" class="editingArea">
          <section class="stage" aria-label="视频预览">
            <header class="stageHeader">
              <h2>镜头 {{ number(shot.index) }}</h2>
              <span>{{ time(shot.start) }} – {{ time(shot.end) }}</span>
              <span>原片 {{ seconds(shot) }} 秒</span>
              <el-button v-if="version && !samplePath" class="trailing" size="small" :aria-pressed="syncing" :type="syncing ? 'primary' : 'default'"
                title="从镜头开头同步播放，仅播放生成结果的声音" @click="toggleSync">{{ syncing ? "停止同步" : "同步播放" }}</el-button>
              <el-button v-if="samplePath" class="trailing" size="small" @click="toggleSample('')">返回原片</el-button>
            </header>
            <div class="screens" :class="{ compare: version }">
              <div class="screen">
                <mediaView v-show="!samplePath" ref="original" video :active="active && !samplePath" :path="project.source" :label="'原片镜头 ' + shot.index"
                  :start="shot.start + project.sourceVideoOffset" :end="shot.end + project.sourceVideoOffset" @play="target?.pause(); if (!syncing) output?.pause()" />
                <mediaView v-if="samplePath" :path="samplePath" :label="'镜头 ' + shot.index + ' 采样帧'" />
                <span class="screenLabel">{{ samplePath ? "采样帧" : "原片" }}</span>
              </div>
              <div v-if="version" :key="version.path" class="screen" @loadedmetadata.capture="readClipLength" @durationchange.capture="readClipLength">
                <mediaView ref="output" video :active="active" :path="version.path" :label="'生成镜头 ' + shot.index" @play="target?.pause(); if (!syncing) original?.pause()" />
                <span class="screenLabel">选用片段{{ clipLength ? ' ' + clipLength + ' 秒' : '' }}</span>
              </div>
            </div>
            <section v-if="version" class="versions" aria-label="生成版本">
              <div class="choices">
                <el-button v-for="(item, index) in shot.versions" :key="item.path" size="small" :aria-pressed="item.path === shot.selectedPath"
                  :type="item.path === shot.selectedPath ? 'primary' : 'default'" :disabled="busy" @click="selectVersion(item.path)">
                  版本 {{ index + 1 }}
                </el-button>
              </div>
              <span v-if="isOutdated(shot)" class="changed">待更新</span>
              <details :key="version.path">
                <summary>{{ [version.model, version.reference, '请求 ' + version.duration + ' 秒', version.resolution, version.ratio].filter(Boolean).join(' · ') }}</summary>
                <p>{{ version.prompt }}</p>
              </details>
              <el-button text type="primary" :disabled="busy" @click="download(shot)"><studioIcon name="download" />下载当前版本</el-button>
            </section>
          </section>
          <aside v-if="plan" :key="shot.id" class="inspector" aria-label="镜头设置">
            <header>
              <h2>镜头设置</h2>
              <span v-if="saving && !progress" role="status">正在保存…</span>
              <el-button text size="small" :disabled="locked || !project.textModel || !!saveError"
                :title="project.textModel ? '从采样帧反推提示词和可编辑元素' : '请先选择支持图片理解的文本模型'" @click="reverse()">
                <studioIcon name="magic" />{{ shot.elements?.length || shot.prompt.trim() ? "重新反推" : "反推当前镜头" }}
              </el-button>
            </header>
            <div ref="workArea" class="prompt">
              <div class="editBar">
                <el-segmented v-model="mode" :options="modeOptions" :disabled="locked" aria-label="改编方式" />
                <div>
                  <el-button v-if="shot.prompt.trim() && !shot.elements?.length" :disabled="locked || !project.textModel || !!saveError"
                    text type="primary" title="将已有提示词发送给反推模型拆解元素，保留原文" @click="reverse('prompt')">
                    <studioIcon name="magic" />拆解元素
                  </el-button>
                  <el-button text type="primary" :aria-expanded="showElements" @click="showElements = !showElements">
                    <studioIcon name="layers" />{{ showElements ? "收起元素" : "编辑元素" }}
                    <span v-if="shot.elements?.length">（{{ plan.modified ? '已改 ' + plan.modified + ' / ' : '' }}{{ shot.elements.length }}）</span>
                  </el-button>
                </div>
              </div>
              <p v-if="mode !== 'edit'" class="modeTip">{{ modeHints[mode] }}</p>
              <div v-if="mode === 'video'" class="targetVideo">
                <input ref="targetPicker" type="file" accept="video/mp4,.mp4" hidden @change="pickVideo" />
                <mediaView v-if="shot.targetVideo" ref="target" :path="shot.targetVideo" video :active="active" label="目标视频"
                  @play="pauseComparison" />
                <div>
                  <el-button :disabled="locked" @click="targetPicker?.click()">
                    <studioIcon name="upload" />{{ shot.targetVideo ? "更换目标视频" : "添加目标视频" }}
                  </el-button>
                  <el-button v-if="shot.targetVideo" text :disabled="locked" @click="shot.targetVideo = undefined; persist()">移除</el-button>
                  <small>可选，完整 MP4（含原有音轨）将作为视频2提供目标人物和场景。</small>
                </div>
              </div>
              <elementEditor v-if="showElements" :shot="shot" :shots="project.shots" :materials="project.brief?.images" :disabled="locked" :active="active"
                @typing="scheduleSave" @flush="flush" @change="persist" @replace="replaceImage" />
              <div class="promptLabel">
                <label :for="promptId"><studioIcon name="magic" />{{ plan.adapted ? "补充要求" : "视频提示词" }}</label>
                <el-checkbox v-if="!plan.adapted" v-model="shot.useFrames" :disabled="locked"
                  title="按模型能力使用原片首尾帧或单张采样图，画面可能接近原片" @change="persist">参考原片采样帧</el-checkbox>
              </div>
              <el-input v-if="!plan.adapted" :id="promptId" v-model="shot.prompt" type="textarea" resize="vertical" :maxlength="100000" :rows="5"
                :disabled="locked" @input="scheduleSave" @blur="flush" />
              <el-input v-else :id="promptId" v-model="shot.instruction" type="textarea" resize="vertical" :maxlength="100000" :rows="2"
                :disabled="locked" @input="scheduleSave" @blur="flush" />
              <details v-if="plan.adapted" class="preview">
                <summary>查看生成提示词 · {{ plan.reference }}</summary>
                <p>{{ plan.prompt || plan.reason }}</p>
                <template v-if="shot.prompt.trim()">
                  <span>原视频提示词（已保留，本次不发送）</span>
                  <p>{{ shot.prompt }}</p>
                </template>
              </details>
              <span v-if="!shot.pending && plan.reason" class="modeTip">{{ plan.reason }}</span>
              <section class="samples">
                <header>
                  <h2><studioIcon class="sectionIcon" name="film" />采样帧</h2>
                  <span>{{ shot.samples.length }} 张</span>
                  <span class="sourceInfo">原片 {{ project.width }} × {{ project.height }} · {{ time(project.duration) }}</span>
                </header>
                <div class="sampleStrip">
                  <button v-for="sample in shot.samples" :key="sample.path" type="button" :aria-label="'查看采样帧 ' + time(sample.time)"
                    :aria-pressed="sample.path === samplePath" @click="toggleSample(sample.path)">
                    <mediaView :path="sample.path" label="" /><span>{{ time(sample.time) }}</span>
                  </button>
                </div>
              </section>
            </div>
            <div v-if="shot.pending" class="task">
              <span :title="shot.pending.taskId">查询原任务不会重复提交</span>
              <el-button text :disabled="busy || !!saveError" @click="detach(shot)">解除关联</el-button>
              <el-button type="primary" :disabled="busy || !!saveError" @click="generate(shot)">查询原任务</el-button>
            </div>
            <div v-else class="actions">
              <label :for="durationId">时长（秒）</label>
              <el-input-number :id="durationId" :key="shot.id + busy" :modelValue="shot.targetDuration" placeholder="自动"
                :min="1" :max="3600" :precision="0" :controls="false" :disabled="busy" @change="setDuration" />
              <el-button type="primary" :disabled="busy || !!plan.reason || !project.videoModel || !!saveError"
                :title="plan.reason || (!project.videoModel ? '请先选择视频模型' : undefined)"
                @click="generate(shot)"><studioIcon name="video" />{{ version ? "生成新版本" : "生成当前镜头" }}</el-button>
            </div>
          </aside>
        </div>
        <section v-if="shot && (view === 'create' || view === 'edit')" class="timeline" aria-label="镜头序列">
          <header>
            <h2><studioIcon name="film" />镜头序列</h2>
            <span class="count">当前编辑 {{ readyCount }} / {{ project.shots.length }} 已就绪</span>
            <progress :value="readyCount" :max="project.shots.length" aria-label="可用镜头进度" />
            <el-button v-if="view === 'edit'" text size="small" :disabled="busy || !remaining.length || !project.textModel || !!saveError"
              :title="project.textModel ? '补齐缺少元素的镜头，保留已有提示词' : '请先选择反推模型'" @click="reverse('missing')">批量反推</el-button>
            <nav v-if="view === 'edit'" aria-label="切换镜头">
              <el-button text size="small" title="上一镜头" aria-label="上一镜头" :disabled="selected === 0" @click="chooseShot(selected - 1)">
                <studioIcon name="back" />
              </el-button>
              <el-button text size="small" title="下一镜头" aria-label="下一镜头" :disabled="selected === project.shots.length - 1" @click="chooseShot(selected + 1)">
                <studioIcon name="next" />
              </el-button>
            </nav>
          </header>
          <div ref="shotList" class="shotList">
            <button v-for="(item, index) in project.shots" :key="item.id" type="button" class="shotItem"
              :aria-current="view === 'edit' && selected === index ? 'true' : undefined" :title="'镜头 ' + number(item.index) + ' · ' + time(item.start) + ' · ' + statuses[index]"
              :disabled="phase === 'plan'" @click="chooseShot(index)" @keydown="move($event, index)">
              <mediaView :path="item.image" label="" />
              <span class="ordinal">{{ number(item.index) }}</span>
              <span class="length">原片 {{ seconds(item) }}s</span>
              <span class="state" :class="{ ready: statuses[index] === '已就绪', processing: workingShot === item.id, warning: item.pending || item.retry || isOutdated(item) }">
                <studioIcon v-if="workingShot === item.id || item.pending" name="clock" />
                <studioIcon v-else-if="statuses[index] === '已就绪'" name="check" />
                {{ statuses[index] }}
              </span>
            </button>
          </div>
        </section>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import { ElButton, ElCheckbox, ElInput, ElInputNumber, ElMessage, ElProgress, ElSegmented } from "element-plus";
import { usePanel } from "@toonflow/panel-scaffold/runtime";
import studioIcon from "./studioIcon.vue";
import mediaView from "./mediaView.vue";
import elementEditor from "./elementEditor.vue";
import productionReview from "./productionReview.vue";
import creationPanel from "./creationPanel.vue";
import movieCompare from "./movieCompare.vue";
import { modeHints, modeOptions, type RemakeMode, type ShotElement } from "./elements";
import { generationPlan, isOutdated, needsReverse, type AnalysisCache } from "./generation";
import { useRemake } from "./useRemake";
import type { Shot } from "./projects";

const props = defineProps<{ active: boolean; autoAnalyze?: boolean }>();
const { components: { modelPicker }, media } = usePanel();
const { project, shot, selected, remaining, phase, workingShot, progress, percent, error, saveError, saving, run, queued, produce, downloadMovie,
  open, analyze, chooseModel, scheduleSave, flush, beforeClose, persist, reverse, replaceAsset, generate, stop, selectVersion, detach, download } = useRemake();
const creator = ref<InstanceType<typeof creationPanel>>();
const comparison = ref<InstanceType<typeof movieCompare>>();
const reference = ref<InstanceType<typeof mediaView>>();
const reviewing = computed(() => creator.value?.reviewing ?? false);
type View = "create" | "edit" | "batch" | "movie";
const view = ref<View>("create");
const previousView = ref<View>("create");
let cached: AnalysisCache | undefined;
watch(project, value => {
  if (props.autoAnalyze && value?.source && !value.shots.length) void analyze();
  else if (value?.movies?.length) view.value = "movie";
}, { once: true });

defineExpose({
  async beforeClose() {
    if (reviewing.value && !await creator.value?.confirmDiscard()) return false;
    return beforeClose();
  },
});
const durationId = useId();
const promptId = useId();
const desk = ref<HTMLElement>();
const mainArea = ref<HTMLElement>();
const workArea = ref<HTMLElement>();
const shotList = ref<HTMLElement>();
const fileInput = ref<HTMLInputElement>();
const original = ref<InstanceType<typeof mediaView>>();
const output = ref<InstanceType<typeof mediaView>>();
const dragging = ref(false);
const samplePath = ref("");
const targetPicker = ref<HTMLInputElement>();
const target = ref<InstanceType<typeof mediaView>>();
const plan = computed(() => shot.value && generationPlan(shot.value));
const showElements = ref(false);
watch(() => shot.value?.elements, elements => { showElements.value = !!elements?.length; });
const statuses = computed(() => {
  const waiting = new Set(queued.value);
  return project.value?.shots.map(item => {
    if (item.id === workingShot.value) return phase.value === "generate" ? "生成中" : "处理中";
    if (item.pending) return "待查询";
    if (waiting.has(item.id)) return "排队中";
    if (item.retry) return "待重试";
    if (item.selectedPath) return isOutdated(item) ? "待更新" : "已就绪";
    return needsReverse(item) ? "待反推" : "待生成";
  }) ?? [];
});
const readyCount = computed(() => statuses.value.filter(status => status === "已就绪").length);
const canProduce = computed(() => !!project.value && !project.value.brief?.request.trim()
  && (readyCount.value === project.value.shots.length || project.value.shots.some(item => item.pending || generationPlan(item).adapted)));
const mode = computed<RemakeMode>({
  get: () => shot.value?.mode ?? "edit",
  set(value) {
    if (!shot.value || locked.value) return;
    shot.value.mode = value;
    persist();
  },
});
const busy = computed(() => !!phase.value);
const locked = computed(() => busy.value || !!shot.value?.pending);
const version = computed(() => shot.value?.versions.find(item => item.path === shot.value?.selectedPath));
const clipLength = ref(0);
watch(() => version.value?.path, () => { clipLength.value = 0; });
function readClipLength(event: Event) {
  const video = event.target;
  if (video instanceof HTMLVideoElement) clipLength.value = Number.isFinite(video.duration) ? Number(video.duration.toFixed(2)) : 0;
}
const number = (n: number) => String(n).padStart(2, "0");
const seconds = (item: Shot) => Number((item.end - item.start).toFixed(2));
const syncing = ref(false);
let releaseSync: (() => void) | undefined;

function stopSync() {
  releaseSync?.();
  releaseSync = undefined;
  syncing.value = false;
}

async function toggleSync() {
  if (syncing.value) return stopSync();
  const left = original.value?.getVideoElement();
  const right = output.value?.getVideoElement();
  if (!props.active || !project.value || !shot.value || !left?.readyState || !right?.readyState) {
    ElMessage.info("请等两段视频加载完成后再同步播放");
    return;
  }
  const start = shot.value.start + project.value.sourceVideoOffset;
  const end = shot.value.end + project.value.sourceVideoOffset;
  const muted = left.muted;
  const rate = left.playbackRate;
  const controller = new AbortController();
  const { signal } = controller;
  syncing.value = true;
  releaseSync = () => {
    controller.abort();
    left.pause();
    right.pause();
    left.muted = muted;
    left.playbackRate = rate;
  };
  const align = () => {
    if (right.seeking || left.seeking) return;
    const time = start + right.currentTime;
    if (time >= end || time >= left.duration) return stopSync();
    if (Math.abs(left.currentTime - time) > 0.12) left.currentTime = time;
  };
  try {
    left.muted = true;
    left.playbackRate = right.playbackRate;
    left.currentTime = start;
    right.currentTime = 0;
    for (const video of [left, right]) {
      video.addEventListener("pause", () => { if (video.paused) stopSync(); }, { signal });
      video.addEventListener("ended", stopSync, { signal });
      video.addEventListener("emptied", stopSync, { signal });
      video.addEventListener("error", stopSync, { signal });
    }
    right.addEventListener("timeupdate", align, { signal });
    right.addEventListener("ratechange", () => { left.playbackRate = right.playbackRate; }, { signal });
    await Promise.all([left.play(), right.play()]);
  } catch {
    if (signal.aborted) return;
    stopSync();
    ElMessage.error("同步播放失败，请确认两段视频均可播放");
  }
}

watch([() => props.active, shot, version, samplePath, view], stopSync);
onBeforeUnmount(stopSync);

function time(value: number) {
  const ms = Math.round(value * 1000);
  return number(Math.floor(ms / 60000)) + ":" + number(Math.floor(ms / 1000) % 60) + "." + String(ms % 1000).padStart(3, "0");
}

function replaceImage(file: File, item: ShotElement) {
  if (shot.value) void replaceAsset(shot.value, file, item);
}

function pickVideo(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (file && shot.value && mode.value === "video") void replaceAsset(shot.value, file);
}

function pauseComparison() {
  stopSync();
  original.value?.pause();
  output.value?.pause();
}

function pausePreviews() {
  pauseComparison();
  comparison.value?.pause();
  reference.value?.pause();
  target.value?.pause();
}

function changeView(next: View) {
  if (reviewing.value || phase.value === "plan" || (next === "edit" && !shot.value) || (next === "movie" && !project.value?.movies?.length)) return;
  pausePreviews();
  creator.value?.pause();
  flush();
  view.value = next;
  samplePath.value = "";
  void nextTick(() => {
    mainArea.value?.scrollTo({ top: 0 });
    if (next === "create") desk.value?.scrollTo({ top: 0 });
    if (next !== "create") mainArea.value?.scrollIntoView({ block: "nearest" });
  });
}

function showReference() {
  if (view.value === "create") mainArea.value?.scrollIntoView({ block: "nearest" });
  else changeView("create");
}

function openProduction() {
  if (reviewing.value || busy.value || saveError.value || view.value === "batch") return;
  previousView.value = view.value;
  error.value = "";
  changeView("batch");
}

async function startProduction(ids: string[]) {
  changeView("create");
  const count = project.value?.movies?.length ?? 0;
  await produce(ids, cached);
  if ((project.value?.movies?.length ?? 0) > count) changeView("movie");
}

function applyPlan(drafts: Shot[], makeMovie: boolean, analyses: AnalysisCache) {
  if (busy.value || saveError.value || !project.value || !drafts.length) return;
  const shots = project.value.shots;
  const targets = drafts.map(draft => shots.find(item => item.id === draft.id && !item.pending));
  if (targets.some(item => !item)) {
    error.value = "镜头状态已变化，请重新生成方案";
    return;
  }
  for (const [index, draft] of drafts.entries()) {
    const { elements, mode, prompt, targetVideo } = draft;
    Object.assign(targets[index]!, { elements, mode, prompt, targetVideo, useFrames: false });
  }
  persist();
  error.value = "";
  cached = analyses;
  selected.value = shots.indexOf(targets[0]!);
  if (makeMovie) openProduction();
  else changeView("edit");
  showElements.value = true;
}

function pick(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (file) void analyze(file);
}

function drop(event: DragEvent) {
  dragging.value = false;
  const files = event.dataTransfer?.files;
  if (files?.length === 1) void analyze(files[0]);
  else error.value = "请一次拖入一个视频";
}

function toggleSample(path: string) {
  original.value?.pause();
  samplePath.value = path === samplePath.value ? "" : path;
  mainArea.value?.scrollTo({ top: 0 });
}

function revealShot() {
  const list = shotList.value;
  const item = list?.children[selected.value];
  if (!list || !item) return;
  // 只横向定位，避免窄窗口中外层滚动区跳过创作输入。
  const box = list.getBoundingClientRect();
  const rect = item.getBoundingClientRect();
  if (rect.left < box.left) list.scrollBy({ left: rect.left - box.left - 4 });
  else if (rect.right > box.right) list.scrollBy({ left: rect.right - box.right + 4 });
}

// 窗口缩放后，保持当前镜头在序列的可见范围内。
watch(shotList, (list, _, onCleanup) => {
  if (!list) return;
  let frame: number;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(revealShot);
  });
  observer.observe(list);
  onCleanup(() => {
    observer.disconnect();
    cancelAnimationFrame(frame);
  });
});

function chooseShot(index: number) {
  if (!project.value?.shots[index]) return;
  if (view.value !== "edit") changeView("edit");
  else flush();
  samplePath.value = "";
  selected.value = index;
  workArea.value?.scrollTo({ top: 0 });
  revealShot();
  mainArea.value?.scrollTo({ top: 0 });
}

async function editProblem(index: number) {
  chooseShot(index);
  await nextTick();
  workArea.value?.scrollIntoView({ block: "start" });
}

function setDuration(value: number | null | undefined) {
  if (!shot.value || shot.value.targetDuration === (value ?? undefined)) return;
  shot.value.targetDuration = value ?? undefined;
  persist();
}

function move(event: KeyboardEvent, index: number) {
  const delta = ["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : ["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 0;
  if (!delta) return;
  event.preventDefault();
  const current = event.currentTarget as HTMLButtonElement;
  const next = delta > 0 ? current.nextElementSibling : current.previousElementSibling;
  if (next instanceof HTMLButtonElement) {
    chooseShot(index + delta);
    next.focus();
  }
}
</script>

<style scoped lang="scss" src="./projectDetail.scss"></style>
