import { createHash, createHmac } from "node:crypto";
import { z } from "zod";
import type { StorageDriver } from "@toonflow/file";
import { createObjectStore, decodeXml, objectStoreError, percentEncode, xmlElements, type ObjectRequest } from "@toonflow/file/objectStore";

// 地域照 https://cloud.tencent.com/document/product/436/6224（2026-10-13 版）逐条录入：名称、地域简称。
// 各地域的默认域名都是 <存储桶名称-APPID>.cos.<地域简称>.myqcloud.com；同地域的腾讯云服务器用同一个域名自动走内网。
const regions = [
  ["北京一区（已售罄）", "ap-beijing-1"], ["北京", "ap-beijing"], ["南京", "ap-nanjing"], ["上海", "ap-shanghai"], ["广州", "ap-guangzhou"],
  ["成都", "ap-chengdu"], ["重庆", "ap-chongqing"], ["深圳金融", "ap-shenzhen-fsi"], ["上海金融", "ap-shanghai-fsi"], ["北京金融", "ap-beijing-fsi"],
  ["中国香港", "ap-hongkong"], ["新加坡", "ap-singapore"], ["雅加达", "ap-jakarta"], ["首尔", "ap-seoul"], ["曼谷", "ap-bangkok"],
  ["东京", "ap-tokyo"], ["大阪", "ap-osaka"], ["利雅得", "me-saudi-arabia"], ["硅谷（美西）", "na-siliconvalley"], ["弗吉尼亚（美东）", "na-ashburn"],
  ["圣保罗", "sa-saopaulo"], ["法兰克福", "eu-frankfurt"],
] as const;
// 同一页的“全球加速域名”：外网是 <桶>.cos.accelerate.myqcloud.com，内网全球加速是 <桶>.cos-internal.accelerate.tencentcos.cn。
const networks = [
  ["default", "默认域名"], ["accelerate", "全球加速域名（要先在存储桶上开启全球加速）"], ["internalAccelerate", "内网全球加速域名（跨地域的腾讯云服务器）"],
] as const;
const regionIds = regions.map(row => row[1]) as [string, ...string[]];
const networkIds = networks.map(row => row[0]) as [string, ...string[]];

const required = (message: string) => [{ required: true, message, trigger: "blur" }];
const filled = (message: string, max: number) => z.string({ error: message }).trim().min(1, message).max(max);
const configSchema = z.strictObject({
  region: z.enum(regionIds, { error: "请选择地域" }),
  network: z.enum(networkIds, { error: "请选择访问域名" }),
  bucket: filled("请填写存储桶名称", 63).refine(value => /^[a-z0-9][a-z0-9-]*-\d+$/.test(value), "存储桶名称要带上 APPID，例如 examplebucket-1250000000"),
  secretId: filled("请填写 SecretId", 512),
  secretKey: z.string({ error: "请填写 SecretKey" }).min(1, "请填写 SecretKey").max(512),
  prefix: z.string().trim().max(512).optional(),
});

const sha1 = (text: string) => createHash("sha1").update(text).digest("hex");
const hmacSha1 = (key: string, text: string) => createHmac("sha1", key).update(text).digest("hex");
// 签名里的键值对：键编码后转小写，值编码，按键排序（https://cloud.tencent.com/document/product/436/7778 步骤三、四）。
const encodedPairs = (record: Record<string, string>) => Object.entries(record).map(([name, value]) => [percentEncode(name).toLowerCase(), percentEncode(value)] as const)
  .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);

