import { Router } from "express";
import { sourceMappingRevisionSchema, sourceMappingSchema } from "../../../config";
import { saveSourceMapping } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

const fields = { mappings: sourceMappingSchema, expectedRevision: sourceMappingRevisionSchema };

export default Router().put("/", validateFields(fields), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await saveSourceMapping(req, req.body.mappings, req.body.expectedRevision)));
});
