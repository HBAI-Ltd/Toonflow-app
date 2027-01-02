import { Router } from "express";
import { z } from "zod";
import { stat } from "@toonflow/file";
import { join } from "node:path";
import { evaluateAssetGate, isSafeAssetPath, type WorldState } from "@toonflow/world-state";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success, error } from "@/lib/responseFormat";

const router = Router();

// 资产门控唯一判定接口：前端只渲染结果，不复制九级原因码规则。
export default router.post("/", validateFields({
  directory: z.string().min(1).max(4096),
  mode: z.enum(["lock", "video"]),
  characterId: z.string().max(200).optional(),
  hasModel: z.boolean().optional(),
  budgetConfirmed: z.boolean().optional(),
  skipFileReadabilityCheck: z.boolean().optional(),
}), async (req, res) => {
  const { directory, mode, characterId, hasModel, budgetConfirmed, skipFileReadabilityCheck } = req.body as {
    directory: string;
    mode: "lock" | "video";
    characterId?: string;
    hasModel?: boolean;
    budgetConfirmed?: boolean;
    skipFileReadabilityCheck?: boolean;
  };

  const resolved = await u.workspace.resolveWorkspace(req, directory);
  const { path } = await u.workspaceFile.resolveWorkspaceFile(req, resolved, "worldState.json");
  let state: WorldState;
  try {
    state = await u.worldState.readWorldState(path);
  } catch {
    res.status(400).json(error("WORLD_STATE_INVALID：世界状态不可解析，未执行判定", { code: "WORLD_STATE_INVALID" }));
    return;
  }

  const readability: Record<string, boolean> = {};
  if (!skipFileReadabilityCheck) {
    const assets = Object.values(state.visual.assets).filter(asset => isSafeAssetPath(asset.path));
    // ACT: 每次最多 8 个 stat 并发，避免大项目把目录 IO 打满。
    for (let index = 0; index < assets.length; index += 8) {
      const batch = assets.slice(index, index + 8);
      await Promise.all(batch.map(async asset => {
        readability[asset.id] = await stat(join(resolved, asset.path))
          .then(info => info.isFile())
          .catch(() => false);
      }));
    }
  }

  const result = evaluateAssetGate({
    state,
    mode,
    characterId,
    hasModel,
    budgetConfirmed,
    readability,
    skipFileReadabilityCheck,
  });
  res.set("Cache-Control", "no-store").json(success(result));
});