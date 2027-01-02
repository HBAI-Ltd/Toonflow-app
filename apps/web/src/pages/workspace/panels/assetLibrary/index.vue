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
        <el-select v-model="viewMode" size="small" aria-label="资产库视图模式" style="width: 120px">
          <el-option label="资产" value="assets" />
          <el-option label="调用台账" value="ledger" />
        </el-select>
        <el-button size="small" type="primary" :icon="Plus" @click="registerVisible = true">登记资产</el-button>
        <el-input v-model="searchKey" aria-label="搜索角色/资产/镜头" placeholder="搜索角色/资产/镜头" clearable size="small" style="width: 220px" />
      </div>
    </header>

    <div class="alBody assetScrollBody">
    <details class="exampleSection" open>
      <summary><strong>资产示例</strong><span>{{ exampleRoles.length }} 个角色 · {{ assetExamples.length }} 条其他示例 · 不进入真实台账 · 音频仅含设计说明</span></summary>
      <div class="exampleToolbar">
        <span class="exampleFilterLabel">分类</span>
        <div class="exampleFilters">
          <button v-for="category in assetCategories" :key="category.value" type="button" class="exampleFilterButton" :class="{ active: assetCategory === category.value }" :aria-pressed="assetCategory === category.value" @click="assetCategory = category.value">{{ category.label }}</button>
        </div>
      </div>
      <div v-if="filteredRoleExamples.length" class="roleExampleGrid">
        <exampleRoleCard v-for="role in filteredRoleExamples" :key="role.key" :role="role" />
      </div>
      <div v-if="filteredAssetExamples.length" class="assetExampleGrid">
        <article v-for="asset in filteredAssetExamples" :key="asset.name" class="assetExampleCard">
          <button v-if="asset.image" type="button" class="examplePortrait" :aria-label="`放大查看${asset.name}`" @click="previewAsset(asset)">
            <img :src="asset.image" :alt="`${asset.name}的 AI 示例资产`" loading="lazy" decoding="async" />
            <span class="exampleFormat">{{ asset.kind }}</span>
            <span class="exampleBadge">点击放大</span>
          </button>
          <div v-else class="exampleTextVisual">
            <span>{{ asset.kind }}</span>
            <strong>{{ asset.visualTitle }}</strong>
            <small>{{ asset.visualSubtitle }}</small>
          </div>
          <div class="exampleCardBody">
            <div class="exampleTitle"><strong>{{ asset.name }}</strong><span>{{ asset.genre }}</span></div>
            <p>{{ asset.description }}</p>
            <pre v-if="asset.content" class="exampleTextContent">{{ asset.content }}</pre>
            <code class="examplePath">{{ asset.path }}</code>
            <div class="exampleTags"><span v-for="tag in asset.tags" :key="tag">{{ tag }}</span></div>
          </div>
        </article>
      </div>
      <div v-if="!filteredRoleExamples.length && !filteredAssetExamples.length" class="exampleEmpty">该分类暂无示例，请切换其他分类。</div>
    </details>

    <details class="exampleSection" open>
      <summary><strong>内置图像素材库</strong><span>{{ builtinAssets.length }} 条（26 角色 · 27 场景 · 1 封面）· 不进入真实台账</span></summary>
      <div class="exampleToolbar">
        <span class="exampleFilterLabel">分类</span>
        <div class="exampleFilters">
          <button v-for="category in builtinCategories" :key="category.value" type="button" class="exampleFilterButton" :class="{ active: builtinCategory === category.value }" :aria-pressed="builtinCategory === category.value" @click="builtinCategory = category.value">{{ category.label }}</button>
        </div>
      </div>
      <div class="assetExampleGrid">
        <article v-for="asset in filteredBuiltinAssets" :key="asset.id" class="assetExampleCard">
          <button type="button" class="examplePortrait" :aria-label="`放大查看${asset.name}`" @click="previewBuiltinAsset(asset)">
            <img :src="asset.image" :alt="`${asset.name}的内置图像素材`" loading="lazy" decoding="async" />
            <span class="exampleFormat">{{ asset.kind }}</span>
            <span class="exampleBadge">点击放大</span>
          </button>
          <div class="exampleCardBody">
            <div class="exampleTitle"><strong>{{ asset.name }}</strong><span>{{ asset.genre }}</span></div>
            <p>{{ asset.description }}</p>
            <div class="exampleTags"><span v-for="tag in asset.tags" :key="tag">{{ tag }}</span></div>
          </div>
        </article>
      </div>
    </details>

    <div v-if="viewMode === 'ledger'" class="ledgerContent">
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
    <div v-else class="assetContent">
      <div class="assetFilters">
        <el-select v-model="assetKindFilter" size="small" clearable aria-label="按资产类型筛选" placeholder="资产类型" style="width: 140px">
          <el-option label="角色基图" value="characterBase" />
          <el-option label="三视图" value="threeView" />
          <el-option label="表情拆分图" value="expression" />
          <el-option label="场景图" value="sceneImage" />
        </el-select>
        <el-select v-model="assetStatusFilter" size="small" clearable aria-label="按资产状态筛选" placeholder="状态" style="width: 120px">
          <el-option label="已登记" value="registered" />
          <el-option label="已生成" value="generated" />
          <el-option label="过期" value="stale" />
          <el-option label="失败" value="failed" />
        </el-select>
      </div>
      <el-table v-if="filteredAssets.length" :data="filteredAssets" size="small" border>
        <el-table-column prop="kind" label="类型" width="110" />
        <el-table-column prop="ownerId" label="归属" width="120" show-overflow-tooltip />
        <el-table-column prop="path" label="路径" min-width="220" show-overflow-tooltip />
        <el-table-column prop="semantic" label="语义" width="100" />
        <el-table-column prop="status" label="状态" width="100" />
        <el-table-column label="登记时间" width="170">
          <template #default="{ row }">{{ row.registeredAt ? formatTime(row.registeredAt) : "—" }}</template>
        </el-table-column>
        <el-table-column label="引用镜头" width="90">
          <template #default="{ row }">{{ countReferences(row.id) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="220">
          <template #default="{ row }">
            <el-button size="small" text @click="showReferences(row)">引用详情</el-button>
            <el-button v-if="row.status === 'stale'" size="small" text type="success" @click="resolveStale(row)">复核通过</el-button>
            <el-button size="small" text @click="fillAsset(row)">补齐</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-else description="当前筛选下没有资产" />
    </div>
    </div>
    <el-dialog v-model="assetPreviewVisible" :title="assetPreviewTitle" width="min(1000px, calc(100vw - 32px))" append-to-body>
      <img class="examplePreviewImage" :src="assetPreviewImage" :alt="assetPreviewTitle" />
    </el-dialog>
    <assetRegisterDialog v-model="registerVisible" />
  </div>
