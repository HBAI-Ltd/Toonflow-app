<template>
  <div class="workbenchPanel">
    <header class="wbHeader">
      <div>
        <h2 class="wbTitle">工作台</h2>
        <p class="wbSubtitle">{{ projectName || "未选择项目" }} · 业务记录与创作路线图</p>
      </div>
      <el-button size="small" :icon="Refresh" :loading="loading" @click="reload">刷新</el-button>
    </header>

    <div class="wbStats">
      <div class="statCard">
        <span class="statValue">{{ moduleCount }}</span>
        <span class="statLabel">有数据的模块</span>
      </div>
      <div class="statCard">
        <span class="statValue">{{ todoRows.length }}</span>
        <span class="statLabel">待办事项</span>
      </div>
      <div class="statCard">
        <span class="statValue">{{ doneCount }}</span>
        <span class="statLabel">已完成记录</span>
      </div>
      <div class="statCard">
        <span class="statValue">{{ pipelineDone }}/7</span>
        <span class="statLabel">成片流水线</span>
      </div>
    </div>

    <section class="wbSection">
      <div class="sectionHeader">
        <h3>创作路线图</h3>
        <span class="sectionHint">按阶段点亮，点击直达对应面板</span>
      </div>
      <div class="roadmap">
        <button
          v-for="stage in roadmap"
          :key="stage.key"
          type="button"
          class="roadmapNode"
          :class="{ lit: stage.lit }"
          @click="goPanel(stage.panel)">
          <span class="roadmapDot">{{ stage.lit ? "✓" : stage.index }}</span>
          <span class="roadmapText">
            <strong>{{ stage.label }}</strong>
            <small>{{ stage.hint }}</small>
          </span>
        </button>
      </div>
    </section>

    <section class="wbSection">
      <div class="sectionHeader">
        <h3>待办收件箱</h3>
        <div class="headerTools">
          <el-input v-model="keyword" size="small" placeholder="搜索标题或模块" clearable :prefix-icon="Search" class="searchInput" />
          <el-checkbox v-model="selectAll" size="small" @change="toggleSelectAll">全选</el-checkbox>
          <el-button size="small" :disabled="!selectedIds.length" @click="batchComplete">批量完成</el-button>
        </div>
      </div>
      <el-table :data="filteredTodoRows" size="small" border class="todoTable" empty-text="暂无待办，去各业务模块登记后会出现在这里">
        <el-table-column width="44">
          <template #default="{ row }">
            <el-checkbox :model-value="selectedIds.includes(row.key)" @change="toggleSelect(row.key)" />
          </template>
        </el-table-column>
        <el-table-column prop="moduleLabel" label="来源" width="120" />
        <el-table-column prop="title" label="标题" min-width="200" show-overflow-tooltip />
        <el-table-column prop="status" label="状态" width="100">
          <template #default="{ row }"><el-tag size="small" type="warning">{{ row.status }}</el-tag></template>
        </el-table-column>
        <el-table-column label="更新时间" width="160">
          <template #default="{ row }">{{ formatTime(row.updatedAt) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="200">
          <template #default="{ row }">
            <el-button size="small" text type="primary" @click="completeRow(row as FlatTodo)">完成</el-button>
            <el-button size="small" text @click="snoozeRow(row as FlatTodo)">顺延1天</el-button>
            <el-button size="small" text type="danger" @click="ignoreRow(row as FlatTodo)">忽略</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <section v-if="keyword.trim()" class="wbSection">
      <div class="sectionHeader">
        <h3>全库搜索结果</h3>
        <span class="sectionHint">{{ searchResults.length }} 条匹配</span>
      </div>
      <el-table :data="searchResults" size="small" border empty-text="没有匹配的业务记录">
        <el-table-column prop="moduleLabel" label="模块" width="120" />
        <el-table-column prop="title" label="标题" min-width="220" show-overflow-tooltip />
        <el-table-column prop="status" label="状态" width="100" />
        <el-table-column label="更新时间" width="160">
          <template #default="{ row }">{{ formatTime(row.updatedAt) }}</template>
        </el-table-column>
      </el-table>
    </section>

    <section class="wbSection">
      <div class="sectionHeader">
        <h3>业务模块概览</h3>
        <span class="sectionHint">共 {{ allModuleKeys.length }} 个模块，空模块显示 0</span>
      </div>
      <div class="moduleGrid">
        <button v-for="module in moduleSummaries" :key="module.key" type="button" class="moduleCard" @click="goModule(module.key)">
          <span class="moduleName">{{ module.label }}</span>
          <span class="moduleCount" :class="{ empty: !module.count }">{{ module.count }}</span>
        </button>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import { formatTime } from "@toonflow/contracts";
