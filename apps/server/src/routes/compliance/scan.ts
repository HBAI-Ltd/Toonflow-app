import { Router } from "express";
import { z } from "zod";
import { runComplianceGate } from "@toonflow/compliance";
import type { ComplianceGateInput } from "@toonflow/compliance";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

// 三道关卡预检：授权链 + 防撞 + AIGC 标识。返回 pass/blocks/warnings/disclaimer，不修改任何内容。
// zod schema 在本路由内定义（与 publish 包各自维护），避免 Bun 隔离安装下跨包 zod 版本的类型不兼容。
export default router.post("/", validateFields({
  outlets: z.array(z.string().min(1)).min(1),
  plannedUntil: z.number().nonnegative(),
  license: z.object({
    licenseId: z.string().optional(),
    scope: z.array(z.string()).optional(),
    validFrom: z.number().optional(),
    validTo: z.number().optional(),
    coveredOutlets: z.array(z.string()).optional(),
  }).optional(),
  licenseRequired: z.boolean().optional(),
  scanInput: z.object({
    prompt: z.string().optional(),
    referenceHashes: z.array(z.string()).optional(),
    characterNames: z.array(z.string()).optional(),
    styleKeywords: z.array(z.string()).optional(),
  }).default({}),
  identity: z.object({
    platform: z.literal("Toonflow"),
    generatedAt: z.number(),
    modelIds: z.array(z.string()).default([]),
    promptHash: z.string().optional(),
    nodeChain: z.array(z.string()).default([]),
    projectRef: z.object({ name: z.string(), sceneId: z.string().optional(), episode: z.number().optional() }),
    anchorRefs: z.array(z.object({ characterId: z.string(), assetType: z.string(), assetHash: z.string() })).optional(),
  }),
  watermarked: z.boolean(),
  c2paEmbedded: z.boolean(),
}), async (req, res) => {
  const result = await runComplianceGate(req.body as ComplianceGateInput);
  res.json(success(result));
});
