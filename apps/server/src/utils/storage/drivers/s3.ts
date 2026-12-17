import { z } from "zod";
import type { StorageDriver } from "@toonflow/file";
import { createS3Storage } from "@toonflow/file/s3";

// 区域照 https://docs.aws.amazon.com/general/latest/gr/s3.html 的 Amazon S3 endpoints 表逐条录入（2026-12-10 读取，36 个，含 GovCloud），
// 访问地址都是 s3.<区域>.amazonaws.com；中国区照 https://docs.amazonaws.cn/en_us/aws/latest/userguide/s3.html，地址以 .amazonaws.com.cn 结尾。
const regions = [
  ["US East (Ohio)", "us-east-2"], ["US East (N. Virginia)", "us-east-1"], ["US West (N. California)", "us-west-1"], ["US West (Oregon)", "us-west-2"],
  ["Africa (Cape Town)", "af-south-1"], ["Asia Pacific (Hong Kong)", "ap-east-1"], ["Asia Pacific (Hyderabad)", "ap-south-2"], ["Asia Pacific (Jakarta)", "ap-southeast-3"],
  ["Asia Pacific (Malaysia)", "ap-southeast-5"], ["Asia Pacific (Melbourne)", "ap-southeast-4"], ["Asia Pacific (Mumbai)", "ap-south-1"], ["Asia Pacific (New Zealand)", "ap-southeast-6"],
  ["Asia Pacific (Osaka)", "ap-northeast-3"], ["Asia Pacific (Seoul)", "ap-northeast-2"], ["Asia Pacific (Singapore)", "ap-southeast-1"], ["Asia Pacific (Sydney)", "ap-southeast-2"],
  ["Asia Pacific (Taipei)", "ap-east-2"], ["Asia Pacific (Thailand)", "ap-southeast-7"], ["Asia Pacific (Tokyo)", "ap-northeast-1"], ["Canada (Central)", "ca-central-1"],
  ["Canada West (Calgary)", "ca-west-1"], ["Europe (Frankfurt)", "eu-central-1"], ["Europe (Ireland)", "eu-west-1"], ["Europe (London)", "eu-west-2"],
  ["Europe (Milan)", "eu-south-1"], ["Europe (Paris)", "eu-west-3"], ["Europe (Spain)", "eu-south-2"], ["Europe (Stockholm)", "eu-north-1"],
  ["Europe (Zurich)", "eu-central-2"], ["Israel (Tel Aviv)", "il-central-1"], ["Mexico (Central)", "mx-central-1"], ["Middle East (Bahrain)", "me-south-1"],
  ["Middle East (UAE)", "me-central-1"], ["South America (São Paulo)", "sa-east-1"], ["AWS GovCloud (US-East)", "us-gov-east-1"], ["AWS GovCloud (US-West)", "us-gov-west-1"],
  ["China (Beijing)", "cn-north-1"], ["China (Ningxia)", "cn-northwest-1"],
] as const;
const regionIds = regions.map(row => row[1]) as [string, ...string[]];

const required = (message: string) => [{ required: true, message, trigger: "blur" }];
const filled = (message: string, max: number) => z.string({ error: message }).trim().min(1, message).max(max);
const configSchema = z.strictObject({
  region: z.enum(regionIds, { error: "请选择区域" }),
  // 桶名规则：3 到 63 个字符，小写字母、数字、点和短横线，以字母或数字开头和结尾。
  bucket: filled("请填写桶", 63).refine(value => /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(value), "桶名由 3 到 63 个小写字母、数字、点和短横线组成"),
  accessKeyId: filled("请填写访问密钥 ID", 512),
  secretAccessKey: z.string({ error: "请填写访问密钥" }).min(1, "请填写访问密钥").max(512),
  prefix: z.string().trim().max(512).optional(),
});

// 内置驱动：亚马逊云的 Amazon S3。只连 AWS 自己的地址；其他使用 S3 协议的服务（MinIO、Cloudflare R2 等）各自装一个驱动。
const driver: StorageDriver = {
  name: "s3",
  displayName: "Amazon S3",
  version: "2.0.0",
  description: "亚马逊云（AWS）的 S3 对象存储，包括中国区。选择桶所在的区域，填写桶名和有它读写权限的访问密钥。",
  configRules: [
    {
      type: "select", field: "region", title: "区域", value: "", options: regions.map(([label, value]) => ({ label: `${label} · ${value}`, value })),
      props: { filterable: true, placeholder: "桶所在的区域" }, validate: required("请选择区域"),
    },
    { type: "input", field: "bucket", title: "桶", value: "", props: { maxlength: 63 }, validate: required("请填写桶") },
    { type: "input", field: "accessKeyId", title: "访问密钥 ID", value: "", props: { maxlength: 512 }, validate: required("请填写访问密钥 ID") },
    { type: "input", field: "secretAccessKey", title: "访问密钥", value: "", props: { type: "password", showPassword: true, maxlength: 512, autocomplete: "new-password" }, validate: required("请填写访问密钥") },
    { type: "input", field: "prefix", title: "目录前缀（可选）", value: "", props: { placeholder: "桶里的一个目录，留空则放在桶的根下", maxlength: 512 } },
  ],
  validateConfig(config) {
    const checked = configSchema.safeParse(config);
    if (!checked.success) throw new Error(checked.error.issues[0]?.message ?? "文件存储配置无效");
    // 留空的可选项不保存。
    const { prefix, ...rest } = checked.data;
    return { ...rest, ...(prefix ? { prefix } : {}) };
  },
  createStorage(config) {
    const { region, bucket, ...rest } = configSchema.parse(config);
    // 桶名放在域名里（AWS 推荐的写法）；桶名带点时 HTTPS 证书对不上，按 AWS 的说明改放在路径里。
    return createS3Storage({ ...rest, region, bucket, endpoint: `https://s3.${region}.amazonaws.com${region.startsWith("cn-") ? ".cn" : ""}`, virtualHostedStyle: !bucket.includes(".") });
  },
  migrationRoot(config) { return `${String(config.bucket)}/${String(config.prefix ?? "")}`; },
  describe(config) {
    const region = regions.find(item => item[1] === config.region);
    return `${String(config.bucket)} · ${region?.[0] ?? String(config.region)}`;
  },
};

export default driver;
