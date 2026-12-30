import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { thinkingLevels } from "@/lib/modelReasoning";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

const assistant = z.strictObject({
  providerId: z.string().trim().min(1).max(256),
  modelId: z.string().trim().min(1).max(512),
  thinkingLevel: z.enum(thinkingLevels).optional(),
  instruction: z.string().trim().min(1).max(1200),
  preferSaved: z.boolean(),
  hasPreview: z.boolean(),
});

export default Router().post("/", validateFields({ sessionId: z.uuid(), assistant: assistant.nullable() }), async (req, res) => {
  const request = new AbortController();
  res.once("close", () => request.abort());
  const result = await u.canvasImport.read(req, req.body.sessionId, req.body.assistant, request.signal);
  if (!res.destroyed) res.set("Cache-Control", "no-store").json(success(result));
});
