import { Router } from "express";
import { z } from "zod";
import { browserInputSchema } from "@toonflow/tool-browser/protocol";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

const fields = {
  sessionId: z.uuid(), tabId: z.uuid(),
  input: browserInputSchema.refine(event => event.type !== "navigate", "导入时不允许指定访问地址"),
};

export default Router().post("/", validateFields(fields), async (req, res) => {
  const { sessionId, tabId, input } = req.body;
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once("close", abort);
  req.once("aborted", abort);
  req.socket.once("close", abort);
  try {
    const state = await u.canvasImport.input(req, sessionId, tabId, input, controller.signal);
    if (!res.destroyed) res.set("Cache-Control", "no-store").json(success(state));
  } finally {
    res.off("close", abort);
    req.off("aborted", abort);
    req.socket.off("close", abort);
  }
});
