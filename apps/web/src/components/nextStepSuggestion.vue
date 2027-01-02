<template>
  <div v-if="visibleSuggestion" class="nextStepSuggestion" role="region" aria-label="下一步建议">
    <div class="nssHeader">
      <span class="nssBadge">{{ translate("下一步建议") }}</span>
      <el-button class="nssClear" size="small" text @click="clearPreferences">{{ translate("清除偏好") }}</el-button>
    </div>
    <p class="nssTitle">{{ visibleSuggestion.title }}</p>
    <p class="nssReason">{{ visibleSuggestion.reason }}</p>
    <div class="nssActions">
      <el-button size="small" type="primary" @click="acceptSuggestion">{{ visibleSuggestion.actionLabel }}</el-button>
      <el-button size="small" text @click="dismissSuggestion">{{ translate("忽略") }}</el-button>
    </div>
  </div>
  <button v-else-if="showResetPill" class="nextStepSuggestionReset" type="button" @click="clearPreferences">
    {{ translate("建议已隐藏 · 清除偏好") }}
  </button>
</template>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, watch, type ComputedRef } from "vue";
import { ElMessage } from "element-plus";
import { translate } from "@toonflow/i18n/vue";
import type { GateResult } from "@toonflow/world-state";
import { useWorkspaceStore } from "@/stores/workspace";
import { useWorldStateStore } from "@/stores/worldState";
import { usePipelineStore } from "@/stores/pipeline";
import { useSuggestionStore } from "@/stores/suggestions";
import { modelChoices, readLastTextModel } from "@/stores/settings";
import { evaluateAssetGate } from "@/lib/assetGate";
import { buildNextStepSuggestions, suggestionPanelLabels, type NextStepSuggestion } from "@/lib/nextStepSuggestions";

const workspace = useWorkspaceStore();
const worldState = useWorldStateStore();
const pipeline = usePipelineStore();
const suggestionStore = useSuggestionStore();
const switchWorkspacePanel = inject<((panel: string, tab?: string) => Promise<boolean>) | undefined>("switchWorkspacePanel", undefined);
const openSettingsPanel = inject<((id: string) => void) | undefined>("openSettingsPanel", undefined);
const activeWorkspacePanel = inject<ComputedRef<string> | undefined>("activeWorkspacePanel", undefined);

const directory = computed(() => workspace.project?.directory ?? "");
const currentPanel = computed(() => activeWorkspacePanel?.value ?? "");
const gate = ref<GateResult | null>(null);
const gateReady = ref(false);
let gateSequence = 0;
let gateTimer: number | undefined;

const recentModelLabel = computed(() => {
  const remembered = readLastTextModel();
  if (!remembered) return "";
  return modelChoices.value.find(model => model.value === remembered)?.label ?? "";
});

async function refreshGate(targetDirectory: string) {
  const sequence = ++gateSequence;
  gate.value = null;
  gateReady.value = false;
  if (gateTimer) { window.clearTimeout(gateTimer); gateTimer = undefined; }
  if (!targetDirectory || !worldState.hasState) {
    gateReady.value = true;
    return;
  }
  const gatePromise = evaluateAssetGate({ directory: targetDirectory, mode: "video" }).catch(() => null);
  const timeoutPromise = new Promise<null>(resolve => {
    gateTimer = window.setTimeout(() => resolve(null), 4000);
  });
  const result = await Promise.race([gatePromise, timeoutPromise]);
  if (gateTimer) { window.clearTimeout(gateTimer); gateTimer = undefined; }
  if (sequence !== gateSequence || workspace.project?.directory !== targetDirectory) return;
  gate.value = result;
  gateReady.value = true;
}

watch(
  () => [directory.value, worldState.hasState, worldState.state?.updatedAt] as const,
  ([targetDirectory]) => { void refreshGate(targetDirectory); },
  { immediate: true }
);

watch(
  () => [directory.value, currentPanel.value] as const,
  ([targetDirectory, panel], previous) => {
    if (!targetDirectory || previous?.[0] !== targetDirectory) return;
    const previousPanel = previous[1];
    if (!previousPanel || previousPanel === panel || !suggestionPanelLabels[previousPanel]) return;
    suggestionStore.rememberPanel(targetDirectory, previousPanel);
  },
  { immediate: true }
);

