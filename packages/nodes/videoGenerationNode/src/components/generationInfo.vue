<template>
  <el-dialog v-model="visible" title="视频详细信息" width="min(640px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose>
    <div class="generationInfo nodrag nopan nowheel" @pointerdown.stop @mousedown.stop @dblclick.stop @keydown.stop>
      <p v-if="loading || loadError" class="infoMessage" :role="loadError ? 'alert' : 'status'">{{ loadError || "正在读取生成信息…" }}</p>
      <template v-if="log">
        <div class="infoSummary">
          <div class="totalBlock">
            <span class="totalValue">{{ (total / unit.size).toFixed(1) }}</span>
            <span class="totalCaption">
              {{ unit.label }}
              <el-tag :type="stateTypes[log.state] ?? 'info'" size="small" disableTransitions>{{ stateLabels[log.state] ?? log.state }}</el-tag>
            </span>
          </div>
          <ul v-if="legend.length" class="stageLegend">
            <li v-for="item in legend" :key="item.stage" :class="item.stage">
              <i class="legendDot" />
              <span>{{ stageLabels[item.stage] ?? item.stage }}</span>
              <span class="legendTime">{{ formatDuration(item.duration) }}</span>
            </li>
          </ul>
        </div>
        <el-alert v-if="log.message" :title="log.message" type="error" :closable="false" showIcon />
        <div v-if="cells.length" class="stageChart" aria-hidden="true">
          <div class="stageTrack" @pointermove="pointAt" @pointerleave="hover = undefined">
            <span v-for="(cell, index) in cells" :key="index" :data-index="index" class="stageCell" :class="[cell.stage ?? 'gap', { active: hover?.index === index }]" :style="{ flexGrow: cell.duration }" />
            <template v-if="hover">
              <span class="cursorLine" :style="{ left: `${hover.x}px` }" />
              <span class="cursorTip" :style="{ left: `clamp(24px, ${hover.x}px, calc(100% - 24px))` }">{{ formatDuration(hover.time) }}</span>
            </template>
          </div>
          <div class="stageAxis">
            <span v-for="tick in ticks" :key="tick.label" :class="{ start: !tick.left, end: tick.left > 97 }" :style="{ left: `${tick.left}%` }">{{ tick.label }}</span>
          </div>
          <p class="axisCaption">耗时（{{ unit.label }}）</p>
        </div>
      </template>
      <section class="infoSection">
        <h3 v-if="log">文件信息</h3>
        <mediaFileInfo mediaType="video" :file="file" :src="src" :detached="detached" :playerVersion="playerVersion" :playerDuration="durationInfo?.value" :playerDurationPreview="durationInfo?.preview" :previewSourceVersion="previewVersion" />
      </section>
      <template v-if="log">
        <section class="infoSection">
          <h3>任务</h3>
          <dl class="infoGrid">
            <div><dt>模型</dt><dd>{{ log.modelId }}</dd></div>
            <div><dt>供应商</dt><dd>{{ log.providerId }}</dd></div>
            <div><dt>开始</dt><dd>{{ formatDate(log.startedAt) }}</dd></div>
            <div><dt>结束</dt><dd>{{ log.endedAt === undefined ? "进行中" : formatDate(log.endedAt) }}</dd></div>
            <div class="wide"><dt>Toonflow 任务</dt><dd class="code">{{ log.taskId }}</dd></div>
            <div v-if="log.providerTaskId" class="wide"><dt>供应商任务</dt><dd class="code">{{ log.providerTaskId }}</dd></div>
          </dl>
        </section>
        <section v-if="requests.length" class="infoSection">
          <button type="button" class="sectionToggle" :aria-expanded="requestsOpen" @click="requestsOpen = !requestsOpen">
            请求记录<span class="count">{{ requests.length }}</span>
            <icon-chevron-right :size="14" />
          </button>
          <ol v-if="requestsOpen" class="requestList">
            <li v-for="(item, index) in requests" :key="index">
              <div class="requestLine">
                <span class="requestMethod">{{ item.method }}</span>
                <span class="requestPath" :title="item.url">{{ getPath(item.url) }}</span>
                <span class="requestRepeat">{{ item.repeat ? `×${item.repeat}` : "" }}</span>
                <span class="requestStatus" :class="{ failed: item.status >= 400 }">{{ item.status }}</span>
                <span class="requestMs">{{ formatDuration(item.ms) }}</span>
              </div>
              <dl class="requestMeta">
                <div><dt>时间</dt><dd>{{ formatClock(item.at) }}{{ item.repeat ? ` – ${formatClock(item.lastAt ?? item.at)}` : "" }}</dd></div>
                <div v-for="(value, name) in item.ids" :key="name"><dt>{{ name }}</dt><dd class="code">{{ value }}</dd></div>
              </dl>
            </li>
          </ol>
        </section>
      </template>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";
