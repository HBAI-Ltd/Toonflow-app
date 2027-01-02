import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

const platformSchema = z.enum(["douyin", "hongguo", "dramabox", "dramawave", "netshort", "reelshort"]);

const querySchema = z.object({
  directory: z.string().min(1).max(4096),
  projectRef: z.string().max(200).optional(),
  fingerprint: z.string().max(200).optional(),
  platform: platformSchema.optional(),
});

export default Router().get("/", validateFields(querySchema.shape, "query"), async (req, res) => {
  const query = querySchema.parse(req.query);
  const ledger = await u.publishLedger.readPublishLedger(req, query.directory);
  const records = ledger.records.filter(record =>
    (!query.projectRef || record.projectRef === query.projectRef)
    && (!query.fingerprint || record.fingerprint === query.fingerprint)
    && (!query.platform || record.platform === query.platform));
  res.set("Cache-Control", "no-store");
  res.json(success({ records }));
});