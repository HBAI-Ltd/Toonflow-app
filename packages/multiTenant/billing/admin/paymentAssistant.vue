<template>
  <component v-if="driverUi?.agentDialog" :is="driverUi.agentDialog" v-model="visible"
    :source="source" :driver="driver" :adminModels="models" :browserEnabled="tools.browser" :askUserEnabled="tools.askUser"
    @generated="emit('generated', $event)" />
</template>

<script setup lang="ts">
import { computed, inject } from "vue";
import { translate } from "@toonflow/i18n/vue";
import { driverUiKey, type AdminRequest, type SetupCatalog } from "@toonflow/multi-tenant-scaffold/admin/types";
import { paymentAgentPrompt } from "../driverPrompt";
import { validatePaymentAssistantText } from "../paymentAssistant";

const { request, models, tools, source } = defineProps<{
  request: AdminRequest;
  models: Awaited<ReturnType<SetupCatalog["assistantModels"]>>;
  tools: { browser: boolean; askUser: boolean };
  source: string;
}>();
const driverUi = inject(driverUiKey);
const visible = defineModel<boolean>({ required: true });
const emit = defineEmits<{ generated: [source: string]; sessionExpired: [] }>();
const driver = computed(() => {
  const editing = !!source.trim();
  return {
    title: editing ? translate("AI 修改支付方式") : translate("AI 添加支付方式"),
    placeholder: editing ? translate("描述要修改的地方，或补充接口文档链接") : translate("输入支付平台名称或官方接口文档链接"),
    welcome: editing
      ? translate("已载入当前驱动。你想改哪里？\n\n源码和对话会发给所选模型，费用由站点承担。请先移除商户资料、证书和密钥。")
      : translate("你想接入哪家支付平台？可以直接发我官方接口文档链接。\n\n对话费用由站点承担。请勿发送商户资料、证书或密钥。"),
    prompt: paymentAgentPrompt(tools.browser, editing),
    suffix: ".payment.ts",
    readTool: "readPaymentSource",
    submitTool: "submitPayment",
    documentHint: translate("发送支付平台的接口文档链接，助手会在这里查阅资料。"),
    checkedHint: translate("仅通过格式检查。请先审核代码，安装后再填写商户资料并测试支付。"),
    validatePrompt(prompt: string) {
      validatePaymentAssistantText(prompt);
      if (editing) validatePaymentAssistantText(source);
    },
    async validate(source: string, signal: AbortSignal) {
      try {
        await request({ method: "POST", url: "/api/multiTenant/billing/payment/validate", data: { source }, signal });
      } catch (cause) {
        if ((cause as { status?: number })?.status === 401) emit("sessionExpired");
        throw cause;
      }
    },
  };
});
</script>
