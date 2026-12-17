import { computed, defineComponent, h, onBeforeUnmount, onErrorCaptured, ref, shallowRef, type Component } from "vue";
import { ElMessage } from "element-plus";
import { translate } from "@toonflow/i18n/vue";
import { memberActions, memberPoints, type MemberAction, type MemberData, type MemberPoint } from "@toonflow/multi-tenant-scaffold/member/ui";
import type { MemberGuard, MemberIndicator, MemberMount, MemberUi, UserModule, UserRequest } from "@toonflow/multi-tenant-scaffold/member/types";
import { currentUser, memberSession, publicWeb } from "@/stores/multiTenant";
import { activeModules, type WebModuleEntry } from "./modules";

export type TenantItem = {
  key: string;
  label: string;
  icon?: Component;
  disabled: boolean;
  component?: Component;
  run(): Promise<void>;
};
type Source = { entry: WebModuleEntry; userId: string; signal: AbortSignal; request: UserRequest };
type Mount = MemberMount & { owner: Source; key: string };
type Guard = MemberGuard & { owner: Source };
const userId = () => publicWeb.value && currentUser.value?.role === "user" ? currentUser.value.id : undefined;
const current = (owner: Source) => !owner.signal.aborted && userId() === owner.userId &&
  activeModules.value.get(owner.entry.slot)?.entry === owner.entry;
const unavailable = () => new Error(translate("页面模块已变化，请重试"));
const validOrder = (order = 0) => Number.isSafeInteger(order) && Math.abs(order) <= 10000;
const ordered = (a: Mount | Guard, b: Mount | Guard) => (a.order ?? 0) - (b.order ?? 0) ||
  a.owner.entry.slot.localeCompare(b.owner.entry.slot) || ("id" in a && "id" in b ? a.id.localeCompare(b.id) : 0);

function metadata(values: MemberData): MemberData {
  // 外部组件只能得到宿主挑选的标量，不交出项目对象、节点数据或绝对路径。
  return Object.freeze(Object.fromEntries(Object.entries(values).filter(([, value]) =>
    value === null || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value) ||
    typeof value === "string" && value.length <= 4096 && !/^(?:[a-z]:[\\/]|[\\/]|file:)/i.test(value))));
}

function input(owner: Source, context: MemberData, signal: AbortSignal) {
  const request: UserRequest = config => {
    if (!current(owner) || signal.aborted) throw unavailable();
    const headers = config.url.startsWith("/api/multiTenant/")
      ? { ...config.headers, "X-Toonflow-Member": owner.userId } : config.headers;
    return owner.request({ ...config, headers, signal: config.signal ? AbortSignal.any([signal, config.signal]) : signal });
  };
  return { context, signal, request };
}

