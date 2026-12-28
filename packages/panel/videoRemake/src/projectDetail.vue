<template>
  <section class="remakeStudio" :aria-label="project?.name || '视频复刻'">
    <header v-if="project" class="toolbar">
      <el-button v-if="!shot" type="primary" :disabled="busy || !!saveError" @click="fileInput?.click()">
        <studioIcon name="upload" />{{ project.source ? "重新上传" : "上传视频" }}
      </el-button>
      <el-button v-else type="primary" :disabled="busy || !project.textModel || !!saveError"
        :title="project.textModel ? undefined : '请先选择支持图片理解的文本模型'" @click="reverse()">
        <studioIcon name="magic" />{{ shot.prompt.trim() ? "重新反推" : "反推当前镜头" }}
      </el-button>
      <div class="modelStrip" role="group" aria-label="项目模型">
        <modelPicker kind="text" label="反推提示词" :modelValue="project.textModel" :disabled="busy"
          @change="chooseModel('textModel', $event)" />
        <modelPicker kind="video" label="视频" :modelValue="project.videoModel" :disabled="busy"
          @change="chooseModel('videoModel', $event)" />
      </div>
      <nav v-if="shot" class="toolGroup" aria-label="切换镜头">
        <el-button text title="上一镜头" aria-label="上一镜头" :disabled="selected === 0" @click="chooseShot(selected - 1)">
          <studioIcon name="back" /><span>上一镜头</span>
        </el-button>
        <el-button text title="下一镜头" aria-label="下一镜头" :disabled="selected === project.shots.length - 1" @click="chooseShot(selected + 1)">
          <studioIcon name="next" /><span>下一镜头</span>
        </el-button>
      </nav>
    </header>
    <div v-if="progress" class="notice" role="status">
      <span>{{ progress }}</span>
      <el-button v-if="phase && phase !== 'download'" text @click="stop">{{ phase === "generate" ? "停止等待" : "停止" }}</el-button>
    </div>
    <div v-if="saveError || error" class="notice errorBar" role="alert">
      <span>{{ [saveError && "项目未保存，" + saveError, error].filter(Boolean).join("。") }}</span>
      <el-button v-if="saveError" size="small" :disabled="!!saving" @click="persist">重试保存</el-button>
      <el-button v-else-if="!project" size="small" @click="open">重新加载</el-button>
      <el-button v-else text size="small" @click="error = ''">关闭</el-button>
    </div>
    <div v-if="project" class="mainArea">
      <aside class="shotMenu" aria-label="镜头列表">
        <div class="batch">
          <el-button :disabled="busy || !remaining || !project.textModel || !!saveError"
            :title="project.textModel ? '只反推提示词为空的镜头' : '请先选择反推模型'" @click="reverse(true)">
            <studioIcon name="power" />批量反推
          </el-button>
        </div>
        <h2><studioIcon name="list" />镜头列表<span>{{ project.shots.length }}</span></h2>
        <div ref="shotList" class="shotList">
          <button v-for="(item, index) in project.shots" :key="item.id" type="button" class="shotItem"
            :aria-current="selected === index ? 'true' : undefined" @click="chooseShot(index)" @keydown="move($event, index)">
            <mediaView :path="item.image" label="" />
            <span class="caption">镜头 {{ number(item.index) }}<small>{{ time(item.start) }}</small></span>
            <span v-if="workingShot === item.id || item.pending" class="state" role="img"
              :title="workingShot === item.id ? '处理中' : '待查询'" :aria-label="workingShot === item.id ? '处理中' : '待查询'">
              <studioIcon name="clock" />
            </span>
            <span v-else-if="item.versions.length" class="state" role="img" :title="item.versions.length + ' 个版本'" :aria-label="item.versions.length + ' 个版本'">
              <studioIcon name="layers" />
            </span>
            <span v-else-if="item.prompt.trim()" class="state" role="img" title="已填提示词" aria-label="已填提示词"><studioIcon name="check" /></span>
          </button>
        </div>
      </aside>
      <div v-if="!shot" class="importStage">
        <input ref="fileInput" type="file" hidden accept="video/*,.mkv,.m4v,.ts" @change="pick" />
        <div v-if="project.source" class="sourcePreview">
          <mediaView video :active="active" :path="project.source" label="原视频" />
          <el-progress v-if="phase === 'analyze'" aria-label="正在拆镜" :percentage="percent" :showText="false" />
          <el-button v-else type="primary" :disabled="busy || !!saveError" @click="analyze()">开始拆镜</el-button>
        </div>
        <button v-else type="button" class="fileDrop" :class="{ dragging }" :disabled="busy || !!saveError"
          @click="fileInput?.click()" @dragover.prevent="dragging = !busy && !saveError" @dragleave="dragging = false" @drop.prevent="drop">
          <studioIcon name="upload" />
          <span>{{ dragging ? "松开即可上传" : "拖拽视频到此处或点击上传，上传后自动拆镜" }}</span>
          <small>支持 MP4、MOV、WebM 等格式<template v-if="media?.maxSourceBytes">，最大 {{ media.maxSourceBytes / 1024 / 1024 }} MB</template></small>
        </button>
      </div>
      <div v-else ref="workArea" class="workArea">
        <section class="overview">
          <header>
            <h2><studioIcon class="sectionIcon" name="summary" />镜头 {{ number(shot.index) }}</h2>
            <span>{{ time(shot.start) }} – {{ time(shot.end) }}</span>
            <span>{{ seconds(shot) }} 秒</span>
            <el-button v-if="version && !samplePath" size="small" :aria-pressed="syncing" :type="syncing ? 'primary' : 'default'"
              title="从镜头开头同步播放，仅播放生成结果的声音" @click="toggleSync">{{ syncing ? "停止同步" : "同步播放" }}</el-button>
            <span v-if="saving && !progress" class="saving" role="status">正在保存…</span>
          </header>
          <div class="summary" :class="{ compare: version }">
            <div class="screen">
              <mediaView v-show="!samplePath" ref="original" video :active="active && !samplePath" :path="project.source" :label="'原片镜头 ' + shot.index"
                :start="shot.start + project.sourceVideoOffset" :end="shot.end + project.sourceVideoOffset" @play="!syncing && output?.pause()" />
              <mediaView v-if="samplePath" :path="samplePath" :label="'镜头 ' + shot.index + ' 采样帧'" />
            </div>
            <div v-if="version" class="screen">
              <mediaView ref="output" video :active="active" :path="version.path" :label="'生成镜头 ' + shot.index" @play="!syncing && original?.pause()" />
              <span class="outputLabel">生成结果</span>
            </div>
            <section v-if="version" class="versions" aria-label="生成版本">
              <div class="choices">
                <el-button v-for="(item, index) in shot.versions" :key="item.path" size="small" :aria-pressed="item.path === shot.selectedPath"
                  :type="item.path === shot.selectedPath ? 'primary' : 'default'" :disabled="busy" @click="selectVersion(item.path)">
                  版本 {{ index + 1 }}
                </el-button>
              </div>
              <el-button text type="primary" :disabled="busy" @click="download(shot)"><studioIcon name="download" />下载当前版本</el-button>
              <details :key="version.path">
                <summary>{{ [version.model, version.reference, version.duration + ' 秒', version.resolution, version.ratio].filter(Boolean).join(' · ') }}</summary>
                <p>{{ version.prompt }}</p>
              </details>
            </section>
            <div class="prompt">
              <label :for="promptId"><studioIcon name="magic" />视频提示词</label>
              <el-input :id="promptId" :key="shot.id" v-model="prompt" type="textarea" resize="none" :maxlength="100000" :rows="5"
                :disabled="phase === 'reverse' || (phase === 'generate' && workingShot === shot.id)" @blur="flush" />
              <div v-if="shot.pending" class="task">
                <span :title="shot.pending.taskId">查询原任务不会重复提交</span>
                <el-button text :disabled="busy || !!saveError" @click="detach(shot)">解除关联</el-button>
                <el-button type="primary" :disabled="busy || !!saveError" @click="generate(shot)">查询原任务</el-button>
              </div>
              <div v-else class="actions">
                <label :for="durationId">时长（秒）</label>
                <el-input-number :id="durationId" :key="shot.id + busy" :modelValue="shot.targetDuration" placeholder="自动"
                  :min="1" :max="3600" :precision="0" :controls="false" :disabled="busy" @change="setDuration" />
                <el-button type="primary" :disabled="busy || !shot.prompt.trim() || !project.videoModel || !!saveError"
                  :title="!shot.prompt.trim() ? '请先反推或填写视频提示词' : !project.videoModel ? '请先选择视频模型' : undefined"
                  @click="generate(shot)"><studioIcon name="video" />{{ version ? "生成新版本" : "生成当前镜头" }}</el-button>
              </div>
            </div>
          </div>
        </section>

        <section class="samples">
          <header>
            <h2><studioIcon class="sectionIcon" name="film" />采样帧</h2>
            <span>{{ shot.samples.length }} 张</span>
            <el-button v-if="samplePath" @click="toggleSample('')"><studioIcon name="back" />返回原片</el-button>
            <span v-else class="sourceInfo">原片 {{ project.width }} × {{ project.height }} · {{ time(project.duration) }}</span>
          </header>
          <div class="sampleStrip">
            <button v-for="sample in shot.samples" :key="sample.path" type="button" :aria-label="'查看采样帧 ' + time(sample.time)"
              :aria-pressed="sample.path === samplePath" @click="toggleSample(sample.path)">
              <mediaView :path="sample.path" label="" /><span>{{ time(sample.time) }}</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch } from "vue";
