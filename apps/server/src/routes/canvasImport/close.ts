import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

export default Router().post("/", validateFields({ sessionId: z.uuid() }), async (req, res) => {
  await u.canvasImport.close(req, req.body.sessionId);
  res.json(success());
});