import { IconRefresh as Refresh, IconSearch as Search } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { usePipelineStore } from "@/stores/pipeline";
import {
  businessModules,
  readAllBusinessRecords,
  updateBusinessRecord,
  type BusinessModuleKey,
  type BusinessRecord,
} from "@/lib/businessRecords";
import type { WorkspacePanelKey } from "../../panelNavigation";

interface FlatTodo {
  key: string;
  module: BusinessModuleKey;
  moduleLabel: string;
  title: string;
  status: string;
  updatedAt: number;
}

const workspace = useWorkspaceStore();
const pipeline = usePipelineStore();
const switchPanel = inject<(panel: string, tab?: string) => Promise<boolean>>("switchWorkspacePanel");
const openWorkspaceAssistant = inject<() => void>("openWorkspaceAssistant");

const loading = ref(false);
const records = ref<Partial<Record<BusinessModuleKey, BusinessRecord[]>>>({});
const keyword = ref("");
const selectedIds = ref<string[]>([]);
const selectAll = ref(false);

const allModuleKeys = Object.keys(businessModules) as BusinessModuleKey[];
const projectName = computed(() => workspace.project?.name ?? "");
const todoStatuses = ["todo", "new", "pending", "monitoring", "tracking"];

const moduleSummaries = computed(() => allModuleKeys.map(key => ({ key, label: businessModules[key], count: records.value[key]?.length ?? 0 })));
const moduleCount = computed(() => moduleSummaries.value.filter(item => item.count > 0).length);
const doneCount = computed(() => allModuleKeys.reduce((sum, key) => sum + (records.value[key] ?? []).filter(record => !todoStatuses.includes(record.status)).length, 0));

const todoRows = computed<FlatTodo[]>(() => {
  const rows: FlatTodo[] = [];
  for (const key of allModuleKeys) {
    for (const record of records.value[key] ?? []) {
      if (!todoStatuses.includes(record.status)) continue;
      rows.push({ key: `${key}:${record.id}`, module: key, moduleLabel: businessModules[key], title: record.title, status: record.status, updatedAt: record.updatedAt });
    }
  }
  return rows.sort((a, b) => b.updatedAt - a.updatedAt);
});

const filteredTodoRows = computed(() => {
  const value = keyword.value.trim().toLowerCase();
  if (!value) return todoRows.value;
  return todoRows.value.filter(row => row.title.toLowerCase().includes(value) || row.moduleLabel.includes(value));
});

const searchResults = computed<FlatTodo[]>(() => {
  const value = keyword.value.trim().toLowerCase();
  if (!value) return [];
  const rows: FlatTodo[] = [];
  for (const key of allModuleKeys) {
    for (const record of records.value[key] ?? []) {
      const matched = record.title.toLowerCase().includes(value)
        || businessModules[key].includes(value)
        || JSON.stringify(record.fields).toLowerCase().includes(value);
      if (!matched) continue;
      rows.push({ key: `${key}:${record.id}`, module: key, moduleLabel: businessModules[key], title: record.title, status: record.status, updatedAt: record.updatedAt });
    }
  }
  return rows.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 50);
});

const pipelineDone = computed(() => Object.values(pipeline.steps).filter(step => step.status === "done").length);

const roadmap = computed(() => {
  const stages = [
    { key: "idea", label: "创意立项", hint: "story / concept", panel: "pipeline", modules: ["oneClick"] as BusinessModuleKey[], pipelineKeys: ["concept"] },
    { key: "oneclick", label: "成片方案", hint: "7 步流水线", panel: "pipeline", modules: ["oneClick"] as BusinessModuleKey[], pipelineKeys: ["script", "packaging", "distribution"] },
    { key: "storyboard", label: "分镜脚本", hint: "镜头表与情绪曲线", panel: "storyboard", modules: ["storyboard"] as BusinessModuleKey[], pipelineKeys: ["storyboard"] },
    { key: "assets", label: "角色美术", hint: "角色与资产", panel: "assetLibrary", modules: ["character", "assetLibrary"] as BusinessModuleKey[], pipelineKeys: ["art"] },
    { key: "audio", label: "音频合成", hint: "音色与混音", panel: "pipeline", modules: ["audio"] as BusinessModuleKey[], pipelineKeys: ["audio"] },
    { key: "review", label: "审查合规", hint: "体检与审查", panel: "complianceHub", modules: ["review", "compliance"] as BusinessModuleKey[], pipelineKeys: [] },
    { key: "release", label: "封装发布", hint: "标识与备案", panel: "pipeline", modules: ["release"] as BusinessModuleKey[], pipelineKeys: [] },
    { key: "traffic", label: "运营增长", hint: "投流与观众", panel: "growthHub", modules: ["traffic", "audience"] as BusinessModuleKey[], pipelineKeys: [] },
  ];
  return stages.map((stage, index) => {
    const lit = stage.modules.some(module => (records.value[module]?.length ?? 0) > 0)
      || stage.pipelineKeys.some(key => pipeline.steps[key as keyof typeof pipeline.steps]?.status === "done");
    return { ...stage, index: index + 1, lit };
  });
});


