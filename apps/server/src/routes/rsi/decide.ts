import { readFile } from "@toonflow/file";
import { Router } from "express";
import { z } from "zod";
import {
  appendEditableSurface,
  applyRsiPatch,
  createEditableSurfaceHistory,
  decideRsiCandidate,
  getEditableSurface,
  isEditableSurfaceHistory,
  isRsiCandidatePool,
  isRsiReplayEvidence,
  type RsiGate,
} from "@toonflow/harness";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { error, success } from "@/lib/responseFormat";

const router = Router();

async function readJson(path: string, name: string): Promise<unknown | null> {
  const text = await readFile(path, "utf8").catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === "ENOENT") return null;
    throw cause;
  });
  if (text === null) return null;
  try { return JSON.parse(text); }
  catch { throw Object.assign(new Error(`${name} 不是有效的 JSON 文件`), { status: 400 }); }
}

export default router.put("/", validateFields({
  directory: z.string().min(1).max(4096),
  candidateId: z.string().min(1).max(200),
  decision: z.enum(["adopt", "reject"]),
}), async (req, res) => {
  const { path } = await u.workspaceFile.resolveWorkspaceFile(req, req.body.directory, "rsiCandidates.json");
  const { path: evidencePath } = await u.workspaceFile.resolveWorkspaceFile(req, req.body.directory, "rsiReplayEvidence.json");
  const { path: surfacePath } = await u.workspaceFile.resolveWorkspaceFile(req, req.body.directory, "editableSurface.json");
  const release = u.workspaceFile.lockWorkspaceFiles([path, surfacePath]);
  try {
    const [rawPool, rawEvidence] = await Promise.all([readJson(path, "rsiCandidates.json"), readJson(evidencePath, "rsiReplayEvidence.json")]);
    if (!rawPool || !isRsiCandidatePool(rawPool)) throw Object.assign(new Error("rsiCandidates.json 不存在或结构无效"), { status: 400 });
    if (rawEvidence !== null && !isRsiReplayEvidence(rawEvidence)) throw Object.assign(new Error("rsiReplayEvidence.json 结构无效"), { status: 400 });
    const candidate = rawPool.candidates.find(item => item.id === req.body.candidateId);
    if (!candidate) throw Object.assign(new Error("RSI 候选不存在"), { status: 404, code: "RSI_CANDIDATE_NOT_FOUND" });

    let surfaceHistory = createEditableSurfaceHistory();
    let nextSurface = surfaceHistory;
    if (req.body.decision === "adopt") {
      const rawSurface = await readJson(surfacePath, "editableSurface.json");
      if (rawSurface !== null && !isEditableSurfaceHistory(rawSurface)) throw Object.assign(new Error("editableSurface.json 结构无效"), { status: 400 });
      surfaceHistory = rawSurface ?? surfaceHistory;
      nextSurface = appendEditableSurface(surfaceHistory, applyRsiPatch(getEditableSurface(surfaceHistory), candidate.patch));
    }
    const result = decideRsiCandidate(rawPool, rawEvidence, {
      candidateId: req.body.candidateId,
      decision: req.body.decision,
      decidedAt: Date.now(),
      surfaceVersion: req.body.decision === "adopt" ? nextSurface.currentVersion : undefined,
    });

    if (req.body.decision === "reject") {
      await u.workspaceFile.writeWorkspaceFile(path, JSON.stringify(result.pool, null, 2));
      res.json(success({ candidate: result.candidate, gate: result.gate, surfaceVersion: null }));
      return;
    }

    // ACT: 先保存表面，再保存采纳记录；第二步失败时恢复旧表面，避免“已生效但无采纳记录”。
    await u.workspaceFile.writeWorkspaceFile(surfacePath, JSON.stringify(nextSurface, null, 2));
    try {
      await u.workspaceFile.writeWorkspaceFile(path, JSON.stringify(result.pool, null, 2));
    } catch (cause) {
      await u.workspaceFile.writeWorkspaceFile(surfacePath, JSON.stringify(surfaceHistory, null, 2));
      throw cause;
    }
    res.json(success({ candidate: result.candidate, gate: result.gate, surfaceVersion: nextSurface.currentVersion }));
  } catch (cause) {
    const failure = cause as { status?: number; code?: string; message?: string; gate?: RsiGate };
    if (failure.code?.startsWith("RSI_")) {
      const status = failure.status ?? 409;
      res.status(status).json(error(failure.message ?? "RSI 决策被阻断", { code: failure.code, gate: failure.gate }, status));
      return;
    }
    throw cause;
  } finally {
    release();
  }
});
