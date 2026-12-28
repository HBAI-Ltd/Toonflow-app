import * as vue from "vue";
import * as router from "vue-router";
import * as elementPlus from "element-plus";
import * as i18n from "@toonflow/i18n/vue";
import * as modelIcons from "@toonflow/model-icons";
import http from "@/lib/http";
import { memberActions, memberPoints } from "@toonflow/multi-tenant-scaffold/member/ui";
import { createTenantUi } from "./tenantUi";
import { pageEvents, publishPageEvent } from "./pageEvents";
import { currentUser } from "@/stores/multiTenant";
import { activeModules, type ActiveModule, type WebModule, type WebModuleEntry } from "./modules";
import { validatePanel, withPanel } from "./isolatedPanel";

// 页面包只从同源受信部署清单加载。浏览器内的 UMD 与宿主同权，不能拿来运行不受信的用户脚本。
const host = { vue, router, elementPlus, i18n, modelIcons };
const exportsBySlot: Record<string, WebModule> = Object.create(null);
Object.assign(window, { toonflowTenantHost: host, toonflowTenantModules: exportsBySlot });

type Manifest = { revision: string; scope?: string; policy?: string; modules: WebModuleEntry[] };
const isDigest = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
function validateManifest(value: Manifest) {
  const seen = new Set<string>();
  if (!isDigest(value?.revision) || !Array.isArray(value.modules)) throw new Error("模块清单无效");
  if ((value.scope !== undefined || value.policy !== undefined) && (!isDigest(value.scope) || !isDigest(value.policy))) {
    throw new Error("模块站点信息无效");
  }
  for (const entry of value.modules) {
    if (!entry || typeof entry.slot !== "string" || !/^[a-z][a-zA-Z0-9]{0,63}$/.test(entry.slot) || seen.has(entry.slot)
      || typeof entry.packageId !== "string" || !/^[a-z][a-zA-Z0-9]*(?:[.-][a-zA-Z0-9]+)*$/.test(entry.packageId)
      || typeof entry.version !== "string" || !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9]+)?$/.test(entry.version)) throw new Error("模块清单包含无效或重复的模块");
    seen.add(entry.slot);
    if (entry.bundled !== undefined && typeof entry.bundled !== "boolean"
      || entry.displayName !== undefined && typeof entry.displayName !== "string"
      || entry.description !== undefined && typeof entry.description !== "string") throw new Error("模块描述无效");
    if (entry.memberBase !== undefined && !/^\/api\/multiTenant\/[a-zA-Z0-9]+(?:\/[a-zA-Z0-9]+)*$/.test(entry.memberBase)) throw new Error("成员接口前缀无效");
    if (entry.roles !== undefined && (!Array.isArray(entry.roles) || entry.roles.some(role => !["admin", "user", "guest"].includes(role)))) throw new Error("模块授权角色无效");
    const grant = entry.approval;
    if (grant === undefined) {
      // 基础服务保留原身份约定。其余模块逐项核验预装标记或站点登记信息。
      if (entry.packageId.startsWith("standard.")) {
        if (entry.packageId !== "standard." + entry.slot || entry.version !== "1.0.0") throw new Error("基础服务版本无效");
      } else if (entry.bundled !== true) throw new Error("页面模块与本站登记信息不符");
    } else {
      if (entry.packageId.startsWith("standard.") || !grant || !value.scope || grant.scope !== value.scope
        || !isDigest(grant.digest) || !Array.isArray(grant.roles) || !grant.roles.length
        || grant.roles.some(role => !["guest", "user", "admin"].includes(role))
        || grant.mode !== undefined && (grant.mode !== "isolated" || !!grant.web || grant.roles.includes("guest"))
        || (grant.web !== undefined && !isDigest(grant.web))) throw new Error("页面模块与本站登记信息不符");
      Object.freeze(grant.roles);
      Object.freeze(grant);
    }
    for (const list of [entry.features, entry.provides]) {
      if (list === undefined) continue;
      if (!Array.isArray(list) || list.some(name => typeof name !== "string" || !name.trim())) throw new Error("模块能力声明无效");
      Object.freeze(list);
    }
    const ui = entry.memberUi;
    if (ui) {
      if ((grant?.web && (!grant.roles.includes("user") || grant.roles.includes("guest"))) || !entry.web ||
          !Array.isArray(ui.points) || ui.points.some(point => !memberPoints.includes(point)) ||
          !Array.isArray(ui.actions) || ui.actions.some(action => !memberActions.includes(action))) throw new Error("成员页面声明无效");
      Object.freeze(ui.actions);
      Object.freeze(ui.points);
      Object.freeze(ui);
    }
    validatePanel(entry);
    if (entry.web !== undefined || entry.integrity !== undefined) {
      const prefix = "/api/multiTenant/modules/web?slot=" + entry.slot + "&digest=";
      const digest = typeof entry.web === "string" && entry.web.startsWith(prefix) ? entry.web.slice(prefix.length) : "";
      if (!isDigest(digest) || (grant?.web && digest !== grant.web)
        || entry.integrity !== "sha256-" + btoa(digest.match(/../g)!.map(hex => String.fromCharCode(parseInt(hex, 16))).join(""))) {
        throw new Error("页面地址或文件摘要无效");
      }
    }
  }
}

