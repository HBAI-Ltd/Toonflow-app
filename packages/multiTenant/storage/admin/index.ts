import { IconDatabase } from "@tabler/icons-vue";
import { translate } from "@toonflow/i18n/vue";
import { sharedPanel } from "@toonflow/multi-tenant-scaffold/admin/sharedPanel";
import type { AdminModule } from "@toonflow/multi-tenant-scaffold/admin/types";

const name = "multiTenantStorage";
export default {
  name: "storage",
  groups: [{ group: "settings", title: () => translate("系统设置"), shortTitle: () => translate("系统"), order: 100 }],
  menu: [{ name, group: "settings", order: 30, label: () => translate("文件存储"), icon: IconDatabase }],
  routes: [{ name, path: "storage", meta: { hostPage: true }, component: sharedPanel("storage") }],
} satisfies AdminModule;
