import { Router } from "express";
import { z } from "zod";
import { aggregateConsumption } from "@toonflow/publish";
import { computePlaybackMetrics } from "@toonflow/contracts";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success, error } from "@/lib/responseFormat";

const router = Router();

// 消费看板：读取消费记录并按平台/窗口聚合。
export default router.get("/", validateFields({
  directory: z.string().min(1).max(4096),
  projectRef: z.string().max(200).optional(),
  platform: z.string().max(40).optional(),
  episodeId: z.string().max(200).optional(),
  start: z.coerce.number().optional(),
  end: z.coerce.number().optional(),
}, "query"), async (req, res) => {
  const query = req.query as Record<string, string | undefined>;
  const directory = await u.workspace.resolveWorkspace(req, query.directory as string);
  const result = await u.consumption.readConsumption(req, directory);

  const filtered = result.records.filter(record => {
    if (query.projectRef && record.projectId !== query.projectRef) return false;
    if (query.platform && record.platform !== query.platform) return false;
    if (query.episodeId && record.episodeId !== query.episodeId) return false;
    return true;
  });

  const summary = aggregateConsumption(filtered, {
    start: query.start ? Number(query.start) : undefined,
    end: query.end ? Number(query.end) : undefined,
  });
  const metrics = computePlaybackMetrics({
    views: summary.views,
    completedViews: summary.completedViews,
    totalWatchSeconds: summary.totalWatchSeconds,
    sourceKind: summary.sourceKind === "real" ? "real" : "manual",
    sampleSize: summary.sampleSize,
  });

  const missing: string[] = [];
  if (!filtered.length) missing.push("no-records");
  if (result.missing) missing.push("no-consumption-file");

  res.set("Cache-Control", "no-store").json(success({
    records: filtered,
    metrics,
    missing,
    sources: summary.sources,
    sampleSize: summary.sampleSize,
  }));
});