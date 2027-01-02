import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success, error } from "@/lib/responseFormat";

const router = Router();

// 运营同步入口：默认不可用。未授权时不发网络请求、不覆盖账号字段。
export default router.post("/", validateFields({
  directory: z.string().min(1).max(4096),
  platform: z.string().min(1).max(40),
  accountRef: z.string().min(1).max(200),
}), async (req, res) => {
  const { directory, platform, accountRef } = req.body as {
    directory: string;
    platform: string;
    accountRef: string;
  };
  const resolved = await u.workspace.resolveWorkspace(req, directory);
  try {
    const record = await u.opsSync.syncOpsAccount(req, resolved, { platform, accountRef });
    res.json(success({ status: "updated", record }));
  } catch (cause) {
    const code = (cause as { code?: string }).code;
    if (code === "OPS_SYNC_UNAVAILABLE") {
      res.status(409).json(error("OPS_SYNC_UNAVAILABLE：运营同步未授权或未启用", { code }));
      return;
    }
    if (code === "OPS_ACCOUNT_NOT_FOUND") {
      res.status(404).json(error("账号不存在", { code }));
      return;
    }
    if (code === "OPS_DATA_CORRUPT") {
      res.status(400).json(error("账号数据损坏，未执行同步", { code }));
      return;
    }
    res.status(502).json(error("同步失败，旧值已保留", { code: "OPS_SYNC_FAILED" }));
  }
});