import { ElButton, ElInput, ElInputNumber, ElMessage, ElProgress } from "element-plus";
import { usePanel } from "@toonflow/panel-scaffold/runtime";
import studioIcon from "./studioIcon.vue";
import mediaView from "./mediaView.vue";
import { useRemake } from "./useRemake";
import type { Shot } from "./projects";

const props = defineProps<{ active: boolean }>();
const { components: { modelPicker }, media } = usePanel();
const { project, shot, selected, remaining, phase, workingShot, progress, percent, error, saveError, saving,
  open, analyze, chooseModel, editPrompt, flush, beforeClose, persist, reverse, generate, stop, selectVersion, detach, download } = useRemake();
defineExpose({ beforeClose });
const durationId = useId();
const promptId = useId();
const workArea = ref<HTMLElement>();
const shotList = ref<HTMLElement>();
const fileInput = ref<HTMLInputElement>();
const original = ref<InstanceType<typeof mediaView>>();
const output = ref<InstanceType<typeof mediaView>>();
const dragging = ref(false);
const samplePath = ref("");
const prompt = computed({ get: () => shot.value?.prompt ?? "", set: editPrompt });
const busy = computed(() => !!phase.value);
const version = computed(() => shot.value?.versions.find(item => item.path === shot.value?.selectedPath));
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

watch([() => props.active, shot, version, samplePath], stopSync);
onBeforeUnmount(stopSync);

function time(value: number) {
  const ms = Math.round(value * 1000);
  return number(Math.floor(ms / 60000)) + ":" + number(Math.floor(ms / 1000) % 60) + "." + String(ms % 1000).padStart(3, "0");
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
  workArea.value?.scrollTo({ top: 0 });
}

function revealShot() {
  shotList.value?.children[selected.value]?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

// 窗口缩放或切回标签时，镜头列表可能已从纵向切换为横向。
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
  flush();
  samplePath.value = "";
  selected.value = index;
  workArea.value?.scrollTo({ top: 0 });
  revealShot();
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
