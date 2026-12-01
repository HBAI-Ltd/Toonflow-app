<template>
  <div class="pipelinePanel">
    <!-- 顶部标题 + 进度 -->
    <header class="pipelineHeader">
      <h2 class="pipelineTitle">{{ translate("成片流水线") }}</h2>
      <div class="headerActions">
        <el-tag v-if="detectedGenre" size="small" type="success" effect="plain">题材：{{ detectedGenre }}</el-tag>
        <el-button size="small" text :loading="genreBusy" @click="identifyGenre">识别题材</el-button>
        <el-switch v-model="quickMode" size="small" :active-text="translate('快速模式')" />
        <span class="pipelineProgress">{{ translate("已完成 {0}/{1}", { 0: doneCount, 1: steps.length }) }}</span>
        <el-button v-if="pipeline.anyGenerating" size="small" type="danger" plain @click="pipeline.stopGeneration()">
          {{ translate("停止生成") }}
        </el-button>
      </div>
    </header>

    <!-- 7 步进度条 -->
    <div class="pipelineStepper">
      <div
        v-for="(step, i) in steps"
        :key="step.key"
        class="stepNode"
        :class="{ done: step.done, active: currentStep === i }"
      >
        <div class="stepDot">
          <el-icon v-if="step.done" size="14"><Select /></el-icon>
          <span v-else>{{ i + 1 }}</span>
        </div>
        <span class="stepLabel">{{ step.label }}</span>
        <div v-if="i < steps.length - 1" class="stepLine" />
      </div>
    </div>

    <!-- M7: 操作密度建议，非阻塞呈现，不打断生成 -->
    <div v-if="pipeline.directModeSuggestion" class="densityTip" role="status" aria-live="polite">
      <span>本集修改较集中，建议开启快速模式一次跑完本集，减少重复操作。</span>
      <el-button size="small" text @click="pipeline.dismissDirectModeSuggestion()">知道了</el-button>
    </div>

    <!-- 可滚动的 7 卡片 -->
    <div class="pipelineCards">
      <!-- 空状态提示 -->
      <div v-if="emptyHint" class="emptyHint">{{ emptyHint }}</div>

      <section
        v-for="(step, i) in steps"
        :key="step.key"
        class="stepCard"
        :class="{ expanded: expandedStep === i, done: step.done }"
      >
        <button
          type="button"
          class="stepCardHeader"
          :aria-expanded="expandedStep === i"
          :aria-controls="`stepBody-${step.key}`"
          @click="toggleStep(i)"
        >
          <div class="stepTitle">
            <span class="stepNum">{{ i + 1 }}</span>
            <span class="stepName">{{ step.label }}</span>
            <span v-if="step.description" class="stepTag">{{ step.description }}</span>
          </div>
          <el-icon class="stepCaret" aria-hidden="true" :class="{ expanded: expandedStep === i }">
            <ArrowDown />
          </el-icon>
        </button>

        <div v-if="expandedStep === i" :id="`stepBody-${step.key}`" class="stepBody">
          <!-- 内容区：由 renderStep 函数根据 step.key 渲染 -->
          <template v-if="step.key === 'concept'">
            <div class="fieldList">
              <div v-for="field in conceptFields" :key="field.label" class="field">
                <h4 class="fieldLabel">{{ field.label }}<el-tag v-if="field.badge" size="small" :type="normalizeBadge(field.badge)">{{ field.badge }}</el-tag></h4>
                <p class="fieldText">{{ field.text }}</p>
              </div>
              <p v-if="!conceptFields.length" class="placeholderText">World State 尚无叙事层数据。</p>
            </div>
            <div class="batchBar">
              <el-button size="small" :loading="pipeline.batch.running" @click="startBatch">{{ translate("批量创意") }}</el-button>
              <span v-if="pipeline.batch.total" class="batchProgress">
                {{ translate("批量进度 {0}/{1}", { 0: pipeline.batch.done, 1: pipeline.batch.total }) }}
              </span>
              <el-button v-if="pipeline.batch.failed.length" size="small" text type="danger" @click="retryFailedBatch">
                {{ translate("重试失败项") }}
              </el-button>
            </div>
          </template>

          <template v-else-if="step.key === 'script'">
            <div class="scriptSections">
              <div v-for="sec in scriptSections" :key="sec.title" class="scriptSection">
                <h4 class="scriptTitle">{{ sec.title }}</h4>
                <p class="scriptText">{{ sec.text }}</p>
              </div>
              <p v-if="!scriptSections.length" class="placeholderText">World State 尚无伏笔数据。</p>
            </div>
          </template>

          <template v-else-if="step.key === 'storyboard'">
            <div class="consistencyPanel">
              <div class="consistencyHeader">
                <span>跨文件一致性：红灯 {{ consistencySummary.red }} · 黄灯 {{ consistencySummary.yellow }}</span>
                <el-button size="small" text @click="worldState.runConsistency()">刷新检查</el-button>
              </div>
              <p v-if="!worldState.issues.length" class="consistencyOk">未发现一致性问题。</p>
              <div
                v-for="issue in worldState.issues"
                :key="issue.code + issue.message"
                class="consistencyIssue"
                :class="issue.level"
              >{{ issue.message }}</div>
            </div>
            <div class="sbRows">
              <div v-for="row in storyboardRows" :key="row.shotId" class="sbItem">
                <div class="sbRow">
                  <div class="sbShot">{{ row.shot }}</div>
                  <div class="sbMeta">{{ row.meta }}</div>
                  <div class="sbDesc">{{ row.desc }}</div>
                  <el-button size="small" :loading="qualityBusy === row.shotId" @click="evaluateRow(row)">四维品控</el-button>
                  <el-button v-if="row.shotIndex > 1" size="small" :loading="inheritBusy === row.shotId" @click="inheritPose(row)">反打继承</el-button>
                </div>
                <div v-if="qualityReports[row.shotId]" class="qualityReport">
                  <div class="qualityHeader">
                    <el-tag size="small" :type="qualityTag(qualityReports[row.shotId]?.level)">
                      {{ qualityLevelText(qualityReports[row.shotId]?.level) }}
                    </el-tag>
                    <span v-if="qualityElapsed[row.shotId] !== undefined">评分耗时 {{ qualityElapsed[row.shotId] }}ms</span>
                    <el-button size="small" text :loading="qualityBusy === row.shotId" @click="overrideQuality(row)">人工覆盖</el-button>
                  </div>
                  <div class="qualityDimensions">
                    <div v-for="dimension in qualityDimensions(qualityReports[row.shotId])" :key="dimension.label" class="qualityDimension">
                      <div class="dimensionTitle">{{ dimension.label }} {{ dimension.score }} 分</div>
                      <p v-for="issue in dimension.issues" :key="issue" class="dimensionIssue">{{ issue }}</p>
                    </div>
                  </div>
                  <p v-if="qualityReports[row.shotId]?.coveredBy" class="qualityCovered">
                    {{ qualityReports[row.shotId]?.coveredBy?.by }} 已覆盖：{{ qualityReports[row.shotId]?.coveredBy?.reason }}（原评分保留）
                  </p>
                </div>
              </div>
              <p v-if="!storyboardRows.length" class="placeholderText">TrumanMap timeline 尚无镜头时间点。</p>
            </div>
            <div class="sbActions">
              <el-button size="small" :loading="previewBusy" @click="pushTimelineToPreview">推送时间轴到预演</el-button>
              <el-button size="small" :loading="previewBusy" @click="pullTimelineFromPreview">从预演同步镜头</el-button>
            </div>
          </template>

          <template v-else>
            <p class="placeholderText">{{ step.label }} — 从 World State 加载内容。AI 流水线构建中…</p>
          </template>

          <!-- 执行状态条 + 主按钮 -->
          <div class="stepExecutionBar" v-if="pipelineStepState(step.key).status !== 'idle' || !step.done">
            <!-- generating 状态 -->
            <div v-if="pipelineStepState(step.key).status === 'generating'" class="execStatus generating" role="status">
              <el-icon :size="14" class="spin" aria-hidden="true"><Loader /></el-icon>
              <span>{{ pipelineStepState(step.key).progressText || '正在执行中…' }}</span>
            </div>
            <!-- failed 状态 -->
            <div v-else-if="pipelineStepState(step.key).status === 'failed'" class="execStatus failed" role="alert">
              <el-icon :size="14" aria-hidden="true"><Alert /></el-icon>
              <span>{{ pipelineStepState(step.key).error || '执行失败' }}</span>
            </div>
            <!-- done 状态 -->
            <div v-else-if="step.done" class="execStatus done" role="status">
              <el-icon :size="14" aria-hidden="true"><Select /></el-icon>
              <span>{{ pipelineStepState(step.key).progressText || '已完成' }}</span>
            </div>
            <!-- idle 状态：主执行按钮 -->
            <template v-else>
              <el-button
                type="primary"
                size="small"
                :icon="Play"
                :loading="pipelineStepState(step.key).status === 'generating'"
                @click="executeStep(step.key)"
              >
                {{ step.done ? '重新生成' : '开始生成' }}
              </el-button>
            </template>

            <!-- generating / failed 时也给一个按钮：重试或停止 -->
            <el-button
              v-if="pipelineStepState(step.key).status === 'generating' || pipelineStepState(step.key).status === 'failed'"
              size="small"
              text
              :icon="RefreshLeft"
              :loading="pipelineStepState(step.key).status === 'generating'"
              @click="executeStep(step.key)"
            >
              {{ pipelineStepState(step.key).status === 'failed' ? '重试' : '重新执行' }}
            </el-button>
          </div>

          <!-- 操作按钮行 -->
          <footer class="stepActions">
            <el-button class="stepAction" :icon="Edit" text @click="act('edit', i)">人工修改</el-button>
            <el-button class="stepAction" :icon="MagicStick" text @click="act('optimize', i)">AI 优化</el-button>
            <el-button class="stepAction" :icon="RefreshLeft" text @click="act('redo', i)">智能重做</el-button>
            <el-button
              v-if="i < steps.length - 1"
              class="stepAction primary"
              :icon="ArrowRight"
              :disabled="!step.done"
              text
              @click="advance(i)"
            >下一步</el-button>

            <!-- 第 6 步额外按钮 -->
            <template v-if="step.key === 'packaging'">
              <el-button class="stepAction" :icon="CopyDocument" text @click="act('export', i)">一键导出文本</el-button>
              <el-button class="stepAction" :icon="CopyDocument" text @click="act('copy', i)">一键复制</el-button>
              <el-button class="stepAction" :icon="Promotion" text @click="act('distribute', i)">查看发行运营</el-button>
            </template>
          </footer>
        </div>
      </section>
    </div>

    <!-- 底部：成片方案 + 落地入口 -->
    <footer v-if="doneCount === steps.length" class="pipelineFooter">
      <div class="footerTip">
        <el-icon size="16" color="#67c23a"><Select /></el-icon>
        <span>成片方案已生成，下一步可以对应模块落地</span>
      </div>
      <div class="footerActions primaryRow">
        <el-button type="primary" size="large" :icon="Promotion" @click="act('distributeAll', -1)">一键分发到合模块</el-button>
        <el-button size="large" :icon="FolderOpened" @click="act('archive', -1)">生成项目档案</el-button>
      </div>
      <div class="footerActions secondaryRow">
        <el-button :icon="Save" text @click="act('save', -1)">保存方案</el-button>
        <el-button :icon="Download" text @click="act('exportAll', -1)">一键导出</el-button>
        <el-button :icon="CopyDocument" text @click="act('copyAll', -1)">复制成片方案全文</el-button>
      </div>
      <div class="footerActions landingRow">
        <el-button size="small" :icon="Film" @click="goPanel('storyboard')">分镜生成</el-button>
        <el-button size="small" :icon="DataAnalysis">导演中枢</el-button>
        <el-button size="small" :icon="Microphone">音频合成</el-button>
        <el-button size="small" :icon="Box">封装发布</el-button>
      </div>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, onMounted, ref } from "vue";
