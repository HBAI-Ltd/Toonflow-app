import { Router } from "express";
import { z } from "zod";
import { readUserStorage } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 管理员查看成员的项目空间：已用多少、单独设置的上限、默认上限与实际生效的上限。
export default Router().get("/", validateFields({ id: z.uuid() }, "query"), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await readUserStorage(req, req.query.id as string)));
});
