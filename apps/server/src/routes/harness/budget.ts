import { Router } from "express";
import { z } from "zod";
import { buildTaskGraph, compareBudget, estimateBudget } from "@toonflow/harness";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

export default router.get("/", validateFields({
  directory: z.string().min(1).max(4096),
  actualTokens: z.coerce.number().nonnegative().optional(),
  actualSeconds: z.coerce.number().nonnegative().optional(),
}, "query"), async (req, res) => {
  const { path } = await u.workspaceFile.resolveWorkspaceFile(req, req.query.directory as string, "worldState.json");
  const state = await u.worldState.readWorldState(path);
  const sceneIds = Object.keys(state.space.scenes);
  const graph = buildTaskGraph(state.projectName, [{ episode: 1, scenes: sceneIds.length ? sceneIds : ["scene-default"] }]);
  const estimate = estimateBudget(graph);
  const actual = {
    tokenYuan: Number(req.query.actualTokens ?? 0),
    seconds: Number(req.query.actualSeconds ?? 0),
  };
  res.set("Cache-Control", "no-store").json(success({ estimate, actual, delta: compareBudget(estimate, actual) }));
});
