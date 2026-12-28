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
import { memberDefaults, resetPreferenceFields, settings } from "@/stores/settings";
import { themeOptions } from "./editor";

const options = {
  ui: { language: "语言", ...themeOptions.ui },
  general: {
    agentNotificationsEnabled: "Agent 通知",
    canvasCompositingEnabled: "画布合成优化",
    ...themeOptions.general,
  },
};
const overrides = computed(() => (["ui", "general"] as const).flatMap(group => {
  const personal = settings.value[group];
  if (!personal || typeof personal !== "object") return [];
  return Object.entries(options[group]).filter(([key]) => Object.hasOwn(personal, key))
    .map(([key, label]) => ({ group, key, label: translate(label) }));
}));

function restore(key: string) {
  if (memberDefaults.value) resetPreferenceFields(overrides.value.filter(field => key === "all" || field.key === key));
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
