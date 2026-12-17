import { Router } from "express";
import { passwordSchema } from "@toonflow/multi-tenant-scaffold";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().post("/", validateFields({ currentPassword: passwordSchema, newPassword: passwordSchema }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await u.multiTenant.modules.identity.changeOwnPassword(req, res, req.body.currentPassword, req.body.newPassword)));
});
