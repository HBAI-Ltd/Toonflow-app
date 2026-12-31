import { decodeTextFile } from "@toonflow/contracts/documentFormats";
import { isGlbUpload, readGlbStream } from "@toonflow/node-shared/glb";
import { cp, isAtomicTemporary, mkdir, probeStorage, readdir, rename, rm, rmdir, stat, withFileAccess, writeAtomic } from "@toonflow/file";
import { getBrowserFile } from "./fileHook";
import { thumbnailKind, thumbnailPath, thumbnailSizes } from "@toonflow/node-shared/mediaTypes";
import { Buffer } from "buffer/";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { getDirectoryRoot, workspaceRoot } from "./fileHook/directory";
import { exportProject } from "./projectArchive";
import { cloneProject } from "./cloneProject";
import type { BrowserRequest } from "./expressHook/request";

const directoryField = z.string().min(1).max(4096);
export const pathField = z.string().min(1).max(4096).refine(path => path.split("/").every(part =>
  part && part !== "." && part !== ".." && !/[\\:\0]/.test(part) && !isAtomicTemporary(part)));
const projectFields = z.object({ directory: directoryField });
const fileFields = projectFields.extend({ path: pathField });
const identityField = z.string().regex(/^(?:[a-f0-9]{64})?$/).optional();
const listFields = projectFields.extend({ path: z.string().transform(path => path.replace(/\/$/, "")).pipe(pathField.or(z.literal(""))).default("") });
const readFields = fileFields.extend({
  snapshot: z.literal("true").optional(),
  maxBytes: z.coerce.number().int().positive().max(20 * 1024 * 1024).optional(),
  imageSize: z.literal("true").optional(),
  thumbnail: z.coerce.number().refine(size => thumbnailSizes.includes(size)).optional(),
});
const writeFields = fileFields.extend({
  exclusive: z.enum(["true", "false"]).optional(),
  expectedRevision: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  expectedIdentity: identityField,
  parentIdentity: identityField,
  encoding: z.enum(["utf-8", "utf-8-bom", "utf-16le", "utf-16be"]).optional(),
});

export function success(data: unknown = null) {
  return { code: 200, data, message: "成功" };
}

function requireWrite(req: Request) {
  if (req.get("x-toonflow-workspace") !== "1") throw Object.assign(new Error("只能在工作区内修改文件"), { status: 403 });
}

export async function workspaceDirectory(directory: string, checkAccess = false) {
  if (!directory.startsWith(workspaceRoot + "/")) throw Object.assign(new Error("只能访问已授权的工作目录"), { status: 403 });
  // 拼接相对路径前单独核对工作目录，避免把虚拟父目录当作授权根，或在保存时重建已移走的项目。
  const valid = checkAccess ? await probeStorage(directory) : (await stat(directory)).isDirectory();
  if (!valid) throw Object.assign(new Error("工作目录不是文件夹，请重新选择"), { status: 404 });
  return directory.replace(/\/$/, "");
}

export async function revision(bytes: Uint8Array) {
  const data = bytes.buffer instanceof ArrayBuffer ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new Uint8Array(bytes);
  return Buffer.from(await crypto.subtle.digest("SHA-256", data)).toString("hex");
}

