import { Router } from "express";
import { defaultStorageLimitSchema } from "../../../../index";
import { setDefaultStorageLimit } from "../../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().put("/", validateFields({ storageLimitMb: defaultStorageLimitSchema }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await setDefaultStorageLimit(req, req.body.storageLimitMb)));
});
