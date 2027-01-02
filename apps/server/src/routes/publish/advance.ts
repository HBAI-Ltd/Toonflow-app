import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

const platformSchema = z.enum(["douyin", "hongguo", "dramabox", "dramawave", "netshort", "reelshort"]);

const inputSchema = z.object({
  directory: z.string().min(1).max(4096),
  projectRef: z.string().min(1).max(200),
  fingerprint: z.string().min(1).max(200),
  platform: platformSchema,
  status: z.enum(["draft", "filed", "online"]),
});

export default Router().post("/", validateFields(inputSchema.shape), async (req, res) => {
  const input = inputSchema.parse(req.body);
  const record = await u.publishLedger.advancePublishInLedger(req, input.directory, {
    projectRef: input.projectRef,
    fingerprint: input.fingerprint,
    platform: input.platform,
  }, input.status);
  res.json(success(record));
});