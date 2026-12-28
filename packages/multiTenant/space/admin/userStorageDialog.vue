<template>
  <el-dialog v-model="visible" :title="translate('账号空间')" width="min(460px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose :closeOnClickModal="!saving" :showClose="!saving" :closeOnPressEscape="!saving" @open="load" @close="cancelLoad">
    <div v-loading="loading" class="storageContent">
      <div class="targetIdentity"><span>{{ translate("账号") }}</span><strong>{{ user?.userName }}</strong></div>
      <el-alert v-if="error" :title="error" type="error" :closable="false" showIcon>
        <el-button v-if="!state" type="primary" link @click="load">{{ translate("重试") }}</el-button>
      </el-alert>
      <template v-if="state">
        <div class="usage">
          <div class="usageText">
            <span>{{ translate("已用") }} <strong>{{ formatBytes(state.usedBytes) }}</strong></span>
            <span>{{ state.effective ? `${translate("上限")} ${state.effective} MB` : translate("不限制") }}</span>
          </div>
          <el-progress v-if="state.effective" :percentage="Math.min(100, Math.round(state.usedBytes / (state.effective * 1024 * 1024) * 100))" :strokeWidth="8"
            :status="state.usedBytes >= state.effective * 1024 * 1024 ? 'exception' : undefined" :showText="false" />
          <p class="note">{{ translate("用量包含本人项目和个人素材库，不含回收站里的项目。") }}</p>
        </div>
        <el-form id="userStorageForm" labelPosition="top" :disabled="saving" @submit.prevent="save">
          <el-form-item :label="translate('空间上限')">
            <el-radio-group v-model="mode">
              <el-radio value="default">{{ state.defaultLimit ? `${translate("使用默认")}（${state.defaultLimit} MB）` : `${translate("使用默认")}（${translate("不限制")}）` }}</el-radio>
              <el-radio value="custom">{{ translate("单独设置") }}</el-radio>
            </el-radio-group>
          </el-form-item>
          <el-form-item v-if="mode === 'custom'" :label="translate('单独上限（MB）')" for="userStorageLimit" :error="limitError">
            <el-input id="userStorageLimit" v-model="limit" class="limitInput" inputmode="numeric" :maxlength="7" autocomplete="off" :placeholder="translate('0 表示不限制')" />
          </el-form-item>
        </el-form>
        <el-alert v-if="overLimit" :title="translate('已用空间达到新上限，保存后将限制新增内容。')" type="warning" :closable="false" showIcon />
      </template>
    </div>
    <template #footer>
      <el-button :disabled="saving" @click="visible = false">{{ translate("取消") }}</el-button>
      <el-button type="primary" nativeType="submit" form="userStorageForm" :loading="saving" :disabled="saving || !changed">{{ translate("保存") }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { translate } from "@toonflow/i18n/vue";
import { ElAlert, ElButton, ElDialog, ElForm, ElFormItem, ElInput, ElMessage, ElProgress, ElRadio, ElRadioGroup, vLoading } from "element-plus";
import type { AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/form/style/css";
import "element-plus/es/components/form-item/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/loading/style/css";
import "element-plus/es/components/message/style/css";
import "element-plus/es/components/progress/style/css";
import "element-plus/es/components/radio/style/css";
import "element-plus/es/components/radio-group/style/css";

// personal 为空表示用默认上限；effective 是实际生效的上限（MB），0 表示不限制。
type StorageState = { usedBytes: number; personal: number | null; defaultLimit: number; effective: number };
const props = defineProps<{ request: AdminRequest; user?: { id: string; userName: string } }>();
const emit = defineEmits<{ saved: [storageLimitMb: number | null]; sessionExpired: [] }>();
const visible = defineModel<boolean>({ default: false });
const state = ref<StorageState>();
const mode = ref<"default" | "custom">("default");
const limit = ref("");
const loading = ref(false);
const saving = ref(false);
const error = ref("");
const limitError = ref("");
const changed = computed(() => !!state.value && (mode.value === "default"
  ? state.value.personal !== null
  : state.value.personal === null || limit.value.trim() !== String(state.value.personal)));
const overLimit = computed(() => {
  if (!changed.value || !state.value) return false;
  const next = mode.value === "default" ? state.value.defaultLimit : Number(limit.value);
  return next > 0 && next * 1024 * 1024 <= state.value.usedBytes;
});
let current: AbortController | undefined;
function cancelLoad() {
  current?.abort();
  loading.value = false;
}
watch([mode, limit], () => { limitError.value = ""; });
onBeforeUnmount(cancelLoad);

function formatBytes(value: number) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit++; }
  return `${unit ? size.toFixed(1) : size} ${units[unit]}`;
}
function errorMessage(cause: unknown, fallback: string) {
  if ((cause as { status?: number } | null)?.status === 401) emit("sessionExpired");
  return cause instanceof Error ? cause.message : fallback;
}

async function load() {
  if (!props.user || saving.value) return;
  cancelLoad();
  const { signal } = current = new AbortController();
  state.value = undefined;
  error.value = limitError.value = "";
  loading.value = true;
  try {
    const result = await props.request<StorageState>({ method: "GET", url: "/api/multiTenant/space/storage/get", params: { id: props.user.id }, signal });
    if (signal.aborted) return;
    state.value = result;
    mode.value = state.value.personal === null ? "default" : "custom";
    limit.value = state.value.personal === null ? "" : String(state.value.personal);
  } catch (cause) { if (!signal.aborted) error.value = errorMessage(cause, translate("读取失败，请重试")); }
  finally { if (!signal.aborted) loading.value = false; }
}

async function save() {
  if (!props.user || !state.value || !changed.value || saving.value || !current) return;
  const { signal } = current;
  error.value = "";
  limitError.value = "";
  const value = mode.value === "default" ? null : Number(limit.value.trim());
  if (value !== null && (!/^\d+$/.test(limit.value.trim()) || value > 1048576)) { limitError.value = translate("空间上限须为 0 到 1048576 的整数"); return; }
  saving.value = true;
  try {
    await props.request({ method: "PUT", url: "/api/multiTenant/space/storage/save", data: { id: props.user.id, storageLimitMb: value }, signal });
    if (signal.aborted) return;
    emit("saved", value);
    visible.value = false;
    ElMessage.success(value === null ? translate("已恢复默认上限") : translate("账号空间上限已更新"));
  } catch (cause) { if (!signal.aborted) error.value = errorMessage(cause, translate("保存失败，请重试")); }
  finally { saving.value = false; }
}
</script>

<style lang="scss" scoped>
.storageContent {
  display: grid;
  gap: 16px;
  min-height: 80px;

  .targetIdentity { display: flex; gap: 8px; color: var(--el-text-color-secondary); font-size: 13px; strong { color: var(--el-text-color-primary); overflow-wrap: anywhere; } }
  .usage {
    display: grid;
    gap: 8px;
    padding: 12px 14px;
    border-radius: 8px;
    background: var(--el-fill-color-light);

    .usageText { display: flex; justify-content: space-between; gap: 12px; color: var(--el-text-color-secondary); font-size: 13px; strong { color: var(--el-text-color-primary); font-variant-numeric: tabular-nums; } }
    .note { margin: 0; color: var(--el-text-color-secondary); font-size: 12px; }
  }
  .limitInput { width: 160px; }
  :deep(.el-form-item) { margin-bottom: 12px; }
}
</style>
