import { Router } from "express";
import { z } from "zod";
import { listAllProjects } from "../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().get("/", validateFields({
  search: z.string().max(80).optional(),
  status: z.enum(["all", "active", "deleted"]).optional(),
  page: z.coerce.number().int().min(1).max(100000000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  includeSize: z.enum(["true", "false"]).optional(),
}, "query"), async (req, res) => {
  const result = await listAllProjects(req, {
    search: (req.query.search as string | undefined) ?? "",
    status: (req.query.status as "all" | "active" | "deleted" | undefined) ?? "all",
    page: Number(req.query.page ?? 1),
    pageSize: Number(req.query.pageSize ?? 20),
  }, req.query.includeSize !== "false");
  res.set("Cache-Control", "no-store").json(success(result));
});
