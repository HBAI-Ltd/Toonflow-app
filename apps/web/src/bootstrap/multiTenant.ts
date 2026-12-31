import { computed, createApp, defineAsyncComponent, h, shallowRef, type App } from "vue";
import { ElConfigProvider } from "element-plus";
import { elementLocales } from "@toonflow/i18n/elementPlus";
import { detectLocale, locale, translate } from "@toonflow/i18n/vue";
import http, { adminPath, sessionExpiredKey, watchFetchResponses } from "@/lib/http";
import { registerAppearance, resolveUiSettings } from "@/lib/appearance";
import { registerLanguage } from "@/lib/i18n";
import { hasTenantModule, tenantProvider, tenantWeb } from "@/pages/multiTenant/modules";
import moduleUnavailable from "@/pages/multiTenant/moduleUnavailable.vue";
import type { Session } from "@/stores/multiTenant";
import { applySite, brandLogo, brandName, cloudStorage, currentUser, customLogo, memberSession, publicWeb, site } from "@/stores/multiTenant";

function readSession(language = locale.value) {
  return http<Session>({ method: "GET", url: "/api/multiTenant/session", headers: { "Accept-Language": language } });
}

export async function initializeMultiTenant(): Promise<{ session: Session; app?: App<Element>; stop?: () => void }> {
  const session = await readSession(detectLocale(navigator.languages));
  let sessionExpired = false;
  try {
    sessionExpired = sessionStorage.getItem(sessionExpiredKey) === "1";
    sessionStorage.removeItem(sessionExpiredKey);
  } catch { /* 存储不可用时不显示原因。 */ }
  currentUser.value = session.user;
  publicWeb.value = session.enabled;
  cloudStorage.value = session.cloudStorage;
  if (!session.enabled) return { session };

  const current = shallowRef(session);
  function applySession(value: Session) {
    current.value = value;
    // 会话整份替换，撤掉的模块不保留旧配置。
    applySite(value.site ?? { name: "", logoUrl: "", announcement: "", loginImageUrl: "" });
    memberSession.value = value.user?.role === "user" ? value : undefined;
  }
  const { startTenantModules } = await import("@/pages/multiTenant/runtime");
  let refreshId = 0;
  let stopFetch: (() => void) | undefined;
  async function refreshSession() {
    const id = ++refreshId;
    const value = await readSession();
    if (id !== refreshId) return;
    // 会话身份与维护页的切换需要重新建立根应用，其余模块变更留在原页面。
    if (session.user?.id !== value.user?.id || session.user?.role !== value.user?.role || !value.enabled ||
      (value.user?.role === "user" && !!value.maintenance?.enabled !== !!session.maintenance?.enabled)) {
      window.location.reload();
      return;
    }
    applySession(value);
  }
  const stopModules = await startTenantModules(refreshSession);
  // 同一入口的不同标签页共用会话。账号变化后重新选择壳与页面包，不沿用游客的空登记。
  const syncSession = () => { void refreshSession().catch(error => console.warn("[multiTenant] 刷新会话失败", error)); };
  const restore = (event: PageTransitionEvent) => { if (event.persisted) syncSession(); };
  window.addEventListener("focus", syncSession);
  window.addEventListener("pageshow", restore);
  function stop() {
    refreshId++;
    window.removeEventListener("focus", syncSession);
    window.removeEventListener("pageshow", restore);
    stopFetch?.();
    memberSession.value = undefined;
    stopModules();
  }
  applySession(session);
  if (session.user?.role === "admin") {
    const { createAdminApp } = await import("./admin");
    return { session, stop, app: await createAdminApp() };
  }
  if (session.user && !session.maintenance?.enabled) {
    stopFetch = watchFetchResponses();
    return { session, stop };
  }
  const defaultFilm = defineAsyncComponent(() => import("@/pages/hello/bg.vue"));
  const failedImage = shallowRef("");
  function renderPage() {
    const maintenance = current.value.maintenance;
    const shared = { request: http, logoUrl: brandLogo.value, siteName: brandName.value, customLogo: customLogo.value };
    if (session.user) {
      const page = tenantProvider("site.brand")?.web?.maintenance;
      return page ? h(page, { ...shared, message: maintenance?.message, endsAt: maintenance?.endsAt }) : h(moduleUnavailable);
    }
    const login = tenantWeb("memberShell")?.shell;
    if (!login || !hasTenantModule("identity")) return h(moduleUnavailable);
    const imageUrl = site.value.loginImageUrl;
    return h(login, {
      ...shared, admin: !!adminPath,
      registrationEnabled: !adminPath && !!tenantProvider("account.registration") && !!current.value.registrationEnabled,
      sessionExpired, onAuthenticated: () => window.location.reload(),
      notice: !adminPath && maintenance?.enabled ? [maintenance.message || translate("站点维护中，请稍后再来"),
        ...maintenance.endsAt ? [`${translate("预计结束时间")} ${new Intl.DateTimeFormat(locale.value, { dateStyle: "medium", timeStyle: "short" }).format(maintenance.endsAt)}`] : []].join("\n") : "",
    }, {
      art: () => imageUrl && imageUrl !== failedImage.value ? h("img", {
        key: imageUrl, src: imageUrl, alt: "",
        onError: () => { failedImage.value = imageUrl; },
      }) : h(defaultFilm, { frameWidthRatio: 0.8 }),
    });
  }
  const app = createApp({ render: () => h(ElConfigProvider, { locale: elementLocales[locale.value] }, renderPage) });
  const ui = computed(() => resolveUiSettings(site.value.defaults?.ui ?? {}));
  app.onUnmount(await registerLanguage(ui));
  app.onUnmount(registerAppearance(ui));
  return { session, stop, app };
}