import {
  IconArrowDown as ArrowDown,
  IconArrowRight as ArrowRight,
  IconCopy as CopyDocument,
  IconCheck as Select,
  IconRefresh as RefreshLeft,
  IconEdit as Edit,
  IconFolderOpen as FolderOpened,
  IconWand as MagicStick,
  IconVolume2 as Microphone,
  IconDeviceFloppy as Save,
  IconDownload as Download,
  IconBolt as Promotion,
  IconStar as Film,
  IconBox as Box,
  IconHistory as DataAnalysis,
  IconLoader2 as Loader,
  IconAlertTriangle as Alert,
  IconPlayerPlay as Play,
} from "@tabler/icons-vue";
import axios from "axios";
import { ElMessage, ElMessageBox } from "element-plus";
import type { QualityReport } from "@toonflow/world-state";
import { useWorkspaceStore } from "@/stores/workspace";
import { useWorldStateStore } from "@/stores/worldState";
import { useHarnessStore } from "@/stores/harness";
import { usePreviewStore } from "@/stores/preview";
import { usePipelineStore, type PipelineStepKey } from "@/stores/pipeline";
import { translate } from "@toonflow/i18n/vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { addBusinessRecord } from "@/lib/businessRecords";
import { requestAgentText, copyText, downloadTextFile } from "@/lib/agentText";

