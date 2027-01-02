<template>
  <div class="worldStatePanel">
    <header class="wsHeader">
      <div class="wsHeaderLeft">
        <h2 class="wsTitle">世界状态</h2>
        <el-tag v-if="ws?.projectName" size="small" type="primary">{{ ws.projectName }}</el-tag>
        <el-tag v-if="!ws" size="small" type="info">未加载</el-tag>
      </div>
      <div class="wsHeaderRight">
        <el-tag v-if="ws" size="small" :type="consistencySummary.level">{{ consistencySummary.label }}</el-tag>
        <el-button v-if="ws" size="small" text :icon="IconRefresh" @click="worldState.runConsistency()">一致性检查</el-button>
        <el-button v-if="ws" size="small" text :icon="IconDeviceFloppy" :loading="worldState.saving" @click="saveWorldState">保存</el-button>
      </div>
    </header>

    <el-alert
      v-if="worldState.loadError"
      class="wsLoadError"
      type="error"
      :closable="false"
      show-icon
      :title="worldState.loadError">
      <el-button size="small" :loading="worldState.loading" @click="reloadWorldState">重新加载</el-button>
    </el-alert>

    <div class="wsBody">
      <!-- 空间层 -->
      <el-card class="layerCard" shadow="never">
        <template #header>
          <div class="cardHeader">
            <div class="cardTitle">
              <icon-box :size="18" />
              <span>空间层</span>
            </div>
            <el-tag size="small" type="info">{{ sceneCount }} 场景 · {{ spaceCharCount }} 角色 · {{ timeline.length }} 时间点</el-tag>
          </div>
        </template>

        <div v-if="!spaceLayer" class="emptyHint">World State 未加载</div>
        <div v-else class="layerContent">
          <!-- 场景列表 -->
          <div class="section">
            <h4 class="sectionTitle">场景</h4>
            <div v-if="sceneList.length === 0" class="emptyHint">暂无场景</div>
            <div v-else class="sceneGrid">
              <div v-for="scene in sceneList" :key="scene.id" class="sceneItem">
                <div class="sceneName">{{ scene.name }}</div>
                <div class="sceneCoord">
                  原点 ({{ scene.origin.x }}, {{ scene.origin.y }}, {{ scene.origin.z }})
                </div>
                <div class="sceneBounds">
                  边界 Y: {{ scene.bounds.min.y }} → {{ scene.bounds.max.y }}
                </div>
              </div>
            </div>
          </div>

          <!-- 空间角色 -->
          <div class="section">
            <h4 class="sectionTitle">角色站位</h4>
            <div v-if="spaceCharList.length === 0" class="emptyHint">暂无角色站位</div>
            <div v-else class="charGrid">
              <div v-for="char in spaceCharList" :key="char.id" class="charItem">
                <div class="charName">{{ char.name }}</div>
                <div class="charPos">
                  位置 ({{ char.position.x }}, {{ char.position.y }}, {{ char.position.z }})
                </div>
                <div class="charScene">首次出场: {{ sceneNameOf(char.firstSceneId) }}</div>
              </div>
            </div>
          </div>
        </div>
      </el-card>

      <!-- 视觉层 -->
      <el-card class="layerCard" shadow="never">
        <template #header>
          <div class="cardHeader">
            <div class="cardTitle">
              <icon-palette :size="18" />
              <span>视觉层</span>
            </div>
            <el-tag size="small" type="info">{{ visualCharCount }} 角色 · {{ ledgerCount }} 资产调用</el-tag>
          </div>
        </template>

        <div v-if="!visualLayer" class="emptyHint">World State 未加载</div>
        <div v-else class="layerContent">
          <div v-if="visualCharList.length === 0" class="emptyHint">暂无视觉角色</div>
          <div v-else class="visualCharGrid">
            <div v-for="char in visualCharList" :key="char.id" class="visualCharItem" :class="{ frozen: char.frozen }">
              <div class="vcHeader">
                <span class="vcName">{{ char.name }}</span>
                <el-tag v-if="char.frozen" size="small" type="success">已冻结</el-tag>
                <el-tag v-else size="small" type="warning">未冻结</el-tag>
              </div>
              <div class="vcMeta">
                <span>参考图 {{ char.referenceImages.length }}</span>
                <span>锚定资产 {{ char.anchorAssets.length }}</span>
              </div>
              <div v-if="char.consistencyScore != null" class="vcScore" :class="scoreClass(char.consistencyScore)">
                一致性 {{ char.consistencyScore }}
              </div>
              <div class="vcActions">
                <el-button v-if="char.frozen" size="small" text type="warning" @click="worldState.unfreezeCharacter(char.id)">解冻</el-button>
                <el-button v-else size="small" text type="success" @click="worldState.freezeCharacter(char.id)">冻结</el-button>
              </div>
            </div>
          </div>
        </div>
      </el-card>

      <!-- 叙事层 -->
      <el-card class="layerCard narrativeCard" shadow="never">
        <template #header>
          <div class="cardHeader">
            <div class="cardTitle">
              <icon-book :size="18" />
              <span>叙事层</span>
            </div>
            <div class="narrativeStats">
              <el-tag size="small" :type="foreshadowStats.stale > 0 ? 'danger' : 'info'">伏笔 {{ foreshadowStats.total }} · 悬置 {{ foreshadowStats.stale }}</el-tag>
            </div>
          </div>
        </template>

        <div v-if="!narrativeLayer" class="emptyHint">World State 未加载</div>
        <div v-else class="layerContent">
          <!-- 故事圣经 -->
          <div class="section">
            <h4 class="sectionTitle">故事圣经</h4>
            <div class="bibleGrid">
              <div class="bibleBlock">
                <div class="bibleLabel">世界规则</div>
                <div v-if="bible.worldRules.length === 0" class="emptyHint small">暂无</div>
                <ul v-else class="bibleList">
                  <li v-for="(rule, i) in bible.worldRules" :key="i">{{ rule }}</li>
                </ul>
              </div>
              <div class="bibleBlock">
                <div class="bibleLabel">视觉母题</div>
                <div v-if="bible.visualMotifs.length === 0" class="emptyHint small">暂无</div>
                <ul v-else class="bibleList">
                  <li v-for="(m, i) in bible.visualMotifs" :key="i">{{ m }}</li>
                </ul>
              </div>
              <div class="bibleBlock">
                <div class="bibleLabel">禁止变化</div>
                <div v-if="bible.forbiddenChanges.length === 0" class="emptyHint small">暂无</div>
                <ul v-else class="bibleList forbidden">
                  <li v-for="(f, i) in bible.forbiddenChanges" :key="i">{{ f }}</li>
                </ul>
              </div>
              <div class="bibleBlock">
                <div class="bibleLabel">角色弧光</div>
                <div v-if="arcEntries.length === 0" class="emptyHint small">暂无</div>
                <div v-else class="arcList">
                  <div v-for="(arc, charId) in bible.characterArcs" :key="charId" class="arcItem">
                    <span class="arcChar">{{ charNameOf(charId) }}</span>
                    <span class="arcTarget">→ {{ arc.target }}</span>
                    <el-progress :percentage="arc.currentProgress" :stroke-width="4" :show-text="false" />
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- 伏笔生命周期 -->
          <div class="section">
            <h4 class="sectionTitle">伏笔生命周期</h4>
            <div v-if="foreshadowList.length === 0" class="emptyHint">暂无伏笔</div>
            <div v-else class="foreshadowList">
              <div v-for="f in foreshadowList" :key="f.id" class="foreshadowItem" :class="'fs-' + f.status">
                <div class="fsDesc">{{ f.description }}</div>
                <div class="fsMeta">
                  <el-tag size="small" :type="foreshadowTagType(f.status)">{{ foreshadowLabel(f.status) }}</el-tag>
                  <span>埋于第 {{ f.plantedEpisode }} 集</span>
                  <span v-if="f.plannedPayoffEpisode != null">· 计划回收第 {{ f.plannedPayoffEpisode }} 集</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </el-card>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { ElMessage } from "element-plus";
