import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success, error } from "@/lib/responseFormat";

const router = Router();

// 反馈刷新：读取消费/经营/粉丝/账号/排播/发布台账，生成并写入 insight 快照。
export default router.post("/", validateFields({
  directory: z.string().min(1).max(4096),
  projectRef: z.string().min(1).max(200),
  window: z.object({ start: z.number().optional(), end: z.number().optional() }).optional(),
}), async (req, res) => {
  const { directory, projectRef, window } = req.body as {
    directory: string;
    projectRef: string;
    window?: { start?: number; end?: number };
  };
  const resolved = await u.workspace.resolveWorkspace(req, directory);
  try {
    const result = await u.feedback.refreshFeedback(req, resolved, { projectRef, window });
    res.json(success(result, "反馈快照已刷新"));
  } catch (cause) {
    const code = (cause as { code?: string }).code;
    if (code === "FEEDBACK_SOURCE_CORRUPT") {
      res.status(400).json(error("FEEDBACK_SOURCE_CORRUPT：源数据损坏，未生成快照", { code }));
      return;
    }
    if (code === "FEEDBACK_WRITE_FAILED") {
      res.status(500).json(error("FEEDBACK_WRITE_FAILED：快照写入失败", { code }));
      return;
    }
    throw cause;
  }
});