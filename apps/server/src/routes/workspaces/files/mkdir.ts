import { mkdir } from "@toonflow/file";
import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

export default router.post("/", validateFields({ directory: z.string().min(1).max(4096), path: z.string().max(4096), parentIdentity: z.string().regex(/^(?:[a-f0-9]{64})?$/).optional() }), async (req, res) => {
  const root = await u.workspace.resolveWorkspace(req, req.body.directory);
  const { directory, path } = await u.workspaceFile.resolveWorkspacePath(root, req.body.path, req.body.parentIdentity !== undefined);
  u.workspaceFile.protectWorkspaceRoot(directory, path);
  // 显式选中的上级目录需保护到提交完成。节点并发准备 assets 时仍由文件系统判定是否重名。
  const release = req.body.parentIdentity !== undefined ? u.workspaceFile.lockWorkspaceFiles([path]) : undefined;
  try { await u.workspace.withProjectMutation(req.body.directory, () => mkdir(path), undefined, { target: path, parentIdentity: req.body.parentIdentity }); }
  finally { release?.(); }
  res.json(success());
});
