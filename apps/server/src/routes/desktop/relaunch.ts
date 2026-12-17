import { Router } from "express";
import u from "@/utils";
import { success } from "@/lib/responseFormat";

// 重新启动桌面应用，例如开启多租户后让启动配置生效。
export default Router().post("/", async (req, res) => {
  await u.desktop.getDesktopRuntime(req).relaunch();
  res.json(success());
});
