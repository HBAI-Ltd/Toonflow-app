import u from "@/utils";
import { Router } from "express";
import { success } from "@/lib/responseFormat";

const router = Router();

export default router.get("/", async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  res.set("Cache-Control", "no-store");
  // 多租户只读写当前账号的个人偏好，不接触单机设置；管理员与成员规则相同。
  if (u.multiTenant.isEnabled()) {
    const user = u.multiTenant.requestIdentity(req);
    if (!user) throw Object.assign(new Error("请先登录 Toonflow"), { status: 401 });
    const saved = await u.multiTenant.accountSettings().read(user.id);
    res.set("X-Toonflow-Settings-Revision", String(saved.revision));
    return res.json(success({ ...u.multiTenant.userSettings(saved.settings), helloCompleted: true }));
  }
  const settings = u.conf.get("settings", {});
  const removedLegacySettings = u.removeLegacySettings(settings);
  if (u.cleanNodeMenuSettings(settings) || removedLegacySettings) u.conf.set("settings", settings);
  res.set("X-Toonflow-Settings-Revision", String(u.settingsRevision(u.conf.get("settings", {}))));
  res.json(success(settings));
});
