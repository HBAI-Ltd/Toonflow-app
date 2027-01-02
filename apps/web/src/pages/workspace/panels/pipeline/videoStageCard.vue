<template>
  <div class="videoStageCard">
    <div class="vscHeader">
      <h4>{{ translate("视频制作") }}</h4>
      <span class="vscMeta">{{ translate("镜头") }} {{ shotEntries.length }} · {{ translate("已生成") }} {{ generatedCount }}</span>
    </div>

    <el-alert v-if="gate && gate.decision === 'block'" type="error" :closable="false" show-icon
      :title="translate('资产未齐，暂不能开始视频制作')">
      <ul class="vscMissing">
        <li v-for="(item, index) in gate.missingItems" :key="index">
          <strong>{{ item.label }}</strong>
          <span>{{ item.action }}</span>
          <el-button size="small" text @click="openEntry(item.entry)">{{ translate("去补齐") }}</el-button>
        </li>
      </ul>
    </el-alert>
    <p v-if="gate && gate.reasonCodes.length" class="vscReasons">
      {{ translate("阻断原因码") }}：{{ gate.reasonCodes.join("、") }}
    </p>

    <div v-if="continuityTotal > 0" class="vscChecks">
      <span>{{ translate("连贯性 / 剧集品质提示 {0} 条", { 0: continuityTotal }) }}</span>
      <el-button size="small" text @click="openStoryboardChecks">{{ translate("查看问题清单") }}</el-button>
    </div>

    <div class="vscActions">
      <el-button size="small" type="primary" :loading="evaluating" @click="startVideo">{{ translate("开始视频制作") }}</el-button>
      <el-button size="small" @click="readback">{{ translate("回读产物") }}</el-button>
      <el-switch v-model="pipeline.qualityGateBlockEnabled" size="small" :active-text="translate('红灯阻断')" />
      <span v-if="pipeline.blockingContinuityCount" class="vscGateHint">{{ translate("红灯 {0} 条", { 0: pipeline.blockingContinuityCount }) }}</span>
      <span v-if="lastCreated > 0">{{ translate("本次已创建 {0} 个镜头任务", { 0: lastCreated }) }}</span>
    </div>

    <el-table v-if="shotEntries.length" :data="shotEntries" size="small" border>
      <el-table-column prop="shotId" label="镜头" min-width="150" />
      <el-table-column prop="sceneId" label="场景" width="120" />
      <el-table-column label="时长" width="110">
        <template #default="{ row }">{{ secondsText(row) }}</template>
      </el-table-column>
      <el-table-column label="参考素材" width="100">
        <template #default="{ row }">{{ row.inputCount }}</template>
      </el-table-column>
      <el-table-column label="状态" width="100">
        <template #default="{ row }">{{ statusText(row.status) }}</template>
      </el-table-column>
    </el-table>
    <p v-else class="vscEmpty">{{ translate("尚未生成分镜时间线，无法创建镜头任务") }}（{{ translate("阻断原因码") }}：STORYBOARD_MISSING）</p>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { translate } from "@toonflow/i18n/vue";
import type { GateResult } from "@toonflow/world-state";
import { useWorldStateStore } from "@/stores/worldState";
import { useWorkspaceStore } from "@/stores/workspace";
import { usePipelineStore } from "@/stores/pipeline";
import { evaluateAssetGate } from "@/lib/assetGate";
import type { CanvasContext } from "@toonflow/tools-scaffold/runtime";
import { listNodeCandidates } from "@/lib/assetBackfill";

interface ShotEntry {
  shotId: string;
  sceneId: string;
  shotIndex: number;
  durationMs?: number;
  durationEstimated: boolean;
  status: string;
  inputCount: number;
}

const emit = defineEmits<{ viewChecks: [] }>();
const worldState = useWorldStateStore();
const workspace = useWorkspaceStore();
const pipeline = usePipelineStore();
const switchWorkspacePanel = inject<((panel: string, tab?: string) => Promise<boolean>) | undefined>("switchWorkspacePanel", undefined);
const openSettingsPanel = inject<((id: string) => void) | undefined>("openSettingsPanel", undefined);
const getCanvasContext = inject<() => CanvasContext | undefined>("canvas", () => undefined);
const evaluating = ref(false);
const gate = ref<GateResult | null>(null);
const lastCreated = ref(0);

const shotEntries = computed<ShotEntry[]>(() => worldState.timelineShotEntries.map(entry => ({
  shotId: entry.shotId,
  sceneId: entry.sceneId,
  shotIndex: entry.shotIndex,
  ...(entry.durationMs !== undefined ? { durationMs: entry.durationMs } : {}),
  durationEstimated: entry.estimated,
  status: worldState.state?.visual.shotVideos[entry.shotId]?.status ?? "idle",
  inputCount: worldState.state?.visual.shotVideos[entry.shotId]?.inputAssets.length ?? 0,
})));

const generatedCount = computed(() => shotEntries.value.filter(entry => entry.status === "generated").length);
const continuityTotal = computed(() => worldState.continuityIssues.length + worldState.episodeQualityIssues.length);