function loadWeb(entry: WebModuleEntry): Promise<WebModule> {
  const url = new URL(entry.web!, location.origin);
  if (url.origin !== location.origin || url.pathname !== "/api/multiTenant/modules/web" || url.searchParams.get("slot") !== entry.slot
    || !entry.integrity || !/^sha256-[A-Za-z0-9+/]{43}=$/.test(entry.integrity)) throw new Error("模块地址或完整性摘要无效");
  const slot = entry.slot;
  const integrity = entry.integrity;
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const timer = window.setTimeout(() => finish(new Error("加载页面模块超时")), 20000);
    let result: WebModule | undefined;
    // 只接受本轮同步导出。超时后才执行的旧脚本不会替换已经激活的新包。
    Object.defineProperty(exportsBySlot, slot, {
      configurable: true, get: () => result,
      set: (value: WebModule) => { if (document.currentScript === script) result = value; },
    });
    function finish(error?: Error) {
      clearTimeout(timer);
      script.onload = script.onerror = null;
      script.remove();
      delete exportsBySlot[slot];
      if (error) return reject(error);
      if (!result || result.apiVersion !== 1 || result.slot !== slot || (result.admin && result.admin.name !== slot)
        || (result.member && result.member.name !== slot) || (slot === "adminShell" && (!result.shell || !result.overview))
        || (slot === "memberShell" && (!result.shell || !result.account))) return reject(new Error("页面模块接口不兼容"));
      resolve(result);
    }
    script.src = url.href;
    script.integrity = integrity;
    script.onload = () => finish();
    script.onerror = () => finish(new Error("页面模块加载失败，请检查版本和完整性摘要"));
    document.head.append(script);
  });
}

