import { readFile } from "@toonflow/file";
import { createHash, randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { createRoleOperationsSnapshot, isRoleOperationsSnapshot, submitRole } from "@toonflow/role-operations";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

export default router.post("/", validateFields({
  directory: z.string().min(1).max(4096),
  characterId: z.string().min(1).max(200),
  simulateCollision: z.enum(["unavailable", "highRisk", "passed"]).optional(),
}), async (req, res) => {
  const directory = req.body.directory as string;
  const simulateCollision = req.body.simulateCollision ?? "unavailable";
  const { path } = await u.workspaceFile.resolveWorkspaceFile(req, directory, "roleOperations.json");
  const { path: worldStatePath } = await u.workspaceFile.resolveWorkspaceFile(req, directory, "worldState.json");
  const state = await u.worldState.readWorldState(worldStatePath);
  const character = state.visual.characters[req.body.characterId as string];
  if (!character) throw Object.assign(new Error("World State 中不存在该角色"), { status: 404, code: "ROLE_NOT_FOUND" });

  const release = u.workspaceFile.lockWorkspaceFiles([path]);
  try {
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
    const submittedAt = Date.now();
    const evidenceHash = createHash("sha256").update(JSON.stringify({
      characterId: character.id,
      name: character.name,
      simulateCollision,
      submittedAt,
    })).digest("hex");
    const result = submitRole(snapshot, {
      id: randomUUID(),
      characterId: character.id,
      name: character.name,
      simulateCollision,
      submittedAt,
      evidenceHash,
    });
    await u.workspaceFile.writeWorkspaceFile(path, JSON.stringify(result.snapshot, null, 2));
    res.json(success({ record: result.record, code: result.code }));
  } finally {
    release();
  }
});
