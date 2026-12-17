import { isAbsolute } from "node:path";
import { z } from "zod";
import { driverSettingSchema } from "@/utils/multiTenant/startup";

// 云端文件存储的驱动名称与 { driver, config } 记在本机启动配置的 storage 字段里，契约在 utils/multiTenant/startup.ts；配置内容由驱动校验。
export { driverNameSchema, driverSettingSchema } from "@/utils/multiTenant/startup";
export type { DriverSetting } from "@/utils/multiTenant/startup";

// 设置界面提交的内容：本机磁盘（可选填多租户的项目存储位置），或某个驱动加它的配置。
export const storageInputSchema = z.union([
  z.strictObject({
    driver: z.literal("local"),
    projectsDirectory: z.string().trim().max(4096).refine(value => value === "" || isAbsolute(value), "项目存储位置必须是绝对路径").optional(),
  }),
  driverSettingSchema,
]);
