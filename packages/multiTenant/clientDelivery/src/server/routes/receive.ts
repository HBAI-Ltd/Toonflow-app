import { Router } from "express";
import { z } from "zod";
import { changed } from "@toonflow/multi-tenant-scaffold";
import { accessControl, requireAdmin } from "@toonflow/multi-tenant-scaffold/host/control";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";
import { deliveries } from "../tables";

const fields = { id: z.uuid(), recipient: z.string().trim().min(1).max(80), note: z.string().trim().min(1).max(300) };

export default Router().post("/", validateFields(fields), async (req, res) => {
  requireAdmin(req);
  const { id, recipient, note } = req.body;
  await accessControl(async () => {
    const db = await deliveries();
    await db.transaction().execute(async trx => {
      const result = await trx.updateTable("multiTenantClientDelivery").set({ recipient: recipient.trim() })
        .where("id", "=", id).where("recipient", "is", null).executeTakeFirst();
      if (!changed(result)) throw Object.assign(new Error("交付记录不存在或已经签收，请刷新台账"), { status: 409 });
      await trx.insertInto("multiTenantClientReceipt").values({ deliveryId: id, note: note.trim(), receivedAt: Date.now() }).execute();
    });
  });
  res.json(success({ id }));
});
