import { Router } from "express";
import { z } from "zod";
import { listAudit } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().get("/", validateFields({
  search: z.string().max(100).optional(),
  result: z.enum(["all", "success", "failure"]).optional(),
  page: z.coerce.number().int().min(1).max(100000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
}, "query"), async (req, res) => {
  const result = await listAudit(req, {
    search: ((req.query.search as string | undefined) ?? "").trim(),
    result: (req.query.result as "all" | "success" | "failure" | undefined) ?? "all",
    page: Number(req.query.page ?? 1),
    pageSize: Number(req.query.pageSize ?? 20),
  });
  res.set("Cache-Control", "no-store").json(success(result));
});
