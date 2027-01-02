import { readFile } from "@toonflow/file";
import { Router } from "express";
import { z } from "zod";
import { buildContributions, createRoleOperationsSnapshot, isRoleOperationsSnapshot } from "@toonflow/role-operations";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

export default router.get("/", validateFields({ directory: z.string().min(1).max(4096) }, "query"), async (req, res) => {
  const { path } = await u.workspaceFile.resolveWorkspaceFile(req, req.query.directory as string, "roleOperations.json");
  const { path: worldStatePath } = await u.workspaceFile.resolveWorkspaceFile(req, req.query.directory as string, "worldState.json");
  const text = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  let snapshot = createRoleOperationsSnapshot();
  if (text !== null) {
    let raw: unknown;
    try { raw = JSON.parse(text); }
    catch { throw Object.assign(new Error("roleOperations.json 不是有效的 JSON 文件"), { status: 400 }); }
    if (!isRoleOperationsSnapshot(raw)) throw Object.assign(new Error("roleOperations.json 结构无效"), { status: 400 });
    snapshot = raw;
  }
  const state = await u.worldState.readWorldState(worldStatePath);
  res.set("Cache-Control", "no-store").json(success({ snapshot, contributions: buildContributions(snapshot, state.visual.assetLedger) }));
});