async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  loading.value = true;
  try {
    records.value = await readAllBusinessRecords(directory);
    await pipeline.loadFromWorkspace();
    selectedIds.value = selectedIds.value.filter(key => todoRows.value.some(row => row.key === key));
  } catch (error) {
    ElMessage.error(`工作台数据加载失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    loading.value = false;
  }
}

function toggleSelect(key: string) {
  selectedIds.value = selectedIds.value.includes(key) ? selectedIds.value.filter(item => item !== key) : [...selectedIds.value, key];
}

function toggleSelectAll(value: string | number | boolean) {
  selectedIds.value = value ? filteredTodoRows.value.map(row => row.key) : [];
}

async function patchRow(row: FlatTodo, patch: { status: string; fields?: Record<string, unknown> }) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  const id = row.key.slice(row.key.indexOf(":") + 1);
  await updateBusinessRecord(directory, row.module, id, patch);
  await reload();
}

async function completeRow(row: FlatTodo) {
  await patchRow(row, { status: "done" });
}

async function snoozeRow(row: FlatTodo) {
  const current = records.value[row.module]?.find(record => record.id === row.key.slice(row.key.indexOf(":") + 1));
  const dueAt = Number(current?.fields.dueAt ?? Date.now());
  await patchRow(row, { status: row.status, fields: { ...(current?.fields ?? {}), dueAt: dueAt + 86_400_000 } });
  ElMessage.success("已顺延 1 天");
}

async function ignoreRow(row: FlatTodo) {
  await patchRow(row, { status: "ignored" });
}

async function batchComplete() {
  for (const key of [...selectedIds.value]) {
    const row = todoRows.value.find(item => item.key === key);
    if (row) await completeRow(row);
  }
  selectedIds.value = [];
  selectAll.value = false;
}

async function goPanel(panel: string, tab?: string) {
  if (!switchPanel) return;
  await switchPanel(panel, tab);
}

type ModuleTarget =
  | { kind: "panel"; panel: WorkspacePanelKey; tab?: string }
  | { kind: "action"; action: "openAssistant" }
  | { kind: "none" };

// ACT: Record 全量约束 49 个模块键；Tab 与 Hub 内 el-tab-pane name 保持一致。
const moduleTargets: Record<BusinessModuleKey, ModuleTarget> = {
  workbench: { kind: "panel", panel: "workbench" },
  inspect: { kind: "panel", panel: "inspect" },
  guide: { kind: "panel", panel: "guide" },
  oneClick: { kind: "panel", panel: "pipeline" },
  novel: { kind: "panel", panel: "novel" },
  prompt: { kind: "panel", panel: "prompt" },
  knowledge: { kind: "panel", panel: "ecoHub", tab: "knowledge" },
  agentCommand: { kind: "action", action: "openAssistant" },
  insight: { kind: "panel", panel: "businessHub", tab: "insight" },
  storyboard: { kind: "panel", panel: "storyboard" },
  storyboardScript: { kind: "panel", panel: "storyboardScript" },
  worldState: { kind: "panel", panel: "worldState" },
  character: { kind: "panel", panel: "roleCenter" },
  assetLibrary: { kind: "panel", panel: "assetLibrary" },
  canvas: { kind: "panel", panel: "canvas" },
  director: { kind: "panel", panel: "complianceHub", tab: "review" },
  audio: { kind: "panel", panel: "pipeline" },
  editing: { kind: "panel", panel: "complianceHub", tab: "review" },
  aesthetic: { kind: "panel", panel: "complianceHub", tab: "review" },
  review: { kind: "panel", panel: "complianceHub", tab: "review" },
  compliance: { kind: "panel", panel: "complianceHub", tab: "compliance" },
  notary: { kind: "panel", panel: "complianceHub", tab: "notary" },
  benchmark: { kind: "panel", panel: "complianceHub", tab: "benchmark" },
  policy: { kind: "panel", panel: "complianceHub", tab: "policy" },
  traffic: { kind: "panel", panel: "growthHub", tab: "traffic" },
  consumption: { kind: "panel", panel: "growthHub", tab: "consumption" },
  audience: { kind: "panel", panel: "growthHub", tab: "audience" },
  fans: { kind: "panel", panel: "growthHub", tab: "fans" },
  crisis: { kind: "panel", panel: "growthHub", tab: "crisis" },
  rival: { kind: "panel", panel: "growthHub", tab: "rival" },
  accountMatrix: { kind: "panel", panel: "growthHub", tab: "accountMatrix" },
  idea: { kind: "panel", panel: "growthHub", tab: "idea" },
  schedule: { kind: "panel", panel: "growthHub", tab: "schedule" },
  genreOps: { kind: "panel", panel: "growthHub", tab: "genreOps" },
  production: { kind: "panel", panel: "businessHub", tab: "production" },
  biz: { kind: "panel", panel: "businessHub", tab: "biz" },
  mode: { kind: "panel", panel: "businessHub", tab: "mode" },
  ledger: { kind: "panel", panel: "businessHub", tab: "ledger" },
  merch: { kind: "panel", panel: "businessHub", tab: "merch" },
  series: { kind: "panel", panel: "businessHub", tab: "series" },
  pilot: { kind: "panel", panel: "businessHub", tab: "pilot" },
  platform: { kind: "panel", panel: "businessHub", tab: "platform" },
  release: { kind: "panel", panel: "businessHub", tab: "release" },
  overseas: { kind: "panel", panel: "ecoHub", tab: "overseas" },
  characterOps: { kind: "panel", panel: "ecoHub", tab: "characterOps" },
  evolve: { kind: "panel", panel: "ecoHub", tab: "evolve" },
  harness: { kind: "panel", panel: "ecoHub", tab: "harnessOps" },
  governance: { kind: "panel", panel: "ecoHub", tab: "governance" },
  match: { kind: "panel", panel: "ecoHub", tab: "match" },
  academy: { kind: "panel", panel: "ecoHub", tab: "academy" },
  digitalHuman: { kind: "panel", panel: "ecoHub", tab: "digitalHuman" },
};

function goModule(module: BusinessModuleKey) {
  const target = moduleTargets[module];
  switch (target.kind) {
    case "panel":
      if (switchPanel) void switchPanel(target.panel, target.tab);
      return;
    case "action":
      if (target.action === "openAssistant" && openWorkspaceAssistant) {
        openWorkspaceAssistant();
        ElMessage.info("Agent 助手已在右侧打开");
        return;
      }
      ElMessage.info(`${businessModules[module]} 模块尚未接入面板，当前仅展示记录数量`);
      return;
    default:
      ElMessage.info(`${businessModules[module]} 模块尚未接入面板，当前仅展示记录数量`);
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.workbenchPanel {
  height: 100%;
  overflow: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.wbHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;

  .wbTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .wbSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.wbStats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 10px;

  .statCard {
    padding: 12px 14px;
    border-radius: 10px;
    background: var(--el-fill-color-light);
    display: flex;
    flex-direction: column;
    gap: 4px;

    .statValue { font-size: 22px; font-weight: 700; color: var(--el-color-primary); }
    .statLabel { font-size: 12px; color: var(--el-text-color-secondary); }
  }
}

.wbSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;
  background: var(--el-bg-color);

  .sectionHeader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 10px;
    flex-wrap: wrap;

    h3 { margin: 0; font-size: 14px; }
    .sectionHint { font-size: 12px; color: var(--el-text-color-secondary); }
    .headerTools { display: flex; align-items: center; gap: 8px; }
    .searchInput { width: 180px; }
  }
}

.roadmap {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 8px;

  .roadmapNode {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid var(--el-border-color-light);
    background: transparent;
    cursor: pointer;
    text-align: left;
    color: var(--el-text-color-regular);

    &:hover { border-color: var(--el-color-primary); }
    &.lit { background: var(--el-color-primary-light-9); border-color: var(--el-color-primary-light-5); }
    &.lit .roadmapDot { background: var(--el-color-primary); color: #fff; }

    .roadmapDot {
      width: 22px; height: 22px;
      flex-shrink: 0;
      border-radius: 50%;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 12px;
      background: var(--el-fill-color);
      color: var(--el-text-color-secondary);
    }

    .roadmapText {
      display: flex;
      flex-direction: column;
      gap: 2px;
      strong { font-size: 13px; }
      small { font-size: 11px; color: var(--el-text-color-secondary); }
    }
  }
}

.todoTable { width: 100%; }

.moduleGrid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 8px;

  .moduleCard {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid var(--el-border-color-lighter);
    background: transparent;
    cursor: default;

    .moduleName { font-size: 12px; color: var(--el-text-color-regular); }
    .moduleCount { font-size: 14px; font-weight: 600; color: var(--el-color-primary); }
    .moduleCount.empty { color: var(--el-text-color-placeholder); }
  }
}
</style>
