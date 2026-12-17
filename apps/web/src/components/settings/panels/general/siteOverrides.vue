<template>
  <div class="siteOverrides">
    <span>{{ overrides.length ? "自定义选项仅对你生效，其余跟随站点。" : "当前跟随站点默认设置，修改后仅对你生效。" }}</span>
    <el-dropdown v-if="overrides.length" trigger="click" @command="restore">
      <el-button size="small" :icon="IconRestore">恢复跟随站点</el-button>
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item v-for="field in overrides" :key="field.key" :command="field.key">{{ field.label }}</el-dropdown-item>
          <el-dropdown-item v-if="overrides.length > 1" divided command="all">全部恢复</el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { IconRestore } from "@tabler/icons-vue";
import { translate } from "@toonflow/i18n/vue";
import { followSiteDefaults, settings } from "@/stores/settings";

const options = {
  ui: { theme: "外观模式", primaryColor: "主题颜色", language: "语言", fontScale: "字体大小", radius: "界面圆角", mobileScale: "移动端界面缩放" },
  general: {
    canvasLayoutMode: "画布布局模式", agentNotificationsEnabled: "Agent 通知", canvasCompositingEnabled: "画布合成优化",
    canvasEdgeAnimationEnabled: "节点连线动画", canvasEdgeColorMode: "节点连线颜色模式", canvasEdgeColor: "节点连线自选颜色",
  },
};
const overrides = computed(() => (["ui", "general"] as const).flatMap(group => {
  const personal = settings.value[group];
  if (!personal || typeof personal !== "object") return [];
  return Object.entries(options[group]).filter(([key]) => Object.hasOwn(personal, key))
    .map(([key, label]) => ({ group, key, label: translate(label) }));
}));

function restore(key: string) {
  followSiteDefaults(overrides.value.filter(field => key === "all" || field.key === key));
}
</script>

<style scoped lang="scss">
.siteOverrides {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 10px;
  color: var(--el-text-color-secondary);
  font-size: 13px;
  line-height: 1.6;
}
</style>
