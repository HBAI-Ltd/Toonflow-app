import { Router } from "express";
import { success } from "@/lib/responseFormat";
import { translateMessage } from "@/lib/i18n";
import u from "@/utils";

export default Router().get("/", (_req, res) => {
  res.json(success(Object.values(u.ai.cliAdapters).map(({ id, label, modelHint }) => ({ id, label, modelHint: translateMessage(modelHint) }))));
});