type StepKey = "concept" | "script" | "storyboard" | "art" | "audio" | "packaging" | "distribution";

interface Step {
  key: StepKey;
  label: string;
  description?: string;
  done: boolean;
}

interface StoryboardRow {
  shotId: string;
  sceneId: string;
  shotIndex: number;
  shot: string;
  meta: string;
  desc: string;
}

const workspace = useWorkspaceStore();
const worldState = useWorldStateStore();
const harness = useHarnessStore();
const pipeline = usePipelineStore();
const preview = usePreviewStore();
const previewBusy = ref(false);
const genreBusy = ref(false);
const detectedGenre = ref("");
const switchPanel = inject<(panel: string) => Promise<boolean>>("switchWorkspacePanel");
const qualityBusy = ref("");
const inheritBusy = ref("");
const qualityReports = ref<Record<string, QualityReport | undefined>>({});
const qualityElapsed = ref<Record<string, number>>({});

function errorText(err: unknown) {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as { message?: string } | undefined;
    return data?.message ?? err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

// ACT: 页面刷新时项目目录未变化，工作区的 watch 不会重新加载 World State，推送前补一次加载。
async function ensureWorldState() {
  if (worldState.hasState) return true;
  try { await worldState.load(); }
  catch (err) { ElMessage.error(`World State 加载失败：${errorText(err)}`); return false; }
  if (!worldState.hasState) ElMessage.warning("World State 未加载");
  return worldState.hasState;
}

onMounted(() => {
  void ensureWorldState();
  void pipeline.loadFromWorkspace();
});

const quickMode = computed({
  get: () => pipeline.quickMode,
  set: value => pipeline.setQuickMode(value),
});

async function startBatch() {
  let input: string;
  try {
    const result = await ElMessageBox.prompt(translate("每行输入一条创意，串行生成。"), translate("批量创意"), {
      inputType: "textarea",
      inputPlaceholder: translate("创意 1") + "\n" + translate("创意 2"),
      inputValidator: value => value.split("\n").some(line => line.trim().length > 0) || translate("请至少输入一条创意"),
    });
    input = result.value;
  } catch { return; }
  const seeds = input.split("\n").map(line => line.trim()).filter(Boolean);
  await pipeline.runBatchCreative(seeds);
}

async function retryFailedBatch() {
  for (const index of [...pipeline.batch.failed]) {
    await pipeline.retryBatchItem(index);
  }
}

/** 把 World State 时间轴推到预演编辑器（按场景匹配同名白模预演节点） */
async function pushTimelineToPreview() {
  if (!(await ensureWorldState())) return;
  const ws = worldState.state;
  if (!ws) return;
  const byScene = new Map<string, number[]>();
  for (const item of ws.space.timeline) {
    const list = byScene.get(item.sceneId) ?? [];
    list.push(item.atMs / 1000);
    byScene.set(item.sceneId, list);
  }
  if (!byScene.size) { ElMessage.warning("还没有镜头时间轴，请先完成分镜脚本"); return; }
  previewBusy.value = true;
  let pushed = 0;
  const failed: string[] = [];
  try {
    for (const [sceneId, starts] of byScene) {
      const name = ws.space.scenes[sceneId]?.name ?? sceneId;
      try { pushed += await preview.pushShots({ sceneId, sceneName: name }, starts); }
      catch (err) { failed.push(`${name}：${errorText(err)}`); }
    }
  } finally {
    previewBusy.value = false;
  }
  if (pushed) ElMessage.success(`已推送 ${pushed} 个镜头到预演`);
  if (failed.length) ElMessage.error(`部分场景未推送：${failed.join("；")}`);
}

/** 从预演编辑器读取机位镜头段，回写 World State 时间轴 */
async function pullTimelineFromPreview() {
  if (!(await ensureWorldState())) return;
  const ws = worldState.state;
  if (!ws) return;
  previewBusy.value = true;
  let synced = 0;
  const failed: string[] = [];
  try {
    for (const [sceneId, scene] of Object.entries(ws.space.scenes)) {
      try {
        const starts = await preview.pullShots({ sceneId, sceneName: scene.name });
        if (starts.length) { worldState.syncSceneTimeline(sceneId, starts); synced += starts.length; }
      } catch (err) { failed.push(`${scene.name}：${errorText(err)}`); }
    }
  } finally {
    previewBusy.value = false;
  }
  if (synced) ElMessage.success(`已从预演同步 ${synced} 个镜头`);
  if (failed.length) ElMessage.error(`部分场景未同步：${failed.join("；")}`);
}

// ACT: 步骤完成度由 World State + Harness runtime 共同驱动。
// 这是计算属性，不是 reactive 手工维护——数据变了自动刷新 done 状态。
const steps = computed<Step[]>(() => {
  const ws = worldState.state;
  const rt = harness.runtime;
  const tasks = rt?.graph.tasks ?? [];
  const doneIds = new Set(tasks.filter(t => t.status === "done").map(t => t.id));
  const taskDone = (cat: string) => tasks.some(t => t.category === cat && doneIds.has(t.id));

  const hasScenes = !!ws && Object.keys(ws.space.scenes).length > 0;
  const hasForeshadow = !!ws && ws.narrative.foreshadowing.length > 0;
  const hasStoryBible = !!ws && (
    ws.narrative.storyBible.worldRules.length > 0 ||
    ws.narrative.storyBible.visualMotifs.length > 0 ||
    Object.keys(ws.narrative.storyBible.characterArcs).length > 0
  );
  const hasVisualChars = !!ws && Object.keys(ws.visual.characters).length > 0;
  const hasTimeline = !!ws && ws.space.timeline.length > 0;

  return [
    { key: "concept",      label: "创意立项",  description: "题材·冲突·卖点",               done: hasStoryBible || taskDone("parseScript") },
    { key: "script",       label: "剧本大纲",  description: "三幕结构·钩子·反转",           done: hasStoryBible && (hasForeshadow || hasScenes) },
    { key: "storyboard",   label: "分镜脚本",  description: "镜头·景别·运镜·对白",          done: hasTimeline || taskDone("previs") },
    { key: "art",          label: "美术角色",  description: "整体风格·角色卡·名场面",       done: hasVisualChars || taskDone("imageGen") },
    { key: "audio",        label: "音频方案",  description: "BGM·音效·对白混音",            done: taskDone("videoGen") },
    { key: "packaging",    label: "成片包装",  description: "红黄绿牌·一键导出文本",        done: taskDone("complianceScan") },
    { key: "distribution", label: "发行运营",  description: "排期·投放·粉丝·风险预案",      done: taskDone("export") },
  ];
});

const doneCount = computed(() => steps.value.filter(s => s.done).length);
const currentStep = computed(() => steps.value.findIndex(s => !s.done));
const expandedStep = ref(0);

function toggleStep(i: number) {
  expandedStep.value = expandedStep.value === i ? -1 : i;
}

function advance(i: number) {
  // ACT: 真实项目中 done 由数据层驱动，advance 只是折叠下一个卡片。
  // 如果 harness runtime 存在且步骤未完成，可以触发 buildFromWorldState 重新构图。
  expandedStep.value = Math.min(i + 1, steps.value.length - 1);
}

// ---- 真实数据派生 ----
const conceptFields = computed(() => {
  const ws = worldState.state;
  if (!ws) return [];
  const sb = ws.narrative.storyBible;
  return [
    { label: "项目名称", badge: ws.projectName, text: `工作目录下的 World State 项目：${ws.projectName}` },
    { label: "世界规则", text: sb.worldRules.length ? sb.worldRules.join("；") : "尚未设定" },
    { label: "视觉母题", text: sb.visualMotifs.length ? sb.visualMotifs.join("、") : "尚未设定" },
    { label: "角色弧光", text: Object.entries(sb.characterArcs).length
        ? Object.entries(sb.characterArcs).map(([id, v]) => `${id} → ${v.target}（${Math.round(v.currentProgress * 100)}%）`).join("；")
        : "尚未设定" },
  ];
});

const scriptSections = computed(() => {
  const ws = worldState.state;
  if (!ws) return [];
  return ws.narrative.foreshadowing.map(f => ({
    title: f.description.slice(0, 30) + (f.description.length > 30 ? "…" : ""),
    text: `埋于第 ${f.plantedEpisode} 集 · ${getStatusText(f.status)}${f.plannedPayoffEpisode ? ` · 计划第 ${f.plannedPayoffEpisode} 集回收` : ""}`,
  }));
});

const storyboardRows = computed<StoryboardRow[]>(() => {
  const ws = worldState.state;
  if (!ws) return [];
  return ws.space.timeline.slice(0, 8).map(t => {
    const scene = ws.space.scenes[t.sceneId];
    return {
      shotId: `${t.sceneId}-${t.shotIndex}`,
      sceneId: t.sceneId,
      shotIndex: t.shotIndex,
      shot: `S${t.sceneId.slice(0, 6)}·${t.shotIndex}`,
      meta: `场景: ${scene?.name ?? t.sceneId} · ${formatTime(t.atMs)}`,
      desc: "TrumanMap 坐标：(" + scene?.origin.x?.toFixed(0) + ", " + scene?.origin.y?.toFixed(0) + ", " + scene?.origin.z?.toFixed(0) + ")",
    };
  });
});

const consistencySummary = computed(() => worldState.summary());

function qualityTag(level?: QualityReport["level"]): "success" | "warning" | "danger" | "info" {
  return level === "green" ? "success" : level === "yellow" ? "warning" : level === "red" ? "danger" : "info";
}

function qualityLevelText(level?: QualityReport["level"]) {
  return level === "green" ? "绿灯" : level === "yellow" ? "黄灯" : level === "red" ? "红灯" : "未评分";
}

function qualityDimensions(report?: QualityReport) {
  if (!report) return [];
  return [
    { label: "空间一致性", ...report.space },
    { label: "视觉一致性", ...report.visual },
    { label: "叙事漂移", ...report.narrative },
    { label: "审美依据", ...report.aesthetic },
  ];
}

async function evaluateRow(row: StoryboardRow) {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  qualityBusy.value = row.shotId;
  try {
    const { data } = await axios.post<{ data: { report: QualityReport; elapsedMs: number } }>("/api/quality/evaluate", {
      directory, shotId: row.shotId, sceneId: row.sceneId, shotIndex: row.shotIndex,
    }, { headers: { "x-toonflow-workspace": "1" } });
    qualityReports.value[row.shotId] = data.data.report;
    qualityElapsed.value[row.shotId] = data.data.elapsedMs;
  } catch (err) {
    ElMessage.error(`品控失败：${errorText(err)}`);
  } finally {
    qualityBusy.value = "";
  }
}

async function overrideQuality(row: StoryboardRow) {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  let reason: string;
  try {
    const result = await ElMessageBox.prompt("覆盖不会修改原评分，原因将写入制作档案。", "人工覆盖", {
      inputPlaceholder: "请输入覆盖原因",
      inputValidator: value => value.trim().length > 0 || "请填写覆盖原因",
    });
    reason = result.value;
  } catch { return; }

  qualityBusy.value = row.shotId;
  try {
    const { data } = await axios.put<{ data: { report: QualityReport; overrideCount: number } }>("/api/quality/override", {
      directory, shotId: row.shotId, sceneId: row.sceneId, shotIndex: row.shotIndex, reason, by: "创作者",
    }, { headers: { "x-toonflow-workspace": "1" } });
    qualityReports.value[row.shotId] = data.data.report;
    ElMessage.success(`覆盖已写入制作档案，共 ${data.data.overrideCount} 条记录`);
  } catch (err) {
    ElMessage.error(`覆盖入档失败：${errorText(err)}`);
  } finally {
    qualityBusy.value = "";
  }
}

async function inheritPose(row: StoryboardRow) {
  if (!(await ensureWorldState())) return;
  inheritBusy.value = row.shotId;
  try {
    const inherited = worldState.inheritShotPose(row.sceneId, row.shotIndex);
    ElMessage.success(`已继承第 ${row.shotIndex - 1} 镜站位，镜像角色朝向（${inherited.length} 个角色）`);
  } catch (err) {
    ElMessage.error(`反打继承失败：${errorText(err)}`);
  } finally {
    inheritBusy.value = "";
  }
}

function getStatusText(s: string) {
  return { planted: "🌱 已埋伏", developing: "🌿 发展中", paidOff: "✅ 已回收", abandoned: "💀 已放弃" }[s] ?? s;
}
function formatTime(ms: number) {
  if (!ms) return "";
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

// ---- 占位符（真实数据为空时显示）----
const emptyHint = computed(() => {
  if (!worldState.hasState) return "⚠️ 尚未加载 World State，请先在画布面板创建或打开一个画布文件。";
  if (harness.runtime && !harness.runtime.graph) return "💡 已载入 World State，可以点「Harness → 从 World State 构图」自动生成分镜。";
  return "";
});

// ---- 动作 ----
function normalizeBadge(badge: string): "success" | "primary" | "warning" | "info" | "danger" {
  if (badge.includes("🔥") || badge.includes("强")) return "danger";
  if (badge.includes("爆") || badge.includes("✅") || badge.includes("已")) return "success";
  if (badge.includes("🌱") || badge.includes("🌿")) return "info";
  return "primary";
}

// ACT: 从 pipeline store 取步骤运行状态 —— 模板里多处使用，封装一下避免重复索引。
function pipelineStepState(key: PipelineStepKey) {
  return pipeline.steps[key] ?? { status: "idle" as const };
}

// ACT: 步骤主执行入口 —— 根据 step.key 分发到 pipeline store 或 harness store。
// 按钮 disabled 条件由 pipeline.steps[key].status 驱动，不写死。
async function executeStep(stepKey: PipelineStepKey) {
  const step = pipeline.steps[stepKey];
  if (step.status === "generating") return;
  // M7: 只把失败重试和已完成步骤的重做计入操作密度，首次正常执行不算修改。
  if (step.status === "failed") pipeline.recordOperation("retry");
  else if (step.status === "done") pipeline.recordOperation("redo");

  // 串行依赖：runFromStep 先按依赖图补齐缺失前置，已完成且有产物的步骤不重复调用模型。
  const regenerate = step.status === "done";
  await pipeline.runFromStep(stepKey, { regenerate });
}

async function act(type: string, stepIdx: number) {
  const label = stepIdx >= 0 ? steps.value[stepIdx]?.label : "全流程";
  if (type === "edit") pipeline.recordOperation(type);

  switch (type) {
    case "optimize":
    case "redo": {
      const step = steps.value[stepIdx];
      if (!step) return;
      await executeStep(step.key);
      break;
    }
    case "distributeAll":
    case "distribute": {
      await dispatchToModules();
      break;
    }
    case "archive":
      await generateArchive();
      break;
    case "exportAll":
    case "export":
      downloadTextFile(`成片方案-${new Date().toISOString().slice(0, 10)}.md`, buildFullText());
      ElMessage.success("成片方案已导出");
      break;
    case "copyAll":
    case "copy":
      await copyText(buildFullText());
      ElMessage.success("成片方案已复制");
      break;
    case "edit":
      ElMessage.info(`✏️ ${label} 人工编辑面板待接入，当前可直接在「世界状态」面板修改数据`);
      break;
    case "save":
      await worldState.saveNow();
      ElMessage.success("💾 已保存 World State");
      break;
    default:
      ElMessage.info(`[pipeline] ${type} @ ${label}`);
  }
}

const genreOptions = ["都市", "甜宠", "悬疑", "玄幻", "古风", "校园", "职场", "复仇", "重生", "穿越", "科幻", "灵异", "搞笑", "治愈", "热血", "宫斗", "民国", "悬疑推理", "家庭", "逆袭"];

const genreKeywords: Record<string, string[]> = {
  都市: ["都市", "公司", "总裁", "写字楼"], 甜宠: ["甜", "宠", "恋爱", "心动"],
  悬疑: ["悬疑", "凶手", "案件", "真相"], 玄幻: ["玄幻", "灵力", "修仙", "宗门"],
  古风: ["古风", "朝廷", "王爷", "江湖"], 校园: ["校园", "同学", "教室", "校服"],
  职场: ["职场", "上司", "晋升", "客户"], 复仇: ["复仇", "报仇", "归来", "仇人"],
  重生: ["重生", "前世", "回到", "再来一次"], 穿越: ["穿越", "古代", "时空", "现代人"],
  科幻: ["科幻", "飞船", "AI", "未来"], 灵异: ["灵异", "鬼", "阴气", "道士"],
  搞笑: ["搞笑", "沙雕", "误会", "笑"], 治愈: ["治愈", "温暖", "陪伴", "和解"],
  热血: ["热血", "战斗", "兄弟", "燃"], 宫斗: ["宫斗", "皇上", "妃", "后宫"],
  民国: ["民国", "上海滩", "军阀", "旗袍"], 悬疑推理: ["推理", "线索", "侦探", "诡计"],
  家庭: ["家庭", "母亲", "父亲", "亲情"], 逆袭: ["逆袭", "翻身", "打脸", "底层"],
};

function currentProjectName() {
  return worldState.state?.projectName || workspace.project?.name || "未命名项目";
}

function buildFullText() {
  const lines = [`# ${currentProjectName()} 成片方案`, ""];
  for (const step of steps.value) {
    const artifact = pipeline.artifacts[step.key as PipelineStepKey];
    lines.push(`## ${step.label}`, artifact?.text?.trim() || "（尚无产物）", "");
  }
  return lines.join("\n");
}

function detectLocalGenre(text: string) {
  let best = "";
  let bestScore = 0;
  for (const [genre, keywords] of Object.entries(genreKeywords)) {
    const score = keywords.reduce((sum, keyword) => sum + (text.includes(keyword) ? 1 : 0), 0);
    if (score > bestScore) { best = genre; bestScore = score; }
  }
  return bestScore > 0 ? best : "都市";
}

async function identifyGenre() {
  const text = [
    pipeline.artifacts.concept?.text,
    pipeline.artifacts.script?.text,
    worldState.state?.narrative.storyBible.worldRules.join(" "),
  ].filter(Boolean).join("\n");
  if (!text.trim()) { ElMessage.warning("请先完成创意立项或剧本大纲，再识别题材"); return; }
  const localGenre = detectLocalGenre(text);
  detectedGenre.value = localGenre;
  genreBusy.value = true;
  try {
    const answer = await requestAgentText([
      `请从下列题材中选出最匹配的一个：${genreOptions.join("、")}。`,
      "只回答题材名，不要解释。",
      `内容：${text.slice(0, 2000)}`,
    ].join("\n"));
    const matched = genreOptions.find(genre => answer.includes(genre));
    detectedGenre.value = matched ?? localGenre;
    ElMessage.success(`识别题材：${detectedGenre.value}`);
  } catch {
    ElMessage.info(`AI 识别不可用，已按关键词识别为：${localGenre}`);
  } finally {
    genreBusy.value = false;
  }
}

async function dispatchToModules() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  const targets: { module: Parameters<typeof addBusinessRecord>[1]; label: string; step: PipelineStepKey }[] = [
    { module: "storyboard", label: "分镜", step: "storyboard" },
    { module: "director", label: "导演", step: "script" },
    { module: "audio", label: "音频", step: "audio" },
    { module: "release", label: "发布", step: "packaging" },
    { module: "schedule", label: "排播", step: "distribution" },
    { module: "traffic", label: "投流", step: "distribution" },
    { module: "crisis", label: "舆情", step: "distribution" },
  ];
  const projectName = currentProjectName();
  let done = 0;
  const failed: string[] = [];
  for (const target of targets) {
    const summary = pipeline.artifacts[target.step]?.text?.trim() ?? "";
    if (!summary) { failed.push(`${target.label}：无产物`); continue; }
    try {
      await addBusinessRecord(directory, target.module, {
        title: `${projectName} · ${target.label}`,
        status: "new",
        fields: { sourceStep: target.step, summary: summary.slice(0, 1200), projectName, genre: detectedGenre.value },
      });
      done += 1;
    } catch (error) {
      failed.push(`${target.label}：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (done) ElMessage.success(`已分发到 ${done} 个模块收件箱`);
  if (failed.length) ElMessage.warning(`未分发：${failed.join("；")}`);
}

async function generateArchive() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  const projectName = currentProjectName();
  const storyBible = worldState.state?.narrative.storyBible;
  const lines = [
    `# ${projectName} 项目档案`,
    `生成时间：${new Date().toLocaleString()}`,
    `题材：${detectedGenre.value || "未识别"}`,
    `场景数：${Object.keys(worldState.state?.space.scenes ?? {}).length}`,
    `角色数：${Object.keys(worldState.state?.space.characters ?? {}).length}`,
    `伏笔数：${worldState.state?.narrative.foreshadowing.length ?? 0}`,
    `世界规则：${storyBible?.worldRules.join("；") || "未填写"}`,
    "",
    buildFullText(),
  ];
  const text = lines.join("\n");
  try {
    const files = useWorkspaceFiles(directory);
    const filename = `项目档案-${new Date().toISOString().slice(0, 10)}.md`;
    await files.write(filename, text);
    await addBusinessRecord(directory, "oneClick", {
      title: `${projectName} · 项目档案`,
      status: "done",
      fields: { archiveFile: filename, archive: text, genre: detectedGenre.value },
    });
    ElMessage.success(`项目档案已保存到 ${filename}`);
  } catch (error) {
    ElMessage.error(`项目档案生成失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

function goPanel(panel: string) {
  if (switchPanel) void switchPanel(panel);
}
</script>

<style scoped lang="scss">
.pipelinePanel {
  height: 100%;
  display: flex;
  flex-direction: column;
  padding: 16px;
  gap: 12px;
  overflow: hidden;
}

.pipelineHeader {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 0 4px;
  .pipelineTitle { font-size: 18px; font-weight: 600; margin: 0; }
  .headerActions { display: flex; align-items: center; gap: 12px; }
  .pipelineProgress { color: var(--el-text-color-secondary); font-size: 13px; }
}

.pipelineStepper {
  display: flex;
  align-items: center;
  gap: 0;
  padding: 12px 16px;
  background: var(--el-bg-color);
  border-radius: 8px;
  box-shadow: var(--el-box-shadow-lighter);
  overflow-x: auto;

  .stepNode {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    .stepDot {
      width: 24px; height: 24px;
      border-radius: 50%;
      display: flex; align-items: center; justify-content: center;
      background: var(--el-fill-color);
      color: var(--el-text-color-secondary);
      font-size: 12px; font-weight: 600;
      transition: background-color .2s, color .2s;
    }
    &.done .stepDot { background: var(--el-color-success-light-9); color: var(--el-color-success-dark-2); }
    &.active .stepDot { background: var(--el-color-primary-light-9); color: var(--el-color-primary-dark-2); }
    .stepLabel { font-size: 12px; color: var(--el-text-color-regular); white-space: nowrap; }
    &.done .stepLabel { color: var(--el-color-success-dark-2); }
    .stepLine { width: 40px; height: 2px; background: var(--el-border-color-lighter); margin: 0 4px; }
    &.done .stepLine { background: var(--el-color-success); }
  }
}

.pipelineCards {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.emptyHint {
  padding: 12px 16px;
  background: var(--el-color-warning-light-9, #fdf6ec);
  border: 1px solid var(--el-color-warning-light-5, #faecd8);
  border-radius: 6px;
  font-size: 13px;
  color: var(--el-color-warning);
}

.densityTip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 16px;
  background: var(--el-color-primary-light-9);
  border: 1px solid var(--el-color-primary-light-7);
  border-radius: 6px;
  font-size: 13px;
  color: var(--el-color-primary-dark-2);
}

.stepCard {
  flex-shrink: 0;
  background: var(--el-bg-color);
  border-radius: 8px;
  box-shadow: var(--el-box-shadow-lighter);
  overflow: hidden;
  border-left: 3px solid transparent;
  &.done { border-left-color: var(--el-color-success-light-5, #e1f3d8); }
  &.expanded { border-left-color: var(--el-color-primary); }

  .stepCardHeader {
    width: 100%;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 12px 16px;
    cursor: pointer;
    user-select: none;
    &:hover { background: var(--el-fill-color-lighter); }
    .stepTitle { display: flex; align-items: center; gap: 8px; }
    .stepNum {
      width: 22px; height: 22px; border-radius: 50%;
      background: var(--el-color-primary-light-9);
      color: var(--el-color-primary);
      display: inline-flex; align-items: center; justify-content: center;
      font-size: 12px; font-weight: 600;
    }
    .stepName { font-weight: 600; font-size: 14px; }
    .stepTag { margin-left: 4px; }
    .stepCaret { transition: transform .2s; &.expanded { transform: rotate(180deg); } }
  }

  .stepBody { padding: 0 16px 12px; }

  .fieldList { display: flex; flex-direction: column; gap: 12px; padding-top: 8px; }
  .batchBar {
    display: flex; align-items: center; gap: 10px; padding-top: 10px;
    .batchProgress { color: var(--el-text-color-secondary); font-size: 12px; }
  }
  .field {
    background: var(--el-fill-color-blank);
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 6px;
    padding: 10px 12px;
    .fieldLabel {
      display: flex; align-items: center; gap: 6px;
      margin: 0 0 4px; font-size: 13px; color: var(--el-text-color-secondary); font-weight: 500;
    }
    .fieldText { margin: 0; font-size: 13px; line-height: 1.6; color: var(--el-text-color-primary); }
  }

  .scriptSections { display: flex; flex-direction: column; gap: 10px; padding-top: 8px; }
  .scriptSection {
    border-left: 2px solid var(--el-color-primary-light-5);
    padding: 6px 12px;
    .scriptTitle { margin: 0 0 4px; font-size: 13px; font-weight: 600; color: var(--el-color-primary); }
    .scriptText { margin: 0; font-size: 13px; line-height: 1.7; }
  }

  .consistencyPanel {
    display: flex; flex-direction: column; gap: 6px;
    padding: 10px 12px; margin-bottom: 8px;
    background: var(--el-fill-color-blank);
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 6px;
    font-size: 12px;
    .consistencyHeader { display: flex; align-items: center; justify-content: space-between; font-weight: 600; }
    .consistencyOk { margin: 0; color: var(--el-color-success); }
    .consistencyIssue {
      padding-left: 8px; border-left: 2px solid var(--el-border-color);
      &.red { color: var(--el-color-danger); border-left-color: var(--el-color-danger); }
      &.yellow { color: var(--el-color-warning); border-left-color: var(--el-color-warning); }
    }
  }

  .sbRows { display: flex; flex-direction: column; gap: 6px; padding-top: 8px; }
  .sbItem { display: flex; flex-direction: column; gap: 6px; }
  .sbRow {
    display: grid; grid-template-columns: 60px 120px 1fr auto; gap: 10px; align-items: center;
    padding: 8px 10px;
    background: var(--el-fill-color-blank);
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 4px;
    font-size: 12px;
    .sbShot { font-weight: 600; color: var(--el-color-primary); }
    .sbMeta { color: var(--el-text-color-secondary); font-size: 11px; }
    .sbDesc { color: var(--el-text-color-primary); }
  }

  .qualityReport {
    padding: 10px 12px;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 4px;
    .qualityHeader { display: flex; align-items: center; gap: 10px; color: var(--el-text-color-secondary); font-size: 12px; }
    .qualityDimensions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 8px; }
    .qualityDimension { padding: 8px; background: var(--el-fill-color-lighter); border-radius: 4px; }
    .dimensionTitle { font-size: 12px; font-weight: 600; }
    .dimensionIssue { margin: 4px 0 0; color: var(--el-color-warning); font-size: 11px; line-height: 1.5; }
    .qualityCovered { margin: 8px 0 0; color: var(--el-color-primary); font-size: 12px; }
  }

  .sbActions { display: flex; gap: 8px; padding-top: 8px; }

  .placeholderText { color: var(--el-text-color-secondary); font-size: 13px; padding: 16px 0; text-align: center; }

  .stepExecutionBar {
    display: flex; align-items: center; gap: 8px;
    padding: 8px 12px; margin-top: 12px;
    background: var(--el-fill-color-blank);
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 6px;
    .execStatus {
      display: flex; align-items: center; gap: 6px;
      font-size: 12px;
      &.generating { color: var(--el-color-primary); }
      &.failed { color: var(--el-color-danger); }
      &.done { color: var(--el-color-success); }
      .spin { animation: spin 1s linear infinite; }
    }
  }

  .stepActions {
    display: flex; flex-wrap: wrap; gap: 4px;
    justify-content: flex-end;
    padding-top: 12px;
    border-top: 1px dashed var(--el-border-color-lighter);
    margin-top: 12px;
  }
}

.pipelineFooter {
  padding: 14px 16px;
  background: var(--el-bg-color);
  border-radius: 8px;
  box-shadow: var(--el-box-shadow-lighter);
  display: flex; flex-direction: column; gap: 10px;

  .footerTip { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 500; color: var(--el-color-success); }
  .footerActions { display: flex; gap: 8px; flex-wrap: wrap; }
  .primaryRow { background: linear-gradient(135deg, var(--el-color-primary-light-9), #f0f9eb); padding: 10px; border-radius: 6px; }
  .landingRow { gap: 12px; }
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
</style>
