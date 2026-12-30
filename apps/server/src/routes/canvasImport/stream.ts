import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { streamBrowser } from "@/lib/streamBrowser";
import u from "@/utils";

export default Router().post("/", validateFields({ sessionId: z.uuid() }), (req, res) => {
  streamBrowser(req, res, u.canvasImport.stream(req, req.body.sessionId));
});
