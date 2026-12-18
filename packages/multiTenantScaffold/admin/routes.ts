import { computed, inject } from "vue";
import { useRoute, useRouter, type RouteRecordRaw } from "vue-router";
import { adminShellKey, type AdminModule } from "./types";

// 后台子页走 hash。接口和需登录的文件跟随文档入口，创作端与单机仍从根路径访问。
export function adminEntryPath() {
  return window.location.pathname.match(/^(\/[a-f0-9]{32})\/?$/)?.[1] ?? "";
}

// 可选模块的菜单随模块装卸而变化，路由登记失败时也不能创建跳转链接。
export function useAdminMenuAvailable(name: string) {
  const shell = inject(adminShellKey);
  const router = useRouter();
  return computed(() => {
    const item = shell?.modules.flatMap(module => module.menu).find(entry => entry.name === name);
    return !!item && (!item.visible || item.visible() === true) && router.hasRoute(name);
  });
}

// 分区只占用当前页面的 section 参数，保留其他筛选条件。旧链接和未知值均回到首项。
export function useAdminSection<const T extends readonly [string, ...string[]]>(names: T) {
  const route = useRoute();
  const router = useRouter();
  const section = computed<T[number]>(() => {
    const value = route.query.section;
    return typeof value === "string" && names.includes(value) ? value : names[0];
  });
  async function selectSection(next: T[number]) {
    if (section.value === next || !names.includes(next)) return;
    return router.replace({ query: { ...route.query, section: next }, hash: route.hash });
  }
  return { section, selectSection };
}

// 外壳只持有总览，其余页面跟随模块登记。
export function adminRoutes(modules: AdminModule[]): RouteRecordRaw[] {
  return [
    { path: "", redirect: { name: "multiTenantOverview" } },
    { path: "overview", name: "multiTenantOverview", component: () => import("./overview.vue") },
    ...modules.flatMap(module => module.routes),
    { path: ":pathMatch(.*)*", redirect: { name: "multiTenantOverview" } },
  ];
}
