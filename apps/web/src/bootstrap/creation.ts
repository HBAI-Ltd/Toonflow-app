import { createApp, defineAsyncComponent, h, type App } from "vue";
import { createPinia } from "pinia";
import { createPersistedState } from "pinia-plugin-persistedstate";
import type { UserSession } from "@toonflow/multi-tenant-scaffold/member/types";
import { actualPlatform } from "@/lib/platform";
import { browserOnly } from "@toonflow2/webHook/features";
import { registerAppearance } from "@/lib/appearance";
import { pluginServerKey } from "@toonflow/plugin-server/vue";
import { createPluginServerHost } from "@/lib/pluginServer";
import { hasTenantModule, memberModules, tenantProvider, tenantWeb } from "@/pages/multiTenant/modules";
import http from "@/lib/http";
import moduleUnavailable from "@/pages/multiTenant/moduleUnavailable.vue";

export async function createCreationApp(session: UserSession, reportStartup: (stage: string) => void): Promise<App<Element>> {
  // ACT: 创作端的模块会注册设备轮询和 MCP 等能力；确认身份后才加载，登录页不接触全局设置。
  const [
    { default: router }, { loadSettings, settingsStorage, uiSettings }, { registerLanguage },
    { registerAnonymousData }, { registerDownloads }, { registerDesktopProtocol }, { registerDesktopAutoUpdate },
  ] = await Promise.all([
    import("@/router"), import("@/stores/settings"), import("@/lib/i18n"),
    import("@/lib/anonymousData"), import("@/lib/saveFile"), import("@/lib/desktopProtocol"), import("@/stores/desktopUpdate"),
  ]);
  reportStartup("settings");
  await loadSettings();
  reportStartup("root");
  const builtIn = session.enabled ? defineAsyncComponent(() => import("@/App.vue")) : (await import("@/App.vue")).default;
  const scaleRecovery = (await import("@/components/settings/scaleRecovery.vue")).default;
  const shell = () => {
    if (!session.enabled) return h(builtIn);
    if (!hasTenantModule("creation") || !tenantProvider("workspace.projects")) {
      // 创作停用时，账号与其余已安装的成员功能仍然独立可用。
      const account = tenantWeb("memberShell")?.account;
      return account && session.user ? h(account, {
        request: http, modules: memberModules.value, userName: session.user.userName, role: session.user.role,
        visible: true, onLoggedOut: () => window.location.reload(),
      }) : h(moduleUnavailable);
    }
    return h(tenantWeb("creation")?.shell ?? builtIn);
  };
  const app = createApp({ render: () => [shell(), h(scaleRecovery)] });
  const pluginServer = createPluginServerHost();
  app.provide(pluginServerKey, pluginServer.createServer);
  // 节点插件不能引用宿主组件：节点播放器全屏时用的全局播放器从这里取，用到时才加载。
  app.provide("hostVideoPlayer", defineAsyncComponent(() => import("@/components/videoPlayer.vue")));
  app.onUnmount(pluginServer.dispose);
  app.onUnmount(await registerLanguage(uiSettings));
  app.onUnmount(registerAppearance(uiSettings));
  app.use(createPinia().use(createPersistedState({ storage: settingsStorage })));
  reportStartup("router");
  app.use(router);
  await router.isReady();
  if (!browserOnly && !session.enabled) app.onUnmount(registerAnonymousData());
  app.onUnmount(registerDownloads());
  if (actualPlatform.isLocalDesktop && !session.enabled) {
    app.onUnmount(registerDesktopProtocol());
    app.onUnmount(registerDesktopAutoUpdate());
  }
  return app;
}
