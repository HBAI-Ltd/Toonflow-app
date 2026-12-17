import { z } from "zod";
import type { DatabaseDriver } from "@toonflow/multi-tenant-scaffold";

const required = (message: string) => [{ required: true, message, trigger: "blur" }];
const filled = (message: string, max: number) => z.string({ error: message }).trim().min(1, message).max(max);
const configSchema = z.strictObject({
  host: filled("请填写地址", 255).refine(value => /^[A-Za-z0-9.-]+$|^[0-9A-Fa-f:]+$/.test(value), "地址只填主机名或 IP，不带协议和端口"),
  port: z.coerce.number({ error: "请填写端口" }).int("端口是 1–65535 的整数").min(1, "端口是 1–65535 的整数").max(65535, "端口是 1–65535 的整数").default(3306),
  database: filled("请填写库名", 64).refine(value => !/[\\/.\u0000-\u001f]/.test(value), "库名不能有 \\ / . 这些字符"),
  user: filled("请填写账号", 255),
  password: z.string().max(4096).optional(),
  tls: z.boolean().default(false),
  ca: z.string().trim().max(1024 * 1024).refine(value => !value || value.includes("-----BEGIN CERTIFICATE-----"), "CA 证书要粘贴 PEM 格式的全部内容").optional(),
  verifyHostname: z.boolean().default(true),
});

// 内置驱动：自己安装或托管的 MySQL 8.0。加密连接默认核对证书链和证书上的地址；MySQL 自动生成的证书上没有服务器地址，用它时关掉地址核对。
const driver: DatabaseDriver = {
  name: "mysql",
  displayName: "MySQL",
  version: "1.0.0",
  description: "自己安装或托管的 MySQL 8.0，多实例部署必须用 MySQL。要先建好一个库和能读写它的账号。",
  configRules: [
    { type: "input", field: "host", title: "地址", value: "", props: { placeholder: "主机名或 IP，不带端口", maxlength: 255 }, validate: required("请填写地址") },
    { type: "inputNumber", field: "port", title: "端口", value: 3306, props: { min: 1, max: 65535, controlsPosition: "right" } },
    { type: "input", field: "database", title: "库名", value: "", props: { maxlength: 64 }, validate: required("请填写库名") },
    { type: "input", field: "user", title: "账号", value: "", props: { maxlength: 255, autocomplete: "off" }, validate: required("请填写账号") },
    { type: "input", field: "password", title: "密码", value: "", props: { type: "password", showPassword: true, maxlength: 4096, autocomplete: "new-password" } },
    { type: "switch", field: "tls", title: "加密连接（TLS）", value: false },
    {
      type: "input", field: "ca", title: "CA 证书（可选）", value: "",
      props: { type: "textarea", rows: 3, placeholder: "服务端证书由自建或私有 CA 签发时，粘贴 CA 证书（PEM）的全部内容；留空用系统信任的证书", maxlength: 1024 * 1024 },
    },
    { type: "switch", field: "verifyHostname", title: "核对证书上的地址（MySQL 自动生成的证书上没有地址，用它时关掉）", value: true },
  ],
  validateConfig(config) {
    const checked = configSchema.safeParse(config);
    if (!checked.success) throw new Error(checked.error.issues[0]?.message ?? "数据库配置无效");
    // 留空的可选项不保存。
    const { password, ca, ...rest } = checked.data;
    return { ...rest, ...(password ? { password } : {}), ...(ca ? { ca } : {}) };
  },
  connection(input) {
    const config = configSchema.parse(input);
    return {
      engine: "mysql", host: config.host, port: config.port, database: config.database, user: config.user, password: config.password ?? "",
      ...(config.tls ? { tls: { ...(config.ca ? { ca: config.ca } : {}), verifyHostname: config.verifyHostname } } : {}),
    };
  },
  describe(config) { return `${String(config.user ?? "")}@${String(config.host ?? "")}:${String(config.port ?? 3306)}/${String(config.database ?? "")}${config.tls ? " · TLS" : ""}`; },
};

export default driver;
