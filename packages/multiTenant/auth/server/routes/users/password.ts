import { Router } from "express";
import { passwordSchema, userIdSchema } from "@toonflow/multi-tenant-scaffold";
import { resetUserPassword } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().put("/", validateFields({ id: userIdSchema, password: passwordSchema }), async (req, res) => {
  await resetUserPassword(req, req.body.id, req.body.password);
  res.set("Cache-Control", "no-store").json(success());
});