</template>

<script setup lang="ts">
import { computed, inject, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconLink, IconVideo, IconPlus as Plus } from "@tabler/icons-vue";
import { countAssetReferences, summarizeAssetCalls } from "@toonflow/world-state";
import { useWorldStateStore } from "@/stores/worldState";
import { exampleRoles } from "@/lib/exampleRoles";
import { builtinAssets, builtinAssetCategoryLabels, type BuiltinAsset, type BuiltinAssetCategory } from "@/lib/builtinAssets";
import cityAlleyScene from "@/assets/examples/cityAlleySceneValid.jpg";
import qingyunMountainScene from "@/assets/examples/qingyunMountainScene.jpg";
import silentEvidenceCover from "@/assets/examples/silentEvidenceCover.jpg";
import cloudPatternKeyProp from "@/assets/examples/cloudPatternKeyProp.jpg";
import exampleRoleCard from "@/components/exampleRoleCard.vue";
import assetRegisterDialog from "./assetRegisterDialog.vue";

const worldState = useWorldStateStore();
const searchKey = ref("");
const registerVisible = ref(false);
type AssetViewMode = "assets" | "ledger";
const viewMode = ref<AssetViewMode>("ledger");
const assetKindFilter = ref("");
const assetStatusFilter = ref("");
const allAssets = computed(() => Object.values(worldState.state?.visual.assets ?? {}));
const filteredAssets = computed(() => allAssets.value.filter(asset =>
  (!assetKindFilter.value || asset.kind === assetKindFilter.value)
  && (!assetStatusFilter.value || asset.status === assetStatusFilter.value)));

