import { Router } from "express";
import { z } from "zod";
import { userIdSchema } from "@toonflow/multi-tenant-scaffold";
import { setUserDisabled } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().put("/", validateFields({ id: userIdSchema, disabled: z.boolean() }), async (req, res) => {
  await setUserDisabled(req, req.body.id, req.body.disabled);
  res.set("Cache-Control", "no-store").json(success());
});
