<template>
  <div class="genrePanel">
    <header class="goHeader">
      <div>
        <h2 class="goTitle">题材发行</h2>
        <p class="goSubtitle">20 个内置题材六维策略 · 自定义题材 · 一键分发 4 模块</p>
      </div>
      <el-button size="small" :icon="Clock" @click="historyVisible = true">分发历史</el-button>
    </header>

    <section class="goSection">
      <div class="filterRow">
        <el-select v-model="filterCategory" size="small" class="filterSelect" aria-label="分类筛选">
          <el-option v-for="item in genreCategories" :key="item" :label="`分类：${item}`" :value="item" />
        </el-select>
        <el-select v-model="filterPlatform" size="small" class="filterSelect" aria-label="平台筛选">
          <el-option v-for="item in genrePlatforms" :key="item" :label="`平台：${item}`" :value="item" />
        </el-select>
        <span class="filterCount">{{ filteredGenres.length }} 个题材</span>
      </div>
      <div class="genreGrid">
        <button v-for="genre in filteredGenres" :key="genre" type="button" class="genreCard" :class="{ active: selectedGenre === genre }" @click="selectedGenre = genre">
          {{ genre }}
        </button>
      </div>
    </section>

    <section v-if="selectedStrategy" class="goSection">
      <div class="sectionHeader">
        <h3>{{ selectedGenre }} · 六维发行策略</h3>
        <el-button size="small" type="primary" :icon="Promotion" :loading="dispatching" @click="dispatch">一键分发到排播/投流/舆情/竞品</el-button>
      </div>
      <div class="strategyGrid">
        <div v-for="item in strategyItems" :key="item.label" class="strategyCard">
          <span class="strategyLabel">{{ item.label }}</span>
          <p class="strategyText">{{ item.text }}</p>
        </div>
      </div>
    </section>

    <section class="goSection">
      <div class="sectionHeader">
        <h3>自定义题材</h3>
        <el-button size="small" :icon="Wand" :loading="generating" @click="generateCustom">AI 生成策略</el-button>
      </div>
      <el-input v-model="customGenre" size="small" placeholder="输入内置库没有的题材，如「赛博修仙」" class="customInput" />
      <el-alert type="info" :closable="false" show-icon title="AI 生成结果仅作策略参考，落库后可与内置题材一样筛选与分发。" />
    </section>

    <el-dialog v-model="historyVisible" title="分发历史" width="min(640px, calc(100vw - 32px))">
      <el-table :data="dispatchHistory" size="small" border empty-text="暂无分发记录">
        <el-table-column prop="title" label="分发" min-width="200" />
        <el-table-column label="时间" width="170">
          <template #default="{ row }">{{ new Date(row.createdAt).toLocaleString() }}</template>
        </el-table-column>
        <el-table-column label="目标" min-width="180">
          <template #default="{ row }">{{ (row.fields.targets as string[] ?? []).join("、") }}</template>
        </el-table-column>
      </el-table>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconWand as Wand, IconClock as Clock, IconSend as Promotion } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { requestAgentText, extractJsonBlock } from "@/lib/agentText";
import { addBusinessRecord, readBusinessRecords, type BusinessRecord } from "@/lib/businessRecords";
import { genreStrategies, genreCategories, genrePlatforms, type GenreStrategy } from "./strategyLib";

const dispatchTargets: { module: "schedule" | "traffic" | "crisis" | "rival"; label: string; key: keyof GenreStrategy }[] = [
  { module: "schedule", label: "档期排播", key: "schedule" },
  { module: "traffic", label: "投流分析", key: "traffic" },
  { module: "crisis", label: "舆情预警", key: "crisis" },
  { module: "rival", label: "竞品监测", key: "rival" },
];

const workspace = useWorkspaceStore();
const filterCategory = ref("全部");
const filterPlatform = ref("全部");
const selectedGenre = ref("");
const customGenre = ref("");
const generating = ref(false);
const dispatching = ref(false);
const historyVisible = ref(false);
const customStrategies = ref<Record<string, GenreStrategy>>({});
const dispatchHistory = ref<BusinessRecord[]>([]);

const allStrategies = computed(() => ({ ...genreStrategies, ...customStrategies.value }));

const filteredGenres = computed(() => Object.entries(allStrategies.value)
  .filter(([, strategy]) => filterCategory.value === "全部" || strategy.category === filterCategory.value)
  .filter(([, strategy]) => filterPlatform.value === "全部" || strategy.platforms.includes(filterPlatform.value))
  .map(([genre]) => genre));

const selectedStrategy = computed(() => selectedGenre.value ? allStrategies.value[selectedGenre.value] : undefined);

