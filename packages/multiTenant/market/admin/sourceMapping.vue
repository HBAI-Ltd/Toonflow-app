<template>
  <article class="adminPage sourceMappingPage">
    <div class="pageActions inlineActions">
      <el-button size="small" text :icon="IconRefresh" :disabled="busy" :loading="loading" @click="reload">{{ translate("重新加载") }}</el-button>
    </div>
    <p class="pageDescription">{{ translate("选择成员首页“探索”里的作品来源。") }}</p>
    <el-alert v-if="requestError" :title="requestError" type="error" :closable="false" showIcon />
    <el-skeleton v-if="loading && !mappings" :rows="4" animated aria-busy="true" />
    <el-form v-if="mappings" class="mappingForm" :disabled="busy" @submit.prevent="save">
      <div class="settingCard">
        <label v-for="item in choices" :key="item.value" class="sourceChoice">
          <input v-model="mappings.community" type="radio" name="communitySource" :value="item.value" :disabled="busy" />
          <span class="settingInfo">
            <span class="rowTitle">{{ item.label }}</span>
            <span class="description">{{ item.description }}</span>
          </span>
          <span v-if="savedMappings?.community === item.value" class="currentSource">{{ translate("使用中") }}</span>
        </label>
      </div>
      <div class="formActions">
        <el-button v-if="dirty" @click="reset">{{ translate("撤销修改") }}</el-button>
        <routeLink v-if="!dirty && savedMappings?.community === 'backend' && sources?.community === 'backend'" class="reviewLink" :to="{ name: 'multiTenantWorkReview' }">{{ translate("前往作品审核") }}</routeLink>
        <el-button v-else type="primary" nativeType="submit" :disabled="busy || !dirty" :loading="mappingSaving">{{ translate("保存来源") }}</el-button>
      </div>
    </el-form>
  </article>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { translate } from "@toonflow/i18n/vue";
import { IconRefresh } from "@tabler/icons-vue";
import type { SourceMapping, SourceMappingSnapshot } from "../config";
import { ElAlert, ElButton, ElForm, ElMessage, ElMessageBox, ElSkeleton } from "element-plus";
import type { AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import routeLink from "@toonflow/multi-tenant-scaffold/admin/routeLink";
import { sources } from "./state";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/form/style/css";
import "element-plus/es/components/message/style/css";
import "element-plus/es/components/message-box/style/css";
import "element-plus/es/components/skeleton/style/css";

const props = defineProps<{ request: AdminRequest; enabled: boolean; saving: boolean; creationUrl: string }>();
const emit = defineEmits<{ sessionExpired: [] }>();
// 多租户不提供插件市场（成员看不到，插件由管理员在插件管理里安装），这里只有社区内容一项。
const choices = computed(() => [
  { value: "toonflowCloud", label: translate("Toonflow 云端"), description: translate("展示云端作品，关闭本站投稿和作品审核入口。") },
  { value: "backend", label: translate("本站处理"), description: translate("成员在本站投稿，管理员审核通过后展示。首页不显示云端广告与赞助。") },
] satisfies { value: SourceMapping["community"]; label: string; description: string }[]);
const mappings = ref<SourceMapping | null>(null);
const savedMappings = ref<SourceMapping | null>(null);
const revision = ref(0);
const loading = ref(true);
const mappingSaving = ref(false);
const confirmingReload = ref(false);
const requestError = ref("");
const controller = new AbortController();
const busy = computed(() => loading.value || mappingSaving.value || confirmingReload.value || props.saving);
const dirty = computed(() => mappings.value?.community !== savedMappings.value?.community);

function reset() {
  if (savedMappings.value) mappings.value = { ...savedMappings.value };
  requestError.value = "";
}

function applySnapshot(snapshot: SourceMappingSnapshot) {
  mappings.value = { ...snapshot.mappings };
  savedMappings.value = { ...snapshot.mappings };
  revision.value = snapshot.revision;
}

function showError(cause: unknown, fallback: string) {
  if (controller.signal.aborted) return;
  if ((cause as { status?: number } | null)?.status === 401) emit("sessionExpired");
  requestError.value = cause instanceof Error ? cause.message : fallback;
}

async function load() {
  loading.value = true;
  requestError.value = "";
  try {
    const result = await props.request<SourceMappingSnapshot>({ method: "GET", url: "/api/multiTenant/market/sources/get", signal: controller.signal });
    if (!controller.signal.aborted) applySnapshot(result);
  } catch (cause) { showError(cause, translate("读取数据来源失败")); }
  finally { loading.value = false; }
}

async function reload() {
  if (busy.value) return;
  if (dirty.value) {
    confirmingReload.value = true;
    try {
      await ElMessageBox.confirm(translate("重新加载会放弃未保存的修改，是否继续？"), translate("重新加载"), {
        confirmButtonText: translate("重新加载"), cancelButtonText: translate("取消"), type: "warning",
      });
    } catch { return; }
    finally { confirmingReload.value = false; }
  }
  if (!controller.signal.aborted) await load();
}

async function save() {
  if (busy.value || !dirty.value || !mappings.value) return;
  mappingSaving.value = true;
  requestError.value = "";
  try {
    const result = await props.request<SourceMappingSnapshot>({
      method: "PUT", url: "/api/multiTenant/market/sources/save",
      data: { mappings: { ...mappings.value }, expectedRevision: revision.value }, signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    applySnapshot(result);
    // 侧栏的审核菜单跟着来源显示，保存后立即更新。
    sources.value = result.mappings;
    ElMessage.success(translate("已保存"));
  } catch (cause) { showError(cause, translate("保存数据来源失败")); }
  finally { mappingSaving.value = false; }
}

onMounted(load);
onBeforeUnmount(() => {
  controller.abort();
  if (confirmingReload.value) ElMessageBox.close();
});
</script>

<style lang="scss" scoped>
.sourceMappingPage {
  .mappingForm {
    display: flex;
    flex-direction: column;
    gap: 12px;

    .sourceChoice {
      cursor: pointer;
      display: flex;
      align-items: flex-start;
      padding: 14px 16px;
      gap: 12px;
      & + .sourceChoice { border-top: 1px solid var(--el-border-color-lighter); }
      input { margin: 4px 0 0; accent-color: var(--el-color-primary); }
      .settingInfo { flex: 1; min-width: 0; }
      .rowTitle { color: var(--el-text-color-primary); font-weight: 500; }
      .description { display: block; margin-top: 4px; color: var(--el-text-color-secondary); font-size: 12px; }
      .currentSource { flex-shrink: 0; color: var(--el-text-color-secondary); font-size: 12px; }
      &:has(input:checked) { background: var(--el-color-primary-light-9); }
    }
    .formActions { display: flex; justify-content: flex-end; align-items: center; }
    .reviewLink { color: var(--el-color-primary); text-decoration: none; &:hover { text-decoration: underline; } }
  }
}
</style>
