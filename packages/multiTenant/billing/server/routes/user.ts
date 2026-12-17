import { Router } from "express";
import { z } from "zod";
import { getUserBilling } from "../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().get("/", validateFields({ userId: z.uuid() }, "query"), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await getUserBilling(req, String(req.query.userId))));
});
