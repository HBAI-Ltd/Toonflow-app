<template>
  <div class="settingRow">
    <div class="settingInfo">
      <label class="rowTitle" for="accountPolicyRegistration">{{ translate("允许自助注册") }}</label>
      <p id="accountPolicyRegistrationHint" class="description">{{ translate("开启后，用户可在登录页自行注册。关闭后仅管理员能新增账号，已有账号仍可登录。") }}</p>
    </div>
    <el-button v-if="loadFailed" size="small" :disabled="disabled" @click="load">{{ translate("重新读取") }}</el-button>
    <el-switch v-else id="accountPolicyRegistration" :modelValue="registrationEnabled" :loading="saving" :disabled="disabled || saving || registrationEnabled === undefined"
      :aria-label="translate('允许自助注册')" aria-describedby="accountPolicyRegistrationHint" @change="change" />
  </div>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { ElButton, ElMessage, ElSwitch } from "element-plus";
import type { AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/message/style/css";
import "element-plus/es/components/switch/style/css";

// “账号策略”里的一行：是否允许自助注册。当前值随后台状态接口返回（由基座给出）。
const props = defineProps<{ request: AdminRequest; disabled?: boolean }>();
const emit = defineEmits<{ sessionExpired: []; error: [message: string] }>();
const registrationEnabled = ref<boolean>();
const saving = ref(false);
const loadFailed = ref(false);
const controller = new AbortController();
const busy = computed(() => saving.value || !loadFailed.value && registrationEnabled.value === undefined);
defineExpose({ registrationEnabled, busy });

function fail(cause: unknown, fallback: string) {
  if (controller.signal.aborted) return;
  if ((cause as { status?: number } | null)?.status === 401) emit("sessionExpired");
  emit("error", cause instanceof Error ? cause.message : fallback);
}

async function change(value: boolean | string | number) {
  if (props.disabled || saving.value || typeof value !== "boolean") return;
  saving.value = true;
  emit("error", "");
  try {
    const result = await props.request<{ registrationEnabled: boolean }>({ method: "PUT", url: "/api/multiTenant/auth/registration", data: { registrationEnabled: value }, signal: controller.signal });
    if (controller.signal.aborted) return;
    registrationEnabled.value = result.registrationEnabled;
    ElMessage.success(result.registrationEnabled ? translate("已开放自助注册") : translate("已关闭自助注册"));
  } catch (cause) { fail(cause, translate("保存失败，请重试")); }
  finally { saving.value = false; }
}

async function load() {
  loadFailed.value = false;
  emit("error", "");
  try {
    const result = await props.request<{ registrationEnabled: boolean }>({ method: "GET", url: "/api/multiTenant/state", signal: controller.signal });
    if (typeof result.registrationEnabled !== "boolean") throw new Error(translate("读取失败，请重试"));
    registrationEnabled.value = result.registrationEnabled;
  }
  catch (cause) { loadFailed.value = true; fail(cause, translate("读取失败，请重试")); }
}
onMounted(load);
onBeforeUnmount(() => controller.abort());
</script>
