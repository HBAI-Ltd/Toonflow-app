<template>
  <component v-if="driverUi" :is="driverUi.install" v-model="visible" :aiAvailable="!!driverUi.agentDialog" :assistant="assistant"
    :startWithAssistant="startWithAssistant" :editing="editing" :install="installPayment" :prompt="driverPrompt" @installed="emit('installed', $event)" />
</template>

<script setup lang="ts">
import { inject } from "vue";
import { translate } from "@toonflow/i18n/vue";
import { driverUiKey, type AdminRequest, type SetupCatalog } from "@toonflow/multi-tenant-scaffold/admin/types";
import type { PaymentDriverSource, PaymentSnapshot } from "../config";
import { driverPrompt } from "../driverPrompt";
import paymentAssistant from "./paymentAssistant.vue";

const { request, editing, startWithAssistant } = defineProps<{
  request: AdminRequest; editing?: PaymentDriverSource; startWithAssistant?: boolean;
}>();
const visible = defineModel<boolean>({ required: true });
const emit = defineEmits<{ installed: [snapshot: PaymentSnapshot]; sessionExpired: [] }>();
const driverUi = inject(driverUiKey, undefined);
const assistant = {
  ready: true,
  dialog: paymentAssistant,
  get description() { return translate("可用站点的文本模型生成或修改支付驱动。安装时会在服务器执行代码，请先审核源码。"); },
  async prepare(signal: AbortSignal) {
    try {
      const [models, tools] = await Promise.all([
        request<Awaited<ReturnType<SetupCatalog["assistantModels"]>>>({ method: "GET", url: "/api/multiTenant/billing/payment/assistantModels", signal }),
        request<{ browser: boolean; askUser: boolean }>({ method: "GET", url: "/api/singleAgent/providerTools", signal }),
      ]);
      return { models, tools, request, onSessionExpired: () => emit("sessionExpired") };
    } catch (cause) {
      if ((cause as { status?: number })?.status === 401) emit("sessionExpired");
      throw cause;
    }
  },
};

function installPayment(source: string, force: boolean) {
  return request<PaymentSnapshot>({
    method: "POST", url: "/api/multiTenant/billing/payment/drivers/install",
    data: { source, force, editing: editing && { name: editing.name, digest: editing.digest } },
  });
}
</script>
