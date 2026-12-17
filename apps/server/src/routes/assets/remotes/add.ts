import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

export default router.post("/", validateFields({ name: z.string().trim().min(1).max(255), path: z.string().trim().min(1).max(4096) }), async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  await u.assets.addAssetRemote(req.body.name.trim(), req.body.path.trim());
  res.json(success());
});