const strategyItems = computed(() => {
  const strategy = selectedStrategy.value;
  if (!strategy) return [];
  return [
    { label: "目标受众", text: strategy.audience },
    { label: "推荐平台", text: strategy.platforms.join("、") },
    { label: "排播策略", text: strategy.schedule },
    { label: "投流策略", text: strategy.traffic },
    { label: "舆情要点", text: strategy.crisis },
    { label: "竞品要点", text: strategy.rival },
  ];
});

async function generateCustom() {
  const genre = customGenre.value.trim();
  if (!genre) { ElMessage.warning("请输入题材名称"); return; }
  if (allStrategies.value[genre]) { ElMessage.info("该题材已存在，直接选中即可"); selectedGenre.value = genre; return; }
  generating.value = true;
  try {
    const answer = await requestAgentText([
      `为漫剧题材「${genre}」生成发行策略，输出 JSON，不要其他内容：`,
      '{"category":"现代|古代|幻想|其他 之一","audience":"目标受众一句话","platforms":["从 红果/番茄/抖音/快手/B站/小红书/豆瓣 中选 2 个"],"schedule":"排播策略一句话","traffic":"投流策略一句话","crisis":"舆情风险一句话","rival":"竞品要点一句话"}',
    ].join("\n"));
    const parsed = extractJsonBlock(answer) as GenreStrategy;
    if (!parsed.audience || !Array.isArray(parsed.platforms)) throw new Error("AI 返回的策略结构不完整");
    customStrategies.value = { ...customStrategies.value, [genre]: parsed };
    selectedGenre.value = genre;
    const directory = workspace.project?.directory;
    if (directory) await addBusinessRecord(directory, "genreOps", { title: `自定义题材：${genre}`, status: "done", fields: { type: "custom", genre, strategy: parsed } });
    ElMessage.success(`「${genre}」策略已生成并保存`);
  } catch (error) {
    ElMessage.error(`生成失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    generating.value = false;
  }
}

async function dispatch() {
  const directory = workspace.project?.directory;
  const strategy = selectedStrategy.value;
  if (!directory || !strategy || !selectedGenre.value) { ElMessage.warning("请先选择工作目录与题材"); return; }
  dispatching.value = true;
  const done: string[] = [];
  const failed: string[] = [];
  for (const target of dispatchTargets) {
    try {
      await addBusinessRecord(directory, target.module, {
        title: `题材发行 · ${selectedGenre.value} · ${target.label}`,
        status: "new",
        fields: { genre: selectedGenre.value, summary: strategy[target.key] as string },
      });
      done.push(target.label);
    } catch (error) {
      failed.push(`${target.label}：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (done.length) {
    await addBusinessRecord(directory, "genreOps", {
      title: `${selectedGenre.value} → ${done.length} 个模块`,
      status: "done",
      fields: { type: "dispatch", genre: selectedGenre.value, targets: done },
    });
    await loadRecords();
    ElMessage.success(`已分发到 ${done.join("、")} 收件箱`);
  }
  if (failed.length) ElMessage.warning(`未分发：${failed.join("；")}`);
  dispatching.value = false;
}

async function loadRecords() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    const records = await readBusinessRecords(directory, "genreOps");
    dispatchHistory.value = records.filter(record => record.fields.type === "dispatch").reverse();
    const custom: Record<string, GenreStrategy> = {};
    for (const record of records) {
      if (record.fields.type === "custom") custom[String(record.fields.genre)] = record.fields.strategy as GenreStrategy;
    }
    customStrategies.value = custom;
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

onMounted(loadRecords);
</script>

<style scoped lang="scss">
.genrePanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.goHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .goTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .goSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.goSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;

  h3 { margin: 0; font-size: 14px; }
  .sectionHeader { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
}

.filterRow { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.filterSelect { width: 150px; }
.filterCount { font-size: 12px; color: var(--el-text-color-secondary); }

.genreGrid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
  gap: 8px;

  .genreCard {
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid var(--el-border-color-light);
    background: transparent;
    font-size: 13px;
    cursor: pointer;
    color: var(--el-text-color-regular);

    &:hover { border-color: var(--el-color-primary); }
    &.active { background: var(--el-color-primary); border-color: var(--el-color-primary); color: #fff; }
  }
}

.strategyGrid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 8px;

  .strategyCard {
    padding: 10px 12px;
    border-radius: 8px;
    background: var(--el-fill-color-light);

    .strategyLabel { font-size: 12px; font-weight: 600; color: var(--el-color-primary); }
    .strategyText { margin: 4px 0 0; font-size: 12px; line-height: 1.6; color: var(--el-text-color-regular); }
  }
}

.customInput { max-width: 320px; }
</style>
