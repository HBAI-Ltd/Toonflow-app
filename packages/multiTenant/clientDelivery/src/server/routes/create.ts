import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { accessControl, requireAdmin } from "@toonflow/multi-tenant-scaffold/host/control";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";
import { deliveries } from "../tables";

const fields = { client: z.string().trim().min(1).max(80), title: z.string().trim().min(1).max(160) };

export default Router().post("/", validateFields(fields), async (req, res) => {
  requireAdmin(req);
  const row = { id: randomUUID(), client: req.body.client.trim(), title: req.body.title.trim(), createdAt: Date.now() };
  await accessControl(async () => {
    const db = await deliveries();
    await db.insertInto("multiTenantClientDelivery").values(row).execute();
  });
  res.json(success(row));
});
