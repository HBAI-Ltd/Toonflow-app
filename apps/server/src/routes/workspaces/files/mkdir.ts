import { mkdir } from "@toonflow/file";
import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

export default router.post("/", validateFields({ directory: z.string().min(1).max(4096), path: z.string().max(4096) }), async (req, res) => {
  const { directory, path } = await u.workspaceFile.resolveWorkspaceFile(req, req.body.directory, req.body.path);
  u.workspaceFile.protectWorkspaceRoot(directory, path);
  // ACT: 非递归建目录不覆盖任何内容，不占用文件锁：多个节点同时准备 assets 时由文件系统返回成功或 EEXIST，
  // 也不会让目录内正在进行的写入报占用。代价是目录正在改名、删除时不再提前拒绝，结果由文件系统决定。
  await u.workspace.withProjectMutation(req.body.directory, () => mkdir(path));
  res.json(success());
});
