import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { success } from "@/lib/responseFormat";
import { validateFields } from "@/lib/middleware";

const router = Router();

// 消费记录导入：接收前端解析后的行，校验后写入 consumption。
export default router.post("/", validateFields({
  directory: z.string().min(1).max(4096),
  projectRef: z.string().min(1).max(200),
  source: z.enum(["file", "manual"]),
  rows: z.array(z.record(z.string(), z.unknown())).max(5000),
  fingerprint: z.string().max(200).optional(),
}), async (req, res) => {
  const { directory, projectRef, source, rows, fingerprint } = req.body as {
    directory: string;
    projectRef: string;
    source: "file" | "manual";
    rows: Record<string, unknown>[];
    fingerprint?: string;
  };
  const resolved = await u.workspace.resolveWorkspace(req, directory);
  const normalized = rows.map(row => ({
    ...row,
    projectId: typeof row.projectId === "string" ? row.projectId : projectRef,
    source,
    ...(fingerprint ? { fingerprint } : {}),
  }));
  const result = await u.consumption.upsertConsumption(req, resolved, normalized);
  res.json(success({
    ...result,
    records: undefined,
  }, "消费记录已导入"));
});