import { IconBox, IconPalette, IconBook, IconRefresh, IconDeviceFloppy } from "@tabler/icons-vue";
import { useWorldStateStore } from "@/stores/worldState";
import { findStaleForeshadowing, type Foreshadowing } from "@toonflow/world-state";

const worldState = useWorldStateStore();

function worldStateErrorMessage(error: unknown) {
  return error instanceof SyntaxError
    ? "worldState.json 不是有效 JSON，请先修复或备份该文件后重新加载"
    : error instanceof Error ? error.message : String(error);
}

async function reloadWorldState() {
  try {
    await worldState.load();
  } catch (error) {
    // 错误已持久显示在页面内，避免重复 toast。
    console.warn("World State 重新加载失败", error);
  }
}

async function saveWorldState() {
  try {
    await worldState.saveNow();
  } catch (error) {
    ElMessage.error(`World State 保存失败：${worldStateErrorMessage(error)}`);
  }
}

const ws = computed(() => worldState.state);
const spaceLayer = computed(() => ws.value?.space);
const visualLayer = computed(() => ws.value?.visual);
const narrativeLayer = computed(() => ws.value?.narrative);
const bible = computed(() => narrativeLayer.value?.storyBible ?? { worldRules: [], visualMotifs: [], forbiddenChanges: [], characterArcs: {} });

