<template>
  <section v-show="active" class="production" aria-label="制作成片">
    <header>
      <div class="summary" role="status">
        <h2>制作成片</h2>
        <span>共 {{ rows.length }} 镜</span>
        <span>新请求 {{ ids.length }}</span>
        <span>查询原任务 {{ pending }}</span>
        <span>复用 {{ reused }}</span>
        <el-checkbox v-if="optional.length" :modelValue="!reused" :indeterminate="reused > 0 && reused < optional.length"
          @change="toggleAll(!!$event)">重做全部已有镜头</el-checkbox>
      </div>
      <p v-if="project.brief?.request.trim()" class="warning" role="status">还有未应用的改编要求。要使用这些要求，请先返回整片创作，生成并应用方案。</p>
      <p v-if="unchangedCount" class="warning" role="status">{{ unchangedCount }} 个待生成镜头未改编元素，按提示词生成的画面可能接近原片。</p>
    </header>
    <div class="list" role="region" aria-label="镜头处理方式" tabindex="0">
      <ol>
        <li v-for="(row, index) in rows" :key="row.shot.id">
          <mediaView :path="row.shot.image" label="" />
          <div class="info">
            <div class="title">
              <strong>镜头 {{ String(row.shot.index).padStart(2, '0') }}</strong>
              <span v-if="row.unchanged" class="warning">未改编元素</span>
              <span v-if="row.shot.retry">上次生成失败</span>
              <span v-else-if="row.outdated">设置已修改</span>
            </div>
            <small v-if="row.shot.pending">原任务 · {{ row.shot.pending.model }}</small>
            <small v-else-if="!row.generate">复用版本 {{ row.version }}{{ row.outdated && !row.shot.retry ? "，不应用本次修改" : "" }}</small>
            <small v-else>{{ row.reverse ? "先反推提示词" : row.reference }}</small>
          </div>
          <div class="operation">
            <span v-if="row.shot.pending">查询原任务</span>
            <template v-else>
              <el-checkbox v-if="row.shot.selectedPath" :modelValue="row.generate" :aria-label="'重新生成镜头 ' + row.shot.index"
                @change="toggle(row.shot.id, !!$event)">重新生成</el-checkbox>
              <span v-else>新生成</span>
              <el-button text type="primary" :aria-label="'编辑镜头 ' + row.shot.index" @click="emit('edit', index)">去编辑</el-button>
            </template>
          </div>
          <p v-if="row.reason" class="problem">{{ row.reason }}</p>
        </li>
      </ol>
      <p class="limits">按原镜头顺序合成 MP4，保留各片段的时长和声音，不使用原片音轨。输入合计限 500 MB，单段和成片各限 100 MB。</p>
    </div>
    <footer>
      <p v-if="reverseCount">先将 {{ reverseCount }} 个镜头的采样图发送给文本模型反推，取消视频生成也可能收取反推费用。</p>
      <div class="actions">
        <span v-if="issue" role="alert">{{ issue }}</span>
        <span v-else-if="ids.length">新增 {{ ids.length }} 次视频生成，确认报价后才会提交。查询和复用不新增生成费用。</span>
        <span v-else>不新增模型请求。原任务按原报价结算。</span>
        <div>
          <el-button @click="emit('close')">返回</el-button>
          <el-button type="primary" :disabled="!!issue || !rows.length" @click="emit('start', ids)">{{ actionLabel }}</el-button>
        </div>
      </div>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { ElButton, ElCheckbox } from "element-plus";
import { usePanel } from "@toonflow/panel-scaffold/runtime";
import { generationPlan, isOutdated, needsReverse, type AnalysisCache } from "./generation";
import type { Manifest } from "./projects";
import mediaView from "./mediaView.vue";

