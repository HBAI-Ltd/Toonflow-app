import { Router } from "express";
import { modelRoutesSchema, modelRoutingRevisionSchema } from "../../config";
import { saveModelRouting } from "../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().put("/", validateFields({ routes: modelRoutesSchema, expectedRevision: modelRoutingRevisionSchema }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await saveModelRouting(req, req.body.routes, req.body.expectedRevision)));
});
