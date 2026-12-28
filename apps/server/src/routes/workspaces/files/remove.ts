import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

export default router.delete("/", validateFields({ directory: z.string().min(1).max(4096), path: z.string().max(4096), recursive: z.boolean().optional() }), async (req, res) => {
  const { directory, path } = await u.workspaceFile.resolveWorkspaceFile(req, req.body.directory, req.body.path);
  u.workspaceFile.protectWorkspaceRoot(directory, path);
  const release = u.workspaceFile.lockWorkspaceFiles([path]);
  try {
    await u.workspace.withProjectMutation(req.body.directory, () => u.workspaceFile.removeWorkspaceFile(directory, path, req.body.recursive === true), undefined, { source: path });
    u.workspace.invalidateWorkspaceUsage();
  } finally { release(); }
  res.json(success());
});
