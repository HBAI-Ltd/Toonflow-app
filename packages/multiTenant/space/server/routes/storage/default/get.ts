import { Router } from "express";
import { readDefaultStorageLimit } from "../../../index";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 成员项目空间的默认上限（MB，0 表示不限制）：没有单独设置的账号都用它。
export default Router().get("/", async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await readDefaultStorageLimit(req)));
});
