import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

// 页面要收余额变化的账户，整体替换；余额从页面的公共事件流推送（频道 balance）。
export default Router().put("/", validateFields({
  stream: z.uuid(),
  accountIds: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(1000),
}), (req, res) => {
  u.mcpControl.assertAppRequest(req);
  u.mediaBilling.subscribeBalances(req.body.stream, req.body.accountIds);
  res.json(success());
});
