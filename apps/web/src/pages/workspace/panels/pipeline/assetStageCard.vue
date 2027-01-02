<template>
  <div class="assetStageCard">
    <div class="ascHeader">
      <h4>{{ translate("资产前置") }}</h4>
      <el-button size="small" :loading="evaluating" @click="evaluate">{{ translate("重新校验") }}</el-button>
    </div>

    <el-alert v-if="gate && gate.decision === 'block'" type="error" :closable="false" show-icon
      :title="translate('资产未齐，视频制作将被阻断')">
      <ul class="ascMissing">
        <li v-for="(item, index) in gate.missingItems" :key="index">
          <strong>{{ item.label }}</strong>
          <span>{{ item.action }}</span>
          <el-button size="small" text @click="openEntry(item.entry)">{{ translate("去补齐") }}</el-button>
        </li>
      </ul>
    </el-alert>
    <p v-if="gate && gate.reasonCodes.length" class="ascReasons">
      {{ translate("阻断原因码") }}：{{ gate.reasonCodes.join("、") }}
    </p>

    <el-table v-if="characters.length" :data="characters" size="small" border>
      <el-table-column prop="name" label="角色" width="130" show-overflow-tooltip />
      <el-table-column label="齐全度" min-width="280">
        <template #default="{ row }"><assetCoverage :characterId="row.id" /></template>
      </el-table-column>
      <el-table-column label="锁定" width="100">
        <template #default="{ row }">{{ lockText(row) }}</template>
      </el-table-column>
    </el-table>
    <p v-else class="ascEmpty">{{ translate("尚未创建角色，请先在角色中心创建并补齐资产") }}</p>

    <div class="ascActions">
      <el-button size="small" @click="jumpToPanels">{{ translate("去角色中心补齐") }}</el-button>
      <el-button size="small" text @click="jumpToAssets">{{ translate("查看资产库") }}</el-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import { translate } from "@toonflow/i18n/vue";
import type { GateResult } from "@toonflow/world-state";
import { useWorldStateStore } from "@/stores/worldState";
import { useWorkspaceStore } from "@/stores/workspace";
import { evaluateAssetGate } from "@/lib/assetGate";
import assetCoverage from "@/pages/workspace/panels/roleCenter/assetCoverage.vue";

const worldState = useWorldStateStore();
const workspace = useWorkspaceStore();
const switchWorkspacePanel = inject<((panel: string, tab?: string) => Promise<boolean>) | undefined>("switchWorkspacePanel", undefined);
const openSettingsPanel = inject<((id: string) => void) | undefined>("openSettingsPanel", undefined);
const evaluating = ref(false);
const gate = ref<GateResult | null>(null);

const characters = computed(() => Object.values(worldState.state?.visual.characters ?? {}));

function lockText(row: Record<string, unknown>) {
  const lock = row.assetLock as { state?: string } | undefined;
  const labels: Record<string, string> = { locked: "已锁定", pending: "待确认", unlocked: "未锁定", stale: "已过期" };
  return translate(labels[lock?.state ?? "unlocked"] ?? "未锁定");
}

async function evaluate() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  evaluating.value = true;
  try {
    gate.value = await evaluateAssetGate({ directory, mode: "lock" });
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : translate("资产校验失败"));
  } finally {
    evaluating.value = false;
  }
}

function openEntry(entry: GateResult["missingItems"][number]["entry"]) {
  if (entry === "settings") { openSettingsPanel?.("mediaModel"); return; }
  const panel = entry === "assetLibrary" ? "assetLibrary" : entry === "storyboard" ? "storyboard" : entry === "canvas" ? "canvas" : "roleCenter";
  void switchWorkspacePanel?.(panel);
}

function jumpToPanels() {
  void switchWorkspacePanel?.("roleCenter");
}

function jumpToAssets() {
  void switchWorkspacePanel?.("assetLibrary");
}

onMounted(evaluate);
</script>

<style scoped lang="scss">
.assetStageCard {
  display: flex;
  flex-direction: column;
  gap: 10px;

  .ascHeader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    h4 { margin: 0; font-size: 13px; }
  }

  .ascMissing {
    margin: 6px 0 0;
    padding-left: 18px;
    font-size: 12px;
    line-height: 1.8;
  }

  .ascReasons { margin: 0; font-size: 12px; color: var(--el-color-danger); }
  .ascEmpty { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); }
  .ascActions { display: flex; align-items: center; gap: 8px; }
}
</style>