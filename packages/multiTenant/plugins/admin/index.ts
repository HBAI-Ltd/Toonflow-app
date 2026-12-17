import { IconPuzzle } from "@tabler/icons-vue";
import { translate } from "@toonflow/i18n/vue";
import { sharedPanel } from "@toonflow/multi-tenant-scaffold/admin/sharedPanel";
import type { AdminModule } from "@toonflow/multi-tenant-scaffold/admin/types";

const name = "multiTenantPlugins";
export default {
  name: "plugins",
  groups: [{ group: "extensions", title: () => translate("扩展管理"), shortTitle: () => translate("扩展"), order: 80 }],
  menu: [{ name, group: "extensions", order: 20, label: () => translate("插件管理"), icon: IconPuzzle }],
  routes: [{ name, path: "plugins", meta: { hostPage: true }, component: sharedPanel("pluginMarket") }],
} satisfies AdminModule;
