import { activeModules, type WebModuleEntry } from "./modules";

// 仅用于当前页面内的通知，不能据此授权或提交账务。作用域随 UMD 激活与卸载一起变化。
type Fields = Readonly<Record<string, string | number | boolean>>;
type Listener = (fields: Fields) => void | Promise<void>;
type Subscription = { entry: WebModuleEntry; listener: Listener; order: number };
const subscriptions = new Map<string, Set<Subscription>>();
const active = (entry: WebModuleEntry) => activeModules.value.get(entry.slot)?.entry === entry;
function validate(name: string) {
  if (name.length > 96 || !/^[a-z][a-zA-Z0-9]*(?:\.[a-z][a-zA-Z0-9]*){1,5}$/.test(name)) throw new Error("页面事件名称无效");
}
export function publishPageEvent(name: string, fields: Fields) {
  validate(name);
  const payload = Object.freeze({ ...fields });
  if (Object.values(payload).some(value => !["string", "number", "boolean"].includes(typeof value))) throw new Error("页面事件仅支持标量字段");
  const handlers = Array.from(subscriptions.get(name) ?? []).sort((a, b) => a.order - b.order || a.entry.slot.localeCompare(b.entry.slot));
  for (const item of handlers) {
    if (!active(item.entry) || !subscriptions.get(name)?.has(item)) continue;
    const failed = () => console.warn("[多租户] 页面事件处理失败", name, item.entry.slot);
    try { Promise.resolve(item.listener(payload)).catch(failed); }
    catch { failed(); }
  }
}

export function pageEvents(entry: WebModuleEntry, signal: AbortSignal) {
  return Object.freeze({
    on(name: string, listener: Listener, order = 0) {
      validate(name);
      if (!Number.isSafeInteger(order) || typeof listener !== "function") throw new Error("页面监听器无效");
      if (signal.aborted) return () => {};
      const group = subscriptions.get(name) ?? new Set<Subscription>();
      subscriptions.set(name, group);
      const item = { entry, listener, order };
      const stop = () => {
        group.delete(item);
        if (!group.size && subscriptions.get(name) === group) subscriptions.delete(name);
        signal.removeEventListener("abort", stop);
      };
      group.add(item);
      signal.addEventListener("abort", stop, { once: true });
      return stop;
    },
    emit(topic: string, fields: Fields = {}) {
      if (signal.aborted || !active(entry)) return;
      publishPageEvent(entry.slot + "." + topic, fields);
    },
  });
}
