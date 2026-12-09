import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";
import { cliAdapterIds } from "@/utils/ai/cli/adapters";

const router = Router();

// 读取命令行工具公布的模型与推理档位；传入 ids 时只读取这些模型的档位。
export default router.post("/", validateFields({
  cli: z.enum(cliAdapterIds),
  ids: z.array(z.string().trim().min(1).max(512)).max(200).optional(),
}), async (req, res) => {
  const { cli, ids } = req.body as { cli: string; ids?: string[] };
  res.json(success(await u.ai.listCliModels(cli, ids?.map(id => id.trim()))));
});
