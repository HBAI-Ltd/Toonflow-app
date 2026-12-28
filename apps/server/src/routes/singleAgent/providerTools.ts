import { Router } from "express";
import { getRuntimePlatform } from "@/lib/platform";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

export default Router().get("/", async (req, res) => {
  u.multiTenant.requireAdmin(req);
  const tools = await u.plugins.listTools();
  const enabled = (name: string) => tools.some(tool => tool.name === name && tool.enabled && !tool.loadError);
  res.set("Cache-Control", "no-store").json(success({
    browser: getRuntimePlatform().browserSupported && enabled("browser"),
    askUser: enabled("askUser"),
  }));
});
