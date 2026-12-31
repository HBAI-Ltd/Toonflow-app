import { t, translate } from "@toonflow/i18n/vue";
import { IconUser, IconUsers } from "@tabler/icons-vue";
import { defineAsyncComponent } from "vue";
import type { AdminModule } from "@toonflow/multi-tenant-scaffold/admin/types";

const loadUsers = () => import("./users.vue");
const setupUsers = defineAsyncComponent(loadUsers);

// 账号管理模块在后台的登记：用户管理页、总览上的成员数、操作日志里的操作名称。
export default {
  name: "auth",
  groups: [{ group: "people", title: () => translate("用户与团队"), shortTitle: () => translate("用户"), order: 10 }],
  routes: [{ path: "users", name: "multiTenantUsers", component: loadUsers }],
  menu: [{ group: "people", order: 10, name: "multiTenantUsers", label: () => translate("用户管理"), icon: IconUser,
    setupGuide: () => [{
      title: translate("允许成员自行注册吗？"),
      description: translate("管理员账号只能管理站点。你和团队成员都需要用成员账号登录创作端。"),
      component: setupUsers,
      flow: { group: "launch", role: "option", order: 60 },
    }],
    searchLinks: () => [
      { label: translate("账号列表"), query: { section: "list" }, keywords: [translate("新增账号"), translate("重置密码"), translate("禁用账号")] },
      { label: translate("注册设置"), query: { section: "registration" }, keywords: [translate("开放注册"), translate("允许注册"), translate("自助注册")] },
    ],
  }],
  overviewStats(data) {
    const value = data as { users: number; newUsers: number; disabledUsers: number } | undefined;
    return [{ label: translate("成员数"), value: value ? String(value.users) : "—", icon: IconUsers, to: { name: "multiTenantUsers" }, note: value ? t`今日新增 ${value.newUsers}，已禁用 ${value.disabledUsers}` : "" }];
  },
  operations: () => ({
    "users/create": translate("新建账号"), "users/password": translate("重置账号密码"), "users/state": translate("启用或禁用账号"),
    registration: translate("修改注册开关"),
  }),
} satisfies AdminModule;
