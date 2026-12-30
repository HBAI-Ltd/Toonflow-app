<template>
  <div class="flowPage">
    <header class="flowHeading">
      <h1 tabindex="-1" aria-live="polite">{{ translate("选择模型供应商") }}</h1>
      <p>{{ translate("可以同时选多家，已配置的供应商无需重新填写密钥。") }}</p>
    </header>
    <setupProviders ref="providers" :request="request" :enabled="enabled" :saving="saving || loading" :creationUrl="creationUrl"
      @change="selection = $event" @sessionExpired="emit('sessionExpired')" />
    <p v-if="error" class="guideError" role="alert">{{ error }}</p>
    <nav class="flowActions" :aria-label="translate('开通引导')">
      <el-button v-if="hasOptions" text :disabled="locked" @click="emit('options')">{{ translate("上一步") }}</el-button>
      <span v-else />
      <el-button type="primary" :loading="loading" :disabled="locked || !canSelect" @click="next">
        {{ loading && selection?.refreshCloud ? translate("正在获取 Toonflow 价目表…") : translate("下一步，设置单位") }}
      </el-button>
      <el-button text :disabled="locked" :title="translate('结束引导，稍后可在后台设置')" @click="emit('skip')">{{ translate("稍后配置") }}</el-button>
    </nav>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from "vue";
import { ElButton } from "element-plus";
import { translate } from "@toonflow/i18n/vue";
import type { AdminRequest, AdminSetupStatus, SetupCatalog } from "@toonflow/multi-tenant-scaffold/admin/types";
import setupProviders from "./setupProviders.vue";
import { prepareCatalog, type ProviderSelection } from "./routeDraft";
import "element-plus/es/components/button/style/css";

const props = defineProps<{ request: AdminRequest; enabled: boolean; saving: boolean; creationUrl: string; hasOptions: boolean }>();
const emit = defineEmits<{ next: [catalog: SetupCatalog]; skip: []; options: []; sessionExpired: [] }>();
const providers = ref<{ setupStatus: AdminSetupStatus }>();
const selection = shallowRef<ProviderSelection>();
const loading = ref(false);
const error = ref("");
const ids = new Map<string, string>();
const controller = new AbortController();
const locked = computed(() => props.saving || loading.value || providers.value?.setupStatus.busy || providers.value?.setupStatus.dirty);
async function next() {
  if (locked.value || !canSelect.value || !selection.value) return;
  loading.value = true;
  error.value = "";
  try {
    const catalog = await prepareCatalog(props.request, selection.value, ids, controller.signal);
    if (!controller.signal.aborted) emit("next", catalog);
  } catch (cause) {
    if ((cause as { status?: number })?.status === 401) emit("sessionExpired");
    else error.value = cause instanceof Error ? cause.message : translate("读取模型路由失败，请重试。");
  } finally { loading.value = false; }
}
const canSelect = computed(() => !!selection.value?.models.length && !providers.value?.setupStatus.message);
onBeforeUnmount(() => controller.abort());
</script>

<style scoped lang="scss">
.guideError { color: var(--el-color-danger); overflow-wrap: anywhere; }
</style>
