import { translate } from "@toonflow/i18n/vue";
import { IconPlugConnected, IconRoute } from "@tabler/icons-vue";
import type { AdminModule } from "@toonflow/multi-tenant-scaffold/admin/types";

// 模型服务模块在后台的登记：供应商管理、模型路由两页。
export default {
  name: "models",
  groups: [{ group: "models", title: () => translate("模型服务"), shortTitle: () => translate("模型"), order: 30 }],
  routes: [
    { path: "providers", name: "multiTenantProviders", component: () => import("./providers.vue") },
    { path: "models", name: "multiTenantModels", component: () => import("./models.vue") },
  ],
  menu: [
    {
      group: "models", order: 10, name: "multiTenantProviders", label: () => translate("供应商管理"), icon: IconPlugConnected,
      setupGuide: () => ({
        title: translate("接入模型上游"),
        description: translate("登录 Toonflow 同步模型，或添加其他供应商，再到「模型路由」开通团队需要的模型。"),
      }),
    },
    { group: "models", order: 20, name: "multiTenantModels", label: () => translate("模型路由"), icon: IconRoute },
  ],
  operations: () => ({ "providers/save": translate("保存供应商"), save: translate("保存模型路由"), cloud: translate("同步官方模型") }),
} satisfies AdminModule;
