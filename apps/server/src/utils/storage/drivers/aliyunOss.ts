import { createHash, createHmac } from "node:crypto";
import { z } from "zod";
import type { StorageDriver } from "@toonflow/file";
import { createObjectStore, decodeXml, objectStoreError, percentEncode, xmlElements, type ObjectRequest } from "@toonflow/file/objectStore";

// 地域与访问域名照 https://help.aliyun.com/zh/oss/user-guide/regions-and-endpoints（2026-11-06 版）逐条录入：
// 名称、地域 ID、外网、内网、双栈访问域名，文档写“不支持”的留空。金融云的外网与双栈取文档“外网环境”表，内网取“内网环境”表（华东1 金融云列了 a、b 两个，用 a）。
const regions = [
  ["华东1（杭州）", "cn-hangzhou", "oss-cn-hangzhou.aliyuncs.com", "oss-cn-hangzhou-internal.aliyuncs.com", "cn-hangzhou.oss.aliyuncs.com"],
  ["华东2（上海）", "cn-shanghai", "oss-cn-shanghai.aliyuncs.com", "oss-cn-shanghai-internal.aliyuncs.com", "cn-shanghai.oss.aliyuncs.com"],
  ["华中1（武汉-本地地域）", "cn-wuhan-lr", "oss-cn-wuhan-lr.aliyuncs.com", "oss-cn-wuhan-lr-internal.aliyuncs.com", ""],
  ["华北1（青岛）", "cn-qingdao", "oss-cn-qingdao.aliyuncs.com", "oss-cn-qingdao-internal.aliyuncs.com", "cn-qingdao.oss.aliyuncs.com"],
  ["华北2（北京）", "cn-beijing", "oss-cn-beijing.aliyuncs.com", "oss-cn-beijing-internal.aliyuncs.com", "cn-beijing.oss.aliyuncs.com"],
  ["华北3（张家口）", "cn-zhangjiakou", "oss-cn-zhangjiakou.aliyuncs.com", "oss-cn-zhangjiakou-internal.aliyuncs.com", "cn-zhangjiakou.oss.aliyuncs.com"],
  ["华北5（呼和浩特）", "cn-huhehaote", "oss-cn-huhehaote.aliyuncs.com", "oss-cn-huhehaote-internal.aliyuncs.com", "cn-huhehaote.oss.aliyuncs.com"],
  ["华北6（乌兰察布）", "cn-wulanchabu", "oss-cn-wulanchabu.aliyuncs.com", "oss-cn-wulanchabu-internal.aliyuncs.com", "cn-wulanchabu.oss.aliyuncs.com"],
  ["华南1（深圳）", "cn-shenzhen", "oss-cn-shenzhen.aliyuncs.com", "oss-cn-shenzhen-internal.aliyuncs.com", "cn-shenzhen.oss.aliyuncs.com"],
  ["华南2（河源）", "cn-heyuan", "oss-cn-heyuan.aliyuncs.com", "oss-cn-heyuan-internal.aliyuncs.com", "cn-heyuan.oss.aliyuncs.com"],
  ["华南3（广州）", "cn-guangzhou", "oss-cn-guangzhou.aliyuncs.com", "oss-cn-guangzhou-internal.aliyuncs.com", "cn-guangzhou.oss.aliyuncs.com"],
  ["西南1（成都）", "cn-chengdu", "oss-cn-chengdu.aliyuncs.com", "oss-cn-chengdu-internal.aliyuncs.com", "cn-chengdu.oss.aliyuncs.com"],
  ["西北2（中卫）", "cn-zhongwei", "oss-cn-zhongwei.aliyuncs.com", "oss-cn-zhongwei-internal.aliyuncs.com", ""],
  ["中国香港", "cn-hongkong", "oss-cn-hongkong.aliyuncs.com", "oss-cn-hongkong-internal.aliyuncs.com", "cn-hongkong.oss.aliyuncs.com"],
  ["无地域属性", "rg-china-mainland", "oss-rg-china-mainland.aliyuncs.com", "", ""],
  ["日本（东京）", "ap-northeast-1", "oss-ap-northeast-1.aliyuncs.com", "oss-ap-northeast-1-internal.aliyuncs.com", ""],
  ["韩国（首尔）", "ap-northeast-2", "oss-ap-northeast-2.aliyuncs.com", "oss-ap-northeast-2-internal.aliyuncs.com", ""],
  ["新加坡", "ap-southeast-1", "oss-ap-southeast-1.aliyuncs.com", "oss-ap-southeast-1-internal.aliyuncs.com", ""],
  ["马来西亚（吉隆坡）", "ap-southeast-3", "oss-ap-southeast-3.aliyuncs.com", "oss-ap-southeast-3-internal.aliyuncs.com", ""],
  ["印度尼西亚（雅加达）", "ap-southeast-5", "oss-ap-southeast-5.aliyuncs.com", "oss-ap-southeast-5-internal.aliyuncs.com", ""],
  ["菲律宾（马尼拉）", "ap-southeast-6", "oss-ap-southeast-6.aliyuncs.com", "oss-ap-southeast-6-internal.aliyuncs.com", ""],
  ["泰国（曼谷）", "ap-southeast-7", "oss-ap-southeast-7.aliyuncs.com", "oss-ap-southeast-7-internal.aliyuncs.com", ""],
  ["马来西亚（柔佛州）", "ap-southeast-8", "oss-ap-southeast-8.aliyuncs.com", "oss-ap-southeast-8-internal.aliyuncs.com", ""],
  ["巴西（圣保罗）", "sa-east-1", "oss-sa-east-1.aliyuncs.com", "oss-sa-east-1-internal.aliyuncs.com", ""],
  ["德国（法兰克福）", "eu-central-1", "oss-eu-central-1.aliyuncs.com", "oss-eu-central-1-internal.aliyuncs.com", "eu-central-1.oss.aliyuncs.com"],
  ["英国（伦敦）", "eu-west-1", "oss-eu-west-1.aliyuncs.com", "oss-eu-west-1-internal.aliyuncs.com", ""],
  ["美国（硅谷）", "us-west-1", "oss-us-west-1.aliyuncs.com", "oss-us-west-1-internal.aliyuncs.com", ""],
  ["美国（弗吉尼亚）", "us-east-1", "oss-us-east-1.aliyuncs.com", "oss-us-east-1-internal.aliyuncs.com", ""],
  ["墨西哥", "na-south-1", "oss-na-south-1.aliyuncs.com", "oss-na-south-1-internal.aliyuncs.com", ""],
  ["法国（巴黎）", "eu-west-2", "oss-eu-west-2.aliyuncs.com", "oss-eu-west-2-internal.aliyuncs.com", ""],
  ["阿联酋（迪拜）", "me-east-1", "oss-me-east-1.aliyuncs.com", "oss-me-east-1-internal.aliyuncs.com", ""],
  ["华北2 阿里政务云1", "cn-north-2-gov-1", "oss-cn-north-2-gov-1.aliyuncs.com", "oss-cn-north-2-gov-1-internal.aliyuncs.com", "cn-north-2-gov-1.oss.aliyuncs.com"],
  ["华东1 金融云", "cn-hangzhou-finance", "oss-cn-hzfinance.aliyuncs.com", "oss-cn-hzjbp-a-internal.aliyuncs.com", "cn-hangzhou-finance.oss.aliyuncs.com"],
  ["华东2 金融云", "cn-shanghai-finance-1", "oss-cn-shanghai-finance-1-pub.aliyuncs.com", "oss-cn-shanghai-finance-1-internal.aliyuncs.com", "cn-shanghai-finance.oss.aliyuncs.com"],
  ["华南1 金融云", "cn-shenzhen-finance-1", "oss-cn-szfinance.aliyuncs.com", "oss-cn-shenzhen-finance-1-internal.aliyuncs.com", "cn-shenzhen-finance.oss.aliyuncs.com"],
  ["华北2 金融云（邀测）", "cn-beijing-finance-1", "oss-cn-beijing-finance-1-pub.aliyuncs.com", "oss-cn-beijing-finance-1-internal.aliyuncs.com", ""],
] as const;
// 访问域名的种类与格式照 https://help.aliyun.com/zh/oss/user-guide/access-oss-via-bucket-domain-name：外网、内网、双栈按地域取上表，
// 传输加速是统一的 oss-accelerate.aliyuncs.com（要先在 Bucket 上开启），自定义域名是已绑定到这个 Bucket 的域名。
const networks = [
  ["public", "外网访问域名"], ["internal", "内网访问域名（同地域的阿里云服务器）"], ["dualStack", "双栈访问域名（IPv6）"],
  ["accelerate", "传输加速域名（要先在 Bucket 上开启传输加速）"], ["custom", "自定义域名（已绑定到这个 Bucket 的域名）"],
] as const;
const regionIds = regions.map(row => row[1]) as [string, ...string[]];
const networkIds = networks.map(row => row[0]) as [string, ...string[]];

