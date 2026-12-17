import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { msg, translateMessage } from "@/lib/i18n";
import { error, errorFromCause, success } from "@/lib/responseFormat";

const router = Router();

export default router.post("/", validateFields({ directory: z.string().min(1).max(4096), path: z.string().min(1).max(4096), target: z.string().min(1).max(4096) }), async (req, res) => {
  const source = await u.workspaceFile.resolveWorkspaceFile(req, req.body.directory, req.body.path);
  const target = await u.workspaceFile.resolveWorkspacePath(source.directory, req.body.target);
  u.workspaceFile.protectWorkspaceRoot(source.directory, source.path);
  u.workspaceFile.protectWorkspaceRoot(target.directory, target.path);
  const release = u.workspaceFile.lockWorkspaceFiles([source.path, target.path]);
  try { await u.workspace.withWorkspaceWrite({ source: source.path, target: target.path, project: req.body.directory }, () => u.workspaceFile.copyWorkspaceFile(source.path, target.path)); }
  catch (cause) {
    if (!(cause instanceof Error) || (cause as NodeJS.ErrnoException).code !== "ECOPYINCOMPLETE") throw cause;
    // 说明里只带工作区内的相对路径；失败原因按统一的错误映射换说明，不带服务端路径。
    const reason = cause.cause instanceof Error ? errorFromCause(cause.cause).message : translateMessage("请检查文件权限后重试");
    return res.status(500).json(error(msg`复制未完成，已复制的内容保留在 ${req.body.target}。${reason}`, { code: "ECOPYINCOMPLETE", partial: true, target: req.body.target }, 500));
  } finally { release(); }
  res.json(success());
});
