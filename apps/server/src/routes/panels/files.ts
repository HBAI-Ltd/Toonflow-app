import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { error } from "@/lib/responseFormat";

export default Router().get("/", validateFields({
  name: u.panelPlugins.panelNameSchema,
  revision: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}, "query"), async (req, res) => {
  res.set("Cache-Control", "no-cache");
  const panel = await u.panelPlugins.readPanelPackage(req.query.name as string);
  if (!panel) return res.status(404).json(error("面板不存在或未启用", null, 404));
  if (req.query.revision && req.query.revision !== panel.details.revision) return res.status(409).json(error("面板已更新，请重试", null, 409));
  res.type("application/javascript").send(panel.bytes);
});
