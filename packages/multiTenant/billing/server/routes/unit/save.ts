import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";
import { billingUnitSchema } from "../../../config";
import { saveBillingUnit } from "../../index";

const fields = { ...billingUnitSchema.shape, expectedRevision: z.number().int().min(0).max(2147483646) };

export default Router().put("/", validateFields(fields), async (req, res) => {
  const { unit, unitsPerYuan, expectedRevision } = req.body;
  res.set("Cache-Control", "no-store").json(success(await saveBillingUnit(req, { unit, unitsPerYuan }, expectedRevision)));
});