function activate(entry: WebModuleEntry, web?: WebModule): ActiveModule {
  const controller = new AbortController();
  const scope = vue.effectScope(true);
  const cleanups: (() => void)[] = [];
  const dispose = () => {
    if (controller.signal.aborted) return;
    controller.abort();
    for (const stop of [...cleanups.reverse(), () => scope.stop()]) {
      try { stop(); } catch (error) { console.warn("[multiTenant] 释放模块资源失败", entry.slot, error); }
    }
  };
  try {
    if (web?.css) {
      const style = document.createElement("style");
      style.dataset.tenantModule = entry.slot;
      style.textContent = web.css;
      document.head.append(style);
      cleanups.push(() => style.remove());
    }
    const ui = web ? createTenantUi(entry, controller.signal, http, web.member) : undefined;
    const cleanup = scope.run(() => web?.activate?.({
      entry: Object.freeze(entry), signal: controller.signal, ui: ui?.ui, events: pageEvents(entry, controller.signal),
      onDispose(stop) { if (controller.signal.aborted) stop(); else cleanups.push(stop); },
    }));
    if (typeof cleanup === "function") cleanups.push(cleanup);
    if (ui && entry.memberUi?.actions.some(action => !ui.guards.value.some(guard => guard.action === action))) {
      throw new Error("页面包缺少已声明的操作检查");
    }
    return { entry, ui, web: web && withPanel(entry, web, controller.signal), dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

// 只换变动的包。空清单会撤销所有页面扩展；清单请求失败时保留上一次有效状态。
export async function startTenantModules(onChange: () => Promise<void>) {
  const lifetime = new AbortController();
  let applied: string | undefined;
  let appliedScope: string | undefined;
  let appliedPolicy: string | undefined;
  let running = false;
  let retry = false;
  async function refresh() {
    if (running || lifetime.signal.aborted) return;
    running = true;
    try {
      const manifest = await http<Manifest>({ method: "GET", url: "/api/multiTenant/modules/manifest", timeout: 10000, signal: lifetime.signal });
      validateManifest(manifest);
      // 同一文档不混用两家企业的代码。部署配置变动时重新加载页面，撤销旧脚本的全局状态。
      if (applied !== undefined && (appliedScope !== manifest.scope || appliedPolicy !== manifest.policy)) {
        lifetime.abort();
        for (const item of activeModules.value.values()) item.dispose();
        activeModules.value = new Map();
        location.reload();
        return;
      }
      const role = currentUser.value?.role;
      const needsWeb = (entry: WebModuleEntry) => !!entry.web &&
        (!entry.roles || entry.roles.includes(role ?? "guest")) &&
        (!entry.approval?.web || entry.approval.roles.includes(role ?? "guest")) &&
        (!role ? entry.slot === "memberShell" : entry.slot !== (role === "admin" ? "memberShell" : "adminShell"));
      if (manifest.revision === applied && !retry && manifest.modules.every(entry =>
        !!activeModules.value.get(entry.slot)?.web === needsWeb(entry))) return;
      const previous = activeModules.value;
      const next = new Map<string, ActiveModule>();
      const changed = new Set(previous.keys());
      retry = false;
      const rows = await Promise.all(manifest.modules.map(async entry => {
        const old = previous.get(entry.slot);
        // 同一组页面字节也可能重新声明能力或收回权限，只有整个登记未变化时才能沿用旧实例。
        if (old && !!old.web === needsWeb(entry) && JSON.stringify(old.entry) === JSON.stringify(entry)) return old;
        // 登录页只需要登录壳及站点信息。成员不执行管理壳，管理员不执行成员壳。
        try {
          const web = needsWeb(entry) ? await loadWeb(entry) : undefined;
          if (!lifetime.signal.aborted) return activate(entry, web);
        } catch (error) {
          retry = true;
          console.error("[multiTenant] 页面模块不可用", entry.slot, error);
          // 已撤销的包不会走这里；同一提供者更新失败时保留上一份可用界面。
          if (entry.memberUi?.actions.length && role === "user") {
            // 只保留检查声明用于拒绝相应动作。不能沿用撤销的检查或默默跳过新版本。
            return activate(entry);
          }
          if (old?.entry.packageId === entry.packageId && !!old.web === needsWeb(entry) && needsWeb(old.entry)
            && JSON.stringify(old.entry.provides) === JSON.stringify(entry.provides)
            && JSON.stringify(old.entry.features) === JSON.stringify(entry.features)
            && JSON.stringify(old.entry.memberUi) === JSON.stringify(entry.memberUi)
            && JSON.stringify(old.entry.approval?.roles) === JSON.stringify(entry.approval?.roles)) return old;
        }
      }));
      for (const row of rows) {
        if (!row) continue;
        if (lifetime.signal.aborted) { row.dispose(); continue; }
        const slot = row.entry.slot;
        next.set(slot, row);
        if (row === previous.get(slot)) changed.delete(slot);
        else changed.add(slot);
      }
      if (lifetime.signal.aborted) return;
      const initial = applied === undefined;
      if (initial || changed.size || applied !== manifest.revision) {
        activeModules.value = next;
        await vue.nextTick();
        for (const slot of changed) previous.get(slot)?.dispose();
        publishPageEvent("host.modules", { revision: manifest.revision, initial, count: next.size });
        if (!initial) {
          window.dispatchEvent(new CustomEvent("toonflow:tenant-modules-changed", {
            detail: { revision: manifest.revision, slots: [...next.keys()], changed: [...changed] },
          }));
          await onChange();
        }
      }
      applied = manifest.revision;
      appliedScope = manifest.scope;
      appliedPolicy = manifest.policy;
    } finally { running = false; }
  }
  await refresh();
  const update = () => { void refresh().catch(error => { if (!lifetime.signal.aborted) console.warn("[multiTenant] 同步模块清单失败", error); }); };
  const timer = window.setInterval(update, 5000);
  window.addEventListener("focus", update);
  window.addEventListener("toonflow:refresh-tenant-modules", update);
  return () => {
    lifetime.abort();
    clearInterval(timer);
    window.removeEventListener("focus", update);
    window.removeEventListener("toonflow:refresh-tenant-modules", update);
    for (const item of activeModules.value.values()) item.dispose();
    activeModules.value = new Map();
  };
}