import { ElAlert, ElDialog, ElTag } from "element-plus";
import { IconChevronRight } from "@tabler/icons-vue";
import { useNodeFiles } from "@toonflow/nodes-scaffold/runtime";
import type { NodeMediaValue } from "@toonflow/nodes-scaffold/values";
import mediaFileInfo from "@toonflow/node-shared/mediaFileInfo";
import { formatDuration, generationLogSchema, type GenerationLog, type GenerationLogEntry } from "../generationLog";

const props = defineProps<{ path: string; file: NodeMediaValue; src: string; detached?: boolean; playerVersion?: string | File; playerDuration?: number; playerDurationPreview?: boolean; previewSourceVersion?: string }>();
const visible = defineModel<boolean>({ required: true });
const files = useNodeFiles();
const durationInfo = computed<{ value: number; preview: boolean } | undefined>(previous => {
  if (props.playerDuration && props.playerDuration > 0) {
    const preview = !!props.playerDurationPreview;
    if (previous && !previous.preview && preview) return previous;
    return { value: props.playerDuration, preview };
  }
  return previous;
});
const previewVersion = computed<string>(previous => props.previewSourceVersion || previous || "");
const log = shallowRef<GenerationLog>();
const loading = ref(false);
const loadError = ref("");
const requestsOpen = ref(false);
const hover = shallowRef<{ index: number; x: number; time: number }>();
const stageLabels: Record<string, string> = { prepare: "准备素材", submit: "提交任务", generating: "生成", saving: "保存结果", resume: "恢复查询" };
const stateLabels: Record<string, string> = { running: "进行中", succeeded: "成功", failed: "失败", cancelled: "已取消", interrupted: "已中断" };
const stateTypes: Record<string, "primary" | "success" | "danger" | "info" | "warning"> = {
  running: "primary", succeeded: "success", failed: "danger", cancelled: "info", interrupted: "warning",
};
const units = [
  { below: 120_000, size: 1000, label: "秒" },
  { below: 7_200_000, size: 60_000, label: "分钟" },
  { below: Infinity, size: 3_600_000, label: "小时" },
];
const dateFormat = new Intl.DateTimeFormat(undefined, { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const clockFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

const end = computed(() => log.value?.endedAt === undefined ? Date.now() : log.value.endedAt);
const total = computed(() => log.value ? Math.max(0, end.value - log.value.startedAt) : 0);
const unit = computed(() => units.find(item => total.value < item.below) ?? units[units.length - 1]);
/** 轨道上的格子：任务建好到开始执行的等待画成空格，其余每段阶段一格；start 是相对任务开始的毫秒数。 */
const cells = computed(() => {
  const value = log.value;
  if (!value) return [];
  const stages = value.entries.filter(entry => entry.type === "stage").sort((left, right) => left.at - right.at);
  const list: { stage?: string; start: number; duration: number }[] = [];
  const lead = (stages[0]?.at ?? value.startedAt) - value.startedAt;
  if (lead > 0) list.push({ start: 0, duration: lead });
  stages.forEach((entry, index) => {
    list.push({ stage: entry.stage, start: entry.at - value.startedAt, duration: Math.max(0, (stages[index + 1]?.at ?? end.value) - entry.at) });
  });
  return list;
});
const legend = computed(() => {
  const durations = new Map<string, number>();
  for (const cell of cells.value) if (cell.stage) durations.set(cell.stage, (durations.get(cell.stage) ?? 0) + cell.duration);
  return [...durations].map(([stage, duration]) => ({ stage, duration }));
});
// ACT: 刻度按真实比例，阶段格有最小宽度和缝隙，极短阶段多时刻度与格子会差几像素；悬停读数按所在格子换算，不受影响。
const ticks = computed(() => {
  const span = total.value / unit.value.size;
  if (!(span > 0)) return [];
  const raw = span / 5;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(value => value * magnitude).find(value => value >= raw) ?? raw;
  return Array.from({ length: Math.floor(span / step + 1e-9) + 1 }, (_, index) => ({
    label: String(Number((index * step).toPrecision(6))),
    left: index * step / span * 100,
  }));
});
const requests = computed(() => log.value?.entries.filter((entry): entry is Extract<GenerationLogEntry, { type: "request" }> => entry.type === "request") ?? []);

watch(() => visible.value && props.path, async (path, _previous, onCleanup) => {
  let cancelled = false;
  onCleanup(() => { cancelled = true; });
  log.value = undefined;
  loadError.value = "";
  loading.value = !!path;
  requestsOpen.value = false;
  hover.value = undefined;
  if (!path) return;
  try {
    const value = await files.getWorkspaceFiles().readJson<unknown>(path);
    if (cancelled) return;
    const result = generationLogSchema.safeParse(value);
    if (result.success) log.value = result.data;
    else loadError.value = "生成记录异常";
  } catch (error) {
    if (cancelled) return;
    const response = (error as { response?: { status?: number; data?: { data?: { code?: string } } } })?.response;
    if (response?.status === 404 || response?.data?.data?.code === "ENOENT") return;
    loadError.value = error instanceof SyntaxError ? "生成记录异常" : "生成记录读取失败";
  } finally {
    if (!cancelled) loading.value = false;
  }
}, { immediate: true });

/** 悬停读数：按指针在所在格子里的位置换算成任务开始后的时间。 */
function pointAt(event: PointerEvent) {
  const cell = (event.target as HTMLElement).closest<HTMLElement>("[data-index]");
  if (!cell) return;
  const index = Number(cell.dataset.index);
  const item = cells.value[index];
  const rect = cell.getBoundingClientRect();
  const fraction = rect.width ? Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)) : 0;
  hover.value = { index, x: event.clientX - (event.currentTarget as HTMLElement).getBoundingClientRect().left, time: item.start + fraction * item.duration };
}

