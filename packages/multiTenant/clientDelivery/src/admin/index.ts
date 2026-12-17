import { IconClipboardList } from "@tabler/icons-vue";
import { translate } from "@toonflow/i18n/vue";
import type { AdminModule } from "@toonflow/multi-tenant-scaffold/runtime";

const name = "clientDelivery";
const route = "multiTenantClientDeliveryModule";

export default {
  name,
  routes: [{ path: "tenantExtClientDelivery", name: route, component: () => import("./deliveries.vue") }],
  groups: [{ group: name, title: () => translate("客户交付台账"), shortTitle: () => translate("交付"), order: 70 }],
  menu: [{ group: name, order: 10, name: route, label: () => translate("客户交付台账"), icon: IconClipboardList }],
  operations: () => ({ create: translate("登记客户交付"), receive: translate("登记交付回执") }),
} satisfies AdminModule;