// 内置驱动：腾讯云对象存储 COS，用 COS 自己的 XML 接口与请求签名（q-sign-algorithm=sha1）。
// 只允许新建用 PUT Object 的 x-cos-forbid-overwrite（已存在时 409 FileAlreadyExists；桶开了版本控制时不生效，所以写之前还先查一次）。
const driver: StorageDriver = {
  name: "tencentCos",
  displayName: "腾讯云 COS",
  version: "2.0.0",
  description: "腾讯云对象存储 COS。选择存储桶所在的地域，填写带 APPID 的存储桶名称和有它读写权限的 API 密钥。",
  configRules: [
    {
      type: "select", field: "region", title: "地域", value: "", options: regions.map(([label, value]) => ({ label: `${label} · ${value}`, value })),
      props: { filterable: true, placeholder: "存储桶所在的地域" }, validate: required("请选择地域"),
    },
    { type: "select", field: "network", title: "访问域名", value: "default", options: networks.map(([value, label]) => ({ label, value })) },
    { type: "input", field: "bucket", title: "存储桶名称", value: "", props: { placeholder: "带 APPID 的完整名称，例如 examplebucket-1250000000", maxlength: 63 }, validate: required("请填写存储桶名称") },
    { type: "input", field: "secretId", title: "SecretId", value: "", props: { maxlength: 512 }, validate: required("请填写 SecretId") },
    { type: "input", field: "secretKey", title: "SecretKey", value: "", props: { type: "password", showPassword: true, maxlength: 512, autocomplete: "new-password" }, validate: required("请填写 SecretKey") },
    { type: "input", field: "prefix", title: "目录前缀（可选）", value: "", props: { placeholder: "存储桶里的一个目录，留空则放在根下", maxlength: 512 } },
  ],
  validateConfig(config) {
    const checked = configSchema.safeParse(config);
    if (!checked.success) throw new Error(checked.error.issues[0]?.message ?? "文件存储配置无效");
    // 留空的可选项不保存。
    const { prefix, ...rest } = checked.data;
    return { ...rest, ...(prefix ? { prefix } : {}) };
  },
  createStorage(input) {
    const config = configSchema.parse(input);
    const host = { default: `${config.bucket}.cos.${config.region}.myqcloud.com`, accelerate: `${config.bucket}.cos.accelerate.myqcloud.com`,
      internalAccelerate: `${config.bucket}.cos-internal.accelerate.tencentcos.cn` }[config.network as "default"];
    const label = "腾讯云 COS ";
    // 发一个带签名的请求：Host 与这次带上的请求头、请求参数都参与签名；签名里的路径是未编码的“/对象键”。
    // 签名有效期从一分钟前开始，避开本机与服务端的时钟误差。
    function send({ method, key, query = {}, headers = {}, body, signal }: ObjectRequest) {
      const now = Math.floor(Date.now() / 1000);
      const keyTime = `${now - 60};${now + 900}`;
      const params = encodedPairs(query);
      const signedHeaders = encodedPairs({ ...headers, host });
      const httpString = [method.toLowerCase(), `/${key ?? ""}`, params.map(([name, value]) => `${name}=${value}`).join("&"), signedHeaders.map(([name, value]) => `${name}=${value}`).join("&"), ""].join("\n");
      const stringToSign = ["sha1", keyTime, sha1(httpString), ""].join("\n");
      const authorization = [
        "q-sign-algorithm=sha1", `q-ak=${config.secretId}`, `q-sign-time=${keyTime}`, `q-key-time=${keyTime}`,
        `q-header-list=${signedHeaders.map(([name]) => name).join(";")}`, `q-url-param-list=${params.map(([name]) => name).join(";")}`,
        `q-signature=${hmacSha1(hmacSha1(config.secretKey, keyTime), stringToSign)}`,
      ].join("&");
      const queryString = params.map(([name, value]) => `${name}=${value}`).join("&");
      return fetch(`https://${host}/${percentEncode(key ?? "", true)}${queryString ? `?${queryString}` : ""}`, { method, headers: { ...headers, authorization }, body: body as unknown as RequestInit["body"], signal });
    }
    return createObjectStore({
      label, prefix: config.prefix, send, exclusiveHeaders: { "x-cos-forbid-overwrite": "true" },
      // GET Bucket（List Objects）：每页最多 1000 个（对象和目录合计），截断时返回 NextMarker 作为下一页的 marker（https://cloud.tencent.com/document/product/436/7734）。
      async listPage(prefix, delimited, maxKeys, next) {
        const response = await send({ method: "GET", query: { "max-keys": String(maxKeys), ...(prefix ? { prefix } : {}), ...(delimited ? { delimiter: "/" } : {}), ...(next ? { marker: next } : {}) } });
        if (!response.ok) return objectStoreError(label, response);
        const xml = await response.text();
        const truncated = xmlElements(xml, "IsTruncated")[0]?.trim() === "true";
        const marker = xmlElements(xml, "NextMarker")[0];
        if (truncated && !marker) throw new Error(`${label}没有返回下一页的位置，列出的文件不完整`);
        return {
          objects: xmlElements(xml, "Contents").map(block => ({
            key: decodeXml(xmlElements(block, "Key")[0] ?? ""), size: Number(xmlElements(block, "Size")[0] ?? 0), modifiedAt: Date.parse(xmlElements(block, "LastModified")[0] ?? "") || 0,
          })),
          prefixes: xmlElements(xml, "CommonPrefixes").map(block => decodeXml(xmlElements(block, "Prefix")[0] ?? "")),
          next: truncated ? decodeXml(marker!) : undefined,
        };
      },
    });
  },
  migrationRoot(config) { return `${String(config.bucket)}/${String(config.prefix ?? "")}`; },
  describe(config) {
    const region = regions.find(item => item[1] === config.region);
    return `${String(config.bucket)} · ${region?.[0] ?? String(config.region)}`;
  },
};

export default driver;
