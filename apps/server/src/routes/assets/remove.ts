import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

export default router.delete("/", validateFields({
  path: z.string().min(1).max(4096),
  directory: z.string().min(1).max(4096),
}), async (req, res) => {
  const { directory } = await u.workspaceFile.resolveWorkspaceFile(req, req.body.directory, "worldState.json");
  await u.assets.removeAsset(req.body.path, directory);
  res.json(success());
});