// 先在候选包内登记，只有进入 activeModules 的那一版才可见。失败、换包及退出时整体失效。
export function createTenantUi(entry: WebModuleEntry, signal: AbortSignal, request: UserRequest, member?: UserModule) {
  const id = userId();
  if (!id) return;
  const owner: Source = { entry, userId: id, signal, request };
  const mounts = shallowRef<Mount[]>([]);
  const guards = shallowRef<Guard[]>([]);
  // 预装和按站点发布的页面都按清单逐项核对挂载点与操作检查。
  const needsApproval = !!(entry.bundled || entry.approval?.web || entry.memberUi);
  const ui: MemberUi = Object.freeze<MemberUi>({
    mount(item) {
      if (signal.aborted || !memberPoints.includes(item.point) || (needsApproval && !entry.memberUi?.points.includes(item.point)) ||
          typeof item.id !== "string" || !/^[a-z][a-zA-Z0-9]{0,63}$/.test(item.id) ||
          typeof item.label !== "string" || !item.label.trim() || item.label.length > 80 || !validOrder(item.order) ||
          (item.component && !["object", "function"].includes(typeof item.component)) ||
          ((item.point === "settings.panel" || item.point === "home.page") && !item.component) ||
          ((!item.component || item.point.endsWith(".context")) && typeof item.run !== "function") ||
          [item.run, item.visible, item.disabled].some(fn => fn !== undefined && typeof fn !== "function")) {
        throw new Error("未声明或无效的成员页面挂载");
      }
      const key = entry.slot + ":" + item.point + ":" + item.id;
      if (mounts.value.some(other => other.key === key)) throw new Error("重复的成员页面挂载 " + key);
      const row = Object.freeze({ ...item, owner, key });
      mounts.value = [...mounts.value, row];
      return () => { mounts.value = mounts.value.filter(value => value !== row); };
    },
    before(item) {
      if (signal.aborted || !memberActions.includes(item.action) || typeof item.check !== "function" || !validOrder(item.order) ||
          (needsApproval && !entry.memberUi?.actions.includes(item.action)) || guards.value.some(other => other.action === item.action)) {
        throw new Error("未声明、无效或重复的成员操作检查");
      }
      const row = Object.freeze({ ...item, owner });
      guards.value = [...guards.value, row];
      return () => { guards.value = guards.value.filter(value => value !== row); };
    },
  });
  for (const item of member?.mounts ?? []) ui.mount(item);
  for (const guard of member?.guards ?? []) ui.before(guard);
  const indicators = new Map<string, (lifetime: AbortSignal) => Promise<MemberIndicator>>();
  for (const [feature, read] of Object.entries(member?.indicators ?? {})) {
    if (!entry.features?.includes(feature) || typeof read !== "function") throw new Error("未声明的成员信息 " + feature);
    indicators.set(feature, async lifetime => {
      const bound = AbortSignal.any([signal, lifetime]);
      if (bound.aborted || !current(owner)) throw unavailable();
      const result = await read(input(owner, Object.freeze({}), bound));
      if (bound.aborted || !current(owner)) throw unavailable();
      return result;
    });
  }
  signal.addEventListener("abort", () => { mounts.value = []; guards.value = []; indicators.clear(); }, { once: true });
  return { ui, mounts, guards, indicators, signal };
}

// 返回稳定的读取函数。另一个模块的启停不会造成已经展示的信息重读。
export function useTenantIndicator(feature: string) {
  return computed(() => {
    if (!userId()) return;
    for (const item of activeModules.value.values()) {
      const read = item.ui?.indicators.get(feature);
      if (read) return read;
    }
  });
}

export function useTenantFeature(feature: string) {
  return computed(() => !!userId() && Array.from(activeModules.value.values()).some(item => item.entry.features?.includes(feature)));
}

// 只消费当前提供者声明的成员能力。会话刷新后重新判定，模块失效时调用方可用 signal 撤销在途操作。
export function useTenantPolicy(feature: string) {
  return computed(() => {
    const session = memberSession.value;
    if (!session?.user || session.user.id !== userId()) return;
    for (const { entry, web, ui } of activeModules.value.values()) {
      if (!ui || ui.signal.aborted || !entry.features?.includes(feature)) continue;
      const read = web?.member?.policies?.[feature];
      if (!read) continue;
      try {
        const data = read(session);
        return data ? { data: metadata(data), signal: ui.signal } : undefined;
      } catch { return; }
    }
  });
}

function visible(item: Mount, context: MemberData) {
  try { return !item.visible || item.visible(context); } catch { return false; }
}
function disabled(item: Mount, context: MemberData) {
  try { return !!item.disabled?.(context); } catch { return true; }
}

