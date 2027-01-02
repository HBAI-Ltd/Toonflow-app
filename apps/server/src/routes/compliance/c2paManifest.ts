import { Router } from "express";
import { z } from "zod";
import { validateC2paAssertions } from "@toonflow/compliance";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const inputSchema = z.object({
  modelId: z.string().max(200),
  trainingDataCutoff: z.string().max(64),
  frameSemanticTags: z.array(z.string().max(64)).max(100),
});

export default Router().post("/", validateFields(inputSchema.shape), async (req, res) => {
  const input = inputSchema.parse(req.body);
  res.json(success(validateC2paAssertions(input)));
});