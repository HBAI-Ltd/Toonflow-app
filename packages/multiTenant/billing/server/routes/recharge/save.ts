import { Router } from "express";
import { z } from "zod";
import { rechargeSettingsSchema } from "../../../config";
import { saveRecharge } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

const fields = { settings: rechargeSettingsSchema, expectedRevision: z.number().int().min(0).max(2147483646) };

export default Router().put("/", validateFields(fields), async (req, res) => {
  const settings = rechargeSettingsSchema.parse(req.body.settings);
  res.set("Cache-Control", "no-store").json(success(await saveRecharge(req, settings, req.body.expectedRevision)));
});
