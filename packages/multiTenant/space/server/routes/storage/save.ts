import { Router } from "express";
import { z } from "zod";
import { storageLimitSchema } from "../../../index";
import { setUserStorageLimit } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 管理员给成员单独设置项目空间上限（MB，0 表示不限制）；传 null 恢复使用默认上限。
export default Router().put("/", validateFields({ id: z.uuid(), storageLimitMb: storageLimitSchema }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await setUserStorageLimit(req, req.body.id, req.body.storageLimitMb)));
});
