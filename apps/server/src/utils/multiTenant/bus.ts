import { eventName } from "@toonflow/multi-tenant-scaffold/extension";
import type { HostModule } from "./control";

// 总线只执行当前请求绑定的模块。业务的预占、验证和释放均由挂载者持有。
export type EventData = Readonly<Record<string, unknown>>;
export type EventGuard = {
  verify?(transaction: unknown): Promise<void>;
  finish?(committed: boolean): Promise<void>;
};
export type EventHook = {
  event: string;
  order: number;
  before?(data: EventData): void | EventGuard | Promise<void | EventGuard>;
  observe?(data: EventData, result: "committed" | "failed"): void | Promise<void>;
};
type Listener = { slot: string; hook: EventHook };
type Stats = { calls: number; denied: number; errors: number; listeners: Listener[] };

export function createEventBus(modules: readonly HostModule[], hold: (name: string) => () => void = () => () => {}) {
  const channels = new Map<string, Stats>();
  function channel(name: string) {
    let stats = channels.get(name);
    if (!stats) {
      if (!eventName.test(name) || name.length > 96) throw new Error("无效的模块事件名称");
      stats = { calls: 0, denied: 0, errors: 0, listeners: [] };
      channels.set(name, stats);
    }
    return stats;
  }
  for (const module of modules) {
    for (const name of module.emits ?? []) channel(name);
    for (const hook of module.events ?? []) {
      const { listeners } = channel(hook.event);
      if (!Number.isSafeInteger(hook.order) || (!hook.before && !hook.observe) || listeners.some(item => item.slot === module.name)) {
        throw new Error("模块事件挂载无效或重复 " + module.name + " " + hook.event);
      }
      listeners.push({ slot: module.name, hook: Object.freeze({ ...hook }) });
    }
  }
  for (const { listeners } of channels.values()) {
    listeners.sort((a, b) => a.hook.order - b.hook.order || (a.slot < b.slot ? -1 : 1));
  }

  // 不让观察失败把已完成的写入或收款变成失败响应。日志不包含请求内容与异常详情。
  async function observe(stats: Stats, data: EventData, result: "committed" | "failed") {
    for (const { slot, hook } of stats.listeners) {
      if (!hook.observe) continue;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("观察超时")), 1500); });
        await Promise.race([hook.observe(data, result), timeout]);
      } catch { stats.errors++; console.warn("[多租户] 事件观察失败", hook.event, slot); }
      finally { clearTimeout(timer); }
    }
  }

  async function begin(name: string, input: EventData) {
    const stats = channel(name);
    const data = Object.freeze({ ...input });
    stats.calls++;
    const release = hold(name);
    const acquired: { slot: string; guard: EventGuard }[] = [];
    let done = false;
    const finish = async (committed: boolean) => {
      if (done) return;
      done = true;
      for (const { slot, guard } of acquired.reverse()) {
        try { await guard.finish?.(committed); }
        catch { stats.errors++; console.warn("[多租户] 事件资源释放失败", name, slot); }
      }
      try { await observe(stats, data, committed ? "committed" : "failed"); }
      finally { release(); }
    };
    try {
      for (const { slot, hook } of stats.listeners) {
        const guard = await hook.before?.(data);
        if (guard) acquired.push({ slot, guard });
      }
    } catch (cause) {
      stats.denied++;
      await finish(false);
      throw cause;
    }
    return Object.assign(finish, {
      async verify(transaction: unknown) {
        if (done) throw Object.assign(new Error("事件许可已失效"), { status: 409 });
        try { for (const item of acquired) await item.guard.verify?.(transaction); }
        catch (cause) { stats.denied++; throw cause; }
      },
    });
  }
  return {
    begin,
    async notify(name: string, input: EventData) {
      const stats = channel(name);
      stats.calls++;
      const release = hold(name);
      try { await observe(stats, Object.freeze({ ...input }), "committed"); }
      finally { release(); }
    },
    describe() {
      return Array.from(channels, ([name, { calls, denied, errors, listeners }]) => ({
        name, calls, denied, errors, listeners: listeners.map(item => item.slot),
      })).sort((a, b) => a.name.localeCompare(b.name));
    },
  };
}
