import { Router } from "express";
import { success } from "@/lib/responseFormat";
import { publicManifest } from "@/utils/multiTenant/release";

export default Router().get("/", (_req, res) => {
  res.set("Cache-Control", "no-store").json(success(publicManifest()));
});
