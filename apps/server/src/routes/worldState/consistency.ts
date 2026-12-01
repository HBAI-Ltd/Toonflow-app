import { Router } from "express";
import { z } from "zod";
import { checkWorldState, findStaleForeshadowing, summarize } from "@toonflow/world-state";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

export default router.get("/", validateFields({ directory: z.string().min(1).max(4096) }, "query"), async (req, res) => {
  const { path } = await u.workspaceFile.resolveWorkspaceFile(req, req.query.directory as string, "worldState.json");
  const state = await u.worldState.readWorldState(path);
  const issues = checkWorldState(state);
  res.set("Cache-Control", "no-store").json(success({
    issues,
    summary: summarize(issues),
    staleForeshadowing: findStaleForeshadowing(state),
  }));
});