const sceneList = computed(() => Object.values(spaceLayer.value?.scenes ?? {}));
const spaceCharList = computed(() => Object.values(spaceLayer.value?.characters ?? {}));
const visualCharList = computed(() => Object.values(visualLayer.value?.characters ?? {}));
const foreshadowList = computed(() => narrativeLayer.value?.foreshadowing ?? []);
const timeline = computed(() => spaceLayer.value?.timeline ?? []);

const sceneCount = computed(() => sceneList.value.length);
const spaceCharCount = computed(() => spaceCharList.value.length);
const visualCharCount = computed(() => visualCharList.value.length);
const ledgerCount = computed(() => visualLayer.value?.assetLedger.length ?? 0);

const arcEntries = computed(() => Object.entries(bible.value.characterArcs));

const consistencySummary = computed(() => {
  const issues = worldState.issues;
  const red = issues.filter(i => i.level === "red").length;
  const yellow = issues.filter(i => i.level === "yellow").length;
  if (red > 0) return { level: "danger" as const, label: `红线 ${red}` };
  if (yellow > 0) return { level: "warning" as const, label: `黄线 ${yellow}` };
  if (issues.length === 0 && ws.value) return { level: "success" as const, label: "一致" };
  return { level: "info" as const, label: "未检查" };
});

const foreshadowStats = computed(() => {
  const total = foreshadowList.value.length;
  const stale = ws.value ? findStaleForeshadowing(ws.value).length : 0;
  return { total, stale };
});

function sceneNameOf(sceneId: string): string {
  return spaceLayer.value?.scenes[sceneId]?.name ?? sceneId;
}

function charNameOf(charId: string): string {
  return visualLayer.value?.characters[charId]?.name
    ?? spaceLayer.value?.characters[charId]?.name
    ?? charId;
}

function foreshadowLabel(status: Foreshadowing["status"]): string {
  return { planted: "已埋", developing: "发展中", paidOff: "已回收", abandoned: "已放弃" }[status];
}

function foreshadowTagType(status: Foreshadowing["status"]): "info" | "warning" | "success" | "primary" {
  const map: Record<Foreshadowing["status"], "info" | "warning" | "success" | "primary"> = { planted: "info", developing: "warning", paidOff: "success", abandoned: "primary" };
  return map[status];
}

function scoreClass(score: number): string {
  if (score >= 90) return "score-high";
  if (score >= 70) return "score-mid";
  return "score-low";
}
</script>

<style scoped lang="scss">
.worldStatePanel {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--el-bg-color-page);
}

