import { Router } from "express";
import { z } from "zod";
import { siteImageSchema, siteSettingsSchema } from "../../../index";
import { saveSite } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 图片不传表示保留现有的，传 null 时相应标识或配图恢复默认。
const fields = {
  settings: siteSettingsSchema, logo: siteImageSchema.nullable().optional(), loginImage: siteImageSchema.nullable().optional(),
  expectedRevision: z.number().int().min(0).max(2147483646),
};

export default Router().put("/", validateFields(fields), async (req, res) => {
  const settings = siteSettingsSchema.parse(req.body.settings);
  res.set("Cache-Control", "no-store").json(success(await saveSite(req, settings, { logo: req.body.logo, loginImage: req.body.loginImage }, req.body.expectedRevision)));
});
