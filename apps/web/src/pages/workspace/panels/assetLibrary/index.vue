<template>
  <div class="assetLibraryPanel">
    <header class="alHeader">
      <div class="alHeaderLeft">
        <h2 class="alTitle">资产库</h2>
        <el-tag v-if="!worldState.hasState" size="small" type="info">未加载 World State</el-tag>
        <el-tag v-else size="small" type="primary">{{ ledger.length }} 次调用</el-tag>
        <el-tag v-if="worldState.hasState" size="small">国内 {{ callStats.domestic }}</el-tag>
        <el-tag v-if="worldState.hasState" size="small" type="success">海外 {{ callStats.overseas }}</el-tag>
      </div>
      <div class="alHeaderRight">
        <el-input v-model="searchKey" aria-label="搜索角色/资产/镜头" placeholder="搜索角色/资产/镜头" clearable size="small" style="width: 220px" />
      </div>
    </header>

    <div class="alBody">
      <div v-if="filteredLedger.length === 0" class="emptyWrap">
        <el-empty description="暂无资产调用记录">
          <template #default>
            <p class="emptyTip">Harness 执行时会自动记录每次角色锚定资产的调用。</p>
          </template>
        </el-empty>
      </div>

      <div v-else class="ledgerList">
        <div v-for="(entry, idx) in filteredLedger" :key="idx" class="ledgerItem">
          <div class="ledgerChar">
            <span class="charAvatar">{{ charNameOf(entry.characterId).charAt(0) }}</span>
            <span class="charName">{{ charNameOf(entry.characterId) }}</span>
          </div>
          <div class="ledgerAsset">
            <icon-link :size="14" aria-hidden="true" />
            <span>{{ entry.assetId }}</span>
          </div>
          <div class="ledgerShot">
            <icon-video :size="14" aria-hidden="true" />
            <span>{{ entry.shotId }}</span>
          </div>
          <el-tag size="small" :type="entry.outlet === 'overseas' ? 'success' : 'info'">
            {{ entry.outlet === "overseas" ? "海外调用" : "国内调用" }}
          </el-tag>
          <div class="ledgerAt">{{ formatTime(entry.at) }}</div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { IconLink, IconVideo } from "@tabler/icons-vue";
import { summarizeAssetCalls } from "@toonflow/world-state";
import { useWorldStateStore } from "@/stores/worldState";

const worldState = useWorldStateStore();
const searchKey = ref("");

const ledger = computed(() => worldState.state?.visual.assetLedger ?? []);
const callStats = computed(() => worldState.state ? summarizeAssetCalls(worldState.state) : { domestic: 0, overseas: 0 });

const filteredLedger = computed(() => {
  const key = searchKey.value.trim().toLowerCase();
  if (!key) return ledger.value;
  return ledger.value.filter(e =>
    e.assetId.toLowerCase().includes(key)
    || e.shotId.toLowerCase().includes(key)
    || charNameOf(e.characterId).toLowerCase().includes(key),
  );
});

function charNameOf(charId: string): string {
  return worldState.state?.visual.characters[charId]?.name
    ?? worldState.state?.space.characters[charId]?.name
    ?? charId;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
</script>

<style scoped lang="scss">
.assetLibraryPanel {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--el-bg-color-page);
}

.alHeader {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 16px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  flex-shrink: 0;
}

.alHeaderLeft {
  display: flex;
  align-items: center;
  gap: 8px;
}

.alTitle {
  font-size: 16px;
  font-weight: 600;
  margin: 0;
}

.alBody {
  flex: 1;
  overflow-y: auto;
  padding: 16px;
}

.emptyWrap {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.emptyTip {
  font-size: 13px;
  color: var(--el-text-color-placeholder);
  margin: 0;
}

.ledgerList {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ledgerItem {
  display: grid;
  grid-template-columns: 1fr 1.5fr 1fr 90px 120px;
  gap: 12px;
  align-items: center;
  padding: 10px 14px;
  background: var(--el-bg-color);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  font-size: 13px;
}

.ledgerChar {
  display: flex;
  align-items: center;
  gap: 8px;
}

.charAvatar {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  background: var(--el-color-primary-light-9);
  color: var(--el-color-primary);
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 600;
  font-size: 13px;
}

.charName {
  font-weight: 500;
}

.ledgerAsset, .ledgerShot {
  display: flex;
  align-items: center;
  gap: 4px;
  font-family: "Consolas", "Monaco", monospace;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ledgerAt {
  text-align: right;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}
</style>