interface AssetExample {
  name: string;
  genre: string;
  kind: string;
  category: string;
  image?: string;
  description: string;
  path: string;
  tags: string[];
  visualTitle?: string;
  visualSubtitle?: string;
  content?: string;
}

const assetExamples: AssetExample[] = [
  {
    name: "雨夜旧城·巷道",
    genre: "都市悬疑",
    kind: "场景图",
    category: "scene",
    image: cityAlleyScene,
    description: "潮湿路面、霓虹反光和纵深巷道，适用于追逐、偶遇与调查场景。",
    path: "examples/scenes/rainyCityAlley.jpg",
    tags: ["夜景", "霓虹", "16:9"],
  },
  {
    name: "青云山·山门",
    genre: "古风仙侠",
    kind: "场景图",
    category: "scene",
    image: qingyunMountainScene,
    description: "云雾、石阶、远山与宗门殿宇，适用于拜师、上山和世界观交代镜头。",
    path: "examples/scenes/qingyunMountain.jpg",
    tags: ["晨景", "云海", "16:9"],
  },
  {
    name: "《无声证物》·概念海报",
    genre: "悬疑",
    kind: "封面海报",
    category: "cover",
    image: silentEvidenceCover,
    description: "证物室中的女法医与冷蓝轮廓光。此图不含剧名文字，便于后续排版。",
    path: "examples/covers/silentEvidenceConcept.jpg",
    tags: ["竖版", "无字底图", "概念海报"],
  },
  {
    name: "云纹铜钥匙",
    genre: "民国 / 古风",
    kind: "道具图",
    category: "prop",
    image: cloudPatternKeyProp,
    description: "云纹铜钥与暗红流苏，可作为旧宅密室、遗产线索或关键证物的视觉锚点。",
    path: "examples/props/cloudPatternKey.jpg",
    tags: ["关键证物", "单体道具", "方形"],
  },
  {
    name: "雨夜巷道·环境声设计",
    genre: "都市悬疑",
    kind: "BGM / 音效",
    category: "audio",
    description: "示例仅提供声音层次与使用位置，没有附带音频文件，也不提供试听或下载。",
    path: "examples/audio/rainyAlleyCue.md（设计说明，非音频）",
    tags: ["未附音频", "环境声", "无版权音乐声明"],
    visualTitle: "雨声 · 远车 · 脚步",
    visualSubtitle: "音频设计示例 / 00:00—00:30",
    content: "00:00–00:08  细雨与远处车流，建立空镜\n00:08–00:18  脚步声由远及近，加入轻微积水声\n00:18–00:30  脚步停下，低频氛围进入，保留悬念",
  },
  {
    name: "仙侠山门·氛围音乐提示",
    genre: "古风仙侠",
    kind: "BGM 设计",
    category: "audio",
    description: "用于定义配器、情绪和节奏的文本示例，不代表已经生成或获得音乐授权。",
    path: "examples/audio/qingyunMountainCue.md（设计说明，非音频）",
    tags: ["未附音频", "古筝 / 箫 / 弦乐", "渐强"],
    visualTitle: "云海 · 钟声 · 弦乐",
    visualSubtitle: "配乐提示示例 / 建议 45 秒",
    content: "开头：洞箫单音与很轻的风声，留白\n中段：古筝分解和弦加入，弦乐缓慢铺开\n结尾：远处钟声后收束，不使用强烈鼓点",
  },
  {
    name: "角色一致性·三视图提示词",
    genre: "通用",
    kind: "提示词配方",
    category: "prompt",
    description: "用于整理角色设定的提示词结构示例；实际生成仍需在所属生成工具中配置并确认费用。",
    path: "examples/prompts/characterTurnaround.txt",
    tags: ["角色一致性", "三视图", "可复制文本"],
    visualTitle: "主体 + 服装 + 视角 + 光线",
    visualSubtitle: "提示词结构示例",
    content: "同一角色，正面、侧面、背面全身三视图，中性站姿；保持脸型、发型、服装、配饰和比例一致；纯色背景，均匀棚拍光，高清角色设定图；不要文字、标签、边框和水印。",
  },
  {
    name: "悬疑场景·镜头提示词",
    genre: "悬疑",
    kind: "提示词配方",
    category: "prompt",
    description: "把剧情功能转化为环境、构图和光线约束的文本示例，不自动调用模型。",
    path: "examples/prompts/suspenseAlleyShot.txt",
    tags: ["场景", "电影感", "可复制文本"],
    visualTitle: "剧情目的 → 空间 → 镜头 → 光",
    visualSubtitle: "镜头氛围提示示例",
    content: "雨夜旧城区巷道，潮湿地面反射霓虹，纵深构图，远处有模糊人影但不露出正脸；低饱和冷青色，少量暖光，手持镜头的轻微呼吸感；重点表现跟踪时的压迫与不确定，不出现血腥画面。",
  },
];

