<template>
  <div class="businessHub">
    <el-tabs v-model="activeTab" class="hubTabs">
      <el-tab-pane label="项目驾驶舱" name="pilot"><pilotPanel v-if="loadedTabs.has('pilot')" /></el-tab-pane>
      <el-tab-pane label="制片协同" name="production"><productionPanel v-if="loadedTabs.has('production')" /></el-tab-pane>
      <el-tab-pane label="经营分析" name="biz"><bizPanel v-if="loadedTabs.has('biz')" /></el-tab-pane>
      <el-tab-pane label="双轨模式" name="mode"><modePanel v-if="loadedTabs.has('mode')" /></el-tab-pane>
      <el-tab-pane label="资产账本" name="ledger"><ledgerPanel v-if="loadedTabs.has('ledger')" /></el-tab-pane>
      <el-tab-pane label="衍生商业" name="merch"><merchPanel v-if="loadedTabs.has('merch')" /></el-tab-pane>
      <el-tab-pane label="系列规划" name="series"><seriesPanel v-if="loadedTabs.has('series')" /></el-tab-pane>
      <el-tab-pane label="发布平台" name="platform"><platformPanel v-if="loadedTabs.has('platform')" /></el-tab-pane>
      <el-tab-pane label="封装发布" name="release"><releasePanel v-if="loadedTabs.has('release')" /></el-tab-pane>
      <el-tab-pane label="智能驾驶舱" name="insight"><insightPanel v-if="loadedTabs.has('insight')" /></el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import { ElMessage } from "element-plus";
import pilotPanel from "./pilot/index.vue";
import productionPanel from "./production/index.vue";
import bizPanel from "./biz/index.vue";
import modePanel from "./mode/index.vue";
import ledgerPanel from "./ledger/index.vue";
import merchPanel from "./merch/index.vue";
import seriesPanel from "./series/index.vue";
import platformPanel from "./platform/index.vue";
import releasePanel from "./release/index.vue";
import insightPanel from "./insight/index.vue";

const props = defineProps<{ initialTab?: string }>();
// ACT: tabNames 必须与模板 el-tab-pane name 一一同步；新增 Tab 时两处同时修改。
const tabNames = ["pilot", "production", "biz", "mode", "ledger", "merch", "series", "platform", "release", "insight"] as const;
const initialTab = typeof props.initialTab === "string" && (tabNames as readonly string[]).includes(props.initialTab)
  ? props.initialTab : "pilot";
// 与 complianceHub/growthHub 一致：Tab 首次激活才挂载，之后保留实例。
const activeTab = ref(initialTab);
const loadedTabs = ref(new Set([initialTab]));
if (props.initialTab && initialTab !== props.initialTab) ElMessage.info("未找到对应子页，已打开经营管理");
watch(activeTab, tab => { loadedTabs.value.add(tab); loadedTabs.value = new Set(loadedTabs.value); });
watch(() => props.initialTab, tab => {
  if (!tab) return;
  const target = (tabNames as readonly string[]).includes(tab) ? tab : "pilot";
  if (target !== tab) ElMessage.info("未找到对应子页，已打开经营管理");
  activeTab.value = target;
  loadedTabs.value.add(target);
  loadedTabs.value = new Set(loadedTabs.value);
});
</script>

<style scoped lang="scss">
.businessHub {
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
