import { Router } from "express";
import { mkdir, readFile, stat } from "@toonflow/file";
import { isGlbUpload, readGlb } from "@toonflow/node-shared/glb";
import { createHash } from "node:crypto";
import { dirname, relative, sep } from "node:path";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

const identity = z.string().regex(/^(?:[a-f0-9]{64})?$/).optional();
export default router.put("/", validateFields({
  directory: z.string().min(1).max(4096), path: z.string().max(4096),
  exclusive: z.enum(["true", "false"]).optional(), operationId: z.uuid().optional(),
  expectedRevision: z.string().regex(/^[a-f0-9]{64}$/).optional(), expectedIdentity: identity, parentIdentity: identity,
  encoding: z.enum(["utf-8", "utf-8-bom", "utf-16le", "utf-16be"]).optional(),
}, "query"), async (req, res) => {
  if (!req.is("application/octet-stream") || (req.body !== undefined && !Buffer.isBuffer(req.body))) {
    throw Object.assign(new Error("请发送文件原始内容"), { status: 400 });
  }
  // 素材上传、另存到新路径允许创建中间目录。文件树在已选目录中新建时必须核对原目录。
  const exclusive = req.query.exclusive === "true";
  const parentIdentity = req.query.parentIdentity as string | undefined;
  const createParents = exclusive && parentIdentity === undefined;
  const root = await u.workspace.resolveWorkspace(req, req.query.directory as string);
  const { directory, path } = await u.workspaceFile.resolveWorkspacePath(root, req.query.path as string, exclusive);
  u.workspaceFile.protectWorkspaceRoot(directory, path);
  if (isGlbUpload(req.query)) {
    if ((req.get("content-encoding") ?? "identity") !== "identity") throw Object.assign(new Error("不支持压缩请求体"), { status: 415 });
    req.body = Buffer.from(await readGlb(req));
    const current = await u.workspaceFile.resolveWorkspacePath(root, req.query.path as string, exclusive);
    if (current.path !== path) throw Object.assign(new Error("上传期间工作区路径发生变化，请重新上传"), { status: 409, code: "ESTALE" });
  }
  const release = u.workspaceFile.lockWorkspaceFiles([path], u.multiTenant.isEnabled() && (exclusive || !!req.query.expectedRevision));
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
    const file = relative(directory, path).split(sep).join("/");
    await u.workspace.withWorkspaceWrite({ directory, bytes: bytes.byteLength, replace: exclusive ? undefined : path }, async () => {
      await u.workspaceFile.protectCanvasOverwrite(directory, path, exclusive);
      // 提交事务已锁定项目，必须在这里再核对版本，不能只依赖登记操作号时读到的内容。
      if (req.query.expectedRevision) {
        const previous = await readFile(path).catch(error => {
          if (error.code === "ENOENT") throw Object.assign(new Error("文件已被删除或移动，未覆盖磁盘内容"), { status: 409, code: "ESTALE" });
          throw error;
        });
        if (createHash("sha256").update(previous).digest("hex") !== req.query.expectedRevision) {
          throw Object.assign(new Error("文件已被其他编辑器修改，当前修改已保留，请重新载入磁盘版本或另存副本"), { status: 409, code: "ESTALE" });
        }
      }
      if (createParents && !(await stat(dirname(path)).catch(() => null))) await mkdir(dirname(path), { recursive: true });
      await u.workspaceFile.writeWorkspaceFile(path, bytes, exclusive);
    }, undefined, {
      project: req.query.directory as string, file, path,
      identity: req.query.expectedIdentity as string | undefined, parentIdentity,
      expected: req.query.expectedRevision as string | undefined, revision: revision ?? "", exclusive, operationId,
    });
  }
  finally { release(); }
  res.json(success(revision ? { revision, operationId } : undefined));
});
