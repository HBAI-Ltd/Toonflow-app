import { Router } from "express";
import u from "@/utils";
import { success } from "@/lib/responseFormat";
import { auditAccount } from "@/utils/multiTenant/runtime";

export default Router().post("/", async (req, res) => {
  // 管理员退出记操作日志：会话在退出后就认不出了，先认账号。
  await auditAccount(req, res);
  res.set("Cache-Control", "no-store").json(success(await u.multiTenant.modules.identity.logoutUser(req, res)));
});
