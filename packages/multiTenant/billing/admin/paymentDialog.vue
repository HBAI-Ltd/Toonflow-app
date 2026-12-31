<template>
  <el-dialog v-model="visible" class="paymentDialog" :title="driver?.displayName ?? ''" width="min(520px, 94vw)" alignCenter appendToBody destroyOnClose :closeOnClickModal="false" :closeOnPressEscape="!busy" :showClose="!busy" @closed="formApi = undefined">
    <div class="paymentDialogBody">
      <!-- 配置项由驱动声明，这里不认识任何一家支付服务的字段。 -->
      <form-create v-if="driver" v-model="formValues" v-model:api="formApi" class="driverForm" :rule="formRules" :option="formOptions" />
      <div class="notifyUrl">
        <p class="notifyTitle">{{ translate("通知地址") }}</p>
        <code dir="ltr">{{ notifyUrl }}</code>
        <p class="dialogHint">{{ translate("请确保支付平台能从公网访问通知地址。测试连接只查询一笔不存在的订单，不会产生交易，也无法验证收款和通知。") }}</p>
      </div>
      <el-alert v-if="formError" class="formError" :title="formError" type="error" :closable="false" showIcon />
    </div>
    <template #footer>
      <div class="paymentActions">
        <el-button :disabled="busy" @click="visible = false">{{ translate("取消") }}</el-button>
        <el-button v-if="driver?.enabled" class="disableButton" type="danger" plain :loading="disabling" :disabled="busy" @click="disable">{{ translate("停用") }}</el-button>
        <el-button class="testButton" :loading="testing" :disabled="busy || !formApi" @click="test">{{ translate("测试连接") }}</el-button>
        <el-button class="saveButton" type="primary" :loading="saving" :disabled="busy || !formApi" @click="save">{{ driver?.enabled ? translate("保存") : translate("保存并启用") }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, ref, watch } from "vue";
import { ElAlert, ElButton, ElDialog, ElMessage, ElMessageBox } from "element-plus";
import formCreate, { useDriverForm } from "@toonflow/forms";
import type { AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import type { PaymentDriverView, PaymentSnapshot } from "../config";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/message/style/css";
import "element-plus/es/components/message-box/style/css";

// 一种支付方式的配置窗口：填写驱动声明的商户配置，测试连接，保存并启用或停用。保存后立即生效，不用重新启动。
const { driver, request } = defineProps<{ driver?: PaymentDriverView; request: AdminRequest }>();
const emit = defineEmits<{ saved: [snapshot: PaymentSnapshot] }>();
const visible = defineModel<boolean>({ default: false });
const saving = ref(false);
const testing = ref(false);
const disabling = ref(false);
const formError = ref("");
const busy = computed(() => saving.value || testing.value || disabling.value);
const { formApi, formRules, formValues, formOptions, resetForm, readForm } = useDriverForm(busy);
const notifyUrl = computed(() => {
  const origin = driver?.builtin && typeof formValues.value.notifyOrigin === "string" ? formValues.value.notifyOrigin.trim().replace(/\/$/, "") : "";
  return `${origin || window.location.origin}/api/multiTenant/billing/payment/callback/${driver?.name ?? ""}`;
});

watch(() => [visible.value, driver], () => {
  if (!visible.value) return;
  formError.value = "";
  resetForm(driver?.configRules, driver, translate("已设置，留空则不修改"));
}, { immediate: true });

const failure = (cause: unknown, fallback: string) => { formError.value = cause instanceof Error ? cause.message : translate(fallback); };

// 先按驱动声明的规则在页面上校验一遍，再把配置交给服务端（驱动自己还会校验）。
async function config() {
  formError.value = "";
  return driver ? readForm() : undefined;
}

async function test() {
  if (busy.value || !driver) return;
  const values = await config();
  if (!values) return;
  testing.value = true;
  try {
    await request({ method: "POST", url: "/api/multiTenant/billing/payment/test", data: { driver: driver.name, config: values } });
    ElMessage.success(translate("连接成功，支付服务能正常应答"));
  } catch (cause) { failure(cause, "操作失败，请重试"); }
  finally { testing.value = false; }
}

async function save() {
  if (busy.value || !driver) return;
  const values = await config();
  if (!values) return;
  saving.value = true;
  try {
    emit("saved", await request<PaymentSnapshot>({
      method: "PUT", url: "/api/multiTenant/billing/payment/save", data: { driver: driver.name, enabled: true, config: values, expectedRevision: driver.revision },
    }));
    visible.value = false;
    ElMessage.success(translate("已保存"));
  } catch (cause) { failure(cause, "保存失败，请重试；当前填写的内容已保留"); }
  finally { saving.value = false; }
}

async function disable() {
  if (busy.value || !driver) return;
  try {
    await ElMessageBox.confirm(translate("停用后成员不能再用它付款；已经下的单付款后仍会正常到账。确定停用？"), translate("停用"), {
      type: "warning", confirmButtonText: translate("停用"), cancelButtonText: translate("取消"),
    });
  } catch { return; }
  disabling.value = true;
  try {
    emit("saved", await request<PaymentSnapshot>({
      method: "PUT", url: "/api/multiTenant/billing/payment/save", data: { driver: driver.name, enabled: false, expectedRevision: driver.revision },
    }));
    visible.value = false;
    ElMessage.success(translate("已停用"));
  } catch (cause) { failure(cause, "操作失败，请重试"); }
  finally { disabling.value = false; }
}
</script>

<style lang="scss" scoped>
.paymentDialogBody {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: min(70dvh, calc(100dvh - 190px));
  overflow-y: auto;
  padding-inline: 2px 8px;
  > * { flex-shrink: 0; }

  .driverForm :deep(.el-col:last-child .el-form-item) { margin-bottom: 0; }
  .notifyUrl {
    display: grid;
    gap: 4px;

    .notifyTitle { margin: 0; color: var(--el-text-color-regular); font-size: 12px; }
    code {
      color: var(--el-text-color-regular);
      font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
      font-size: 12px;
      overflow-wrap: anywhere;
      user-select: all;
    }
  }
  .dialogHint {
    margin: 0;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    line-height: 1.6;
  }
}
.paymentActions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  .el-button { margin: 0; }
}
</style>
