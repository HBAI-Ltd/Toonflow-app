<template>
  <providerSwitchControl :enabled="enabled" :label="label" :saving="saving" @change="toggle" />
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { ElMessage } from "element-plus";
import providerSwitchControl from "@toonflow/provider-web/providerSwitch";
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
