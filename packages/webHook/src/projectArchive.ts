import { isProjectPresencePath } from "@toonflow/contracts/projectArchive";
import { isAtomicTemporary, readdir } from "@toonflow/file";
import { getBrowserFile } from "./fileHook";
import type { Response } from "express";
import { Zip, ZipDeflate, ZipPassThrough } from "fflate";

const maxBytes = 1024 * 1024 * 1024;

function drain(res: Response) {
  return new Promise<void>((resolve, reject) => {
    const closed = () => { res.off("drain", ready); reject(new Error("项目导出已取消")); };
    const ready = () => { res.off("close", closed); resolve(); };
    res.once("close", closed);
    res.once("drain", ready);
  });
}

export async function exportProject(directory: string, res: Response, signal: AbortSignal) {
  const entries: { path: string; file?: File }[] = [];
  let total = 0;
  async function collect(folder: string, prefix: string) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      signal.throwIfAborted();
      if (typeof entry === "string" || isAtomicTemporary(entry.name) || isProjectPresencePath(entry.name)) continue;
      if (entries.length >= 10000) throw Object.assign(new Error("项目导出最多包含 10000 个文件和目录"), { status: 413 });
      if (/[\\/:\0]/.test(entry.name) || entry.name === "." || entry.name === "..") {
        throw Object.assign(new Error("项目包含无法安全导出为 ZIP 的文件名"), { status: 400 });
      }
      const path = prefix + entry.name;
      const source = folder + "/" + entry.name;
      if (entry.isDirectory()) {
        entries.push({ path: path + "/" });
        await collect(source, path + "/");
      } else {
        const file = await getBrowserFile(source);
        total += file.size;
        if (total > maxBytes) throw Object.assign(new Error("项目文件总大小不能超过 1 GB"), { status: 413 });
        entries.push({ path, file });
      }
    }
  }
  await collect(directory, "");
  signal.throwIfAborted();
  res.set("Cache-Control", "no-store").type("application/zip");
  // Service Worker 内不能再启动 fflate 的压缩 Worker。同步压缩文本，已压缩的媒体按块直送。
  let output = 0;
  const zip = new Zip((error, chunk, final) => {
    if (error) throw error;
    output += chunk.byteLength;
    if (output > maxBytes) throw Object.assign(new Error("项目 ZIP 文件不能超过 1 GB"), { status: 413 });
    if (final) res.end(chunk);
    else res.write(chunk);
  });
  try {
    for (const { path, file } of entries) {
      signal.throwIfAborted();
      if (res.destroyed) throw new Error("项目导出已取消");
      const entry = /\.(?:jsonc?|txt|md|markdown|log|csv|tsv|xml|toml|ini|ya?ml|svg)$/i.test(path)
        ? new ZipDeflate(path, { level: 1 }) : new ZipPassThrough(path);
      zip.add(entry);
      if (file) for await (const chunk of file.stream()) {
        signal.throwIfAborted();
        if (res.destroyed) throw new Error("项目导出已取消");
        entry.push(chunk);
        if (res.writableNeedDrain) await drain(res);
      }
      entry.push(new Uint8Array(), true);
      if (res.writableNeedDrain) await drain(res);
    }
    zip.end();
  } catch (cause) {
    zip.terminate();
    throw cause;
  }
}
