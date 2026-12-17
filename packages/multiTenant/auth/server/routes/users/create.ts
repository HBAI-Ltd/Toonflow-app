import { Router } from "express";
import { adminAccountSchema, passwordSchema } from "@toonflow/multi-tenant-scaffold";
import { createUser } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().post("/", validateFields({ userName: adminAccountSchema, password: passwordSchema }), async (req, res) => {
  const result = await createUser(req, req.body.userName, req.body.password);
  res.set("Cache-Control", "no-store").json(success(result));
});
