import { Router } from "express";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().post("/", validateFields(u.multiTenant.webAccountFields), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await u.multiTenant.registerUser(req, res, req.body.userName, req.body.password)));
});
