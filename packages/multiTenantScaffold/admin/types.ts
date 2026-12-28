import type { Component, InjectionKey } from "vue";
import type { RouteRecordRaw } from "vue-router";

// 页面上显示的站点信息：名称留空表示使用默认名称，图片地址留空表示使用默认标识。
export type SiteDefaults = { ui: Record<string, unknown>; general: Record<string, unknown> };
export type SiteInfo = { name: string; logoUrl: string; announcement: string; loginImageUrl?: string; defaults?: SiteDefaults };
export type AdminRequest = <T>(config: {
  method: "GET" | "POST" | "PUT" | "DELETE";
  url: string;
  data?: unknown;
  params?: Record<string, string | number | boolean>;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  timeout?: number;
}) => Promise<T>;

// ---- 后台的模块约定 ----
// 后台按功能模块组织：每个模块在自己包的 admin/ 下放页面，并在 admin/index.ts 里默认导出一份登记（AdminModule），
// 宿主把要用的模块列成清单交给外壳。外壳不认识任何一个模块，模块之间也互不引用、互不登记：菜单、路由、总览上的内容都从登记里汇总。
// 要按账号做事的模块（空间上限、余额等）在自己的页面里用账号列表骨架（accountList.vue），不往别的模块的页面里加内容。

/** 自定义分组随模块一起注册与撤回。 */
export type AdminMenuGroup = string;
/** 引导页通过 setupStatus 报告进度。写入或有未保存的修改时留在当前页，其他提示只阻止“下一步”。 */
export type AdminSetupStatus = { busy?: boolean; dirty?: boolean; message?: string };
export type AdminSetupStep = { key?: string; title: string; description: string; component: Component };
export type AdminMenuItem = {
  group: AdminMenuGroup;
  /** 组内的排列顺序，数字小的在前。 */
  order: number;
  /** 路由名。 */
  name: string;
  label: () => string;
  icon: Component;
  /** 接受指定查询参数时，其他页面可在同类对象旁展示此菜单的直达链接。 */
  contextKey?: string;
  /** 在同一页面内提供搜索直达入口，不新增路由或侧栏菜单。 */
  searchLinks?: () => readonly { label: string; query: Record<string, string>; keywords?: readonly string[] }[];
  /** 登记菜单负责的引导页。key 与 setupPrompt.steps 对应，单步模块省略。页面通过 setupStep 接收该值。 */
  setupGuide?: () => readonly AdminSetupStep[];
  /** 不写表示一直显示。返回 false 时不显示、直接打开地址也会回到总览；返回 undefined 表示还不知道，先不显示。 */
  visible?: () => boolean | undefined;
};
/** 总览页顶部的一个数字。 */
export type OverviewStat = { label: string; value: string; icon: Component; note?: string; to?: { name: string; query?: Record<string, string> } };
export type AdminUser = { id: string; userName: string };
/** 账号列表骨架里的一行：一个成员账号。 */
export type AdminAccount = AdminUser & { disabled: boolean; createdAt: number; lastLoginAt: number };
export type AdminModule = {
  groups?: readonly { group: string; title(): string; shortTitle?(): string; order: number }[];
  /** 模块名，与服务端的模块同名：接口在 /api/multiTenant/<name>/ 下。 */
  name: string;
  /** 页面路由（路径相对于后台根路径）。 */
  routes: RouteRecordRaw[];
  menu: AdminMenuItem[];
  /** 登录后台后调用一次：state 是后台状态接口返回的内容，模块从中取自己要用的部分。 */
  setup?(state: Record<string, unknown>): void;
  /** 总览页顶部的数字：data 是总览接口返回的内容，还没读到时为 undefined。 */
  overviewStats?(data: Record<string, unknown> | undefined): OverviewStat[];
  /** 总览页里的区块：接收 request，登录失效时发 sessionExpired。 */
  overviewSections?: Component[];
  /** 操作日志里显示的操作名称：键是相对于模块接口前缀的小写路径，例如 users/create。 */
  operations?(): Record<string, string>;
};

/** 外壳提供给页面的能力（页面用 inject 取）。 */
export type AdminShell = {
  /** 成员访问创作页面的地址（当前浏览器用的这个）。 */
  creationUrl: string;
  /** 站点名称或标识改了之后通知外壳和宿主。 */
  siteChanged(site: SiteInfo): void;
  /** 宿主交给外壳的模块清单。 */
  modules: AdminModule[];
  /** 基座和各模块登记的操作名称，键是去掉 /api/ 前缀的小写路径。 */
  operations(): Record<string, string>;
};
// UMD 各有独立的模块作用域，同一个注入契约必须跨包共享键。
export const adminShellKey: InjectionKey<AdminShell> = Symbol.for("toonflow.multiTenant.adminShell.v1");

/**
 * 宿主提供的驱动界面（页面用 inject 取）：驱动卡片列表与安装驱动窗口，文件存储、数据库与模块里的可插拔驱动共用同一套。
 * cards 的属性：items、label、locked、removing、disabled，事件 configure、uninstall（驱动名称）；
 * install 的属性：v-model、aiAvailable、install(source, force)、prompt，事件 installed。没有提供时模块不显示驱动管理。
 */
export type DriverUi = { cards: Component; install: Component };
export const driverUiKey: InjectionKey<DriverUi> = Symbol.for("toonflow.multiTenant.driverUi.v1");

// 说明文字按需使用宿主 Markdown 渲染器，未注入时由页面显示纯文本。
export const readmeRendererKey: InjectionKey<Component> = Symbol.for("toonflow.multiTenant.readmeRenderer.v1");
export const providerAssistantKey: InjectionKey<Component> = Symbol.for("toonflow.multiTenant.providerAssistant.v1");
export const providerTestPanelKey: InjectionKey<Component> = Symbol.for("toonflow.multiTenant.providerTestPanel.v1");
export const providerUpgradeKey: InjectionKey<(version?: string, available?: string) => string> = Symbol.for("toonflow.multiTenant.providerUpgrade.v1");
