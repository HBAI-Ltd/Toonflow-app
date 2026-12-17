import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";

export default Router().get("/", validateFields({ action: z.enum(["login", "register"]) }, "query"), async (req, res) => {
  const action = req.query.action === "register" ? "register" : "login";
  const svg = await u.multiTenant.createCaptcha(req, res, action);
  res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).type("image/svg+xml").send(svg);
});
