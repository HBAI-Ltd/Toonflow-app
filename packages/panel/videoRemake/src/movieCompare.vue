<template>
  <section class="movieCompare" aria-label="整片对比">
    <div class="movieSummary" role="status">
      <strong>共 {{ movies.length }} 版，当前第 {{ current + 1 }} 版</strong>
      <span>原片 {{ seconds(project.duration) }} 秒</span>
      <span v-if="lengths[1]">成片 {{ seconds(lengths[1]) }} 秒 · {{ dimensions }}</span>
    </div>
    <div class="screens">
      <div v-for="(path, index) in paths" :key="index" class="screen">
        <header>
          <span>{{ index ? "当前成片" : "对比视频" }}</span>
          <el-select :modelValue="index ? current : reference" size="small" :aria-label="index ? '选择当前成片' : '选择对比视频'"
            @change="select(index, $event)">
            <el-option v-if="!index" label="原片" :value="-1" />
            <el-option v-for="(item, i) in movies" :key="item.path" :value="i" :label="'成片 ' + (i + 1)"
              :disabled="!index && i === current" />
          </el-select>
          <el-button v-if="index" text type="primary" :disabled="busy" @click="emit('download', current)">
            <studioIcon name="download" />下载第 {{ current + 1 }} 版
          </el-button>
        </header>
        <div :key="reference + '/' + current" class="picture" @loadedmetadata.capture="loaded(index, $event)"
          @durationchange.capture="loaded(index, $event)" @play.capture="started(index, $event)"
          @pause.capture="paused($event)" @timeupdate.capture="track(index, $event)" @seeking.capture="scrub(index, $event)"
          @volumechange.capture="volume(index, $event)" @ratechange.capture="speed($event)"
          @error.capture="unloaded(index, $event)" @emptied.capture="unloaded(index, $event)">
          <mediaView video :active="active" :path="path" :start="offset(index)"
            :label="index ? '当前成片 ' + (current + 1) : reference < 0 ? '参考原片' : '对比成片 ' + (reference + 1)" />
        </div>
      </div>
    </div>
    <div class="controls">
      <el-button type="primary" :disabled="!duration || !active" @click="playing ? pause() : play()">
        {{ playing ? "同步暂停" : "同步播放" }}
      </el-button>
      <input type="range" aria-label="同步播放进度" :aria-valuetext="clock(position)" :value="position"
        min="0" :max="duration" step="0.01" :disabled="!duration" @input="seek(($event.target as HTMLInputElement).valueAsNumber)" />
      <span>{{ clock(position) }} / {{ clock(duration) }}</span>
      <el-select v-model="sound" size="small" aria-label="播放声音">
        <el-option :value="1" label="成片声音" />
        <el-option :value="0" :label="reference < 0 ? '原片声音' : '对比声音'" />
        <el-option :value="-1" label="静音" />
      </el-select>
      <el-button text :disabled="!duration || !active" @click="seek(0); play()">从头播放</el-button>
    </div>
    <div class="editingStatus" role="status">
      <p v-if="changed.length">与第 {{ current + 1 }} 版选用片段不同的镜头 {{ changed.join("、") }}</p>
      <p v-if="outdated.length">当前编辑待更新的镜头 {{ outdated.join("、") }}，已合成的视频不受影响</p>
      <span v-if="!changed.length && !outdated.length">当前编辑选用的片段与第 {{ current + 1 }} 版一致</span>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { ElButton, ElMessage, ElOption, ElSelect } from "element-plus";
import type { Manifest } from "./projects";
import { isOutdated } from "./generation";
import mediaView from "./mediaView.vue";
import studioIcon from "./studioIcon.vue";

const props = defineProps<{ project: Manifest; active: boolean; busy: boolean }>();
const emit = defineEmits<{ download: [index: number]; play: [] }>();
const movies = computed(() => props.project.movies!);
const current = ref(movies.value.length - 1);
const reference = ref(-1);
const paths = computed(() => [movies.value[reference.value]?.path ?? props.project.source, movies.value[current.value].path]);
const changed = computed(() => props.project.shots.filter((shot, i) => movies.value[current.value].clips[i] !== shot.selectedPath).map(shot => shot.index));
const outdated = computed(() => props.project.shots.filter(shot => shot.pending || shot.retry || !shot.selectedPath || isOutdated(shot)).map(shot => shot.index));
const seconds = (value: number) => Number(value.toFixed(2));
const dimensions = ref("");
const videos: HTMLVideoElement[] = [];
const playing = ref(false);
const position = ref(0);
const sound = ref(1);
const offset = (index: number) => !index && reference.value < 0 ? props.project.sourceVideoOffset : 0;
const lengths = ref([0, 0]);
const duration = computed(() => lengths.value.every(Boolean) ? Math.max(...lengths.value) : 0);
let session = 0;

function clock(value: number) {
  return [Math.floor(value / 60), Math.floor(value % 60)].map(n => String(n).padStart(2, "0")).join(":");
}

function select(index: number, value: number) {
  if (index) {
    current.value = value;
    if (reference.value === value) reference.value = -1;
  } else reference.value = value;
}

