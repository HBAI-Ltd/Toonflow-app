import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().post("/", validateFields({ client: z.uuid() }), (req, res) => {
  u.collab.leaveRoom(req, req.body.client);
  res.json(success());
});
