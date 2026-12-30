import { Router } from "express";
import { z } from "zod";
import { importPlatforms } from "@toonflow/contracts/canvasImport";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

const fields = { platform: z.enum(importPlatforms), preferExisting: z.boolean() };

export default Router().post("/", validateFields(fields), async (req, res) => {
  const request = new AbortController();
  res.once("close", () => request.abort());
  const { platform, preferExisting } = req.body;
  const session = await u.canvasImport.open(req, platform, preferExisting, request.signal);
  if (!res.destroyed) res.json(success(session));
});
