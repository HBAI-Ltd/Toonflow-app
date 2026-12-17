import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import { assetColors, type AssetColor } from "@/lib/assetMarks";

const router = Router();

export default router.post("/", validateFields({
  path: z.string().min(1).max(4096),
  tags: z.array(z.string().trim().min(1).max(40)).max(50),
  color: z.enum(Object.keys(assetColors) as [AssetColor, ...AssetColor[]]).nullable(),
  rating: z.number().int().min(0).max(5),
}), async (req, res) => {
  await u.assets.markAsset(req.body.path, { tags: req.body.tags, color: req.body.color ?? undefined, rating: req.body.rating });
  res.json(success());
});
