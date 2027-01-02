import { Router } from "express";
import { z } from "zod";
import { isOverseasPlatform, publish } from "@toonflow/publish";
import { recordAssetCalls, summarizeAssetCalls } from "@toonflow/world-state";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success, error } from "@/lib/responseFormat";

const router = Router();

// 发布总入口：合规门禁不可绕过；发布成功后按实际 anchorRefs 记录国内/海外资产调用账本。
export default router.post("/", validateFields({
  directory: z.string().min(1).max(4096),
  shotId: z.string().min(1).max(200),
  projectRef: z.string().max(200).optional(),
  fingerprint: z.string().max(200).optional(),
}), async (req, res) => {
  const { directory, shotId, projectRef, fingerprint, ...rawInput } = req.body;
  let result;
  try {
    result = await publish(rawInput);
  } catch (e) {
    res.status(400).json(error((e as Error).message));
    return;
  }
  const ledgerKey = {
    projectRef: projectRef ?? result.input.compliance.identity.projectRef.name,
    fingerprint: fingerprint ?? [result.input.videoPath, result.input.title, result.input.platform].join("|"),
    platform: result.input.platform,
  };

  // 模拟发布（stub/未真实上传）不计资产调用账本，避免统计失真。
  if (result.status !== "published" || result.simulated === true) {
    if (result.simulated === true || result.degraded === true) {
      await u.publishLedger.upsertPublishInLedger(req, directory, { ...ledgerKey, status: "filed", simulated: true });
    }
    res.json(success({ ...result, assetCallCount: 0, fingerprint: ledgerKey.fingerprint }));
    return;
  }

  await u.publishLedger.upsertPublishInLedger(req, directory, {
    ...ledgerKey,
    status: "online",
    ...(result.publishUrl ? { publishUrl: result.publishUrl } : {}),
    ...(result.platformPostId ? { platformPostId: result.platformPostId } : {}),
  });

  const { path } = await u.workspaceFile.resolveWorkspaceFile(req, directory, "worldState.json");
  const release = u.workspaceFile.lockWorkspaceFiles([path]);
  try {
    const state = await u.worldState.readWorldState(path);
    const outlet = isOverseasPlatform(result.input.platform) ? "overseas" : "domestic";
    const refs = result.input.compliance.identity.anchorRefs ?? [];
    const assetCallCount = recordAssetCalls(state, { shotId, outlet, refs });
    if (assetCallCount > 0) await u.workspaceFile.writeWorkspaceFile(path, JSON.stringify(state, null, 2));
    res.json(success({ ...result, outlet, assetCallCount, assetCalls: summarizeAssetCalls(state) }));
  } finally {
    release();
  }
});
