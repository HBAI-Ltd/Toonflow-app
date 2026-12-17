import { Router } from "express";
import { z } from "zod";
import { modelRoutingRevisionSchema } from "../../config";
import { configureModelCloud } from "../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

const schema = z.strictObject({
  expectedRevision: modelRoutingRevisionSchema,
  // 整组凭据由平台审计脱敏。只同步已登录的账号时不传。
  credentials: z.strictObject({
    userName: z.string().trim().min(1).max(320),
    password: z.string().min(1).max(4096),
    captcha: z.string().trim().min(1).max(128),
    originalCaptcha: z.string().min(1).max(4096),
  }).optional(),
});

export default Router().post("/", validateFields(schema.shape), async (req, res) => {
  const { credentials, expectedRevision } = schema.parse(req.body);
  const controller = new AbortController();
  const close = () => controller.abort();
  res.once("close", close);
  req.once("aborted", close);
  req.socket.once("close", close);
  try {
    const result = await configureModelCloud(req, credentials, expectedRevision, controller.signal);
    if (!res.destroyed) res.set("Cache-Control", "no-store").json(success(result));
  } finally {
    res.off("close", close);
    req.off("aborted", close);
    req.socket.off("close", close);
  }
});
