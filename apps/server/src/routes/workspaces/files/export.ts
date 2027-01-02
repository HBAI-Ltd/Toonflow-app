import { lstat, open, readdir, realpath } from "@toonflow/file";
import { Router } from "express";
import { Zip, ZipDeflate, ZipPassThrough } from "fflate";
import { once } from "node:events";
import { basename, join } from "node:path";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";

const router = Router();
const maxBytes = 1024 * 1024 * 1024;
const empty = new Uint8Array();

type ExportEntry = { archivePath: string; sourcePath: string; info: Awaited<ReturnType<typeof lstat>> };

export default router.get("/", validateFields({
  directory: z.string().min(1).max(4096),
  fileName: z.string().min(1).max(132).optional(),
}, "query"), async (req, res) => {
  const directory = await u.workspace.resolveWorkspace(req, req.query.directory as string);
  const entries: ExportEntry[] = [];
  let totalBytes = 0;

  async function collectFiles(path: string, prefix = "") {
    for (const child of await readdir(path, { withFileTypes: true })) {
      if (res.destroyed) throw new Error("项目导出已取消");
      if (entries.length >= 10000) throw Object.assign(new Error("项目导出最多包含 10000 个文件和目录"), { status: 413 });
      if (/[\\:]/.test(child.name)) throw Object.assign(new Error("项目包含无法安全导出为 ZIP 的文件名"), { status: 400 });
      const filePath = join(path, child.name);
      const archivePath = prefix ? `${prefix}/${child.name}` : child.name;
      const info = await lstat(filePath);
      if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory())) {
        throw Object.assign(new Error("项目不能包含符号链接或特殊文件"), { status: 400 });
      }
      const actualPath = await realpath(filePath);
      if (!u.workspaceFile.isWithin(directory, actualPath)) throw Object.assign(new Error("项目文件超出工作区范围"), { status: 403 });
      entries.push({ archivePath: info.isDirectory() ? `${archivePath}/` : archivePath, sourcePath: actualPath, info });
      if (info.isDirectory()) await collectFiles(actualPath, archivePath);
      else {
        totalBytes += info.size;
        if (totalBytes > maxBytes) throw Object.assign(new Error("项目文件总大小不能超过 1 GB"), { status: 413 });
      }
    }
  }

  const controller = new AbortController();
  const close = () => { if (!res.writableFinished) controller.abort(new Error("项目导出已取消")); };
  res.once("close", close);
  req.once("aborted", close);
  req.socket.once("close", close);
  let archive: Zip | undefined;
  try {
    await collectFiles(directory);
    controller.signal.throwIfAborted();
    res.set("Cache-Control", "no-store").attachment((req.query.fileName as string | undefined) || `${basename(directory) || "项目"}.zip`);
    res.flushHeaders();

    let failure: unknown;
    let drain: Promise<void> | undefined;
    let zipBytes = 0;
    archive = new Zip((error, data) => {
      if (error) { failure ??= error; return; }
      if (failure || controller.signal.aborted || res.destroyed || res.writableEnded) return;
      zipBytes += data.byteLength;
      if (zipBytes > maxBytes) {
        failure = Object.assign(new Error("项目 ZIP 文件不能超过 1 GB"), { status: 413 });
        return;
      }
      try {
        if (!res.write(data) && !drain) {
          drain = once(res, "drain", { signal: controller.signal }).then(
            () => { drain = undefined; },
            error => { drain = undefined; failure ??= error; },
          );
        }
      } catch (error) { failure ??= error; }
    });
    async function flushOutput() {
      await drain;
      if (failure) throw failure;
      controller.signal.throwIfAborted();
      if (res.destroyed) throw new Error("项目导出已取消");
    }

    for (const entry of entries) {
      await flushOutput();
      if (entry.info.isDirectory()) {
        const folder = new ZipPassThrough(entry.archivePath);
        archive.add(folder);
        folder.push(empty, true);
        continue;
      }
      const output = new ZipDeflate(entry.archivePath, { level: 1 });
      archive.add(output);
      await flushOutput();
      const file = await open(entry.sourcePath, "r");
      try {
        const current = await file.stat();
        if (!current.isFile() || current.dev !== entry.info.dev || current.ino !== entry.info.ino || current.size !== entry.info.size || current.mtimeMs !== entry.info.mtimeMs) {
          throw Object.assign(new Error("项目文件在导出期间发生变化，请重试"), { status: 409 });
        }
        for await (const chunk of file.createReadStream({ autoClose: false, highWaterMark: 64 * 1024, signal: controller.signal })) {
          await flushOutput();
          output.push(chunk);
        }
        const final = await file.stat();
        if (final.dev !== entry.info.dev || final.ino !== entry.info.ino || final.size !== entry.info.size || final.mtimeMs !== entry.info.mtimeMs) {
          throw Object.assign(new Error("项目文件在导出期间发生变化，请重试"), { status: 409 });
        }
        await flushOutput();
        output.push(empty, true);
      } finally { await file.close(); }
    }
    await flushOutput();
    archive.end();
    await flushOutput();
    if (!res.destroyed) res.end();
  } catch (error) {
    if (controller.signal.aborted || res.destroyed) return;
    if (res.headersSent) { res.destroy(); return; }
    throw error;
  } finally {
    archive?.terminate();
    res.off("close", close);
    req.off("aborted", close);
    req.socket.off("close", close);
  }
});
