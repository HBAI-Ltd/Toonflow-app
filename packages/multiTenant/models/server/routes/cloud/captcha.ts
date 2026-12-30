import { Router } from "express";
import { requireAdmin } from "@toonflow/multi-tenant-scaffold/host/control";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";
import { getChannel } from "@toonflow/multi-tenant-scaffold/host/utils/channel";

export default Router().get("/", async (req, res) => {
  requireAdmin(req);
  res.set("Cache-Control", "no-store");
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once("close", abort);
  try {
    const { svg, captcha } = await getChannel().getWebCaptcha({ signal: controller.signal });
    if (!res.destroyed) res.json(success({ svg, captcha }));
  } catch {
    if (!controller.signal.aborted) throw Object.assign(new Error("获取 Toonflow 图形验证码失败，请刷新重试"), { status: 502 });
  } finally {
    res.off("close", abort);
  }
});