function loaded(index: number, event: Event) {
  const video = event.target as HTMLVideoElement;
  if (!video.readyState) return;
  videos[index] = video;
  lengths.value[index] = Number.isFinite(video.duration) ? Math.max(0, video.duration - offset(index)) : 0;
  if (index) dimensions.value = video.videoWidth ? `画幅 ${video.videoWidth} × ${video.videoHeight}` : "画幅待读取";
  video.muted = index !== sound.value;
}

function unloaded(index: number, event: Event) {
  if (videos[index] !== event.target) return;
  pause();
  lengths.value[index] = 0;
}

function pause() {
  session++;
  playing.value = false;
  videos.forEach(video => video.pause());
}

function play() {
  if (!duration.value || !props.active || playing.value) return;
  if (position.value >= duration.value || videos.every(video => video.ended)) seek(0);
  emit("play");
  playing.value = true;
  resume();
}

function resume() {
  const task = ++session;
  void Promise.all(videos.map((video, index) => {
    if (video.paused && position.value < lengths.value[index]) return video.play();
  })).catch(() => {
    if (session !== task) return;
    pause();
    ElMessage.error("同步播放失败，请确认两段视频均可播放");
  });
}

function seek(time: number) {
  position.value = Math.max(0, Math.min(time, duration.value));
  videos.forEach((video, index) => {
    const target = offset(index) + Math.min(position.value, lengths.value[index]);
    if (Math.abs(video.currentTime - target) > 0.001) video.currentTime = target;
  });
  if (playing.value) resume();
}

function started(index: number, event: Event) {
  const video = event.target as HTMLVideoElement;
  if (playing.value || video.paused || !props.active) return;
  if (!duration.value) {
    emit("play");
    return;
  }
  seek(video.currentTime - offset(index));
  play();
}

function paused(event: Event) {
  const video = event.target as HTMLVideoElement;
  if (!video.paused || !playing.value) return;
  if (!video.ended || videos.every(item => item.ended)) pause();
}

// 由较长的视频提供公共时钟。较短的视频自然结束后保留末帧，回拖进度即可继续同步。
function track(index: number, event: Event) {
  const leader = lengths.value[0] > lengths.value[1] ? 0 : 1;
  const video = videos[index];
  if (index !== leader || !playing.value || video !== event.target || video.seeking) return;
  const time = Math.max(0, video.currentTime - offset(index));
  position.value = time;
  const other = 1 - index;
  const follower = videos[other];
  const target = offset(other) + Math.min(time, lengths.value[other]);
  if (!follower.seeking && Math.abs(follower.currentTime - target) > 0.12) follower.currentTime = target;
}

function scrub(index: number, event: Event) {
  if (!duration.value || event.target !== videos[index]) return;
  const time = videos[index].currentTime - offset(index);
  if (Math.abs(time - Math.min(position.value, lengths.value[index])) > 0.02) seek(time);
}

function volume(index: number, event: Event) {
  const video = videos[index];
  if (video !== event.target) return;
  if (!video.muted) sound.value = index;
  else if (sound.value === index) sound.value = -1;
}

function speed(event: Event) {
  const rate = (event.target as HTMLVideoElement).playbackRate;
  videos.forEach(video => { if (video.playbackRate !== rate) video.playbackRate = rate; });
}

watch(sound, value => videos.forEach((video, i) => { video.muted = i !== value; }));
watch(() => movies.value.length, count => select(1, count - 1));
watch(paths, () => {
  pause();
  position.value = 0;
  videos.length = 0;
  lengths.value = [0, 0];
});
watch(() => props.active, active => { if (!active) pause(); });
onBeforeUnmount(pause);
defineExpose({ pause });
</script>

<style scoped lang="scss">
.movieCompare {
  container-type: inline-size;
  padding: 4px 16px 0;
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  overflow: auto;
  color: var(--el-text-color-regular);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  .movieSummary {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 16px;
    padding-block: 6px;
    strong { color: var(--el-text-color-primary); }
  }
  .editingStatus { padding-bottom: 8px; overflow-wrap: anywhere; }
  .screens {
    flex: 1;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
    min-height: 194px;
    .screen {
      display: flex;
      flex-direction: column;
      min-height: 0;
      header {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 4px 8px;
        min-height: 42px;
        .el-select { width: 100px; }
        .el-button { margin-inline-start: auto; padding-inline: 4px; font-size: 13px; svg { margin-inline-end: 4px; } }
      }
      .picture {
        flex: 1;
        position: relative;
        .mediaView { position: absolute; inset: 0; background: var(--el-color-black); border-radius: var(--ui-radius-large); }
      }
    }
    @container (max-width: 540px) {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: repeat(2, minmax(0, 1fr));
      min-height: 374px;
      gap: 4px;
    }
  }
  .controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    padding-block: 12px;
    input { flex: 1; min-width: 100px; height: 28px; margin: 0; cursor: pointer; accent-color: var(--el-color-primary); }
    .el-select { width: 110px; }
    .el-button { margin: 0; padding-inline: 10px; }
    @container (max-width: 610px) {
      input { order: -1; flex-basis: 100%; }
      .el-select { margin-inline-start: auto; }
    }
  }
  p { margin: 0 0 8px; color: var(--el-color-warning); }
}
</style>
