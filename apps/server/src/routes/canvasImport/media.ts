import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import u from "@/utils";

export default Router().post("/", validateFields({ sessionId: z.uuid(), asset: z.uuid() }), async (req, res) => {
  const request = new AbortController();
  res.once("close", () => request.abort());
  const { sessionId, asset } = req.body;
  const { bytes, mimeType } = await u.canvasImport.media(req, sessionId, asset, request.signal);
  if (!res.destroyed) res.set({ "Content-Type": mimeType, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).send(bytes);
});
