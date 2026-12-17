import { IconDatabaseCog } from "@tabler/icons-vue";
import { translate } from "@toonflow/i18n/vue";
import database from "./database.vue";
import type { AdminModule } from "@toonflow/multi-tenant-scaffold/admin/types";

const name = "multiTenantDatabase";
export default {
  name: "database",
  groups: [{ group: "settings", title: () => translate("系统设置"), shortTitle: () => translate("系统"), order: 100 }],
  menu: [{ name, group: "settings", order: 35, label: () => translate("数据库"), icon: IconDatabaseCog }],
  routes: [{ name, path: "database", component: database }],
  operations: () => ({
    save: translate("保存数据库设置"),
    migrate: translate("迁移数据库"),
    "drivers/install": translate("安装数据库驱动"),
    "drivers/uninstall": translate("卸载数据库驱动"),
  }),
} satisfies AdminModule;
