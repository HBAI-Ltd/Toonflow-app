<template>
  <div class="complianceHub">
    <el-tabs v-model="activeTab" class="hubTabs">
      <el-tab-pane label="专业审查" name="review"><reviewPanel v-if="loadedTabs.has('review')" /></el-tab-pane>
      <el-tab-pane label="合规收益" name="compliance"><compliancePanel v-if="loadedTabs.has('compliance')" /></el-tab-pane>
      <el-tab-pane label="存证确权" name="notary"><notaryPanel v-if="loadedTabs.has('notary')" /></el-tab-pane>
      <el-tab-pane label="爆款拆解" name="benchmark"><benchmarkPanel v-if="loadedTabs.has('benchmark')" /></el-tab-pane>
      <el-tab-pane label="政策规则" name="policy"><policyPanel v-if="loadedTabs.has('policy')" /></el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import { ElMessage } from "element-plus";
import reviewPanel from "../review/index.vue";
import compliancePanel from "../compliance/index.vue";
import notaryPanel from "../notary/index.vue";
import benchmarkPanel from "../benchmark/index.vue";
import policyPanel from "../policy/index.vue";

const props = defineProps<{ initialTab?: string }>();
// ACT: tabNames 必须与模板 el-tab-pane name 一一同步。
const tabNames = ["review", "compliance", "notary", "benchmark", "policy"] as const;
const initialTab = typeof props.initialTab === "string" && (tabNames as readonly string[]).includes(props.initialTab)
  ? props.initialTab : "review";
// ACT: 各 Tab 首次激活时才挂载，避免一次性加载 5 个面板；之后保留实例不重置状态。
const activeTab = ref(initialTab);
const loadedTabs = ref(new Set([initialTab]));
if (props.initialTab && initialTab !== props.initialTab) ElMessage.info("未找到对应子页，已打开审查合规");
watch(activeTab, tab => { loadedTabs.value.add(tab); loadedTabs.value = new Set(loadedTabs.value); });
watch(() => props.initialTab, tab => {
  if (!tab) return;
  const target = (tabNames as readonly string[]).includes(tab) ? tab : "review";
  if (target !== tab) ElMessage.info("未找到对应子页，已打开审查合规");
  activeTab.value = target;
  loadedTabs.value.add(target);
  loadedTabs.value = new Set(loadedTabs.value);
});
</script>

<style scoped lang="scss">
.complianceHub {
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

  :deep(.el-tabs__content) {
    flex: 1;
    overflow: auto;
    min-height: 0;
  }

  :deep(.el-tab-pane) { height: 100%; }
}
</style>
