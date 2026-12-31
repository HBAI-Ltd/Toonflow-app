import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { error, success } from "@/lib/responseFormat";

export default Router().post("/", validateFields({
  source: z.string().min(1).max(2 * 1024 * 1024).optional(),
  url: z.string().trim().min(1).max(16384).optional(),
  allowTerminal: z.boolean().optional(),
}), async (req, res) => {
  if ((req.body.source === undefined) === (req.body.url === undefined)) {
    return res.status(400).json(error("请提供供应商代码或文件链接，不能同时提供"));
  }
  const source = req.body.source ?? await u.builtinProvider.downloadSource(req.body.url);
  res.json(success(await u.mediaProvider.addMediaProvider(source, undefined, req.body.allowTerminal === true)));
});