const props = defineProps<{ project: Manifest; active: boolean; prepared?: AnalysisCache }>();
const { media } = usePanel();
const emit = defineEmits<{ close: []; change: []; start: [ids: string[]]; edit: [index: number] }>();
const choices = computed(() => props.project.shots.map(shot => ({
  shot,
  version: shot.versions.findIndex(item => item.path === shot.selectedPath) + 1,
  outdated: !shot.pending && !!shot.selectedPath && isOutdated(shot),
})));
const optional = computed(() => choices.value.filter(row => row.shot.selectedPath && !row.shot.pending));
const rows = computed(() => choices.value.map(row => {
  const { shot } = row;
  const generate = !shot.pending && (!shot.selectedPath || (shot.regenerate ?? row.outdated));
  const missing = generate && needsReverse(shot);
  const reverse = missing && !props.prepared?.has(shot.id);
  const plan = generate && !missing ? generationPlan(shot) : undefined;
  return { ...row, generate, reverse, unchanged: generate && !plan?.adapted, reason: plan?.reason, reference: plan?.reference ?? "复用本次拆解" };
}));
const ids = computed(() => rows.value.filter(row => row.generate).map(row => row.shot.id));
const reverseCount = computed(() => rows.value.filter(row => row.reverse).length);
const unchangedCount = computed(() => rows.value.filter(row => row.unchanged).length);
const pending = computed(() => rows.value.filter(row => row.shot.pending).length);
const reused = computed(() => rows.value.length - ids.value.length - pending.value);
const issue = computed(() => {
  if (!media?.composeVideo) return "当前宿主不支持合成，请更新 Toonflow 后重试";
  if (rows.value.length > media.maxComposeClips) return `单次合成最多支持 ${media.maxComposeClips} 个镜头`;
  const blocked = rows.value.filter(row => row.reason).length;
  if (blocked) return `请先处理 ${blocked} 个镜头的生成设置`;
  const missing = [reverseCount.value && !props.project.textModel && "反推模型", ids.value.length && !props.project.videoModel && "视频模型"];
  return missing.some(Boolean) ? "请先选择" + missing.filter(Boolean).join("和") : "";
});
const actionLabel = computed(() => {
  if (ids.value.length) return `生成 ${ids.value.length} 个镜头并合成`;
  if (pending.value) return `查询 ${pending.value} 个任务并合成`;
  return `合成 ${rows.value.length} 个镜头`;
});

function toggle(id: string, checked: boolean) {
  const row = optional.value.find(item => item.shot.id === id);
  if (!row) return;
  row.shot.regenerate = checked;
  emit("change");
}

function toggleAll(checked: boolean) {
  for (const { shot } of optional.value) shot.regenerate = checked;
  emit("change");
}
</script>

<style scoped lang="scss">
.production {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  font-variant-numeric: tabular-nums;
  color: var(--el-text-color-primary);
  background: var(--el-bg-color);
  > * { padding-inline: clamp(12px, 3cqi, 32px); }
  p { margin: 0; font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }
  .warning { color: color-mix(in srgb, var(--el-color-warning) 50%, var(--el-text-color-primary)); }
  header {
    padding-block: 12px;
    border-bottom: 1px solid var(--el-border-color-lighter);
    .summary {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 4px 12px;
      font-size: 13px;
      color: var(--el-text-color-regular);
      h2 { margin: 0; font-size: 16px; font-weight: 600; color: var(--el-text-color-primary); }
      .el-checkbox { margin-inline-start: auto; height: 26px; }
    }
    .warning { margin-top: 6px; }
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
    ol {
      margin: 0;
      padding: 0;
      list-style: none;
      li {
        display: grid;
        grid-template-columns: 76px minmax(0, 1fr) auto;
        align-items: center;
        gap: 4px 12px;
        padding-block: 10px;
        border-bottom: 1px solid var(--el-border-color-lighter);
        .mediaView { width: 100%; height: 44px; :deep(img) { object-fit: cover; } }
        .info {
          line-height: 1.55;
          overflow-wrap: anywhere;
          .title {
            display: flex;
            align-items: baseline;
            gap: 0 8px;
            flex-wrap: wrap;
            color: var(--el-color-primary);
            font-size: 12px;
            strong { font-size: 14px; font-weight: 500; color: var(--el-text-color-primary); }
          }
          small { font-size: 13px; color: var(--el-text-color-secondary); }
        }
        .operation {
          display: flex;
          align-items: center;
          gap: 12px;
          font-size: 13px;
          color: var(--el-text-color-regular);
          .el-checkbox { margin: 0; }
          .el-button { padding-inline: 8px; }
        }
        .problem { grid-column: 2 / -1; color: var(--el-color-danger); }
        @container (max-width: 450px) {
          grid-template-columns: 56px minmax(0, 1fr) auto;
          gap: 4px 8px;
          padding-block: 6px;
          .mediaView { height: 42px; }
          .operation { flex-direction: column; gap: 0; }
          .problem { grid-column: 1 / -1; }
        }
      }
    }
    .limits { color: var(--el-text-color-secondary); padding-block: 12px; }
  }
  footer {
    padding-block: 12px max(12px, env(safe-area-inset-bottom));
    border-top: 1px solid var(--el-border-color-lighter);
    color: var(--el-text-color-regular);
    p { margin-bottom: 6px; }
    .actions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      span { flex: 1 1 208px; font-size: 13px; line-height: 1.5; }
      [role="alert"] { color: var(--el-color-danger); }
      > div { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-inline-start: auto; }
      .el-button { margin: 0; }
    }
  }
  @container (max-width: 450px) {
    header { padding-block: 8px; }
    footer { padding-block: 8px max(8px, env(safe-area-inset-bottom)); }
    header .summary { gap: 2px 8px; .el-checkbox { margin-inline-start: 0; } }
  }
}
</style>