.wsHeader {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 16px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  flex-shrink: 0;
}

.wsHeaderLeft {
  display: flex;
  align-items: center;
  gap: 8px;
}

.wsTitle {
  font-size: 16px;
  font-weight: 600;
  margin: 0;
}

.wsHeaderRight {
  display: flex;
  align-items: center;
  gap: 8px;
}

.wsLoadError {
  margin: 12px 16px 0;
  flex-shrink: 0;

  :deep(.el-alert__content) {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }
}

.wsBody {
  flex: 1;
  overflow-y: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.layerCard {
  border-radius: 8px;

  :deep(.el-card__header) {
    padding: 10px 16px;
    background: var(--el-fill-color-lighter);
  }

  :deep(.el-card__body) {
    padding: 16px;
  }
}

.cardHeader {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.cardTitle {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
}

.layerContent {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.sectionTitle {
  font-size: 13px;
  font-weight: 600;
  margin: 0 0 8px;
  color: var(--el-text-color-secondary);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.emptyHint {
  padding: 12px;
  background: var(--el-fill-color-lighter);
  border-radius: 6px;
  font-size: 13px;
  color: var(--el-text-color-placeholder);
  text-align: center;

  &.small {
    padding: 6px;
    font-size: 12px;
  }
}

.sceneGrid, .charGrid, .visualCharGrid {
  display: grid;
  gap: 8px;
}

.sceneGrid {
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
}

.charGrid {
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
}

.sceneItem, .charItem {
  padding: 10px 12px;
  background: var(--el-fill-color-blank);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
}

.sceneName, .charName {
  font-weight: 600;
  font-size: 13px;
  margin-bottom: 4px;
}

.sceneCoord, .sceneBounds, .charPos, .charScene {
  font-size: 11px;
  color: var(--el-text-color-secondary);
  font-family: "Consolas", "Monaco", monospace;
}

.visualCharGrid {
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
}

.visualCharItem {
  padding: 12px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  background: var(--el-fill-color-blank);
  transition: border-color 0.2s;

  &.frozen {
    border-color: var(--el-color-success-light-5);
    background: var(--el-color-success-light-9);
  }
}

.vcHeader {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 6px;
}

.vcName {
  font-weight: 600;
  font-size: 14px;
}

.vcMeta {
  display: flex;
  gap: 12px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.vcScore {
  margin-top: 6px;
  font-size: 12px;
  font-weight: 500;

  &.score-high { color: var(--el-color-success-dark-2); }
  &.score-mid { color: var(--el-color-warning-dark-2); }
  &.score-low { color: var(--el-color-danger-dark-2); }
}

.vcActions {
  margin-top: 8px;
  display: flex;
  justify-content: flex-end;
}

// ===== 叙事层 =====

.bibleGrid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 12px;
}

.bibleBlock {
  padding: 10px 12px;
  background: var(--el-fill-color-blank);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
}

.bibleLabel {
  font-size: 12px;
  font-weight: 600;
  color: var(--el-text-color-secondary);
  margin-bottom: 6px;
  text-transform: uppercase;
}

.bibleList {
  margin: 0;
  padding-left: 16px;
  font-size: 13px;
  line-height: 1.6;

  &.forbidden li {
    color: var(--el-color-danger);
  }
}

.arcList {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.arcItem {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.arcChar {
  font-weight: 600;
  font-size: 13px;
}

.arcTarget {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.foreshadowList {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.foreshadowItem {
  padding: 10px 12px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;

  &.fs-planted { border-left: 3px solid var(--el-color-info); }
  &.fs-developing { border-left: 3px solid var(--el-color-warning); }
  &.fs-paidOff { border-left: 3px solid var(--el-color-success); }
  &.fs-abandoned { border-left: 3px solid var(--el-color-danger); opacity: 0.7; }
}

.fsDesc {
  font-size: 13px;
  font-weight: 500;
  margin-bottom: 4px;
}

.fsMeta {
  display: flex;
  gap: 8px;
  align-items: center;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
</style>
