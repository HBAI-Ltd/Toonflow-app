import { Router } from "express";
import { redeemCodeListSchema } from "../../../config";
import { listRedeemCodes } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 搜索词可能是完整兑换码，放入请求体，避免出现在访问日志的 URL 中。
const listInput = redeemCodeListSchema.partial();
export default Router().post("/", validateFields(listInput.shape), async (req, res) => {
  const { search = "", status = "all", page = 1, pageSize = 20 } = listInput.parse(req.body);
  const result = await listRedeemCodes(req, { search, status, page, pageSize });
  res.set("Cache-Control", "no-store").json(success(result));
});
