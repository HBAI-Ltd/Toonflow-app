import { z } from "zod";
import type { DatabaseDriver } from "@toonflow/multi-tenant-scaffold";

// 照华为云文档录入（2026-12-11 读）：
// - 内网连接 https://support.huaweicloud.com/usermanual-rds-mysql/rds_mysql_connect_05.html：内网地址（IP）或申请的内网域名，只给同 VPC 的服务器用；
//   公网要先给实例绑定弹性公网 IP，公网地址就是这个 IP；端口在“连接管理”里查看，示例为 3306。
// - SSL（同一页与 https://support.huaweicloud.com/rds-mysql_faq/rds_faq_0229.html）：新实例默认关闭，开启后下载 Certificate Download 压缩包，
//   根证书是 ca.pem（ca-bundle.pem 包含它，用 ca.pem 即可）。连接多用 IP，文档示例只核对证书链，这里同样不核对证书上的地址。
const required = (message: string) => [{ required: true, message, trigger: "blur" }];
const filled = (message: string, max: number) => z.string({ error: message }).trim().min(1, message).max(max);
const configSchema = z.strictObject({
  host: filled("请填写连接地址", 255).refine(value => /^[A-Za-z0-9.-]+$/.test(value), "连接地址只填内网地址、内网域名或公网地址，不带协议和端口"),
  port: z.coerce.number({ error: "请填写端口" }).int("端口是 1–65535 的整数").min(1, "端口是 1–65535 的整数").max(65535, "端口是 1–65535 的整数").default(3306),
  database: filled("请填写数据库名", 64),
  user: filled("请填写账号", 32),
  password: z.string({ error: "请填写密码" }).min(1, "请填写密码").max(4096),
  ssl: z.boolean().default(false),
  ca: z.string().trim().max(1024 * 1024).refine(value => !value || value.includes("-----BEGIN CERTIFICATE-----"), "请粘贴 ca.pem 的全部内容").optional(),
}).refine(config => !config.ssl || !!config.ca, { message: "开启 SSL 数据加密时要粘贴根证书", path: ["ca"] });

// 内置驱动：华为云云数据库 RDS for MySQL。只接实例的内网地址、内网域名或绑定的公网地址，不接其他入口。
const driver: DatabaseDriver = {
  name: "huaweiCloudRds",
  displayName: "华为云 RDS for MySQL",
  version: "1.0.0",
  description: "华为云云数据库 RDS for MySQL。同一 VPC 里的服务器填内网地址或内网域名；其他地方先给实例绑定弹性公网 IP，再填公网地址。安全组要放行这台服务器。",
  configRules: [
    { type: "input", field: "host", title: "连接地址", value: "", props: { placeholder: "“连接管理”里的内网地址、内网域名或公网地址", maxlength: 255 }, validate: required("请填写连接地址") },
    { type: "inputNumber", field: "port", title: "端口", value: 3306, props: { min: 1, max: 65535, controlsPosition: "right" } },
    { type: "input", field: "database", title: "数据库名", value: "", props: { placeholder: "建好的数据库", maxlength: 64 }, validate: required("请填写数据库名") },
    { type: "input", field: "user", title: "账号", value: "", props: { placeholder: "对这个数据库有读写权限的账号，例如 root", maxlength: 32, autocomplete: "off" }, validate: required("请填写账号") },
    { type: "input", field: "password", title: "密码", value: "", props: { type: "password", showPassword: true, maxlength: 4096, autocomplete: "new-password" }, validate: required("请填写密码") },
    { type: "switch", field: "ssl", title: "SSL 数据加密（新实例默认关闭，先在实例“概览”页开启）", value: false },
    {
      type: "input", field: "ca", title: "根证书", value: "",
      props: { type: "textarea", rows: 3, placeholder: "开启 SSL 时填写：下载的 Certificate Download 压缩包里 ca.pem 的全部内容", maxlength: 1024 * 1024 },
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
