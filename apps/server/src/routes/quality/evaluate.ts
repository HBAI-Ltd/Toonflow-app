import { Router } from "express";
import { z } from "zod";
import { evaluateShotQuality } from "@toonflow/world-state";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

export default router.post("/", validateFields({
  directory: z.string().min(1).max(4096),
  shotId: z.string().min(1).max(200),
  sceneId: z.string().min(1).max(200),
  shotIndex: z.number().int().positive(),
  characterIds: z.array(z.string().min(1).max(200)).max(100).optional(),
  description: z.string().max(20000).optional(),
}), async (req, res) => {
  const startedAt = Date.now();
  const { path } = await u.workspaceFile.resolveWorkspaceFile(req, req.body.directory, "worldState.json");
  const state = await u.worldState.readWorldState(path);
  const report = evaluateShotQuality({
    shotId: req.body.shotId,
    state,
    sceneId: req.body.sceneId,
    shotIndex: req.body.shotIndex,
    characterIds: req.body.characterIds,
    description: req.body.description,
  });
  res.json(success({ report, elapsedMs: Date.now() - startedAt }));
});
