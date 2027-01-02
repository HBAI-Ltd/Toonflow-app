<template>
  <div class="ecoHub">
    <el-tabs v-model="activeTab" class="hubTabs">
      <el-tab-pane label="出海工作流" name="overseas"><overseasPanel v-if="loadedTabs.has('overseas')" /></el-tab-pane>
      <el-tab-pane label="角色运营" name="characterOps"><characterOpsPanel v-if="loadedTabs.has('characterOps')" /></el-tab-pane>
      <el-tab-pane label="共创进化" name="evolve"><evolvePanel v-if="loadedTabs.has('evolve')" /></el-tab-pane>
      <el-tab-pane label="调度降本" name="harnessOps"><harnessOpsPanel v-if="loadedTabs.has('harnessOps')" /></el-tab-pane>
      <el-tab-pane label="共创治理" name="governance"><governancePanel v-if="loadedTabs.has('governance')" /></el-tab-pane>
      <el-tab-pane label="撮合生态" name="match"><matchPanel v-if="loadedTabs.has('match')" /></el-tab-pane>
      <el-tab-pane label="创作者学院" name="academy"><academyPanel v-if="loadedTabs.has('academy')" /></el-tab-pane>
      <el-tab-pane label="数字人分身" name="digitalHuman"><digitalHumanPanel v-if="loadedTabs.has('digitalHuman')" /></el-tab-pane>
      <el-tab-pane label="知识库" name="knowledge"><knowledgePanel v-if="loadedTabs.has('knowledge')" /></el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import { ElMessage } from "element-plus";
import overseasPanel from "./overseas/index.vue";
import characterOpsPanel from "./characterOps/index.vue";
import evolvePanel from "./evolve/index.vue";
import harnessOpsPanel from "./harnessOps/index.vue";
import governancePanel from "./governance/index.vue";
import matchPanel from "./match/index.vue";
import academyPanel from "./academy/index.vue";
import digitalHumanPanel from "./digitalHuman/index.vue";
import knowledgePanel from "./knowledge/index.vue";

const props = defineProps<{ initialTab?: string }>();
// ACT: tabNames 必须与模板 el-tab-pane name 一一同步（含 harnessOps 命名例外）。
const tabNames = ["overseas", "characterOps", "evolve", "harnessOps", "governance", "match", "academy", "digitalHuman", "knowledge"] as const;
const initialTab = typeof props.initialTab === "string" && (tabNames as readonly string[]).includes(props.initialTab)
  ? props.initialTab : "overseas";
// 与其他 Hub 一致：Tab 首次激活才挂载，之后保留实例。
const activeTab = ref(initialTab);
const loadedTabs = ref(new Set([initialTab]));
if (props.initialTab && initialTab !== props.initialTab) ElMessage.info("未找到对应子页，已打开生态协同");
watch(activeTab, tab => { loadedTabs.value.add(tab); loadedTabs.value = new Set(loadedTabs.value); });
watch(() => props.initialTab, tab => {
  if (!tab) return;
  const target = (tabNames as readonly string[]).includes(tab) ? tab : "overseas";
  if (target !== tab) ElMessage.info("未找到对应子页，已打开生态协同");
  activeTab.value = target;
  loadedTabs.value.add(target);
  loadedTabs.value = new Set(loadedTabs.value);
});
</script>

<style scoped lang="scss">
.ecoHub {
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
