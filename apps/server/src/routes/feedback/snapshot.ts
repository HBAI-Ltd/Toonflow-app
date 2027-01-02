import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success, error } from "@/lib/responseFormat";

const router = Router();

// 反馈快照只读：无快照返回 null 与 not-generated，不伪造指标。
export default router.get("/", validateFields({
  directory: z.string().min(1).max(4096),
}, "query"), async (req, res) => {
  const query = req.query as { directory: string };
  const resolved = await u.workspace.resolveWorkspace(req, query.directory);
  try {
    const result = await u.feedback.readFeedbackSnapshot(req, resolved);
    res.set("Cache-Control", "no-store").json(success(result));
  } catch (cause) {
    const code = (cause as { code?: string }).code;
    if (code === "FEEDBACK_SOURCE_CORRUPT") {
      res.status(400).json(error("FEEDBACK_SOURCE_CORRUPT：反馈快照损坏", { code }));
      return;
    }
    throw cause;
  }
});