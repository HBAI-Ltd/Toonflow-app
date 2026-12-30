import { Router } from "express";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";
import { getBillingUnit } from "../../index";

export default Router().get("/", async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await getBillingUnit(req)));
});
