import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { tenantWebFile } from "@toonflow/multi-tenant-scaffold/extension";
import { webAsset } from "@/utils/multiTenant/release";

export default Router().get("/", validateFields({
  slot: z.string().regex(/^[a-z][a-zA-Z0-9]{0,63}$/),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
}, "query"), (req, res) => {
  const slot = req.query.slot as string;
  const bytes = webAsset(slot, req.query.digest as string);
  res.set({
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": 'inline; filename="' + tenantWebFile(slot) + '"',
  }).type("application/javascript").send(bytes);
});
