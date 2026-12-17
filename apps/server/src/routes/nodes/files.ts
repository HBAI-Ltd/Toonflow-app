import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { error } from "@/lib/responseFormat";

const router = Router();
const query = { name: u.nodePlugins.nodeNameSchema, revision: z.string().regex(/^[a-f0-9]{64}$/).optional() };

export default router.get("/", validateFields(query, "query"), async (req, res) => {
  res.set("Cache-Control", "no-cache");
  const node = await u.nodePlugins.readNodePackage(req.query.name as string).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code !== "ENOENT") throw cause;
    return null;
  });
  if (!node) return res.status(404).json(error("节点不存在或未启用", null, 404));
  if (req.query.revision && node.revision !== req.query.revision) return res.status(409).json(error("节点已更新，请重试", null, 409));
  return res.type("application/javascript").send(node.bytes);
});
