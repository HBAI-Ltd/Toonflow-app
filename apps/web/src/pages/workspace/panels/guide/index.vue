<template>
  <div class="guidePanel">
    <header class="gdHeader">
      <div>
        <h2 class="gdTitle">使用向导</h2>
        <p class="gdSubtitle">8 步走完一条漫剧生产闭环，完成状态按项目真实产物自动同步，手动勾选作为补充</p>
      </div>
      <el-button size="small" text :icon="RefreshLeft" @click="reset">重新引导</el-button>
    </header>

    <div class="gdProgress">
      <el-progress :percentage="percentage" :stroke-width="10" :status="percentage === 100 ? 'success' : undefined" />
      <span class="gdProgressText">已完成 {{ doneCount }}/{{ steps.length }}</span>
    </div>

    <div class="gdList">
      <div v-for="(step, index) in steps" :key="step.key" class="gdItem" :class="{ done: doneSteps[index] }">
        <el-checkbox :model-value="doneSteps[index]" :disabled="autoDone[index]" @change="toggle(index)" />
        <div class="gdBody">
          <div class="gdItemHeader">
            <strong>{{ index + 1 }}. {{ step.title }}</strong>
            <span class="gdItemActions">
              <el-tag v-if="autoDone[index]" size="small" type="success" effect="plain">已自动完成</el-tag>
              <el-button size="small" text type="primary" @click="goPanel(step.panel)">去完成</el-button>
            </span>
          </div>
          <p class="gdDesc">{{ step.description }}</p>
        </div>
      </div>
    </div>

    <section class="gdMap">
      <h3>完成后的功能地图</h3>
      <div class="mapGrid">
        <div v-for="item in featureMap" :key="item.label" class="mapItem">
          <span class="mapLabel">{{ item.label }}</span>
          <span class="mapDesc">{{ item.description }}</span>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, onMounted, ref, watch } from "vue";
import { IconRefresh as RefreshLeft } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { useWorldStateStore } from "@/stores/worldState";
import { usePipelineStore } from "@/stores/pipeline";
import { readAllBusinessRecords, type BusinessModuleKey, type BusinessRecord } from "@/lib/businessRecords";

const storageKey = "md_guide_done_v1";
const switchPanel = inject<(panel: string) => Promise<boolean>>("switchWorkspacePanel");
const workspace = useWorkspaceStore();
const worldState = useWorldStateStore();
const pipeline = usePipelineStore();

const steps = [
  { key: "project", title: "创建或打开项目", description: "在项目列表选择工作目录，所有产物都会保存在该目录内。", panel: "canvas" },
  { key: "world", title: "完善世界状态", description: "填写故事圣经、场景、角色与伏笔，作为后续生成的事实底座。", panel: "worldState" },
  { key: "pipeline", title: "跑通成片流水线", description: "按创意立项、剧本大纲、分镜、美术、音频、包装、发行顺序执行。", panel: "pipeline" },
  { key: "storyboard", title: "生成分镜脚本", description: "用 8 列分镜表与情绪曲线检查镜头节奏，再导出 Markdown 脚本。", panel: "storyboard" },
  { key: "assets", title: "管理角色与资产", description: "在角色中心与资产库登记角色、场景和素材，供画布与生成节点复用。", panel: "assetLibrary" },
  { key: "inspect", title: "体检与审查", description: "扫描业务记录，查看红黄绿状态，再按缺口补齐数据。", panel: "inspect" },
  { key: "workbench", title: "工作台跟进待办", description: "在工作台集中处理各模块收件箱，完成、顺延或忽略待办。", panel: "workbench" },
  { key: "release", title: "封装发布与运营", description: "在流水线完成发行段，并在工作台登记发布与运营记录。", panel: "pipeline" },
];

const featureMap = [
  { label: "工作台", description: "待办、路线图、模块概览与全局搜索" },
  { label: "多维体检", description: "业务记录扫描、健康分与 AI 体检报告" },
  { label: "成片流水线", description: "7 步生成、一键分发与项目档案" },
  { label: "分镜生成", description: "8 列分镜表、情绪曲线与脚本导出" },
  { label: "小说改剧", description: "长篇正文改编为分集大纲与逐集剧本" },
  { label: "提示词工坊", description: "分类模板、AI 优化与历史沉淀" },
];

