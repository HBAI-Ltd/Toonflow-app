import { Router } from "express";
import { mkdir, readFile, stat } from "@toonflow/file";
import { createHash } from "node:crypto";
import { dirname, relative, sep } from "node:path";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

export default router.put("/", validateFields({ directory: z.string().min(1).max(4096), path: z.string().max(4096), exclusive: z.enum(["true", "false"]).optional(), operationId: z.uuid().optional(), expectedRevision: z.string().regex(/^[a-f0-9]{64}$/).optional(), encoding: z.enum(["utf-8", "utf-8-bom", "utf-16le", "utf-16be"]).optional() }, "query"), async (req, res) => {
  if (!req.is("application/octet-stream") || (req.body !== undefined && !Buffer.isBuffer(req.body))) {
    throw Object.assign(new Error("请发送文件原始内容"), { status: 400 });
  }
  // 仅新建写入时，缺少的上级目录随写入一起创建（如节点上传的 assets/<节点ID>），调用方不用先建目录；
  // 覆盖写入仍要求上级目录存在，不把已删除的文件夹悄悄建回来。
  const exclusive = req.query.exclusive === "true";
  const root = await u.workspace.resolveWorkspace(req, req.query.directory as string);
  const { directory, path } = await u.workspaceFile.resolveWorkspacePath(root, req.query.path as string, exclusive);
  u.workspaceFile.protectWorkspaceRoot(directory, path);
  const release = u.workspaceFile.lockWorkspaceFiles([path]);
  const operationId = req.query.operationId as string | undefined;
  let revision: string | undefined;
  try {
    let bytes = req.body ?? Buffer.alloc(0);
    if (req.query.encoding && req.query.encoding !== "utf-8") {
      let text: string;
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
      catch (cause) {
        if ((cause as NodeJS.ErrnoException)?.code !== "ERR_ENCODING_INVALID_ENCODED_DATA") throw cause;
        throw Object.assign(new Error("提交的内容不是有效的 UTF-8 文本，请检查编码后重试", { cause }), { status: 400 });
      }
      if (req.query.encoding === "utf-8-bom") bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)]);
      else {
        const encoded = Buffer.from(text, "utf16le");
        if (req.query.encoding === "utf-16be") encoded.swap16();
        bytes = Buffer.concat([Buffer.from(req.query.encoding === "utf-16be" ? [0xfe, 0xff] : [0xff, 0xfe]), encoded]);
      }
    }
    // ACT: 目录在内容收完、空间检查和编码转换都通过后才建，被 413、超出大小或中断拒绝的写入不留空目录；
    // 建好目录后落盘本身失败（磁盘写满等）仍可能留下空目录，不回滚删除。
    // 上级目录已存在（包括就是工作区根）时不再建：工作区选在盘符根（如 E:\）时，Windows 对已存在的盘符根递归 mkdir 也报 EPERM。
    // 上级路径中间是文件的，resolveWorkspacePath 已经返回 400。
    if (req.query.expectedRevision || operationId) revision = createHash("sha256").update(bytes).digest("hex");
    await u.workspace.withWorkspaceWrite({ bytes: bytes.byteLength, replace: exclusive ? undefined : path }, async () => {
      // 等待同一账号的前一笔写入结束，再核对版本。
      if (req.query.expectedRevision) {
        const previous = await readFile(path).catch(error => {
          if (error.code === "ENOENT") throw Object.assign(new Error("文件已被删除或移动，未覆盖磁盘内容"), { status: 409, code: "ESTALE" });
          throw error;
        });
        if (createHash("sha256").update(previous).digest("hex") !== req.query.expectedRevision) {
          throw Object.assign(new Error("文件已被其他编辑器修改，当前修改已保留，请重新载入磁盘版本或另存副本"), { status: 409, code: "ESTALE" });
        }
      }
      if (exclusive && !(await stat(dirname(path)).catch(() => null))) await mkdir(dirname(path), { recursive: true });
      await u.workspaceFile.writeWorkspaceFile(path, bytes, exclusive);
    }, undefined, {
      project: req.query.directory as string, file: relative(directory, path).split(sep).join("/"), path,
      expected: req.query.expectedRevision as string | undefined, revision: revision ?? "", exclusive, operationId,
    });
  }
  finally { release(); }
  res.json(success(revision ? { revision, operationId } : undefined));
});
