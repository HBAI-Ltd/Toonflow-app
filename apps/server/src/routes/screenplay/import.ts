import { Router } from "express";
import { z } from "zod";
import { lstat } from "@toonflow/file";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

const inputSchema = z.object({
  directory: z.string().min(1).max(4096),
  path: z.string().min(1).max(4096),
});

export default Router().post("/", validateFields(inputSchema.shape), async (req, res) => {
  const input = inputSchema.parse(req.body);
  const resolved = await u.workspaceFile.resolveWorkspaceFile(req, input.directory, input.path);
  const info = await lstat(resolved.path);
  if (!info.isFile()) throw Object.assign(new Error("只能导入文件"), { status: 400 });
  const task = u.screenplayImportTasks.createImportTask(input.path, resolved.path);
  res.json(success(task));
});