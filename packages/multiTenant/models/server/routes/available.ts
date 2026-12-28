import { Router } from "express";
import { z } from "zod";
import { getAvailableModels } from "../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

const query = z.object({ purpose: z.enum(["providerAssistant", "providerManagement"]).optional() });

export default Router().get("/", validateFields(query.shape, "query"), async (req, res) => {
  const { purpose } = query.parse(req.query);
  res.set("Cache-Control", "no-store").json(success(await getAvailableModels(req, purpose)));
});
