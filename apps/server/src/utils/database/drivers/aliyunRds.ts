import { z } from "zod";
import type { DatabaseDriver } from "@toonflow/multi-tenant-scaffold";

// 照阿里云文档录入（2026-12-11 读）：
// - 连接地址：https://help.aliyun.com/zh/rds/apsaradb-rds-for-mysql/view-and-change-the-internal-and-public-endpoints-and-port-numbers-of-an-apsaradb-rds-for-mysql-instance
//   内网地址自动生成，外网地址要在控制台申请；示例为 rm-xxxxxx.mysql.rds.aliyuncs.com，端口示例 3306。
// - SSL：https://help.aliyun.com/zh/rds/apsaradb-rds-for-mysql/configure-ssl-encryption-for-an-apsaradb-rds-for-mysql-instance
//   开启后下载 CA 证书包，PEM 格式的是 ApsaraDB-CA-Chain.pem；证书只保护一个连接地址，文档的连接示例用 VERIFY_CA（只核对证书链）。
const required = (message: string) => [{ required: true, message, trigger: "blur" }];
const filled = (message: string, max: number) => z.string({ error: message }).trim().min(1, message).max(max);
const configSchema = z.strictObject({
  host: filled("请填写连接地址", 255).refine(value => /^[a-z0-9.-]+\.rds\.aliyuncs\.com$/.test(value), "请填写控制台里的连接地址，例如 rm-xxxxxx.mysql.rds.aliyuncs.com"),
  port: z.coerce.number({ error: "请填写端口" }).int("端口是 1–65535 的整数").min(1, "端口是 1–65535 的整数").max(65535, "端口是 1–65535 的整数").default(3306),
  database: filled("请填写数据库名", 64),
  user: filled("请填写数据库账号", 32),
  password: z.string({ error: "请填写密码" }).min(1, "请填写密码").max(4096),
  ssl: z.boolean().default(false),
  ca: z.string().trim().max(1024 * 1024).refine(value => !value || value.includes("-----BEGIN CERTIFICATE-----"), "请粘贴 ApsaraDB-CA-Chain.pem 的全部内容").optional(),
}).refine(config => !config.ssl || !!config.ca, { message: "开启 SSL 链路加密时要粘贴 CA 证书", path: ["ca"] });

// 内置驱动：阿里云云数据库 RDS MySQL 版。只接实例的连接地址（内网或外网），不接代理地址等其他入口。
const driver: DatabaseDriver = {
  name: "aliyunRds",
  displayName: "阿里云 RDS MySQL",
  version: "1.0.0",
  description: "阿里云云数据库 RDS MySQL 版。填写实例的内网地址，或在控制台申请的外网地址，并把这台服务器的 IP 加进实例的白名单。",
  configRules: [
    { type: "input", field: "host", title: "连接地址", value: "", props: { placeholder: "控制台“数据库连接”里的内网或外网地址，例如 rm-xxxxxx.mysql.rds.aliyuncs.com", maxlength: 255 }, validate: required("请填写连接地址") },
    { type: "inputNumber", field: "port", title: "端口", value: 3306, props: { min: 1, max: 65535, controlsPosition: "right" } },
    { type: "input", field: "database", title: "数据库名", value: "", props: { placeholder: "控制台“数据库管理”里建好的数据库", maxlength: 64 }, validate: required("请填写数据库名") },
    { type: "input", field: "user", title: "数据库账号", value: "", props: { placeholder: "对这个数据库有读写权限的账号", maxlength: 32, autocomplete: "off" }, validate: required("请填写数据库账号") },
    { type: "input", field: "password", title: "密码", value: "", props: { type: "password", showPassword: true, maxlength: 4096, autocomplete: "new-password" }, validate: required("请填写密码") },
    { type: "switch", field: "ssl", title: "SSL 链路加密（先在控制台“数据安全性 → SSL”里开启）", value: false },
    {
      type: "input", field: "ca", title: "CA 证书", value: "",
      props: { type: "textarea", rows: 3, placeholder: "开启 SSL 时填写：控制台下载的证书包里 ApsaraDB-CA-Chain.pem 的全部内容", maxlength: 1024 * 1024 },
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
