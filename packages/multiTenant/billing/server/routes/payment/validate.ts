import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "@toonflow/multi-tenant-scaffold/host/control";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";
import { checkDriverSource } from "@toonflow/multi-tenant-scaffold/host/utils/drivers";
import { validatePaymentAssistantText } from "../../../paymentAssistant";

const fields = { source: z.string().min(1).max(128000) };

export default Router().post("/", validateFields(fields), (req, res) => {
  requireAdmin(req);
  const { source } = z.object(fields).parse(req.body);
  validatePaymentAssistantText(source);
  checkDriverSource(source);
  res.set("Cache-Control", "no-store").json(success(null));
});
