import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().post("/", validateFields({ stream: z.uuid(), key: z.uuid(), directory: z.string().min(1).max(4096) }), async (req, res) => {
  await u.collab.joinRoom(req, req.body.stream, req.body.directory, req.body.key);
  res.json(success());
});
