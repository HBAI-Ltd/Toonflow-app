import { z } from "zod";
import type { DatabaseDriver } from "@toonflow/multi-tenant-scaffold";

// 照腾讯云文档录入（2026-12-11 读）：
// - 内网连接 https://cloud.tencent.com/document/product/236/102005：内网地址是 IP，默认端口 3306，只给同地域同 VPC 的服务器用。
// - 外网连接 https://cloud.tencent.com/document/product/236/102016：控制台开启后系统分配域名和端口，建议用域名（IP 会变），外网端口不能改。
// - SSL https://cloud.tencent.com/document/product/236/76511：控制台开启（实例会重启）后下载证书压缩包，用其中 .pem 格式的 CA 证书。
//   外网是负载均衡转发到内网端口，文档的连接示例只核对证书链，这里同样不核对证书上的地址。
const required = (message: string) => [{ required: true, message, trigger: "blur" }];
const filled = (message: string, max: number) => z.string({ error: message }).trim().min(1, message).max(max);
const configSchema = z.strictObject({
  host: filled("请填写连接地址", 255).refine(value => /^[A-Za-z0-9.-]+$/.test(value), "连接地址只填内网 IP 或外网域名，不带协议和端口"),
  port: z.coerce.number({ error: "请填写端口" }).int("端口是 1–65535 的整数").min(1, "端口是 1–65535 的整数").max(65535, "端口是 1–65535 的整数").default(3306),
  database: filled("请填写数据库名", 64),
  user: filled("请填写账号", 32),
  password: z.string({ error: "请填写密码" }).min(1, "请填写密码").max(4096),
  ssl: z.boolean().default(false),
  ca: z.string().trim().max(1024 * 1024).refine(value => !value || value.includes("-----BEGIN CERTIFICATE-----"), "请粘贴 .pem 格式 CA 证书的全部内容").optional(),
}).refine(config => !config.ssl || !!config.ca, { message: "开启 SSL 加密时要粘贴 CA 证书", path: ["ca"] });

// 内置驱动：腾讯云云数据库 MySQL（TencentDB for MySQL）。只接实例的内网地址或外网地址，不接其他入口。
const driver: DatabaseDriver = {
  name: "tencentCloudMysql",
  displayName: "腾讯云数据库 MySQL",
  version: "1.0.0",
  description: "腾讯云云数据库 MySQL。同一 VPC 里的服务器填内网 IP 和端口；其他地方填控制台开启的外网域名和它分配的端口。安全组要放行这台服务器。",
  configRules: [
    { type: "input", field: "host", title: "连接地址", value: "", props: { placeholder: "实例详情页的内网 IP，或外网地址里的域名", maxlength: 255 }, validate: required("请填写连接地址") },
    { type: "inputNumber", field: "port", title: "端口（内网默认 3306，外网用控制台分配的端口）", value: 3306, props: { min: 1, max: 65535, controlsPosition: "right" } },
    { type: "input", field: "database", title: "数据库名", value: "", props: { placeholder: "建好的数据库", maxlength: 64 }, validate: required("请填写数据库名") },
    { type: "input", field: "user", title: "账号", value: "", props: { placeholder: "对这个数据库有读写权限的账号，默认 root", maxlength: 32, autocomplete: "off" }, validate: required("请填写账号") },
    { type: "input", field: "password", title: "密码", value: "", props: { type: "password", showPassword: true, maxlength: 4096, autocomplete: "new-password" }, validate: required("请填写密码") },
    { type: "switch", field: "ssl", title: "SSL 加密（先在控制台“数据安全 → SSL”里开启）", value: false },
    {
      type: "input", field: "ca", title: "CA 证书", value: "",
      props: { type: "textarea", rows: 3, placeholder: "开启 SSL 时填写：控制台下载的证书压缩包里 .pem 格式证书的全部内容", maxlength: 1024 * 1024 },
    },
  ],
  validateConfig(config) {
    const checked = configSchema.safeParse(config);
    if (!checked.success) throw new Error(checked.error.issues[0]?.message ?? "数据库配置无效");
    const { ca, ...rest } = checked.data;
    return { ...rest, ...(rest.ssl && ca ? { ca } : {}) };
  },
  connection(input) {
    const config = configSchema.parse(input);
    return {
      engine: "mysql", host: config.host, port: config.port, database: config.database, user: config.user, password: config.password,
      ...(config.ssl ? { tls: { ca: config.ca, verifyHostname: false } } : {}),
    };
  },
  describe(config) { return `${String(config.user ?? "")}@${String(config.host ?? "")}:${String(config.port ?? 3306)}/${String(config.database ?? "")}${config.ssl ? " · SSL" : ""}`; },
};

export default driver;
