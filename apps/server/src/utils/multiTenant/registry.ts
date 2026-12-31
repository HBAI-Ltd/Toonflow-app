import { AsyncLocalStorage } from "node:async_hooks";
import type { Response } from "express";
import type { AccessPolicy } from "@toonflow/multi-tenant-scaffold";
import type { HostModule } from "./control";
import type { IsolatedPanel } from "./isolated";
import { moduleMissing } from "./context";
import { createEventBus, type EventData } from "./bus";

// 启动时从当前发行目录与明确审批的节点取得。普通插件仍可独立安装或停用。
export const nodeSlots = new Set<string>();

export function nodeBinding(name: string) {
  const snapshot = currentModules();
  if (!snapshot || !nodeSlots.has(name)) return;
  pinModule(name);
  return snapshot.bindings.get(name) ?? null;
}

export type Adapter = { default: HostModule; router?: import("express").Router };
export type Entry = {
  slot: string;
  bundled?: boolean;
  schema?: { id: string; writeVersion: number; readRange: string };
  displayName?: string;
  description?: string;
  provides?: string[];
  roles?: ("admin" | "user" | "guest")[];
  memberBase?: string;
  packageId: string;
  version: string;
  web?: string;
  integrity?: string;
  features?: readonly string[];
  memberUi?: import("@toonflow/multi-tenant-scaffold/member/ui").MemberApproval;
  approval?: { scope: string; digest: string; web?: string; roles: ("guest" | "user" | "admin")[]; mode?: "isolated" };
  panel?: IsolatedPanel;
};
export type Binding = {
  key: string;
  entry: Entry;
  adapter: Adapter;
  asset?: { digest: string; bytes: Buffer };
};
export type Snapshot = {
  revision: string;
  plan: { site: string; revision: string };
  scope?: string;
  policy?: string;
  bindings: ReadonlyMap<string, Binding>;
  capabilities: ReadonlyMap<string, Adapter>;
  registrations: HostModule[];
  access: AccessPolicy;
};

const buses = new WeakMap<Snapshot, ReturnType<typeof createEventBus>>();
export function eventBus(snapshot = currentModules()) {
  if (!snapshot) throw Object.assign(new Error("模块事件尚未就绪"), { status: 503 });
  let bus = buses.get(snapshot);
  if (!bus) { bus = createEventBus(snapshot.registrations, name => holdEvent(snapshot, name)); buses.set(snapshot, bus); }
  return bus;
}
export function beginEvent(name: string, data: EventData) {
  return eventBus().begin(name, data);
}
export async function runEvent<T>(name: string, data: EventData, action: () => Promise<T>): Promise<T> {
  const finish = await beginEvent(name, data);
  let success = false;
  try {
    const result = await action();
    success = true;
    return result;
  } finally { await finish(success); }
}
export async function notifyEvent(name: string, data: EventData) {
  const snapshot = currentModules();
  if (!snapshot) return;
  // 已提交事件不能因为旧的观察者刚刚下线而变成业务失败。
  try { await eventBus(snapshot).notify(name, data); }
  catch { console.warn("[多租户] 事件通知已过期", name); }
}

type Check = (candidate: Snapshot) => boolean;
type Context = { snapshot: Snapshot; checks?: Map<string, Check> };
const requests = new AsyncLocalStorage<Context>();
const tracked = new Map<Response, Context>();
const events = new Set<Check>();
let active: Snapshot | undefined;
let switchingTo: Snapshot | undefined;
export function currentModules() { return requests.getStore()?.snapshot ?? active; }

function conflict(): never {
  throw Object.assign(new Error("相关模块正在使用或刚刚切换，请稍后重试"), { status: 409 });
}

