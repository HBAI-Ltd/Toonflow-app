import { Router } from "express";
import { z } from "zod";
import { checkLicenseScope } from "@toonflow/compliance";
import type { LicenseScope } from "@toonflow/compliance";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

// ACT: license 字段类型用 zod 校验（提供时须类型正确），缺失不硬拦截——由 checkLicenseScope 的
// missingFields 报告 LICENSE_MISSING 语义（spec 5.9.3）。outlets/plannedUntil 为必填查询参数。
export default router.post("/", validateFields({
  license: z.object({
    licenseId: z.string().optional(),
    scope: z.array(z.string()).optional(),
    validFrom: z.number().optional(),
    validTo: z.number().optional(),
    coveredOutlets: z.array(z.string()).optional(),
  }),
  outlets: z.array(z.string().min(1)).min(1),
  plannedUntil: z.number().nonnegative(),
}), async (req, res) => {
  const { license, outlets, plannedUntil } = req.body;
  const result = checkLicenseScope(license as LicenseScope, outlets, plannedUntil);
  res.json(success(result));
});
