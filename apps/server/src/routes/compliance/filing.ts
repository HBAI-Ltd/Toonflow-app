import { Router } from "express";
import { z } from "zod";
import { validateFiling } from "@toonflow/compliance";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const inputSchema = z.object({
  licenseDoc: z.string().max(200000),
  filingNo: z.string().max(200),
  plannedOnlineAt: z.union([z.number().positive(), z.string().min(1).max(64)]),
  rule: z.object({ pattern: z.string().max(200).optional() }).optional(),
});

export default Router().post("/", validateFields(inputSchema.shape), async (req, res) => {
  const input = inputSchema.parse(req.body);
  res.json(success(validateFiling(input)));
});