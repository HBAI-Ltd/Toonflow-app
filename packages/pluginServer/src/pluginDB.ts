export type PluginDBKind = "node" | "panel" | "tool" | "ext";
export type PluginData = Record<string, unknown>;
export type PluginSnapshot = { value: PluginData; revision: string };

export interface PluginDB {
  read(): Promise<PluginData>;
  write(value: PluginData): Promise<void>;
}

export interface PluginDBTransport {
  read(): Promise<PluginSnapshot>;
  write(value: PluginData, expectedRevision?: string): Promise<string>;
}

// 在入队前固定快照，避免 JSON.stringify 静默丢弃字段或把非有限数字写成 null。
export function parsePluginData(value: unknown): PluginData {
  try {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError();
    const data = JSON.stringify(value, function (key, item) {
      if (item === null || typeof item === "string" || typeof item === "boolean" || Number.isFinite(item)) {
        if (typeof this[key] === "object" && this[key] !== null) throw new TypeError();
        return item;
      }
      if (typeof item !== "object" || this[key] !== item) throw new TypeError();
      const prototype = Object.getPrototypeOf(item);
      if (!Array.isArray(item) && prototype !== Object.prototype && prototype !== null) throw new TypeError();
      return item;
    });
    return JSON.parse(data);
  } catch (cause) {
    throw Object.assign(new Error("插件数据必须是有效的 JSON 对象", { cause }), { status: 400 });
  }
}

// 宿主绑定传输层和插件身份，只将无寻址参数的读写方法交给插件。
export function bindPluginDB(transport: PluginDBTransport): PluginDB {
  let revision: string | undefined;
  let pending = Promise.resolve();
  function enqueue<T>(action: () => Promise<T>) {
    const result = pending.then(action);
    pending = result.then(() => {}, () => {});
    return result;
  }
  return Object.freeze({
    read() {
      return enqueue(async () => {
        const snapshot = await transport.read();
        revision = snapshot.revision;
        return snapshot.value;
      });
    },
    async write(value: PluginData) {
      const snapshot = parsePluginData(value);
      await enqueue(async () => { revision = await transport.write(snapshot, revision); });
    },
  });
}

async function unavailable(): Promise<never> {
  throw new Error("当前宿主未绑定插件数据");
}

export const unavailablePluginDB: PluginDB = Object.freeze({ read: unavailable, write: unavailable });
