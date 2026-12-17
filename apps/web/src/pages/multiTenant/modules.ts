import { computed, shallowRef, type Component } from "vue";
import type { AdminModule } from "@toonflow/multi-tenant-scaffold/admin/types";
import type { UserModule } from "@toonflow/multi-tenant-scaffold/member/types";
import type { IsolatedPanel } from "./isolatedPanel";

// 浏览器只消费服务端指定的页面包；安装、角色授权、业务开关仍由服务端决定。
export type WebModuleEntry = {
  slot: string;
  packageId: string;
  version: string;
  bundled?: boolean;
  displayName?: string;
  description?: string;
  provides?: readonly string[];
  roles?: readonly ("admin" | "user" | "guest")[];
  memberBase?: string;
  web?: string;
  integrity?: string;
  features?: readonly string[];
  memberUi?: import("@toonflow/multi-tenant-scaffold/member/ui").MemberApproval;
  approval?: { scope: string; digest: string; web?: string; roles: ("guest" | "user" | "admin")[]; mode?: "isolated" };
  panel?: IsolatedPanel;
};

export type WebModule = {
  apiVersion: 1;
  slot: string;
  css?: string;
  admin?: AdminModule;
  member?: UserModule;
  shell?: Component;
  overview?: Component;
  password?: Component;
  account?: Component;
  maintenance?: Component;
  // 只在激活后注册副作用。Vue 组件使用自己的卸载钩子；模块级资源在这里登记释放函数。
  activate?: import("@toonflow/multi-tenant-scaffold/runtime").TenantActivate;
};

export type ActiveModule = {
  entry: WebModuleEntry;
  web?: WebModule;
  ui?: ReturnType<typeof import("./tenantUi").createTenantUi>;
  dispose(): void;
};
export const activeModules = shallowRef<ReadonlyMap<string, ActiveModule>>(new Map());

export function hasTenantModule(slot: string) { return activeModules.value.has(slot); }
export function tenantProvider(capability: string) {
  return Array.from(activeModules.value.values()).find(item => item.entry.provides?.includes(capability));
}
export function tenantWeb(slot: string) { return activeModules.value.get(slot)?.web; }
export const adminModules = computed(() => Array.from(activeModules.value.values()).flatMap(item => item.web?.admin ?? []));
export const memberModules = computed(() => Array.from(activeModules.value.values()).flatMap(item => item.web?.member ?? []));
