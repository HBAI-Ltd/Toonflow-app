import { translate } from "@toonflow/i18n/vue";
import { IconPlugConnected, IconRoute } from "@tabler/icons-vue";
import { defineAsyncComponent } from "vue";
import type { AdminModule } from "@toonflow/multi-tenant-scaffold/admin/types";

const loadProviders = () => import("./providers.vue");
const loadModels = () => import("./models.vue");
const providers = defineAsyncComponent(loadProviders);
const models = defineAsyncComponent(loadModels);
const setupCatalog = defineAsyncComponent(() => import("./setupCatalog.vue"));

// 模型服务模块在后台的登记：供应商管理、模型路由两页。
export default {
  name: "models",
  groups: [{ group: "models", title: () => translate("模型服务"), shortTitle: () => translate("模型"), order: 30 }],
  routes: [
    { path: "providers", name: "multiTenantProviders", component: loadProviders },
    { path: "models", name: "multiTenantModels", component: loadModels },
  ],
  menu: [
    {
      group: "models", order: 10, name: "multiTenantProviders", label: () => translate("供应商管理"), icon: IconPlugConnected,
      setupGuide: () => [
        {
          key: "text",
          flow: { group: "launch", role: "start", component: setupCatalog, labels: [translate("选择供应商")] },
          title: translate("接入文本模型"),
          description: translate("登录 Toonflow 可同步文本和媒体模型。使用其他服务时，选择「添加供应商」并填写连接信息。"),
          component: providers,
        },
        {
          key: "media",
          flow: { group: "launch", role: "covered" },
          title: translate("接入媒体模型"),
          description: translate("添加图片、视频或音频模型。已从 Toonflow 同步的模型无需重复添加。"),
          component: providers,
        },
      ],
    },
    {
      group: "models", order: 20, name: "multiTenantModels", label: () => translate("模型路由"), icon: IconRoute,
      setupGuide: () => [{
        key: "routes",
        flow: { group: "launch", role: "covered" },
        title: translate("配置模型路由"),
        description: translate("路由决定把成员的请求发给哪家供应商。点击模型卡片设置转发目标，或批量启用默认路由。"),
        component: models,
      }],
    },
  ],
  operations: () => ({ "providers/save": translate("保存供应商"), "providers/manage": translate("启用、禁用或删除供应商"), save: translate("保存模型路由"), cloud: translate("同步官方模型") }),
} satisfies AdminModule;
