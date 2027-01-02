<template>
  <div class="growthHub">
    <el-tabs v-model="activeTab" class="hubTabs">
      <el-tab-pane label="投流分析" name="traffic"><trafficPanel v-if="loadedTabs.has('traffic')" /></el-tab-pane>
      <el-tab-pane label="内容消费" name="consumption"><consumptionPanel v-if="loadedTabs.has('consumption')" /></el-tab-pane>
      <el-tab-pane label="观众洞察" name="audience"><audiencePanel v-if="loadedTabs.has('audience')" /></el-tab-pane>
      <el-tab-pane label="粉丝互动" name="fans"><fansPanel v-if="loadedTabs.has('fans')" /></el-tab-pane>
      <el-tab-pane label="舆情预警" name="crisis"><crisisPanel v-if="loadedTabs.has('crisis')" /></el-tab-pane>
      <el-tab-pane label="竞品监测" name="rival"><rivalPanel v-if="loadedTabs.has('rival')" /></el-tab-pane>
      <el-tab-pane label="账号矩阵" name="accountMatrix"><accountMatrixPanel v-if="loadedTabs.has('accountMatrix')" /></el-tab-pane>
      <el-tab-pane label="灵感选题" name="idea"><ideaPanel v-if="loadedTabs.has('idea')" /></el-tab-pane>
      <el-tab-pane label="档期排播" name="schedule"><schedulePanel v-if="loadedTabs.has('schedule')" /></el-tab-pane>
      <el-tab-pane label="题材发行" name="genreOps"><genreOpsPanel v-if="loadedTabs.has('genreOps')" /></el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import { ElMessage } from "element-plus";
import trafficPanel from "./traffic/index.vue";
import consumptionPanel from "./consumption/index.vue";
import audiencePanel from "./audience/index.vue";
import fansPanel from "./fans/index.vue";
import crisisPanel from "./crisis/index.vue";
import rivalPanel from "./rival/index.vue";
import accountMatrixPanel from "./accountMatrix/index.vue";
import ideaPanel from "./idea/index.vue";
import schedulePanel from "./schedule/index.vue";
import genreOpsPanel from "./genreOps/index.vue";

const props = defineProps<{ initialTab?: string }>();
// ACT: tabNames 必须与模板 el-tab-pane name 一一同步。
const tabNames = ["traffic", "consumption", "audience", "fans", "crisis", "rival", "accountMatrix", "idea", "schedule", "genreOps"] as const;
const initialTab = typeof props.initialTab === "string" && (tabNames as readonly string[]).includes(props.initialTab)
  ? props.initialTab : "traffic";
// 与 complianceHub 一致：Tab 首次激活才挂载，之后保留实例。
const activeTab = ref(initialTab);
const loadedTabs = ref(new Set([initialTab]));
if (props.initialTab && initialTab !== props.initialTab) ElMessage.info("未找到对应子页，已打开运营增长");
watch(activeTab, tab => { loadedTabs.value.add(tab); loadedTabs.value = new Set(loadedTabs.value); });
watch(() => props.initialTab, tab => {
  if (!tab) return;
  const target = (tabNames as readonly string[]).includes(tab) ? tab : "traffic";
  if (target !== tab) ElMessage.info("未找到对应子页，已打开运营增长");
  activeTab.value = target;
  loadedTabs.value.add(target);
  loadedTabs.value = new Set(loadedTabs.value);
});
</script>

<style scoped lang="scss">
.growthHub {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.hubTabs {
  height: 100%;
  display: flex;
  flex-direction: column;
  padding: 12px 16px 0;

  :deep(.el-tabs__header) { margin-bottom: 8px; }
  :deep(.el-tabs__nav-wrap) { overflow-x: auto; }

  :deep(.el-tabs__content) {
    flex: 1;
    overflow: auto;
    min-height: 0;
  }

  :deep(.el-tab-pane) { height: 100%; }
}
</style>
