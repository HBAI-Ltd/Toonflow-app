import { assetColors, type AssetColor, type AssetMark } from "@toonflow/contracts/assetMarks";
import { mkdir, readdir, rename, rm, stat, withFileAccess, writeAtomic } from "@toonflow/file";
import { Buffer } from "buffer/";
import type { Express } from "express";
import { z } from "zod";
import { browserRoot, getBrowserFile } from "./fileHook";
import { pathField, success } from "./workspace";

const directory = browserRoot + "/assets";
const marksPath = browserRoot + "/assetMarks.json";
const item = z.object({ path: pathField });
const mark = z.object({
  tags: z.array(z.string().trim().min(1).max(40)).max(50),
  color: z.enum(Object.keys(assetColors) as [AssetColor, ...AssetColor[]]).nullish(),
  rating: z.number().int().min(0).max(5),
});
type Entry = { name: string; path: string; type: "file" | "directory"; children?: Entry[] } & AssetMark;

async function readMarks() {
  const file = await getBrowserFile(marksPath).catch(cause => {
    if (cause?.code !== "ENOENT") throw cause;
  });
  const marks = new Map<string, AssetMark>();
  if (file) {
    const stored = z.array(z.tuple([pathField, mark])).parse(JSON.parse(await file.text()));
    for (const [path, value] of stored) marks.set(path, { ...value, color: value.color ?? undefined });
  }
  return marks;
}

async function list(marks: Map<string, AssetMark>, prefix = ""): Promise<Entry[]> {
  const entries: Entry[] = [];
  for (const file of await readdir(prefix ? directory + "/" + prefix : directory, { withFileTypes: true })) {
    if (typeof file === "string") continue;
    const path = prefix ? prefix + "/" + file.name : file.name;
    entries.push(file.isDirectory()
      ? { path, name: file.name, type: "directory", children: await list(marks, path) }
      : { path, name: file.name, type: "file", ...marks.get(path) });
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }));
}

// ACT: 全局素材库共用一把业务锁，跨页签串行更新文件与标记，普通文件读取仍走单文件锁。
async function change(action: () => Promise<void>) {
  await withFileAccess(["library:" + directory], "write", async () => {
    await mkdir(directory, { recursive: true });
    await action();
  });
  const channel = new BroadcastChannel("toonflow.assets");
  channel.postMessage("changed");
  channel.close();
  return success();
}

async function relocate(path: string, target?: string) {
  const source = directory + "/" + path;
  const marks = await readMarks();
  if (target) {
    if (!(await stat(source)).isFile()) throw Object.assign(new Error("浏览器暂不支持移动素材文件夹"), { status: 501 });
    await rename(source, directory + "/" + target);
  } else await rm(source, { recursive: true });
  let changed = false;
  for (const [key, value] of [...marks]) {
    if (key !== path && !key.startsWith(path + "/")) continue;
    marks.delete(key);
    if (target) marks.set(target + key.slice(path.length), value);
    changed = true;
  }
  if (changed) await writeAtomic(marksPath, JSON.stringify([...marks]));
}

export function registerAssets(app: Express) {
  app.get("/api/assets/list", async (_req, res) => {
    await mkdir(directory, { recursive: true });
    const entries = await withFileAccess(["library:" + directory], "read", async () => list(await readMarks()));
    res.set("Cache-Control", "no-store").json(success({ entries }));
  });
  app.get("/api/assets/read", async (req, res) => {
    const path = directory + "/" + item.parse(req.query).path;
    res.set({ "Cache-Control": "no-store", "Content-Security-Policy": "sandbox", "X-Content-Type-Options": "nosniff" });
    await withFileAccess([path], "read", () => res.sendFile(path, { dotfiles: "allow" }));
  });
  app.put("/api/assets/save", async (req, res) => {
    const { path } = item.parse(req.query);
    if (!req.is("application/octet-stream") || (req.body !== undefined && !Buffer.isBuffer(req.body))) {
      throw Object.assign(new Error("请发送文件原始内容"), { status: 400 });
    }
    res.json(await change(() => writeAtomic(directory + "/" + path, req.body ?? Buffer.alloc(0), { exclusive: true })));
  });
  app.post("/api/assets/mkdir", async (req, res) => {
    const { path } = item.parse(req.body);
    res.json(await change(() => mkdir(directory + "/" + path)));
  });
  app.post("/api/assets/mark", async (req, res) => {
    const { path, tags, color, rating } = mark.extend(item.shape).parse(req.body);
    res.json(await change(async () => {
      await getBrowserFile(directory + "/" + path);
      const marks = await readMarks();
      marks.set(path, { tags: [...new Set(tags)], color: color ?? undefined, rating });
      await writeAtomic(marksPath, JSON.stringify([...marks]));
    }));
  });
  app.post("/api/assets/rename", async (req, res) => {
    const { path, target } = item.extend({ target: pathField }).parse(req.body);
    res.json(await change(() => relocate(path, target)));
  });
  app.delete("/api/assets/remove", async (req, res) => {
    const { path } = item.parse(req.body);
    res.json(await change(() => relocate(path)));
  });
}
