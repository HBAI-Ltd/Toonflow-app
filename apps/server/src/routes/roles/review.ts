import { readFile } from "@toonflow/file";
import { Router } from "express";
import { z } from "zod";
import { isRoleOperationsSnapshot, reviewRole } from "@toonflow/role-operations";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

export default router.put("/", validateFields({
  directory: z.string().min(1).max(4096),
  roleId: z.string().min(1).max(200),
  decision: z.enum(["approve", "reject"]),
}), async (req, res) => {
  const { path } = await u.workspaceFile.resolveWorkspaceFile(req, req.body.directory, "roleOperations.json");
  const release = u.workspaceFile.lockWorkspaceFiles([path]);
  try {
    const text = await readFile(path, "utf8");
    let raw: unknown;
    try { raw = JSON.parse(text); }
    catch { throw Object.assign(new Error("roleOperations.json 不是有效的 JSON 文件"), { status: 400 }); }
    if (!isRoleOperationsSnapshot(raw)) throw Object.assign(new Error("roleOperations.json 结构无效"), { status: 400 });
    const result = reviewRole(raw, { roleId: req.body.roleId, decision: req.body.decision, reviewedAt: Date.now() });
    await u.workspaceFile.writeWorkspaceFile(path, JSON.stringify(result.snapshot, null, 2));
    res.json(success({ record: result.record }));
  } finally {
    release();
  }
});