// 窗口与 Service Worker 共用项目锁和代次。目录改名时无需遍历或修改其内部文件。
async function generations(paths: string[], moved = false) {
  const keys = await Promise.all(paths.map(path => revision(new TextEncoder().encode(path.toLowerCase()))));
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("toonflow.workspaceIdentities", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("paths");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<string[]>((resolve, reject) => {
      const transaction = database.transaction("paths", moved ? "readwrite" : "readonly");
      const store = transaction.objectStore("paths");
      const requests = keys.map(key => moved ? store.put(crypto.randomUUID(), key) : store.get(key));
      transaction.oncomplete = () => resolve(requests.map(request => request.result).filter(Boolean));
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { database.close(); }
}

async function fileIdentity(directory: string, path: string) {
  if (!path) return "";
  const parts = path.split("/");
  const values = await generations(parts.map((_, index) => directory + "/" + parts.slice(0, index + 1).join("/")));
  return values.length ? revision(new TextEncoder().encode(values.join(","))) : "";
}

async function checkParent(directory: string, path: string, expected?: string) {
  if (expected === undefined) return;
  if (expected !== await fileIdentity(directory, path.split("/").slice(0, -1).join("/"))) {
    throw Object.assign(new Error("上级文件夹已变更，请重新选择新建位置"), { status: 409, code: "ESTALE" });
  }
}

async function readSnapshot(file: File, maxBytes?: number) {
  if (maxBytes && file.size > maxBytes) throw Object.assign(new Error("文件超过本次文本读取的大小限制"), { status: 413 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le"
    : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be"
      : bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? "utf-8-bom" : "utf-8";
  let text: string;
  try { text = decodeTextFile(bytes); }
  catch (cause) { throw Object.assign(new Error("文件不是受支持的 UTF-8 或带 BOM 的 UTF-16 文本，请转换编码后再打开"), { status: 415, cause }); }
  return { text, encoding, revision: await revision(bytes) };
}

function encodeContent(bytes: Buffer, encoding: z.infer<typeof writeFields>["encoding"]) {
  if (!encoding || encoding === "utf-8") return bytes;
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch (cause) { throw Object.assign(new Error("提交的内容不是有效的 UTF-8 文本"), { status: 400, cause }); }
  if (encoding === "utf-8-bom") return Buffer.from("\uFEFF" + text);
  const encoded = Buffer.from("\uFEFF" + text, "utf16le");
  return encoding === "utf-16be" ? encoded.swap16() : encoded;
}

async function readImage(res: Response, file: File, size?: number) {
  const image = await createImageBitmap(file).catch(cause => {
    throw Object.assign(new Error("无法读取这张图片的尺寸"), { status: 415, cause });
  });
  try {
    const { width, height } = image;
    if (!size) return res.json(success({ width, height }));
    // ACT: 浏览器只返回缩略图，不在用户选择的目录中新增预览文件。
    const scale = Math.min(1, size / Math.max(width, height));
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    const context = canvas.getContext("2d");
    if (!context) throw Object.assign(new Error("浏览器无法生成缩略图"), { status: 501 });
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const thumbnail = await canvas.convertToBlob({ type: "image/webp", quality: 0.82 });
    res.type(thumbnail.type).send(new Uint8Array(await thumbnail.arrayBuffer()));
  } finally {
    image.close();
  }
}

async function checkRevision(path: string, expected: string) {
  const previous = await withFileAccess([path], "read", async () => {
    const file = await getBrowserFile(path);
    return revision(new Uint8Array(await file.arrayBuffer()));
  }).catch(cause => {
    if (cause?.code !== "ENOENT") throw cause;
  });
  if (previous !== expected) throw Object.assign(new Error("文件已被修改、删除或移动，未覆盖磁盘内容"), { status: 409, code: "ESTALE" });
}

// 与画布列表一致，首字段直接识别，其余 JSON 仅判断根对象，不能把节点内的标记算成另一张画布。
async function containsCanvas(path: string, excluded?: string): Promise<boolean> {
  if (path.toLowerCase() === excluded) return false;
  if ((await stat(path)).isDirectory()) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      if (typeof entry === "string" || isAtomicTemporary(entry.name)) continue;
      if (entry.isDirectory() ? ["assets", ".agent", ".toonflowpresence"].includes(entry.name.toLowerCase()) : !/\.json$/i.test(entry.name)) continue;
      if (await containsCanvas(path + "/" + entry.name, excluded)) return true;
    }
    return false;
  }
  if (!/\.json$/i.test(path)) return false;
  const file = await getBrowserFile(path);
  const header = await file.slice(0, 4096).text();
  if (!/^\s*\{/.test(header)) return false;
  if (/^\s*\{\s*"toonflowCanvas"\s*:\s*true\s*[,}]/.test(header)) return true;
  try { return JSON.parse(file.size <= 4096 ? header : await file.text())?.toonflowCanvas === true; }
  catch (error) {
    if (error instanceof SyntaxError) return false;
    throw error;
  }
}

export function registerWorkspace(app: Express) {
  app.post("/api/workspaces/clone", async (req, res) => {
    requireWrite(req);
    const input = projectFields.extend({ url: z.url({ protocol: /^https$/ }), name: z.string().trim().min(1).max(200) }).parse(req.body);
    const directory = await workspaceDirectory(input.directory);
    res.json(success(await cloneProject(directory, input.url, input.name, (req as unknown as BrowserRequest).source.signal)));
  });

  app.get("/api/workspaces/check", async (req, res) => {
    const directory = await workspaceDirectory(projectFields.parse(req.query).directory, true);
    res.set("Cache-Control", "no-store").json(success({ directory }));
  });

  app.get("/api/workspaces/files/list", async (req, res) => {
    const query = listFields.parse(req.query);
    const directory = await workspaceDirectory(query.directory);
    const prefix = query.path ? query.path + "/" : "";
    const identity = await fileIdentity(directory, query.path);
    const files = await readdir(query.path ? directory + "/" + query.path : directory, { withFileTypes: true });
    const entries = files.flatMap(file => typeof file === "string" || isAtomicTemporary(file.name) ? [] : [{
      name: file.name, path: prefix + file.name, type: file.isDirectory() ? "directory" : "file",
    }]).sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }));
    res.set("Cache-Control", "no-store").json(success({ directory, entries, identity, empty: entries.length === 0 }));
  });

  app.get("/api/workspaces/files/export", async (req, res) => {
    requireWrite(req);
    const directory = await workspaceDirectory(projectFields.parse(req.query).directory);
    await exportProject(directory, res, (req as unknown as BrowserRequest).source.signal);
  });

  app.get("/api/workspaces/files/read", async (req, res) => {
    const query = readFields.parse(req.query);
    const directory = await workspaceDirectory(query.directory);
    const path = `${directory}/${query.path}`;
    res.set({ "Cache-Control": "no-store", "Content-Security-Policy": "sandbox", "X-Content-Type-Options": "nosniff" });
    const size = query.imageSize ? undefined : query.thumbnail;
    const poster = size && thumbnailKind(path) === "video" ? thumbnailPath(path, thumbnailSizes.at(-1)!) : undefined;
    await withFileAccess(poster ? [path, poster] : [path], "read", async () => {
      if (size || query.imageSize) {
        const file = await getBrowserFile(poster ?? path);
        if (poster && file.lastModified < (await stat(path)).mtimeMs) throw Object.assign(new Error("视频封面已过期"), { status: 404 });
        return readImage(res, file, size);
      }
      if (query.snapshot) {
        const identity = await fileIdentity(directory, query.path);
        return res.json(success({ identity, ...await readSnapshot(await getBrowserFile(path), query.maxBytes) }));
      }
      await res.sendFile(path, { dotfiles: "allow" });
    });
  });

  app.put("/api/workspaces/files/write", async (req, res) => {
    requireWrite(req);
    if (!req.is("application/octet-stream") || (req.body !== undefined && !Buffer.isBuffer(req.body))) {
      throw Object.assign(new Error("请发送文件原始内容"), { status: 400 });
    }
    const query = writeFields.parse(req.query);
    const directory = await workspaceDirectory(query.directory);
    const path = `${directory}/${query.path}`;
    if (isGlbUpload(query)) {
      const { source } = req as unknown as BrowserRequest;
      if ((req.get("content-encoding") ?? "identity") !== "identity") throw Object.assign(new Error("不支持压缩请求体"), { status: 415 });
      req.body = Buffer.from(await readGlbStream(source.body, undefined, source.signal));
      source.signal.throwIfAborted();
    }
    const bytes = encodeContent(req.body ?? Buffer.alloc(0), query.encoding);
    const exclusive = query.exclusive === "true";
    const nextRevision = query.expectedRevision ? await revision(bytes) : undefined;
    // ACT: 同一项目的目录操作和快照写入串行，避免版本核对后被另一页删除父目录。
    await withFileAccess(["workspace:" + directory], "write", async () => {
      await checkParent(directory, query.path, query.parentIdentity);
      if (query.expectedRevision) {
        if ((query.expectedIdentity ?? "") !== await fileIdentity(directory, query.path)) {
          throw Object.assign(new Error("原文件已移动或被替换，未覆盖当前位置的文件"), { status: 409, code: "ESTALE" });
        }
        await checkRevision(path, query.expectedRevision);
      }
      if (exclusive && query.parentIdentity === undefined && query.path.includes("/")) {
        // 先校验完整目标名，再创建素材目录，非法文件名不能留下空目录。
        await getDirectoryRoot(path);
        await mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true });
      }
      await writeAtomic(path, bytes, { exclusive });
    });
    res.json(success(nextRevision ? { revision: nextRevision } : null));
  });

  app.post("/api/workspaces/files/mkdir", async (req, res) => {
    requireWrite(req);
    const body = fileFields.extend({ parentIdentity: identityField }).parse(req.body);
    const directory = await workspaceDirectory(body.directory);
    await withFileAccess(["workspace:" + directory], "write", async () => {
      await checkParent(directory, body.path, body.parentIdentity);
      await mkdir(directory + "/" + body.path);
    });
    res.json(success());
  });

  app.post("/api/workspaces/files/rename", async (req, res) => {
    requireWrite(req);
    const { directory: input, path, target } = fileFields.extend({ target: pathField }).parse(req.body);
    const directory = await workspaceDirectory(input);
    await withFileAccess(["workspace:" + directory], "write", async () => {
      const source = directory + "/" + path;
      const destination = directory + "/" + target;
      await rename(source, destination);
      await generations([source, destination], true);
    });
    res.json(success());
  });

  app.post("/api/workspaces/files/copy", async (req, res) => {
    requireWrite(req);
    const { directory: input, path, target } = fileFields.extend({ target: pathField }).parse(req.body);
    const directory = await workspaceDirectory(input);
    const source = directory + "/" + path;
    const destination = directory + "/" + target;
    let started = false;
    await withFileAccess(["workspace:" + directory], "write", async () => {
      try {
        await cp(source, destination, {
          recursive: true, force: false, errorOnExist: true,
          filter(child) {
            if (child !== source) started = true;
            return !isAtomicTemporary(child.slice(child.lastIndexOf("/") + 1));
          },
        });
      } catch (cause) {
        if (!started) throw cause;
        throw Object.assign(new Error(`复制未完成，已复制的内容保留在 ${target}`, { cause }), { status: 500, code: "ECOPYINCOMPLETE" });
      }
    });
    res.json(success());
  });

  app.delete("/api/workspaces/files/remove", async (req, res) => {
    requireWrite(req);
    const body = fileFields.extend({ recursive: z.boolean().default(false) }).parse(req.body);
    const directory = await workspaceDirectory(body.directory);
    const path = directory + "/" + body.path;
    await withFileAccess(["workspace:" + directory], "write", async () => {
      if (!body.recursive && (await stat(path)).isDirectory()) {
        await rmdir(path);
        await generations([path], true);
        return;
      }
      const ignored = body.path.split("/").some(part => ["assets", ".agent", ".toonflowpresence"].includes(part.toLowerCase()));
      if (!ignored && await containsCanvas(path) && !await containsCanvas(directory, path.toLowerCase())) {
        throw Object.assign(new Error("项目里需要保留至少一个画布。你可以先新建一个，再删除这个画布。"), { status: 409, code: "ELASTCANVAS" });
      }
      await rm(path, { recursive: body.recursive });
      await generations([path], true);
    });
    res.json(success());
  });
}