function formatDate(time: number) {
  return dateFormat.format(time);
}

function formatClock(time: number) {
  return clockFormat.format(time);
}

function getPath(url: string) {
  try { return new URL(url).pathname; }
  catch { return url || "—"; }
}
</script>

<style scoped lang="scss">
.generationInfo {
  display: flex;
  flex-direction: column;
  gap: 16px;
  max-height: calc(100dvh - 112px);
  overflow-y: auto;
  overscroll-behavior: contain;
  color: var(--el-text-color-regular);
  font-size: 13px;
  line-height: 1.6;

  > * { flex-shrink: 0; }

  .prepare { --stageColor: #93c0b4; }
  .submit { --stageColor: #d9bd8f; }
  .generating { --stageColor: #9a90c6; }
  .saving { --stageColor: #88aed8; }
  .resume { --stageColor: #d49ea7; }

  .code {
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    font-size: 12px;
    user-select: text;
  }

  .infoMessage {
    margin: 24px 0;
    color: var(--el-text-color-secondary);
    text-align: center;
  }

  .infoSummary {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 12px 24px;

    .totalBlock {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .totalValue {
      color: var(--el-text-color-primary);
      font-size: 44px;
      font-weight: 300;
      line-height: 1;
      letter-spacing: -0.02em;
      font-variant-numeric: tabular-nums;
    }

    .totalCaption {
      display: flex;
      align-items: center;
      gap: 8px;
      color: var(--el-text-color-secondary);
    }
  }

  .stageLegend {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 4px 16px;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 12px;

    li {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .legendDot {
      width: 10px;
      height: 10px;
      border-radius: 3px;
      background: var(--stageColor, var(--el-text-color-placeholder));
    }

    .legendTime {
      color: var(--el-text-color-secondary);
      font-variant-numeric: tabular-nums;
    }
  }

  .stageChart {
    margin-top: 4px;

    .stageTrack {
      position: relative;
      display: flex;
      gap: 2px;
      height: 28px;
      cursor: crosshair;
    }

    .stageCell {
      flex: 0 0 0;
      min-width: 6px;
      border-radius: 4px;
      background: var(--stageColor, var(--el-text-color-placeholder));
      opacity: 0.8;
      transition: transform 0.15s, opacity 0.15s, box-shadow 0.15s;

      &.gap {
        min-width: 0;
        background: var(--el-fill-color);
      }

      &.active {
        position: relative;
        z-index: 1;
        opacity: 1;
        transform: scaleY(1.2);
        box-shadow: 0 0 0 1.5px var(--el-bg-color), 0 4px 14px rgb(0 0 0 / 30%);
      }
    }

    .cursorLine {
      position: absolute;
      top: -6px;
      bottom: -6px;
      z-index: 2;
      width: 2px;
      margin-left: -1px;
      border-radius: 1px;
      background: var(--el-text-color-primary);
      pointer-events: none;
    }

    .cursorTip {
      position: absolute;
      bottom: calc(100% + 10px);
      z-index: 2;
      padding: 1px 8px;
      border-radius: 6px;
      background: var(--el-text-color-primary);
      color: var(--el-bg-color);
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
      transform: translateX(-50%);
      pointer-events: none;
    }

    .stageAxis {
      position: relative;
      height: 26px;
      margin-top: 14px;
      border-top: 1px solid var(--el-border-color-lighter);
      color: var(--el-text-color-secondary);
      font-size: 12px;
      font-variant-numeric: tabular-nums;

      span {
        position: absolute;
        top: 6px;
        transform: translateX(-50%);

        &.start { transform: none; }
        &.end { transform: translateX(-100%); }
      }
    }

    .axisCaption {
      margin: 0;
      color: var(--el-text-color-placeholder);
      font-size: 12px;
      text-align: right;
    }
  }

  .infoSection {
    h3 {
      margin: 0 0 8px;
      color: var(--el-text-color-primary);
      font-size: 13px;
      font-weight: 600;
    }
  }

  .infoGrid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px 20px;
    margin: 0;
    padding: 14px 16px;
    border-radius: 8px;
    background: var(--el-fill-color-light);

    div { min-width: 0; }
    .wide { grid-column: 1 / -1; }

    dt {
      color: var(--el-text-color-secondary);
      font-size: 12px;
    }

    dd {
      margin: 0;
      color: var(--el-text-color-primary);
      overflow-wrap: anywhere;
    }
  }

  .sectionToggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--el-text-color-primary);
    font: inherit;
    font-weight: 600;
    cursor: pointer;

    .count {
      color: var(--el-text-color-secondary);
      font-weight: 400;
    }

    svg {
      color: var(--el-text-color-secondary);
      transition: transform 0.15s;
    }

    &[aria-expanded="true"] svg { transform: rotate(90deg); }
    &:hover { color: var(--el-color-primary); }

    &:focus-visible {
      border-radius: 4px;
      outline: 2px solid var(--el-color-primary);
      outline-offset: 2px;
    }
  }

  .requestList {
    max-height: 300px;
    margin: 10px 0 0;
    padding: 0;
    overflow: auto;
    border-radius: 8px;
    background: var(--el-fill-color-light);
    list-style: none;
    font-size: 12px;

    li {
      padding: 10px 16px;

      & + li { border-top: 1px solid var(--el-border-color-lighter); }
    }
  }

  .requestLine {
    display: grid;
    grid-template-columns: 48px minmax(0, 1fr) 32px 32px 52px;
    align-items: center;
    gap: 10px;
    font-variant-numeric: tabular-nums;

    .requestMethod {
      justify-self: start;
      padding: 0 6px;
      border-radius: 4px;
      background: var(--el-fill-color-darker);
      color: var(--el-text-color-primary);
      font: 600 11px/18px ui-monospace, SFMono-Regular, Consolas, monospace;
    }

    .requestPath {
      overflow: hidden;
      color: var(--el-text-color-primary);
      font-size: 13px;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .requestRepeat,
    .requestStatus,
    .requestMs { text-align: right; }

    .requestRepeat,
    .requestMs { color: var(--el-text-color-secondary); }

    .requestStatus.failed { color: var(--el-color-danger); }
  }

  .requestMeta {
    display: grid;
    gap: 2px;
    margin: 6px 0 0;
    padding-left: 58px;

    div {
      display: grid;
      grid-template-columns: 88px minmax(0, 1fr);
      gap: 8px;
    }

    dt { color: var(--el-text-color-placeholder); }

    dd {
      margin: 0;
      color: var(--el-text-color-secondary);
      overflow-wrap: anywhere;
    }
  }
}
</style>
