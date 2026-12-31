import { Router } from "express";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { error, success } from "@/lib/responseFormat";

export default Router().delete("/", validateFields({ name: u.panelPlugins.panelNameSchema }), async (req, res) => {
  if (!u.workspace.isLocalWorkspaceRequest(req)) return res.status(403).json(error("请在桌面端或服务器本机卸载面板", null, 403));
  await u.panelPlugins.uninstallPanel(req.body.name);
  res.json(success(null, "面板已卸载"));
});
