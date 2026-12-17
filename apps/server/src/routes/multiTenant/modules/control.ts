import { Router } from "express";
import { success } from "@/lib/responseFormat";
import { accessControl, requireAdmin } from "@/utils/multiTenant/control";
import { moduleAction, moduleSelection } from "@/utils/multiTenant/modulePlan";
import { moduleUpload } from "@/utils/multiTenant/moduleUpload";
import { controlModules } from "@/utils/multiTenant/release";

export default Router()
  .get("/", async (req, res) => {
    requireAdmin(req);
    res.set("Cache-Control", "no-store").json(success(await accessControl(() => controlModules())));
  })
  .post("/", async (req, res) => {
    const actor = requireAdmin(req).id;
    const payload = req.body;
    const upload = !!payload && Object.hasOwn(payload, "bundle");
    // 操作日志在响应关闭时读取请求体，安装只保留目标版本，不记录脚本或清单。
    if (upload) req.body = { action: "install", slot: payload.slot, choice: payload.choice };
    const input = upload ? moduleUpload.parse(payload) : moduleAction.or(moduleSelection).parse(payload);
    res.set("Cache-Control", "no-store").json(success(await accessControl(() => controlModules({ input, actor, response: res }))));
  });
