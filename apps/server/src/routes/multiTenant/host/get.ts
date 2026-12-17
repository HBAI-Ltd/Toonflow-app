import { Router } from "express";
import u from "@/utils";
import { success } from "@/lib/responseFormat";

// 运行模式与访问地址：单机模式下供设置里的开启面板使用，多租户模式下供后台显示。
export default Router().get("/", async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await u.multiTenant.readHost(req)));
});
