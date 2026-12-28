import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().post("/", validateFields({
  directory: z.string().min(1).max(4096),
  client: z.uuid(),
  canvas: z.string().min(1).max(4096),
  operationId: z.uuid(),
  identity: z.string().regex(/^(?:[a-f0-9]{64})?$/),
  delta: u.collab.canvasDelta,
}), async (req, res) => {
  res.json(success(await u.collab.commit(req, req.body)));
});
