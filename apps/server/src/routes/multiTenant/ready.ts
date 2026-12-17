import { Router } from "express";
import u from "@/utils";
import { error, success } from "@/lib/responseFormat";

export default Router().get("/", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  if (!u.multiTenant.isEnabled()) return res.status(404).json(error("接口不存在", null, 404));
  if (!await u.multiTenant.isReady()) return res.status(503).json(error("服务暂不可用", null, 503));
  res.json(success());
});
