import { translate } from "@toonflow/i18n/vue";
import { IconUsers } from "@tabler/icons-vue";
import type { AdminModule } from "@toonflow/multi-tenant-scaffold/admin/types";

export default {
  name: "team",
  groups: [{ group: "people", title: () => translate("用户与团队"), shortTitle: () => translate("用户"), order: 10 }],
  routes: [{ path: "teams", name: "multiTenantTeams", component: () => import("./teams.vue") }],
  menu: [{ group: "people", order: 20, name: "multiTenantTeams", label: () => translate("团队管理"), icon: IconUsers,
    searchLinks: () => [{ label: translate("团队管理"), query: {}, keywords: [translate("成员用量"), translate("累计限额"), translate("队长")] }],
  }],
} satisfies AdminModule;