function openStoryboardChecks() {
  emit("viewChecks");
}

function secondsText(row: Record<string, unknown>) {
  const duration = typeof row.durationMs === "number" ? row.durationMs : undefined;
  if (duration === undefined) return translate("待回写");
  const estimated = row.durationEstimated === true;
  return `${Math.round(duration / 100) / 10}s${estimated ? translate("（估算）") : ""}`;
}

function statusText(status: string) {
  const labels: Record<string, string> = {
    idle: "未创建", pending: "待生成", generating: "生成中",
    generated: "已生成", failed: "失败", stale: "已过期",
  };
  return translate(labels[status] ?? status);
}

function openEntry(entry: GateResult["missingItems"][number]["entry"]) {
  if (entry === "settings") { openSettingsPanel?.("mediaModel"); return; }
  if (entry === "storyboard") { emit("viewChecks"); return; }
  const panel = entry === "assetLibrary" ? "assetLibrary" : entry === "canvas" ? "canvas" : "roleCenter";
  void switchWorkspacePanel?.(panel);
}

async function readback() {
  const canvasContext = getCanvasContext();
  if (!canvasContext?.readNodeCandidates) {
    ElMessage.warning(translate("画布未打开，无法回读节点产物"));
    return;
  }
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning(translate("请先选择工作目录")); return; }
  const candidates = await listNodeCandidates(canvasContext);
  // 回读等待期间切换项目时，旧画布的候选不得写入新项目。
  if (workspace.project?.directory !== directory) return;
  // ACT: 画布还没有任何产物时只提示，不把所有生成中镜头误判为失败。
  if (!candidates.length) {
    ElMessage.info(translate("画布暂无镜头节点产物，未更新视频状态"));
    return;
  }
  const matched = worldState.matchShotVideoCandidates(candidates);
  const result = worldState.applyShotVideoReadback(matched);
  const generating = shotEntries.value
    .filter(entry => worldState.state?.visual.shotVideos[entry.shotId]?.status === "generating")
    .filter(entry => !matched.some(item => item.shotId === entry.shotId))
    .map(entry => ({ shotId: entry.shotId, error: "NO_OUTPUT" }));
  const failed = worldState.applyShotVideoReadback(generating);
  try {
    await worldState.saveNow();
  } catch (error) {
    ElMessage.warning(translate("回读结果保存失败：{0}", { 0: error instanceof Error ? error.message : String(error) }));
    return;
  }
  ElMessage.success(translate("回读完成：生成 {0}，失败 {1}", { 0: result.generated, 1: result.failed + failed.failed }));
}

async function startVideo() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning(translate("请先选择工作目录")); return; }
  if (pipeline.qualityGateBlockEnabled && pipeline.blockingContinuityCount > 0) {
    ElMessage.warning(translate("质量门控已开启：存在 {0} 条红灯连贯性问题，请先修复或关闭门控", { 0: pipeline.blockingContinuityCount }));
    return;
  }
  evaluating.value = true;
  try {
    const result = await evaluateAssetGate({ directory, mode: "video" });
    if (workspace.project?.directory !== directory) return;
    gate.value = result;
    if (result.decision === "block") {
      ElMessage.warning(translate("资产未齐，未创建任何镜头任务"));
      return;
    }
    await ElMessageBox.confirm(
      translate("确认开始视频制作？确认后将按镜头创建任务，不会伪造产物。"),
      translate("视频制作"),
      { type: "warning" },
    );
    if (workspace.project?.directory !== directory) return;
    lastCreated.value = worldState.createShotVideoTasks(shotEntries.value);
    if (lastCreated.value === 0) ElMessage.info(translate("没有新增镜头任务（可能已存在）"));
    else ElMessage.success(translate("已创建 {0} 个镜头任务", { 0: lastCreated.value }));
    // 立即落盘，避免创建后马上导出时服务端读不到任务。
    try {
      await worldState.saveNow();
    } catch (error) {
      ElMessage.warning(translate("镜头任务保存失败：{0}", { 0: error instanceof Error ? error.message : String(error) }));
    }
  } catch (error) {
    if (error === "cancel" || error === "close") return;
    ElMessage.error(error instanceof Error ? error.message : translate("视频制作启动失败"));
  } finally {
    evaluating.value = false;
  }
}
</script>

<style scoped lang="scss">
.videoStageCard {
  display: flex;
  flex-direction: column;
  gap: 10px;

  .vscHeader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    h4 { margin: 0; font-size: 13px; }
    .vscMeta { font-size: 12px; color: var(--el-text-color-secondary); }
  }

  .vscMissing {
    margin: 6px 0 0;
    padding-left: 18px;
    font-size: 12px;
    line-height: 1.8;
  }

  .vscReasons { margin: 0; font-size: 12px; color: var(--el-color-danger); }
  .vscChecks { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--el-color-warning); }
  .vscActions { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--el-text-color-secondary); }
  .vscGateHint { color: var(--el-color-danger); }
  .vscEmpty { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); }
}
</style>