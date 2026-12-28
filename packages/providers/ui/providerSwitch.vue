<template>
  <label class="providerSwitch">
    <span>{{ enabled ? translate("已启用") : translate("已禁用") }}</span>
    <el-switch :modelValue="enabled" size="small" :loading="saving" :disabled="saving || disabled" :aria-label="t`启用 ${label}`" @change="emit('change', $event === true)" />
  </label>
</template>

<script setup lang="ts">
import { ElSwitch } from "element-plus";
import { t, translate } from "@toonflow/i18n/vue";
import "element-plus/es/components/switch/style/css";

defineProps<{ enabled: boolean; label: string; saving?: boolean; disabled?: boolean }>();
const emit = defineEmits<{ change: [enabled: boolean] }>();
</script>

<style lang="scss" scoped>
.providerSwitch {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
</style>
