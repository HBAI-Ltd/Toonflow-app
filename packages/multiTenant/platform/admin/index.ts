import { translate } from "@toonflow/i18n/vue";
import { IconBrowser, IconHistory, IconSettings } from "@tabler/icons-vue";
import { defineAsyncComponent } from "vue";
import type { AdminModule } from "@toonflow/multi-tenant-scaffold/admin/types";

const sitePage = () => import("./site.vue");
const setupSite = defineAsyncComponent(sitePage);

// 平台设置模块在后台的登记：站点设置、运行模式、操作日志三页，以及总览页上的“创作入口”。
export default {
  name: "platform",
  groups: [{ group: "settings", title: () => translate("系统设置"), shortTitle: () => translate("系统"), order: 100 }],
  routes: [
    { path: "auditLog", name: "multiTenantAuditLog", component: () => import("./auditLog.vue") },
    { path: "site", name: "multiTenantSite", component: sitePage },
    { path: "runMode", name: "multiTenantRunMode", component: () => import("./runMode.vue") },
  ],
  menu: [
    { group: "settings", order: 60, name: "multiTenantAuditLog", label: () => translate("操作日志"), icon: IconHistory },
    {
      group: "settings", order: 10, name: "multiTenantSite", label: () => translate("站点设置"), icon: IconBrowser,
      setupGuide: () => [{
        title: translate("设置站点外观"),
        description: translate("为团队设置站点名称、标识和登录页图片。保留默认外观可直接进入下一步。"),
        component: setupSite,
        flow: { group: "launch", role: "option", order: 10 },
      }],
      searchLinks: () => [
        { label: translate("站点外观"), query: { section: "brand" }, keywords: [translate("登录页图片"), translate("站点名称"), translate("站点标识"), "logo"] },
        {
          label: translate("通用设置"), query: { section: "general" },
          keywords: [translate("常规设置"), translate("默认外观"), translate("外观模式"), translate("主题颜色"), translate("主题色"),
            translate("界面风格"), translate("字体大小"), translate("界面圆角"), translate("语言"), translate("画布布局"),
            translate("界面缩放"), translate("Agent 通知"), translate("画布连线")],
        },
        { label: translate("成员公告"), query: { section: "notice" } },
      ],
    },
    {
      group: "settings", order: 20, name: "multiTenantRunMode", label: () => translate("运行模式"), icon: IconSettings,
      searchLinks: () => [
        { label: translate("创作端维护"), query: { section: "maintenance" }, keywords: [translate("定时结束")] },
        { label: translate("创作入口"), query: { section: "access" }, keywords: [translate("连接地址"), translate("访问端口")] },
      ],
    },
  ],
  overviewSections: [defineAsyncComponent(() => import("./overviewAccess.vue"))],
  operations: () => ({ "site/save": translate("保存站点设置"), maintenance: translate("修改创作端维护") }),
} satisfies AdminModule;
