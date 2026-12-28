import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { error, success } from "@/lib/responseFormat";
import u from "@/utils";

const fields = {
  value: z.record(z.string(), z.json()),
  expectedRevision: z.string().regex(/^(?:[a-f0-9]{64})?$/).optional(),
};

export default Router().put("/", validateFields(fields), async (req, res) => {
  if (!req.is("application/json") || Object.keys(req.body).some(key => !Object.hasOwn(fields, key))) {
    return res.status(400).json(error("插件数据写入参数无效", null, 400));
  }
  const db = await u.pluginDB.access(req);
  res.json(success(await db.write(req.body.value, req.body.expectedRevision)));
});
