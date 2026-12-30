import { createApp, h } from "vue";
import { createPinia } from "pinia";
import { createPersistedState } from "pinia-plugin-persistedstate";
import { RouterView } from "vue-router";
import { ElConfigProvider } from "element-plus";
import { elementLocales } from "@toonflow/i18n/elementPlus";
import { locale } from "@toonflow/i18n/vue";
import { pluginServerKey } from "@toonflow/plugin-server/vue";
import { createPluginServerHost } from "@/lib/pluginServer";
import { registerAppearance } from "@/lib/appearance";
import { registerLanguage } from "@/lib/i18n";
import { registerDownloads } from "@/lib/saveFile";
import { createAdminRouter } from "@/pages/multiTenant/router";
import { loadSettings, settingsStorage, uiSettings } from "@/stores/settings";
import scaleRecovery from "@/components/settings/scaleRecovery.vue";

// 管理后台有自己的路由和根应用，创作端或工作区下线时管理员仍能进入后台。
export async function createAdminApp() {
  await loadSettings();
  const app = createApp({ render: () => h(ElConfigProvider, { locale: elementLocales[locale.value] }, () => [h(RouterView), h(scaleRecovery)]) });
  const pluginServer = createPluginServerHost();
  app.provide(pluginServerKey, pluginServer.createServer);
  app.onUnmount(pluginServer.dispose);
  app.use(createPinia().use(createPersistedState({ storage: settingsStorage })));
  app.onUnmount(await registerLanguage(uiSettings));
  app.onUnmount(registerAppearance(uiSettings));
  app.onUnmount(registerDownloads());
  document.documentElement.style.setProperty("--titleBarHeight", "0px");
  const { router, stop } = createAdminRouter();
  app.onUnmount(stop);
  app.use(router);
  await router.isReady();
  return app;
}
