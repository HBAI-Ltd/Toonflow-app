import { Router } from "express";
import { readOwnStorage } from "../../index";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 成员查看自己的项目空间：已用多少（不含回收站）、单独设置的上限、默认上限与实际生效的上限；只能读本人的。
export default Router().get("/", async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await readOwnStorage(req)));
});
