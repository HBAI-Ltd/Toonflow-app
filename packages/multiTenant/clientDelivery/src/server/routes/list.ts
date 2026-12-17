import { Router } from "express";
import { accessControl, requireAdmin } from "@toonflow/multi-tenant-scaffold/host/control";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";
import { deliveries } from "../tables";

export default Router().get("/", async (req, res) => {
  requireAdmin(req);
  const rows = await accessControl(async () => {
    const db = await deliveries();
    return db.selectFrom("multiTenantClientDelivery as delivery")
      .leftJoin("multiTenantClientReceipt as receipt", "receipt.deliveryId", "delivery.id")
      .select(["delivery.id", "delivery.client", "delivery.title", "delivery.createdAt", "delivery.recipient", "receipt.note", "receipt.receivedAt"])
      .orderBy("delivery.createdAt", "desc").orderBy("delivery.id").limit(100).execute();
  });
  res.set("Cache-Control", "no-store").json(success(rows));
});
