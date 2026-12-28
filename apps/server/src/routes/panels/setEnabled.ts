import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { error, success } from "@/lib/responseFormat";

export default Router().put("/", validateFields({ name: u.panelPlugins.panelNameSchema, enabled: z.boolean() }), async (req, res) => {
  if (!u.workspace.isLocalWorkspaceRequest(req)) return res.status(403).json(error("请在桌面端或服务器本机管理面板", null, 403));
  const { name, enabled } = req.body;
  await u.panelPlugins.setPanelEnabled(name, enabled);
  res.json(success({ name, enabled }));
});
