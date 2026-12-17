import { z } from "zod";
import type { DatabaseDriver } from "@toonflow/multi-tenant-scaffold";

const configSchema = z.strictObject({
  file: z.string({ error: "请填写库文件名" }).trim().min(1, "请填写库文件名").max(255)
    .regex(/^[^\\/:*?"<>|\u0000-\u001f]+$/, "库文件名不能带路径，也不能有 \\ / : * ? \" < > | 这些字符").default("multiTenant.sqlite"),
});

// 内置驱动：SQLite，库文件放在多租户数据区（数据目录下的 multiTenant）里。多个实例不能共用一个库文件，只适合单实例部署。
const driver: DatabaseDriver = {
  name: "sqlite",
  displayName: "SQLite",
  version: "1.0.0",
  description: "数据放在数据目录 multiTenant 文件夹里的一个文件中，不用另装数据库，只适合单实例部署。",
  configRules: [
    {
      type: "input", field: "file", title: "库文件名", value: "multiTenant.sqlite",
      props: { placeholder: "放在数据目录的 multiTenant 文件夹里，例如 multiTenant.sqlite", maxlength: 255 },
      validate: [{ required: true, message: "请填写库文件名", trigger: "blur" }],
    },
  ],
  validateConfig(config) {
    const checked = configSchema.safeParse(config);
    if (!checked.success) throw new Error(checked.error.issues[0]?.message ?? "数据库配置无效");
    return checked.data;
  },
  connection(config) {
    return { engine: "sqlite", file: configSchema.parse(config).file };
  },
  describe(config) { return `multiTenant/${String(config.file ?? "")}`; },
};

export default driver;
