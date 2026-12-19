import { computed, defineComponent, h, watch } from "vue";
import { createRouter, createWebHashHistory } from "vue-router";
import { IconPackages, IconRefresh } from "@tabler/icons-vue";
import { translate } from "@toonflow/i18n/vue";
import type { AdminModule } from "@toonflow/multi-tenant-scaffold/admin/types";
import { currentUser } from "@/stores/multiTenant";
import { adminModules, tenantWeb } from "./modules";

// 管理页由宿主持有，不依赖任一可停用的业务槽位。
const moduleControl: AdminModule = {
  name: "moduleControl",
  groups: [
    { group: "extensions", title: () => translate("扩展管理"), shortTitle: () => translate("扩展"), order: 80 },
    { group: "settings", title: () => translate("系统设置"), shortTitle: () => translate("系统"), order: 100 },
  ],
  menu: [{
    group: "extensions", order: 10, name: "multiTenantModules", label: () => translate("模块管理"), icon: IconPackages,
    searchLinks: () => [
      { label: translate("功能模块"), query: { section: "module" }, keywords: [translate("手动安装"), translate("卸载模块")] },
      { label: translate("画布节点"), query: { section: "node" } },
      { label: translate("基础服务"), query: { section: "system" } },
      { label: translate("事件链"), query: { section: "events" }, keywords: [translate("监听模块")] },
    ],
  }, {
    group: "settings", order: 40, name: "multiTenantUpdate", label: () => translate("系统更新"), icon: IconRefresh,
    searchLinks: () => [{ label: translate("检查更新"), query: {}, keywords: [translate("一键更新"), translate("版本")] }],
  }],
  routes: [
    { path: "modules", name: "multiTenantModules", meta: { hostPage: true }, component: () => import("./moduleControl.vue") },
    { path: "update", name: "multiTenantUpdate", meta: { hostPage: true }, component: () => import("./systemUpdate.vue") },
  ],
};

// 同一份登记驱动路由和菜单。一个有冲突的可选包不能替换别的包的登录后路由。
export const installedAdminModules = computed(() => {
  const paths = new Set(["overview", "preferences"]);
  const names = new Set(["multiTenantShell", "multiTenantOverview", "multiTenantPreferences"]);
  const available = [moduleControl, ...adminModules.value];
  return available.filter(item => {
    if (item === moduleControl && currentUser.value?.role !== "admin") return false;
    const ownPaths = new Set<string>();
    const ownNames = new Set<string>();
    if (!Array.isArray(item.menu) || !Array.isArray(item.routes) || item.routes.some(route => {
      if (!route || typeof route.name !== "string" || names.has(route.name) || ownNames.has(route.name)
        || typeof route.path !== "string" || !/^[a-zA-Z0-9]+$/.test(route.path)
        || paths.has(route.path.toLowerCase()) || ownPaths.has(route.path.toLowerCase())
        || !route.component || route.children || route.alias || route.redirect) return true;
      ownNames.add(route.name);
      ownPaths.add(route.path.toLowerCase());
      return false;
    }) || item.menu.some(entry => !entry || !ownNames.has(entry.name) || typeof entry.label !== "function")) {
      console.warn("[multiTenant] 后台路由登记冲突", item.name);
      return false;
    }
    for (const path of ownPaths) paths.add(path);
    for (const name of ownNames) names.add(name);
    return true;
  });
});

export function createAdminRouter() {
  const overview = defineComponent({
    inheritAttrs: false,
    setup(_, { attrs }) {
      return () => {
        const component = tenantWeb("adminShell")?.overview;
        return component ? h(component, attrs) : null;
      };
    },
  });
  const router = createRouter({
    history: createWebHashHistory(),
    routes: [
      {
        path: "/multiTenant", name: "multiTenantShell", component: () => import("./index.vue"),
        children: [
          { path: "", redirect: { name: "multiTenantOverview" } },
          { path: "overview", name: "multiTenantOverview", component: overview },
          { path: "preferences", name: "multiTenantPreferences", meta: { hostPage: true }, component: () => import("@/components/settings/panels/general/ui.vue") },
        ],
      },
      { path: "/:pathMatch(.*)*", redirect: { name: "multiTenantOverview", query: {}, hash: "" } },
    ],
  });
  const registered = new Map<AdminModule, (() => void)[]>();
  const stop = watch(installedAdminModules, modules => {
    const current = router.currentRoute.value;
    let removed = false;
    for (const [old, cleanups] of registered) {
      if (modules.includes(old)) continue;
      if (old.routes.some(route => route.name === current.name)) removed = true;
      for (const cleanup of cleanups) cleanup();
      registered.delete(old);
    }
    for (const item of modules) {
      if (registered.has(item)) continue;
      const cleanups: (() => void)[] = [];
      try {
        for (const route of item.routes) cleanups.push(router.addRoute("multiTenantShell", route));
        registered.set(item, cleanups);
      } catch (error) {
        for (const cleanup of cleanups) cleanup();
        console.error("[multiTenant] 登记后台路由失败", item.name, error);
      }
    }
    if (removed) void router.replace({ path: current.path, query: current.query, hash: current.hash, force: true });
  }, { immediate: true, flush: "sync" });
  return { router, stop };
}