const assetCategories = [
  { label: "全部", value: "all" },
  { label: "人物角色", value: "character" },
  { label: "场景素材", value: "scene" },
  { label: "封面海报", value: "cover" },
  { label: "道具素材", value: "prop" },
  { label: "BGM 音效", value: "audio" },
  { label: "提示词配方", value: "prompt" },
];
const assetCategory = ref("all");
const filteredRoleExamples = computed(() => assetCategory.value === "all" || assetCategory.value === "character" ? exampleRoles : []);
const filteredAssetExamples = computed(() => assetCategory.value === "all"
  ? assetExamples
  : assetExamples.filter(asset => asset.category === assetCategory.value));
const assetPreviewVisible = ref(false);
const assetPreviewImage = ref("");
const assetPreviewTitle = ref("");
const builtinCategories = (Object.keys(builtinAssetCategoryLabels) as ("all" | BuiltinAssetCategory)[]).map(value => ({ label: builtinAssetCategoryLabels[value], value }));
const builtinCategory = ref<"all" | BuiltinAssetCategory>("all");
const filteredBuiltinAssets = computed(() => builtinCategory.value === "all"
  ? builtinAssets
  : builtinAssets.filter(asset => asset.category === builtinCategory.value));

function previewAsset(asset: AssetExample) {
  if (!asset.image) return;
  assetPreviewImage.value = asset.image;
  assetPreviewTitle.value = `${asset.name}（AI 示例）`;
  assetPreviewVisible.value = true;
}

function previewBuiltinAsset(asset: BuiltinAsset) {
  assetPreviewImage.value = asset.image;
  assetPreviewTitle.value = `${asset.name}（内置图像素材）`;
  assetPreviewVisible.value = true;
}

const switchWorkspacePanel = inject<((panel: string, tab?: string) => Promise<boolean>) | undefined>("switchWorkspacePanel", undefined);

function countReferences(assetId: unknown) {
  const state = worldState.state;
  return state ? countAssetReferences(state, String(assetId ?? "")) : 0;
}

async function showReferences(row: Record<string, unknown>) {
  const state = worldState.state;
  if (!state) return;
  const id = String(row.id ?? "");
  const shotIds = Object.values(state.visual.shotVideos)
    .filter(video => video.inputAssets.includes(id))
    .map(video => video.shotId);
  await ElMessageBox.alert(shotIds.length ? `引用镜头：${shotIds.join("、")}` : "暂无镜头引用该资产", "引用详情");
}

function resolveStale(row: Record<string, unknown>) {
  try {
    worldState.resolveAssetStale(String(row.id ?? ""));
    ElMessage.success("资产已复核");
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "复核失败");
  }
}

function fillAsset(row: Record<string, unknown>) {
  const kind = String(row.kind ?? "");
  const panel = kind === "sceneImage" ? "assetLibrary" : kind === "characterBase" ? "roleCenter" : "canvas";
  void switchWorkspacePanel?.(panel);
}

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
  flex-wrap: wrap;
  gap: 8px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  flex-shrink: 0;
}

