import { translate } from "@toonflow/i18n/vue";
import { IconFolder } from "@tabler/icons-vue";
import type { AdminModule } from "@toonflow/multi-tenant-scaffold/admin/types";

// 项目模块在后台的登记：项目管理页、操作日志里的操作名称。
export default {
  name: "projects",
  groups: [{ group: "workspace", title: () => translate("项目与空间"), shortTitle: () => translate("项目"), order: 20 }],
  routes: [{ path: "projects", name: "multiTenantProjects", component: () => import("./projects.vue") }],
  menu: [{ group: "workspace", order: 10, name: "multiTenantProjects", label: () => translate("项目管理"), icon: IconFolder,
    searchLinks: () => [
      { label: translate("使用中"), query: { section: "active" }, keywords: [translate("正常项目"), translate("导入项目")] },
      { label: translate("回收站"), query: { section: "deleted" }, keywords: [translate("恢复项目"), translate("彻底删除"), translate("已删除")] },
    ],
  }],
  operations: () => ({
    import: translate("导入项目"), restore: translate("恢复项目"), purge: translate("彻底删除项目"),
  }),
} satisfies AdminModule;