const required = (message: string) => [{ required: true, message, trigger: "blur" }];
const filled = (message: string, max: number) => z.string({ error: message }).trim().min(1, message).max(max);
const configSchema = z.strictObject({
  region: z.enum(regionIds, { error: "请选择地域" }),
  network: z.enum(networkIds, { error: "请选择访问域名" }),
  customDomain: z.string().trim().max(2048).optional(),
  bucket: filled("请填写 Bucket 名称", 63).refine(value => /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(value), "Bucket 名称由 3 到 63 个小写字母、数字和短横线组成"),
  accessKeyId: filled("请填写 AccessKey ID", 512),
  accessKeySecret: z.string({ error: "请填写 AccessKey Secret" }).min(1, "请填写 AccessKey Secret").max(512),
  prefix: z.string().trim().max(512).optional(),
});
type Config = z.infer<typeof configSchema>;

// 请求发到哪里：自定义域名直接用它（没写协议时按 https）；其余是“Bucket 名.访问域名”。所选地域没有这种访问域名时报错。
function originOf(config: Config) {
  if (config.network === "custom") {
    const value = config.customDomain ?? "";
    const text = /^https?:\/\//i.test(value) ? value : `https://${value}`;
    const url = URL.canParse(text) ? new URL(text) : undefined;
    if (!url || !url.hostname.includes(".") || url.pathname !== "/" || url.search || url.hash || url.username) throw new Error("请填写自定义域名，例如 https://files.example.com");
    return url.origin;
  }
  const row = regions.find(item => item[1] === config.region)!;
  const endpoint = config.network === "accelerate" ? "oss-accelerate.aliyuncs.com" : row[{ public: 2, internal: 3, dualStack: 4 }[config.network as "public"]];
  if (!endpoint) throw new Error(`${row[0]}没有${networks.find(item => item[0] === config.network)![1].replace(/（.*$/, "")}，请换一种访问域名`);
  return `https://${config.bucket}.${endpoint}`;
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const hmac = (key: string | Buffer, text: string) => createHmac("sha256", key).update(text).digest();

// 内置驱动：阿里云对象存储 OSS，用 OSS 自己的接口与 V4 签名，照 https://help.aliyun.com/zh/oss/developer-reference/recommend-to-use-signature-version-4。
// 只允许新建用 PutObject 的 x-oss-forbid-overwrite（已存在时 409 FileAlreadyExists；桶开了版本控制时不生效，所以写之前还先查一次）。
const driver: StorageDriver = {
  name: "aliyunOss",
  displayName: "阿里云 OSS",
  version: "2.0.0",
  description: "阿里云对象存储 OSS。选择 Bucket 所在的地域和访问域名，填写 Bucket 名称和有它读写权限的 AccessKey。",
  configRules: [
    {
      type: "select", field: "region", title: "地域", value: "", options: regions.map(([label, value]) => ({ label: `${label} · ${value}`, value })),
      props: { filterable: true, placeholder: "Bucket 所在的地域" }, validate: required("请选择地域"),
    },
    {
      type: "select", field: "network", title: "访问域名", value: "public", options: networks.map(([value, label]) => ({ label, value })),
      control: [{ value: "custom", rule: ["customDomain"] }, { value: "custom", method: "required", rule: ["customDomain"] }],
    },
    { type: "input", field: "customDomain", title: "自定义域名", value: "", props: { placeholder: "https://files.example.com", maxlength: 2048 } },
    { type: "input", field: "bucket", title: "Bucket 名称", value: "", props: { maxlength: 63 }, validate: required("请填写 Bucket 名称") },
    { type: "input", field: "accessKeyId", title: "AccessKey ID", value: "", props: { maxlength: 512 }, validate: required("请填写 AccessKey ID") },
    { type: "input", field: "accessKeySecret", title: "AccessKey Secret", value: "", props: { type: "password", showPassword: true, maxlength: 512, autocomplete: "new-password" }, validate: required("请填写 AccessKey Secret") },
    { type: "input", field: "prefix", title: "目录前缀（可选）", value: "", props: { placeholder: "Bucket 里的一个目录，留空则放在根下", maxlength: 512 } },
  ],
  validateConfig(config) {
    const checked = configSchema.safeParse(config);
    if (!checked.success) throw new Error(checked.error.issues[0]?.message ?? "文件存储配置无效");
    originOf(checked.data);
    // 留空的可选项不保存；不是自定义域名时不保存自定义域名。
    const { prefix, customDomain, ...rest } = checked.data;
    return { ...rest, ...(rest.network === "custom" ? { customDomain } : {}), ...(prefix ? { prefix } : {}) };
  },
  createStorage(input) {
    const config = configSchema.parse(input);
    const origin = originOf(config);
    const label = "阿里云 OSS ";
    // 发一个带 V4 签名的请求。请求路径里没有 Bucket 名（它在域名里，或者自定义域名就绑定着它），
    // 但规范化请求里的资源路径总是 /Bucket/Object（与官方 SDK 一致）。
    function send({ method, key, query = {}, headers = {}, body, signal }: ObjectRequest) {
      const datetime = new Date().toISOString().replace(/[-:]|\.\d{3}/g, "");
      const date = datetime.slice(0, 8);
      const all: Record<string, string> = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
      all["x-oss-date"] = datetime;
      all["x-oss-content-sha256"] = "UNSIGNED-PAYLOAD";
      const queryString = Object.entries(query).map(([name, value]) => [percentEncode(name), percentEncode(value)])
        .sort(([left], [right]) => left! < right! ? -1 : left! > right! ? 1 : 0).map(([name, value]) => value ? `${name}=${value}` : name).join("&");
      const signed = Object.keys(all).filter(name => name.startsWith("x-oss-") || name === "content-type" || name === "content-md5").sort();
      const canonicalRequest = [method, percentEncode(`/${config.bucket}/${key ?? ""}`, true), queryString,
        signed.map(name => `${name}:${all[name]!.trim()}\n`).join(""), "", "UNSIGNED-PAYLOAD"].join("\n");
      const scope = `${date}/${config.region}/oss/aliyun_v4_request`;
      const stringToSign = ["OSS4-HMAC-SHA256", datetime, scope, sha256(canonicalRequest)].join("\n");
      const signingKey = hmac(hmac(hmac(hmac(`aliyun_v4${config.accessKeySecret}`, date), config.region), "oss"), "aliyun_v4_request");
      all.authorization = `OSS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope},Signature=${createHmac("sha256", signingKey).update(stringToSign).digest("hex")}`;
      return fetch(`${origin}/${percentEncode(key ?? "", true)}${queryString ? `?${queryString}` : ""}`, { method, headers: all, body: body as unknown as RequestInit["body"], signal });
    }
    return createObjectStore({
      label, prefix: config.prefix, send, exclusiveHeaders: { "x-oss-forbid-overwrite": "true" },
      // ListObjectsV2：每页最多 1000 个，返回的数量不保证达到 max-keys，靠 NextContinuationToken 接着列。
      async listPage(prefix, delimited, maxKeys, next) {
        const response = await send({ method: "GET", query: { "list-type": "2", "max-keys": String(maxKeys), ...(prefix ? { prefix } : {}), ...(delimited ? { delimiter: "/" } : {}), ...(next ? { "continuation-token": next } : {}) } });
        if (!response.ok) return objectStoreError(label, response);
        const xml = await response.text();
        const truncated = xmlElements(xml, "IsTruncated")[0]?.trim() === "true";
        const token = xmlElements(xml, "NextContinuationToken")[0];
        if (truncated && !token) throw new Error(`${label}没有返回下一页的位置，列出的文件不完整`);
        return {
          objects: xmlElements(xml, "Contents").map(block => ({
            key: decodeXml(xmlElements(block, "Key")[0] ?? ""), size: Number(xmlElements(block, "Size")[0] ?? 0), modifiedAt: Date.parse(xmlElements(block, "LastModified")[0] ?? "") || 0,
          })),
          prefixes: xmlElements(xml, "CommonPrefixes").map(block => decodeXml(xmlElements(block, "Prefix")[0] ?? "")),
          next: truncated ? decodeXml(token!) : undefined,
        };
      },
    });
  },
  migrationRoot(config) { return `${String(config.bucket)}/${String(config.prefix ?? "")}`; },
  describe(config) {
    const region = regions.find(item => item[1] === config.region);
    return `${String(config.bucket)} · ${config.network === "custom" ? String(config.customDomain) : region?.[0] ?? String(config.region)}`;
  },
};

export default driver;
