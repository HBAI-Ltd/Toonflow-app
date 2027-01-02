import { readFile } from "@toonflow/file";
import { Router } from "express";
import { z } from "zod";
import { createEditableSurfaceHistory, generateRsiCandidates, getEditableSurface, isEditableSurfaceHistory, isRsiReplayEvidence } from "@toonflow/harness";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

async function readJson(path: string, name: string): Promise<unknown | null> {
  const text = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (text === null) return null;
  try { return JSON.parse(text); }
  catch { throw Object.assign(new Error(`${name} 不是有效的 JSON 文件`), { status: 400 }); }
}

export default router.post("/", validateFields({ directory: z.string().min(1).max(4096) }), async (req, res) => {
  const { path } = await u.workspaceFile.resolveWorkspaceFile(req, req.body.directory, "rsiCandidates.json");
  const { path: evidencePath } = await u.workspaceFile.resolveWorkspaceFile(req, req.body.directory, "rsiReplayEvidence.json");
  const { path: surfacePath } = await u.workspaceFile.resolveWorkspaceFile(req, req.body.directory, "editableSurface.json");
  const release = u.workspaceFile.lockWorkspaceFiles([path]);
  try {
    const [rawEvidence, rawSurface] = await Promise.all([readJson(evidencePath, "rsiReplayEvidence.json"), readJson(surfacePath, "editableSurface.json")]);
    if (rawEvidence !== null && !isRsiReplayEvidence(rawEvidence)) throw Object.assign(new Error("rsiReplayEvidence.json 结构无效"), { status: 400 });
    if (rawSurface !== null && !isEditableSurfaceHistory(rawSurface)) throw Object.assign(new Error("editableSurface.json 结构无效"), { status: 400 });
    const surfaceHistory = rawSurface ?? createEditableSurfaceHistory();
    const pool = generateRsiCandidates(getEditableSurface(surfaceHistory), rawEvidence, Date.now());
    await u.workspaceFile.writeWorkspaceFile(path, JSON.stringify(pool, null, 2));
    res.json(success({ pool }));
  } finally {
    release();
  }
});