export function useTenantItems(point: MemberPoint, values: () => MemberData = () => ({})) {
  const context = computed(() => metadata(values()));
  const components = new WeakMap<Mount, Component>();
  function wrap(item: Mount) {
    if (!item.component) return;
    let wrapped = components.get(item);
    if (wrapped) return wrapped;
    wrapped = defineComponent({
      name: "tenantSection", inheritAttrs: false,
      emits: ["openProject"],
      setup(_, { emit, slots }) {
        const failed = ref(false);
        const lifetime = new AbortController();
        const signal = AbortSignal.any([item.owner.signal, lifetime.signal]);
        onBeforeUnmount(() => lifetime.abort());
        onErrorCaptured(() => { failed.value = true; console.warn("[多租户] 页面区块异常", item.key); return false; });
        function onOpenProject(id: unknown) {
          if (item.point !== "home.page" || signal.aborted || !current(item.owner) || disabled(item, context.value)) return;
          if (typeof id === "string" && /^[a-f0-9-]{36}$/i.test(id)) emit("openProject", id);
        }
        return () => !failed.value && current(item.owner) && item.component
          ? h(item.component, { ...input(item.owner, context.value, signal), disabled: disabled(item, context.value),
            ...item.point === "home.page" ? { onOpenProject } : {} }, slots) : null;
      },
    });
    components.set(item, wrapped);
    return wrapped;
  }
  return computed<readonly TenantItem[]>(() => {
    if (!userId()) return [];
    const rows = Array.from(activeModules.value.values()).flatMap(item => item.ui?.mounts.value ?? []);
    return rows.filter(item => item.point === point && current(item.owner) && visible(item, context.value)).sort(ordered).map(item => {
      const original = context.value;
      return {
        key: item.key, label: item.label, icon: item.icon, disabled: disabled(item, original), component: wrap(item),
        async run() {
          const live = activeModules.value.get(item.owner.entry.slot)?.ui;
          if (!current(item.owner) || !live?.mounts.value.includes(item) || !item.run || !visible(item, original) || disabled(item, original)) return;
          try { await item.run(input(item.owner, original, item.owner.signal)); }
          catch (cause) {
            if (current(item.owner)) ElMessage.error(cause instanceof Error ? cause.message : translate("模块操作失败"));
          }
        },
      };
    });
  });
}

function checksFor(action: MemberAction) {
  const checks: Guard[] = [];
  for (const item of activeModules.value.values()) {
    const guard = item.ui?.guards.value.find(row => row.action === action);
    // 声明为必需的检查加载失败时，不能把故障变成默认允许。明确停用后清单不再包含它。
    if (item.entry.memberUi?.actions.includes(action) && !guard) throw new Error(translate("成员操作检查暂不可用，请刷新后再试"));
    if (guard) checks.push(guard);
  }
  return checks.sort(ordered);
}

export async function beforeTenantAction(action: MemberAction, values: MemberData, signal?: AbortSignal) {
  const actor = userId();
  if (!actor) return;
  signal?.throwIfAborted();
  const checks = checksFor(action);
  if (!checks.length) return;
  const data = metadata(values);
  for (const check of checks) {
    if (signal?.aborted) throw signal.reason;
    if (!current(check.owner)) throw unavailable();
    const lifetime = new AbortController();
    const bound = AbortSignal.any([lifetime.signal, check.owner.signal, ...(signal ? [signal] : [])]);
    const timer = setTimeout(() => lifetime.abort(new Error(translate("模块检查超时，请重试"))), 60000);
    try {
      const canceled = new Promise<never>((_, reject) => bound.addEventListener("abort", () => reject(signal?.aborted ? signal.reason : lifetime.signal.reason ?? unavailable()), { once: true }));
      const result = await Promise.race([check.check(input(check.owner, data, bound)), canceled]);
      // 只在本次操作的检查链发生变化时取消，其他模块的独立启停不影响已经打开的确认框。
      const latest = checksFor(action);
      if (!current(check.owner) || actor !== userId() || checks.length !== latest.length ||
          checks.some((item, index) => latest[index] !== item)) throw unavailable();
      if (result !== undefined && result !== true && !(result && typeof result === "object" && result.allow === true)) {
        const message = result && typeof result === "object" && typeof result.message === "string" && result.message.trim();
        throw new Error(message || translate("操作未通过模块检查"));
      }
    } finally { clearTimeout(timer); lifetime.abort(); }
  }
}
