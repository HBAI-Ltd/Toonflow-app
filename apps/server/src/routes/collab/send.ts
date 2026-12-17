import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().post("/", validateFields({ client: z.uuid(), messages: z.array(z.json()).min(1).max(1000) }), async (req, res) => {
  await u.collab.sendMessages(req, req.body.client, req.body.messages);
  res.json(success());
});
