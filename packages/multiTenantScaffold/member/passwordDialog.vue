<template>
  <el-dialog v-model="visible" :title="translate('修改密码')" width="min(440px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose :closeOnClickModal="!saving" :closeOnPressEscape="!saving" :showClose="!saving" @open="clear" @closed="clear">
    <el-form id="accountPasswordForm" class="passwordForm" labelPosition="top" size="small" hideRequiredAsterisk :disabled="saving" @submit.prevent="save">
      <el-form-item :label="translate('当前密码')" for="accountCurrentPassword" required>
        <el-input id="accountCurrentPassword" v-model="form.current" type="password" showPassword autocomplete="current-password" :maxlength="128" />
      </el-form-item>
      <el-form-item :label="translate('新密码')" for="accountNewPassword" required>
        <el-input id="accountNewPassword" v-model="form.next" type="password" showPassword autocomplete="new-password" :maxlength="128" />
      </el-form-item>
      <el-form-item :label="translate('确认密码')" for="accountConfirmPassword" required>
        <el-input id="accountConfirmPassword" v-model="form.confirm" type="password" showPassword autocomplete="new-password" :maxlength="128" />
      </el-form-item>
      <el-alert v-if="error" :title="error" type="error" :closable="false" showIcon />
    </el-form>
    <template #footer>
      <el-button :disabled="saving" @click="visible = false">{{ translate("取消") }}</el-button>
      <el-button type="primary" nativeType="submit" form="accountPasswordForm" :loading="saving" :disabled="saving">{{ translate("保存") }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { onBeforeUnmount, reactive, ref } from "vue";
import { ElAlert, ElButton, ElDialog, ElForm, ElFormItem, ElInput, ElMessage } from "element-plus";
import type { UserRequest } from "./types";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/form/style/css";
import "element-plus/es/components/form-item/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/message/style/css";

// 成员账号页和超管后台共用的修改密码弹窗。
const props = defineProps<{ request: UserRequest }>();
const visible = defineModel<boolean>({ default: false });
const saving = ref(false);
const error = ref("");
const form = reactive({ current: "", next: "", confirm: "" });
const controller = new AbortController();

function clear() {
  Object.assign(form, { current: "", next: "", confirm: "" });
  error.value = "";
}

async function save() {
  if (saving.value) return;
  if ([form.current, form.next].some(value => value.length < 8 || value.length > 128)) {
    error.value = translate("密码长度应为 8 到 128 个字符");
    return;
  }
  if (form.next !== form.confirm) {
    error.value = translate("两次输入的密码不一致");
    return;
  }
  saving.value = true;
  error.value = "";
  try {
    // 修改成功后其他设备上的登录全部失效，当前浏览器由服务端换成新的登录会话。
    await props.request({
      method: "POST", url: "/api/multiTenant/password", signal: controller.signal,
      data: { currentPassword: form.current, newPassword: form.next },
    });
    if (controller.signal.aborted) return;
    visible.value = false;
    ElMessage.success(translate("密码已修改，其他设备需要重新登录"));
  } catch (cause) {
    if (!controller.signal.aborted) error.value = cause instanceof Error ? cause.message : translate("操作失败，请重试");
  } finally { saving.value = false; }
}

onBeforeUnmount(() => {
  controller.abort();
  clear();
});
</script>

<style lang="scss" scoped>
.passwordForm :deep(.el-form-item) { margin-bottom: 18px; }
</style>
