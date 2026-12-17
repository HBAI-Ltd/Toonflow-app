import { Router } from "express";
import { z } from "zod";
import { setRegistrationEnabled } from "../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().put("/", validateFields({ registrationEnabled: z.boolean() }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await setRegistrationEnabled(req, req.body.registrationEnabled)));
});
