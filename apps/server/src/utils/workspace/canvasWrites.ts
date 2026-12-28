import { lstat, readFile } from "@toonflow/file";
import type { Request } from "express";
import { createHash } from "node:crypto";
import { relative, sep } from "node:path";
import { z } from "zod";
import { requestIdentity } from "@/utils/multiTenant/context";
import { isEnabled } from "@/utils/multiTenant/mode";
import { projectScope, resolveWorkspace, withWorkspaceWrite } from "@/utils/workspace";
import { isCanvasPath, lockWorkspaceFiles, resolveWorkspacePath, writeWorkspaceFile } from "./files";
import { CanvasRevisionConflict, type WriteOperation } from "./writeStore";

const hash = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function parseCanvas(bytes: Uint8Array): unknown {
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw Object.assign(new Error("画布文件格式无效，未覆盖原文件"), { status: 409, code: "ECANVAS" }); }
}

export async function commitCanvas(req: Request, project: string, canvas: string, operationId: string, identity: string, delta: unknown,
  apply: (document: unknown) => unknown): Promise<{ before: string; revision: string; duplicate: boolean }> {
  if (!isEnabled() || requestIdentity(req)?.role !== "user") throw Object.assign(new Error("无法确认协作账号"), { status: 403 });
  const directory = await resolveWorkspace(req, project);
  if (projectScope(directory) !== project) throw Object.assign(new Error("无法确认协作项目"), { status: 403 });
  const { path } = await resolveWorkspacePath(directory, canvas);
  const file = relative(directory, path).split(sep).join("/");
  if (file !== canvas || file.includes("\\") || !isCanvasPath(file) || !(await lstat(path)).isFile()) {
    throw Object.assign(new Error("请选择项目中的画布文件"), { status: 400 });
  }
  const fingerprint = hash(JSON.stringify(delta));
  const release = lockWorkspaceFiles([path], true);
  try {
    // ACT: 合并和序列化在事务外执行。多实例争用最多重试 10 秒，给同房间排队和响应留出时间。
    const deadline = performance.now() + 10_000;
    for (let backoff = 8; ; backoff = Math.min(backoff * 2, 256)) {
      const current = await readFile(path);
      const before = hash(current);
      const intent: NonNullable<WriteOperation["canvas"]> = { fingerprint };
      let content: Buffer | undefined;
      try { content = Buffer.from(`${JSON.stringify(apply(parseCanvas(current)), null, 2)}\n`); }
      catch (error) {
        intent.error = error instanceof z.ZodError ? Object.assign(new Error("画布或修改内容格式无效"), { status: 400 }) : error;
      }
      const revision = content ? hash(content) : "";
      try {
        await withWorkspaceWrite({ directory, bytes: content?.byteLength ?? 0, replace: path }, async () => {
          if (!content) throw intent.error;
          if (revision !== before) await writeWorkspaceFile(path, content);
        }, undefined, { project, file, path, operationId, identity, expected: before, revision, exclusive: false, canvas: intent });
        return { before, revision: intent.committed ?? revision, duplicate: intent.committed !== undefined };
      } catch (error) {
        if (!(error instanceof CanvasRevisionConflict) || error.source !== "disk") throw error;
        // 只在磁盘版本被其他提交抢先更新时重读，随机错开各实例，等待期间不持有数据库事务。
        const delay = Math.ceil(backoff * (0.5 + Math.random() * 0.5));
        if (performance.now() + delay >= deadline) throw error;
        await Bun.sleep(delay);
        if (performance.now() >= deadline) throw error;
      }
    }
  } finally { release(); }
}
