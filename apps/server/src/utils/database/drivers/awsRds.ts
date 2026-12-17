import profiles from "aws-ssl-profiles";
import { z } from "zod";
import type { DatabaseDriver } from "@toonflow/multi-tenant-scaffold";

// 照 AWS 文档录入（2026-12-11 读）：
// - 终端节点 https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_ConnectToInstance.EndpointAndPort.html：形如 mydb.123456789012.us-east-1.rds.amazonaws.com，端口 3306；
//   Aurora https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Aurora.Endpoints.Cluster.html：集群终端节点形如 mydbcluster.cluster-xxxx.us-east-1.rds.amazonaws.com。
// - TLS https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html：服务端证书由 Amazon RDS 的根证书签发，证书上的名称就是终端节点。
//   根证书用 mysql2 的上游维护的 aws-ssl-profiles（各区域的 Amazon RDS CA，含中国区），核对证书链和终端节点。
// 只用用户名密码登录；IAM 数据库身份验证是可选的，不接。
const amazonRdsCa = profiles.ca.join("\n");
const required = (message: string) => [{ required: true, message, trigger: "blur" }];
const filled = (message: string, max: number) => z.string({ error: message }).trim().min(1, message).max(max);
const configSchema = z.strictObject({
  host: filled("请填写终端节点", 255).refine(value => /^[a-z0-9.-]+\.rds\.([a-z0-9-]+\.)?amazonaws\.com(\.cn)?$/.test(value),
    "请填写控制台“连接与安全”里的终端节点，例如 mydb.123456789012.us-east-1.rds.amazonaws.com"),
  port: z.coerce.number({ error: "请填写端口" }).int("端口是 1–65535 的整数").min(1, "端口是 1–65535 的整数").max(65535, "端口是 1–65535 的整数").default(3306),
  database: filled("请填写数据库名", 64),
  user: filled("请填写用户名", 32),
  password: z.string({ error: "请填写密码" }).min(1, "请填写密码").max(4096),
  tls: z.boolean().default(true),
});

// 内置驱动：Amazon RDS for MySQL 与 Aurora MySQL。只接实例或集群的终端节点，不接 RDS Proxy 等其他入口。
const driver: DatabaseDriver = {
  name: "awsRds",
  displayName: "Amazon RDS / Aurora MySQL",
  version: "1.0.0",
  description: "Amazon RDS for MySQL 和 Aurora MySQL。填写控制台“连接与安全”里的终端节点（Aurora 用集群的写入终端节点），安全组要放行这台服务器。",
  configRules: [
    { type: "input", field: "host", title: "终端节点", value: "", props: { placeholder: "例如 mydb.123456789012.us-east-1.rds.amazonaws.com", maxlength: 255 }, validate: required("请填写终端节点") },
    { type: "inputNumber", field: "port", title: "端口", value: 3306, props: { min: 1, max: 65535, controlsPosition: "right" } },
    { type: "input", field: "database", title: "数据库名", value: "", props: { placeholder: "建好的数据库", maxlength: 64 }, validate: required("请填写数据库名") },
    { type: "input", field: "user", title: "用户名", value: "", props: { placeholder: "主用户名，或对这个数据库有读写权限的用户", maxlength: 32, autocomplete: "off" }, validate: required("请填写用户名") },
    { type: "input", field: "password", title: "密码", value: "", props: { type: "password", showPassword: true, maxlength: 4096, autocomplete: "new-password" }, validate: required("请填写密码") },
    { type: "switch", field: "tls", title: "加密连接（TLS，用内置的 Amazon RDS 根证书核对证书和终端节点）", value: true },
  ],
  validateConfig(config) {
    const checked = configSchema.safeParse(config);
    if (!checked.success) throw new Error(checked.error.issues[0]?.message ?? "数据库配置无效");
    return checked.data;
  },
  connection(input) {
    const config = configSchema.parse(input);
    return {
      engine: "mysql", host: config.host, port: config.port, database: config.database, user: config.user, password: config.password,
      ...(config.tls ? { tls: { ca: amazonRdsCa, verifyHostname: true } } : {}),
    };
  },
  describe(config) { return `${String(config.user ?? "")}@${String(config.host ?? "")}:${String(config.port ?? 3306)}/${String(config.database ?? "")}${config.tls ? " · TLS" : ""}`; },
};

export default driver;
