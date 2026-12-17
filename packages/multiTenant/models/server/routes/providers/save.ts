import { Router } from "express";
import { modelProvidersSchema, modelRoutingRevisionSchema } from "../../../config";
import { saveModelProviders } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().put("/", validateFields({ providers: modelProvidersSchema, expectedRevision: modelRoutingRevisionSchema }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await saveModelProviders(req, req.body.providers, req.body.expectedRevision)));
});