.alHeaderLeft {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.alHeaderRight {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
}

.alTitle {
  font-size: 16px;
  font-weight: 600;
  margin: 0;
}

.alBody {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 16px 16px 48px;
}

.assetScrollBody {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.ledgerContent,
.assetContent {
  min-width: 0;
}

.exampleSection {
  flex-shrink: 0;
  margin: 0;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 10px;
  overflow: hidden;
  background: var(--el-bg-color);

  summary {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    padding: 11px 14px;
    cursor: pointer;

    strong { font-size: 14px; }
    span { font-size: 12px; color: var(--el-text-color-secondary); }
  }
}

.exampleToolbar {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 0 14px 12px;
}

.exampleFilterLabel {
  flex-shrink: 0;
  padding-top: 6px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.exampleFilters {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.exampleFilterButton {
  padding: 5px 12px;
  border: 1px solid var(--el-border-color);
  border-radius: 999px;
  color: var(--el-text-color-regular);
  background: var(--el-fill-color-blank);
  font-size: 12px;
  cursor: pointer;

  &:hover { color: var(--el-color-primary); border-color: var(--el-color-primary-light-5); }
  &.active { color: #fff; border-color: var(--el-color-primary); background: var(--el-color-primary); }
  &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
}

.exampleEmpty {
  margin: 0 12px 12px;
  padding: 22px 12px;
  border: 1px dashed var(--el-border-color);
  border-radius: 8px;
  text-align: center;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.roleExampleGrid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 12px;
  padding: 0 12px 12px;
}

.assetExampleGrid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 12px;
  padding: 0 12px 12px;
}

.assetExampleCard {
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  background: var(--el-bg-color-page);
}

.examplePortrait {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  padding: 0;
  border: 0;
  overflow: hidden;
  background: var(--el-fill-color-light);
  cursor: zoom-in;

  img { width: 100%; height: 100%; object-fit: contain; background: #eef1f4; }
  &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -3px; }
  .exampleFormat, .exampleBadge {
    position: absolute;
    top: 10px;
    padding: 3px 7px;
    border-radius: 4px;
    color: #fff;
    background: rgb(15 23 42 / 72%);
    font-size: 11px;
    pointer-events: none;
  }
  .exampleFormat { left: 10px; }
  .exampleBadge { right: 10px; }
}

.exampleTextVisual {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 10px;
  min-height: 170px;
  padding: 24px;
  color: #e2e8f0;
  background: linear-gradient(135deg, #172554, #0f172a 70%);

  span { align-self: flex-start; padding: 3px 7px; border-radius: 4px; background: rgb(255 255 255 / 12%); font-size: 11px; }
  strong { font-size: 18px; line-height: 1.5; }
  small { color: #94a3b8; line-height: 1.6; }
}

.exampleTextContent {
  margin: 10px 0 0;
  padding: 10px;
  border-radius: 6px;
  color: var(--el-text-color-regular);
  background: var(--el-fill-color-light);
  font-family: inherit;
  font-size: 12px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.examplePreviewImage {
  display: block;
  width: 100%;
  max-height: 72vh;
  object-fit: contain;
  background: var(--el-fill-color-light);
}

.exampleCardBody {
  padding: 13px;

  p { margin: 7px 0 0; font-size: 12px; line-height: 1.65; color: var(--el-text-color-regular); }
}

.exampleTitle {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;

  strong { font-size: 15px; color: var(--el-text-color-primary); }
  span { flex-shrink: 0; font-size: 12px; color: var(--el-color-primary); }
}

.examplePath {
  display: block;
  margin-top: 10px;
  overflow-wrap: anywhere;
  font-size: 11px;
  color: var(--el-text-color-secondary);
}

.exampleTags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;

  span { padding: 2px 7px; border-radius: 4px; background: var(--el-fill-color-light); font-size: 11px; color: var(--el-text-color-secondary); }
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
