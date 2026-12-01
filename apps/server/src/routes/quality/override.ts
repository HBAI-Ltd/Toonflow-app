import { readFile } from "@toonflow/file";
import { Router } from "express";
import { z } from "zod";
import { applyQualityOverride, evaluateShotQuality } from "@toonflow/world-state";
import { createProductionArchive, isProductionArchive, recordQualityOverride, type ProductionArchive } from "@toonflow/harness";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

export default router.put("/", validateFields({
  directory: z.string().min(1).max(4096),
  shotId: z.string().min(1).max(200),
  sceneId: z.string().min(1).max(200),
  shotIndex: z.number().int().positive(),
  characterIds: z.array(z.string().min(1).max(200)).max(100).optional(),
  description: z.string().max(20000).optional(),
  reason: z.string().trim().min(1).max(2000),
  by: z.string().trim().min(1).max(100),
}), async (req, res) => {
  const { directory, path: worldStatePath } = await u.workspaceFile.resolveWorkspaceFile(req, req.body.directory, "worldState.json");
  const { path: archivePath } = await u.workspaceFile.resolveWorkspaceFile(req, directory, "productionArchive.json");
  const state = await u.worldState.readWorldState(worldStatePath);
  const report = evaluateShotQuality({
    shotId: req.body.shotId,
    state,
    sceneId: req.body.sceneId,
    shotIndex: req.body.shotIndex,
    characterIds: req.body.characterIds,
    description: req.body.description,
  });
  const covered = applyQualityOverride(report, req.body.reason, req.body.by);

  const release = u.workspaceFile.lockWorkspaceFiles([archivePath]);
  try {
    const existingText = await readFile(archivePath, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    let archive: ProductionArchive = createProductionArchive(directory);
    if (existingText !== null) {
      let raw: unknown;
      try { raw = JSON.parse(existingText); }
      catch { throw Object.assign(new Error("productionArchive.json 不是有效的 JSON 文件"), { status: 400 }); }
      if (!isProductionArchive(raw)) throw Object.assign(new Error("productionArchive.json 结构无效"), { status: 400 });
      archive = raw;
    }
    const next = recordQualityOverride(archive, covered);
    await u.workspaceFile.writeWorkspaceFile(archivePath, JSON.stringify(next, null, 2));
    res.json(success({ report: covered, overrideCount: next.overrides.length }));
  } finally {
    release();
  }
});
