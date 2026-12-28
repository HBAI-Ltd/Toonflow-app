import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { lstat, mkdir, readdir, readFile, withFileAccess, writeAtomic } from "@toonflow/file";
import { userIdSchema } from "@toonflow/multi-tenant-scaffold";
import { panelNameSchema } from "@toonflow/panel-scaffold/metadata";
import { bindPluginDB, parsePluginData, type PluginDB, type PluginDBKind, type PluginDBTransport, type PluginSnapshot } from "@toonflow/plugin-server/pluginDB";
import conf from "@/utils/conf";
import { currentIdentity } from "@/utils/multiTenant/context";
import { isEnabled } from "@/utils/multiTenant/mode";
import { trackBackground } from "@/utils/multiTenant/transfer";
import { cloudStorageRoot } from "@/utils/storage";
import { commitFile } from "@/utils/workspace/writeStore";

function denied(): never {
  throw Object.assign(new Error("无法访问此插件数据"), { status: 403 });
}

function conflict(): never {
  throw Object.assign(new Error("插件数据已更改，请重新读取后再保存"), { status: 409 });
}

function missing(cause: NodeJS.ErrnoException) {
  if (cause.code !== "ENOENT") throw cause;
}

function assertOwner(id?: string) {
  const user = currentIdentity();
  if (user && (user.role !== "user" || user.id !== id)) denied();
}

// 每级都先检查再向下走，避免递归创建时穿过已有的目录链接。
async function prepareDirectory(root: string, parts: string[], create: boolean) {
  let path = root;
  for (const part of parts) {
    path = resolve(path, part);
    let info = await lstat(path).catch(missing);
    if (!info) {
      if (!create) return false;
      await mkdir(path, { mode: 0o700 }).catch((cause: NodeJS.ErrnoException) => {
        if (cause.code !== "EEXIST") throw cause;
      });
      info = await lstat(path);
    }
    if (!info.isDirectory() || info.isSymbolicLink()) denied();
  }
  return true;
}

function rootParts() {
  return isEnabled() ? ["multiTenant", "pluginDB"] : ["pluginDB"];
}

export async function preparePluginDB() {
  if (!cloudStorageRoot()) await prepareDirectory(dirname(conf.path), rootParts(), true);
}

const revision = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

export function pluginDBTransport(kind: PluginDBKind, id: string, userId?: string): PluginDBTransport {
  if (!["node", "panel", "tool", "ext"].includes(kind) || typeof id !== "string" || id.length > 96) denied();
  const pattern = kind === "ext" ? /^ext-[a-z][a-zA-Z0-9]*$/ : /^[a-z][a-zA-Z0-9]*$/;
  if (!pattern.test(id) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(id)) denied();
  if (kind === "panel" && !panelNameSchema.safeParse(id).success) denied();

  const owner = userId ?? currentIdentity()?.id;
  if (isEnabled() ? !userIdSchema.safeParse(owner).success : owner !== undefined) denied();
  assertOwner(owner);
  const root = cloudStorageRoot() ?? dirname(conf.path);
  const parts = rootParts();
  if (owner) parts.push(owner);
  parts.push(kind);
  const directory = resolve(root, ...parts);
  const file = id + ".json";
  const path = resolve(directory, file);
  const lock = resolve(directory, file.toLowerCase() + ".lock");

  async function snapshot(): Promise<PluginSnapshot> {
    const info = await lstat(path).catch(missing);
    const names = await readdir(directory);
    if (names.some(name => name !== file && name.toLowerCase() === file.toLowerCase())) denied();
    if (!info) return { value: {}, revision: "" };
    if (!names.includes(file) || !info.isFile() || info.nlink > 1) denied();
    const bytes = await readFile(path);
    try {
      const value = parsePluginData(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
      return { value, revision: revision(bytes) };
    } catch (cause) {
      throw Object.assign(new Error("插件数据文件内容无效，已停止读写", { cause }), { status: 409 });
    }
  }

  return {
    read() {
      return withFileAccess([lock], "read", async () => {
        assertOwner(owner);
        if (!await prepareDirectory(root, parts, false)) return { value: {}, revision: "" };
        return snapshot();
      });
    },
    async write(value, expectedRevision) {
      assertOwner(owner);
      const data = JSON.stringify(parsePluginData(value));
      const { storageWriteBlock } = await import("@/utils/storage/settings");
      const blocked = storageWriteBlock();
      if (blocked) throw Object.assign(new Error(blocked), { status: 503 });
      const save = async () => {
        const current = await snapshot();
        if (expectedRevision !== undefined && current.revision !== expectedRevision) conflict();
        await writeAtomic(path, data, { exclusive: !current.revision }).catch((cause: NodeJS.ErrnoException) => {
          if (cause.code === "EEXIST") conflict();
          throw cause;
        });
      };
      // 多实例用共享账号提交锁保护版本比较和写入；单机队列使用独立键，避免重入文件锁。
      await trackBackground(withFileAccess([lock], "write", async () => {
        await prepareDirectory(root, parts, true);
        if (owner) await commitFile(owner, undefined, save);
        else await save();
      }));
      return revision(data);
    },
  };
}

export function createPluginDB(kind: PluginDBKind, id: string, userId?: string): PluginDB {
  return bindPluginDB(pluginDBTransport(kind, id, userId));
}
