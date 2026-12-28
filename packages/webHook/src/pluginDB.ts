import { parsePluginData, type PluginDBKind, type PluginDBTransport, type PluginSnapshot } from "@toonflow/plugin-server/pluginDB";
import { z } from "zod";

const snapshotSchema = z.strictObject({ revision: z.uuidv4(), value: z.unknown() });

function readSnapshot(records: unknown[]): PluginSnapshot {
  if (!records.length) return { value: {}, revision: "" };
  try {
    const { revision, value } = snapshotSchema.parse(records[0]);
    return { revision, value: parsePluginData(value) };
  } catch (cause) {
    throw Object.assign(new Error("插件数据内容无效，已停止读写", { cause }), { status: 409 });
  }
}

export function browserPluginDB(kind: PluginDBKind, id: string): PluginDBTransport {
  const key = [kind, id];
  async function access(next?: PluginSnapshot, expectedRevision?: string) {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("toonflow.pluginDB", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("plugins");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      // 同一读写事务内核对旧快照和修订号，避免其他标签页在检查后改写。
      return await new Promise<PluginSnapshot>((resolve, reject) => {
        const transaction = database.transaction("plugins", next ? "readwrite" : "readonly");
        const store = transaction.objectStore("plugins");
        const request = store.getAll(key);
        transaction.onabort = () => reject(new Error("插件数据读写失败，请检查浏览器存储空间与权限", { cause: transaction.error }));
        request.onsuccess = () => {
          try {
            const current = readSnapshot(request.result);
            if (expectedRevision !== undefined && current.revision !== expectedRevision) {
              throw Object.assign(new Error("插件数据已更改，请重新读取后再保存"), { status: 409 });
            }
            if (next) store.put(next, key);
            transaction.oncomplete = () => resolve(next ?? current);
          } catch (cause) {
            transaction.abort();
            reject(cause);
          }
        };
      });
    } finally {
      database.close();
    }
  }
  return {
    read: () => access(),
    async write(value, expectedRevision) {
      const next = { value: parsePluginData(value), revision: crypto.randomUUID() };
      return (await access(next, expectedRevision)).revision;
    },
  };
}
