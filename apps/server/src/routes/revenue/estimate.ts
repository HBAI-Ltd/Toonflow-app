import { Router } from "express";
import { z } from "zod";
import { estimateRevenue } from "@toonflow/publish";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

// 制作前收益沙盘：四出口收益预期对比，结果标注"决策参照，非收益承诺"。
export default router.post("/", validateFields({
  projectName: z.string().min(1),
  plan: z.object({
    episodes: z.number().int().positive(),
    expectedViewsPerEpisode: z.number().positive().optional(),
  }),
}), async (req, res) => {
  const { projectName, plan } = req.body;
  res.json(success(estimateRevenue(projectName, plan)));
});
