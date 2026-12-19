import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().post("/", validateFields({
  version: z.string().regex(/^\d{1,9}\.\d{1,9}\.\d{1,9}$/),
  hash: z.string().min(1).max(512).optional(),
}), (req, res) => {
  res.set("Cache-Control", "no-store").json(success(u.multiTenant.applySystemUpdate(req, req.body.version, req.body.hash)));
});
