<template>
  <div v-if="loadFailed" class="settingRow">
    <el-button size="small" @click="load">{{ translate("重新读取默认上限") }}</el-button>
  </div>
  <el-form v-else class="settingRow defaultStoragePolicy" :disabled="saving || saved === undefined" @submit.prevent="save">
    <div class="settingInfo">
      <label class="rowTitle" for="accountPolicyStorageLimit">{{ translate("默认账号空间上限（MB）") }}</label>
      <p id="accountPolicyStorageLimitHint" class="description">{{ translate("项目和个人素材库共用账号空间。填 0 表示不限制。保存后立即应用于所有使用默认上限的账号。达到上限后无法新建项目、上传文件或发起生成。") }}</p>
    </div>
    <div class="rowControl">
      <el-input id="accountPolicyStorageLimit" v-model="storageLimit" class="numberInput" @input="emit('error', '')" size="small" inputmode="numeric" :maxlength="7" autocomplete="off" aria-describedby="accountPolicyStorageLimitHint" />
      <el-button v-if="saved !== undefined && storageLimit !== String(saved)" size="small" @click="storageLimit = String(saved); emit('error', '')">{{ translate("撤销修改") }}</el-button>
      <el-button type="primary" size="small" nativeType="submit" :loading="saving" :disabled="saving || saved === undefined || storageLimit === String(saved)">{{ translate("保存") }}</el-button>
    </div>
  </el-form>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { onBeforeUnmount, onMounted, ref } from "vue";
import { ElButton, ElForm, ElInput, ElMessage } from "element-plus";
import type { AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/form/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/message/style/css";

// 保存账号空间的默认上限后发 saved，列表里的“空间上限”一列随之重新读取。
type DefaultLimit = { storageLimitMb: number };
const props = defineProps<{ request: AdminRequest }>();
const emit = defineEmits<{ sessionExpired: []; error: [message: string]; saved: [] }>();
const saved = ref<number>();
const storageLimit = ref("");
const loadFailed = ref(false);
const saving = ref(false);
const controller = new AbortController();

function apply(value: DefaultLimit) {
  saved.value = value.storageLimitMb;
  storageLimit.value = String(value.storageLimitMb);
}
function fail(cause: unknown, fallback: string) {
  if (controller.signal.aborted) return;
  if ((cause as { status?: number } | null)?.status === 401) emit("sessionExpired");
  emit("error", cause instanceof Error ? cause.message : fallback);
}

async function save() {
  if (saving.value || saved.value === undefined || storageLimit.value === String(saved.value)) return;
  const value = Number(storageLimit.value.trim());
  if (!/^\d+$/.test(storageLimit.value.trim()) || value > 1048576) { emit("error", translate("空间上限须为 0 到 1048576 的整数")); return; }
  saving.value = true;
  emit("error", "");
  try {
    const result = await props.request<DefaultLimit>({ method: "PUT", url: "/api/multiTenant/space/storage/default/save", data: { storageLimitMb: value }, signal: controller.signal });
    if (controller.signal.aborted) return;
    apply(result);
    emit("saved");
    ElMessage.success(translate("默认空间上限已更新"));
  } catch (cause) { fail(cause, translate("保存失败，请重试")); }
  finally { saving.value = false; }
}

async function load() {
  loadFailed.value = false;
  emit("error", "");
  try { apply(await props.request<DefaultLimit>({ method: "GET", url: "/api/multiTenant/space/storage/default/get", signal: controller.signal })); }
  catch (cause) { loadFailed.value = true; fail(cause, translate("读取失败，请重试")); }
}
onMounted(load);
onBeforeUnmount(() => controller.abort());
</script>

<style lang="scss" scoped>
.defaultStoragePolicy {
  .numberInput { width: 120px; }
}
</style>
