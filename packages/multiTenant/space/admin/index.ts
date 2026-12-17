import { translate } from "@toonflow/i18n/vue";
import { IconChartPie } from "@tabler/icons-vue";
import type { AdminModule } from "@toonflow/multi-tenant-scaffold/admin/types";

export default {
  name: "space",
  groups: [{ group: "workspace", title: () => translate("项目与空间"), shortTitle: () => translate("项目"), order: 20 }],
  routes: [{ path: "space", name: "multiTenantSpace", component: () => import("./space.vue") }],
  menu: [{ group: "workspace", order: 20, name: "multiTenantSpace", label: () => translate("空间管理"), icon: IconChartPie,
    searchLinks: () => [
      { label: translate("账号空间"), query: { section: "accounts" }, keywords: [translate("个人上限"), translate("已用空间"), translate("空间用量")] },
      { label: translate("默认上限"), query: { section: "default" }, keywords: [translate("默认空间"), translate("空间限制"), translate("默认配额")] },
    ],
  }],
  operations: () => ({
    "storage/save": translate("设置个人空间上限"), "storage/default/save": translate("设置默认空间上限"),
  }),
} satisfies AdminModule;