const manualSteps = ref<number[]>(readDone());
const records = ref<Partial<Record<BusinessModuleKey, BusinessRecord[]>>>({});

function readDone(): number[] {
  try {
    const raw = localStorage.getItem(storageKey);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((value): value is number => Number.isInteger(value)) : [];
  } catch {
    return [];
  }
}

function persist() {
  localStorage.setItem(storageKey, JSON.stringify(manualSteps.value));
}

/** 只读取与向导步骤相关的模块，避免每次进入向导全量扫描业务记录。 */
const guideModules: BusinessModuleKey[] = ["inspect", "workbench", "storyboard", "character", "assetLibrary", "release"];

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) {
    records.value = {};
    return;
  }
  try {
    records.value = await readAllBusinessRecords(directory, guideModules);
  } catch {
    records.value = {};
  }
}

onMounted(() => {
  void pipeline.loadFromWorkspace().catch(() => {});
  void reload();
});

watch(() => workspace.project?.directory, () => {
  void pipeline.loadFromWorkspace().catch(() => {});
  void reload();
});

/** 由项目真实产物推导的完成态：项目目录、世界状态、流水线步骤与业务记录。 */
const autoDone = computed<boolean[]>(() => {
  const state = worldState.state;
  const steps = pipeline.steps;
  const hasRecords = (...keys: BusinessModuleKey[]) => keys.some(key => (records.value[key]?.length ?? 0) > 0);
  const allPipelineDone = Object.values(steps).every(step => step.status === "done");
  return [
    !!workspace.project?.directory,
    !!state && (state.narrative.storyBible.worldRules.length > 0 || Object.keys(state.space.characters).length > 0),
    allPipelineDone,
    steps.storyboard.status === "done" || hasRecords("storyboard"),
    steps.art.status === "done" || hasRecords("character", "assetLibrary"),
    hasRecords("inspect"),
    hasRecords("workbench"),
    steps.distribution.status === "done" || hasRecords("release"),
  ];
});

const doneSteps = computed(() => autoDone.value.map((auto, index) => auto || manualSteps.value.includes(index)));
const doneCount = computed(() => doneSteps.value.filter(Boolean).length);
const percentage = computed(() => Math.round((doneCount.value / steps.length) * 100));

function toggle(index: number) {
  const value = typeof index === "number" ? index : Number(index);
  manualSteps.value = manualSteps.value.includes(value) ? manualSteps.value.filter(item => item !== value) : [...manualSteps.value, value];
  persist();
}

function reset() {
  manualSteps.value = [];
  persist();
}

function goPanel(panel: string) {
  if (switchPanel) void switchPanel(panel);
}
</script>

<style scoped lang="scss">
.guidePanel {
  height: 100%;
  overflow: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.gdHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .gdTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .gdSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.gdProgress {
  display: flex;
  align-items: center;
  gap: 12px;

  .el-progress { flex: 1; }
  .gdProgressText { font-size: 12px; color: var(--el-text-color-secondary); white-space: nowrap; }
}

.gdList {
  display: flex;
  flex-direction: column;
  gap: 8px;

  .gdItem {
    display: flex;
    gap: 10px;
    padding: 10px 12px;
    border: 1px solid var(--el-border-color-light);
    border-radius: 10px;
    background: var(--el-bg-color);

    &.done { background: var(--el-color-success-light-9); border-color: var(--el-color-success-light-5); }

    .gdBody { flex: 1; }
    .gdItemHeader { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .gdItemActions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    .gdDesc { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
  }
}

.gdMap {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 10px; font-size: 14px; }

  .mapGrid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
    gap: 8px;

    .mapItem {
      padding: 8px 10px;
      border-radius: 8px;
      background: var(--el-fill-color-light);
      display: flex;
      flex-direction: column;
      gap: 2px;

      .mapLabel { font-size: 13px; font-weight: 600; }
      .mapDesc { font-size: 12px; color: var(--el-text-color-secondary); }
    }
  }
}
</style>