// 请求首次使用某一能力时核对快照。空能力也参与比较，防止安装策略时绕过新检查。
function pin(key: string, check: Check) {
  const context = requests.getStore();
  if (context && !context.checks) return; // 候选版本自检独立于已发布版本
  if (active && !check(active) || switchingTo && !check(switchingTo)) conflict();
  context?.checks?.set(key, check);
}
export function pinModule(name: string) {
  const binding = currentModules()?.bindings.get(name);
  pin("slot:" + name, next => next.bindings.get(name) === binding);
}
// 后台批次没有 HTTP 响应，沿用事件的生命周期保护，直到该批次完全结束才允许更换模块。
export async function runModuleBackground(module: HostModule) {
  const check = (next: Snapshot) => next.bindings.get(module.name)?.adapter.default === module;
  if (!active || !check(active) || switchingTo && !check(switchingTo)) return;
  events.add(check);
  try { await module.background?.(); }
  finally { events.delete(check); }
}
export function pinRoute(request: { path: string; method: string }) {
  const owner = currentModules()?.access.owner(request);
  pin("route", next => next.access.owner(request) === owner);
  if (owner) pinModule(owner.split("/").at(-1)!);
}
function holdEvent(snapshot: Snapshot, name: string) {
  const listeners = (state: Snapshot) => state.registrations.filter(item => item.events?.some(hook => hook.event === name));
  const original = listeners(snapshot);
  const check = (next: Snapshot) => {
    const target = listeners(next);
    return target.length === original.length && target.every((item, index) => item === original[index]);
  };
  pin("event:" + name, check);
  // 文件和后台任务的许可可能比 HTTP 响应活得更久。直到完成回调才可卸载挂载者。
  events.add(check);
  return () => { events.delete(check); };
}
export function getModule<T>(name: string): T | undefined {
  pinModule(name);
  return currentModules()?.bindings.get(name)?.adapter as T | undefined;
}
// 能力随请求快照固定。重复提供者直接拒绝切换，避免按加载顺序覆盖。
export function indexCapabilities(bindings: ReadonlyMap<string, Binding>) {
  const capabilities = new Map<string, Adapter>();
  for (const { entry, adapter } of bindings.values()) for (const name of entry.provides ?? []) {
    if (capabilities.has(name)) throw new Error("服务能力重复：" + name);
    capabilities.set(name, adapter);
  }
  return capabilities;
}
export function getCapability<T>(name: string): T | undefined {
  const adapter = currentModules()?.capabilities.get(name);
  pin("capability:" + name, next => next.capabilities.get(name) === adapter);
  return adapter as T | undefined;
}
export function hasCapability(name: string) { return !!getCapability(name); }
export function requireCapability<T>(name: string): T {
  return getCapability<T>(name) ?? moduleMissing();
}
export function requireModule<T>(name: string): T {
  return getModule<T>(name) ?? moduleMissing();
}
export function isModuleActive(name: string) { return !!getModule(name); }

// 以一次请求为单位固定版本。禁止在旧版本通过卸载检查后再开始写入。
export function withModules<T>(res: Response, handle: (snapshot: Snapshot) => T) {
  const snapshot = active;
  if (!snapshot) throw Object.assign(new Error("模块尚未启动"), { status: 503 });
  const context = { snapshot, checks: new Map<string, Check>() };
  tracked.set(res, context);
  res.once("close", () => { tracked.delete(res); });
  return requests.run(context, () => handle(snapshot));
}

export function stageModules<T>(snapshot: Snapshot, operation: () => Promise<T>) {
  return requests.run({ snapshot }, operation);
}

export async function publish(snapshot: Snapshot, change?: { response: Response; commit(): Promise<void> }) {
  eventBus(snapshot);
  const previous = active;
  const retiring = [...previous?.bindings.values() ?? []].filter(item => snapshot.bindings.get(item.entry.slot) !== item);
  if (previous) {
    if (switchingTo || (change && tracked.get(change.response)?.snapshot !== previous)) conflict();
    for (const [response, context] of tracked) {
      if (response === change?.response) continue;
      for (const check of context.checks!.values()) if (!check(snapshot)) conflict();
    }
    for (const check of events) if (!check(snapshot)) conflict();
    // 在异步卸载检查、持久化和指针切换之间，对新请求采用同一套约束。
    switchingTo = snapshot;
    try {
      for (const binding of retiring) await binding.adapter.default.beforeUnload?.();
      await change?.commit();
      active = snapshot;
    } finally {
      switchingTo = undefined;
    }
    for (const binding of retiring) {
      try { await binding.adapter.default.dispose?.(); }
      catch (cause) { console.error("[多租户] 回收模块失败", binding.entry.slot, cause); }
    }
  } else active = snapshot;
}
