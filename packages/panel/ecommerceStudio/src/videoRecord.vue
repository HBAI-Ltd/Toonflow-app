<template>
  <article ref="item" class="videoRecord">
    <header>
      <strong>{{ record.model }}</strong>
      <span v-if="specs">{{ specs }}</span>
      <time>{{ new Date(record.createdAt).toLocaleString() }}</time>
    </header>
    <div v-if="busy || record.pending" class="taskStatus" role="status">
      <span>{{ busy ? "生成中…" : "等待确认生成结果" }}</span>
      <span v-if="busy && elapsed !== undefined" aria-live="off">已用 {{ elapsed }} 秒</span>
      <el-button v-if="record.pending && !busy" type="primary" plain @click="emit('resume')">查询进度</el-button>
    </div>
    <p v-if="record.error && !busy" class="taskError" role="alert">
      <strong v-if="!record.pending && !path">生成失败</strong>
      {{ record.error }}
    </p>
    <template v-if="path">
      <div class="preview">
        <span v-if="previewError" role="alert">{{ previewError }}</span>
        <videoPlayer v-else-if="url" :key="url" class="player" :src="url" :active="active" :label="'商品视频 ' + (index + 1)" @error="showError" />
      </div>
      <div class="actions">
        <div v-if="record.paths && record.paths.length > 1" class="choices" role="group" aria-label="切换成片">
          <el-button v-for="(file, i) in record.paths" :key="file" :aria-pressed="index === i"
            :type="index === i ? 'primary' : 'default'" plain @click="index = i">成片 {{ i + 1 }}</el-button>
        </div>
        <el-button class="save" :loading="saving" @click="save">保存原片</el-button>
      </div>
    </template>
    <details>
      <summary>提示词</summary>
      <p tabindex="0">{{ record.prompt }}</p>
      <div class="actions">
        <el-button v-if="conversation" text type="primary" @click="emit('usePrompt', record.prompt)">使用此提示词</el-button>
        <el-button text type="primary" @click="copyPrompt">复制提示词</el-button>
      </div>
    </details>
  </article>
</template>

<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, watch } from "vue";
import { ElButton, ElMessage } from "element-plus";
import { usePanel } from "@toonflow/panel-scaffold/runtime";
import type { VideoRecord } from "./videoTasks";

const props = defineProps<{ record: VideoRecord; active: boolean; busy: boolean; elapsed?: number }>();
const emit = defineEmits<{ resume: []; usePrompt: [prompt: string] }>();
const { files, components: { videoPlayer, conversation } } = usePanel();
const workspace = files.getWorkspaceFiles();
const controller = new AbortController();
const specs = computed(() => {
  const { duration, resolution, ratio } = props.record;
  return [duration && duration + " 秒", resolution, ratio].filter(Boolean).join(" · ");
});
const index = ref(0);
const path = computed(() => props.record.paths?.[index.value]);
const item = ref<HTMLElement>();
const visible = ref(false);
const url = ref("");
const previewError = ref("");
const saving = ref(false);

let observer: IntersectionObserver | undefined;
onMounted(() => {
  if (!item.value || !window.IntersectionObserver) {
    visible.value = true;
    return;
  }
  observer = new IntersectionObserver(([entry]) => { visible.value = !!entry?.isIntersecting; }, { rootMargin: "160px" });
  observer.observe(item.value);
});
onScopeDispose(() => {
  observer?.disconnect();
  controller.abort();
});

function showError(error: unknown) {
  previewError.value = error instanceof Error ? error.message : "视频预览失败";
}

// 每条记录只在视口附近加载当前选中的成片。
watch(() => props.active && visible.value && path.value, async (file, _, cleanup) => {
  url.value = previewError.value = "";
  if (!file) return;
  let current = true;
  try {
    const lease = workspace.acquireUrl(file);
    cleanup(() => { current = false; lease.release(); });
    const src = await lease.url;
    if (current) url.value = src;
  } catch (error) {
    if (current) showError(error);
  }
});

async function save() {
  const file = path.value;
  if (!file || saving.value) return;
  saving.value = true;
  try {
    await workspace.saveAs(file, file.split("/").at(-1)!, controller.signal);
  } catch (error) {
    if (!controller.signal.aborted) ElMessage.error(error instanceof Error ? error.message : "原片保存失败");
  } finally { saving.value = false; }
}

async function copyPrompt() {
  try {
    await navigator.clipboard.writeText(props.record.prompt);
    ElMessage.success("已复制提示词");
  } catch {
    ElMessage.warning("无法访问剪贴板，请选中提示词后手动复制");
  }
}
</script>

<style scoped lang="scss">
.videoRecord {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--ui-radius-large);
  background: var(--el-bg-color);
  color: var(--el-text-color-regular);
  font-size: 13px;
  line-height: 1.6;
  overflow-wrap: anywhere;

  header, .actions, .choices, .taskStatus {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 10px;
  }
  header {
    strong { color: var(--el-text-color-primary); font-size: 14px; font-weight: 600; }
    time { margin-inline-start: auto; font-size: 12px; color: var(--el-text-color-secondary); }
  }
  .taskStatus { justify-content: space-between; color: var(--el-color-primary); }
  .taskError { margin: 0; color: var(--el-color-danger); }
  .preview {
    position: relative;
    display: grid;
    place-items: center;
    width: 100%;
    aspect-ratio: 16 / 9;
    max-height: min(48dvh, 480px);
    overflow: hidden;
    border-radius: var(--ui-radius);
    background: #101114;
    color: #fff;

    > span { padding: 12px; }
    .player { position: absolute; inset: 0; }
  }
  .actions {
    .el-button { margin: 0; }
    .save { margin-inline-start: auto; }
  }
  details {
    summary { width: fit-content; cursor: pointer; padding-block: 4px; }
    summary:hover { color: var(--el-color-primary); }
    summary:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
    p { margin: 6px 0; max-height: 12em; overflow: auto; white-space: pre-wrap; user-select: text; }
  }
}
</style>