const suggestions = computed<NextStepSuggestion[]>(() => {
  const targetDirectory = directory.value;
  const state = worldState.state;
  if (!targetDirectory || !state || !gateReady.value) return [];
  const hasScenes = Object.keys(state.space.scenes).length > 0;
  const hasCharacters = Object.keys(state.space.characters).length > 0;
  const hasTimeline = state.space.timeline.length > 0;
  const hasStoryBible = state.narrative.storyBible.worldRules.length > 0
    || state.narrative.storyBible.visualMotifs.length > 0
    || Object.keys(state.narrative.storyBible.characterArcs).length > 0;
  const visualCharacters = Object.values(state.visual.characters);
  const hasRegisteredAssets = Object.values(state.visual.assets).some(asset =>
    asset.ownerType === "character" && (asset.status === "registered" || asset.status === "generated"));
  const assetLocked = visualCharacters.length > 0
    && visualCharacters.every(character => character.assetLock?.state === "locked" && character.assetLock.confirmed === true);
  const shotVideos = Object.values(state.visual.shotVideos);
  const consistencyRed = worldState.issues.filter(issue => issue.level === "red").length;
  const blockingContinuity = worldState.continuityIssues.filter(issue => issue.level === "blocking").length;
  const episodeRed = worldState.episodeQualityIssues.filter(issue => issue.level === "red").length;
  const firstRedMessage = worldState.issues.find(issue => issue.level === "red")?.message
    ?? worldState.continuityIssues.find(issue => issue.level === "blocking")?.suggestedAction
    ?? worldState.episodeQualityIssues.find(issue => issue.level === "red")?.code
    ?? "";
  const hasArtifacts = Object.values(pipeline.artifacts).some(artifact => typeof artifact?.text === "string" && !!artifact.text.trim());
  return buildNextStepSuggestions({
    hasStoryBible,
    hasScenes,
    hasCharacters,
    hasTimeline,
    hasRegisteredAssets,
    hasArtifacts,
    assetLocked,
    shotVideoTotal: shotVideos.length,
    shotVideoGenerated: shotVideos.filter(video => video.status === "generated").length,
    consistencyRed,
    blockingContinuity,
    episodeRed,
    firstRedMessage,
    gate: gate.value,
    lastPanel: suggestionStore.preferenceOf(targetDirectory).lastPanel,
    currentPanel: currentPanel.value,
    recentModelLabel: recentModelLabel.value,
  });
});

const visibleSuggestion = computed<NextStepSuggestion | null>(() => {
  const suggestion = suggestions.value[0];
  const targetDirectory = directory.value;
  if (!suggestion || !targetDirectory) return null;
  if (suggestionStore.isSuppressed(targetDirectory, suggestion.id, suggestion.signature)) return null;
  return suggestion;
});

const showResetPill = computed(() => !visibleSuggestion.value && !!directory.value && suggestionStore.hasFeedback(directory.value));

async function acceptSuggestion() {
  const suggestion = visibleSuggestion.value;
  const targetDirectory = directory.value;
  if (!suggestion || !targetDirectory) return;
  suggestionStore.accept(targetDirectory, suggestion.id, suggestion.signature);
  if (suggestion.settingsPanel) {
    openSettingsPanel?.(suggestion.settingsPanel);
    return;
  }
  if (!suggestion.panel || !switchWorkspacePanel) return;
  const opened = await switchWorkspacePanel(suggestion.panel);
  if (!opened) ElMessage.warning(translate("目标面板暂不可用"));
}

function dismissSuggestion() {
  const suggestion = visibleSuggestion.value;
  const targetDirectory = directory.value;
  if (!suggestion || !targetDirectory) return;
  suggestionStore.dismiss(targetDirectory, suggestion.id, suggestion.signature);
}

function clearPreferences() {
  const targetDirectory = directory.value;
  if (!targetDirectory) return;
  suggestionStore.clearPreference(targetDirectory);
  ElMessage.success(translate("已清除该项目的建议偏好"));
}

onBeforeUnmount(() => {
  gateSequence++;
  if (gateTimer) { window.clearTimeout(gateTimer); gateTimer = undefined; }
});
</script>

<style scoped lang="scss">
.nextStepSuggestion {
  position: fixed;
  left: 16px;
  bottom: 16px;
  z-index: 900;
  width: min(320px, calc(100vw - 24px));
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px;
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  background: var(--el-bg-color-overlay);
  box-shadow: var(--el-box-shadow-light);
  color: var(--el-text-color-primary);

  .nssHeader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .nssBadge {
    font-size: 12px;
    font-weight: 600;
    color: var(--el-color-primary);
  }

  .nssTitle {
    margin: 0;
    font-size: 13px;
    font-weight: 600;
    line-height: 1.5;
  }

  .nssReason {
    margin: 0;
    font-size: 12px;
    line-height: 1.6;
    color: var(--el-text-color-secondary);
    word-break: break-word;
  }

  .nssActions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }
}

.nextStepSuggestionReset {
  position: fixed;
  left: 16px;
  bottom: 16px;
  z-index: 900;
  padding: 6px 10px;
  border: 1px solid var(--el-border-color-light);
  border-radius: 999px;
  background: var(--el-bg-color-overlay);
  color: var(--el-text-color-secondary);
  font-size: 12px;
  cursor: pointer;
  box-shadow: var(--el-box-shadow-light);

  &:hover,
  &:focus-visible {
    color: var(--el-color-primary);
    border-color: var(--el-color-primary);
  }
}
</style>
