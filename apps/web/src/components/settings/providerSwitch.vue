<template>
  <label class="providerSwitch">
    <span>{{ enabled ? "已启用" : "已禁用" }}</span>
    <el-switch :modelValue="enabled" size="small" :loading="saving" :disabled="saving" :aria-label="`启用 ${label}`" @change="toggle($event === true)" />
  </label>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { ElMessage } from "element-plus";
import { disabledProviders, setProviderEnabled } from "@/stores/settings";

const props = defineProps<{ scope: "text" | "media"; providerId: string; label: string }>();
const saving = ref(false);
const enabled = computed(() => !disabledProviders.value[props.scope].includes(props.providerId));

async function toggle(value: boolean) {
  if (saving.value) return;
  saving.value = true;
  try { await setProviderEnabled(props.scope, props.providerId, value); }
  catch { ElMessage.error("保存失败，请重试"); }
  finally { saving.value = false; }
}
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
