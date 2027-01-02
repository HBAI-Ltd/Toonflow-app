import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { success } from "@/lib/responseFormat";
import { validateFields } from "@/lib/middleware";

const router = Router();

// 消费记录回填：把缺失的消费记录按 fingerprint 归并到台账。
export default router.post("/", validateFields({
  directory: z.string().min(1).max(4096),
  projectRef: z.string().min(1).max(200),
  fingerprint: z.string().max(200).optional(),
  rows: z.array(z.record(z.string(), z.unknown())).max(5000),
}), async (req, res) => {
  const { directory, projectRef, fingerprint, rows } = req.body as {
    directory: string;
    projectRef: string;
    fingerprint?: string;
    rows: Record<string, unknown>[];
  };
  const resolved = await u.workspace.resolveWorkspace(req, directory);
  const normalized = rows.map(row => ({
    ...row,
    projectId: typeof row.projectId === "string" ? row.projectId : projectRef,
    source: "file",
    ...(fingerprint ? { fingerprint } : {}),
  }));
  const result = await u.consumption.upsertConsumption(req, resolved, normalized);
  res.json(success({
    ...result,
    records: undefined,
  }, "消费记录已回填"));
});