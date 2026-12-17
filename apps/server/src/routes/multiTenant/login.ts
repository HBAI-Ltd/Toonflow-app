import { Router } from "express";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import { auditAccount } from "@/utils/multiTenant/runtime";

export default Router().post("/", validateFields(u.multiTenant.webAccountFields), async (req, res) => {
  const result = await u.multiTenant.modules.identity.loginUser(req, res, req.body.userName, req.body.password);
  // 管理员登录只记录账号，不把密码和验证码交给审计模块。
  req.body = { userName: result.user.userName };
  await auditAccount(req, res, result.user);
  res.set("Cache-Control", "no-store").json(success(result));
});
