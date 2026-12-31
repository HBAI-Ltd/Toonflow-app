import { createHash, createHmac } from "node:crypto";
import { createObjectStore, decodeXml, objectStoreError, percentEncode, xmlElements, type ObjectRequest } from "./objectStore.ts";
import type { StorageBackend } from "./storage.ts";

export type S3StorageOptions = {
  /** 服务地址，只有协议和主机，不含桶名，例如 https://s3.us-east-1.amazonaws.com。 */
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  /** 桶里的一个前缀，全部对象放在它下面；不填则直接放在桶的根下。 */
  prefix?: string;
  /** 桶名放在域名里（虚拟主机风格），而不是放在路径里。 */
  virtualHostedStyle?: boolean;
};

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, text: string) => createHmac("sha256", key).update(text).digest();

/**
 * S3 协议的对象存储后端：请求头里带签名第 4 版（AWS4-HMAC-SHA256）。不用预签名链接（AWS 中国区没有 ICP 备案的账号不能用），
 * 也不读进程的 AWS_* 环境变量，地址、区域、密钥都只取传进来的。
 */
export function createS3Storage(options: S3StorageOptions): StorageBackend {
  const endpoint = new URL(options.endpoint);
  const host = options.virtualHostedStyle ? `${options.bucket}.${endpoint.host}` : endpoint.host;
  const label = "S3 ";
  function send({ method, key, query = {}, headers = {}, body, signal }: ObjectRequest) {
    const datetime = new Date().toISOString().replace(/[-:]|\.\d{3}/g, "");
    const date = datetime.slice(0, 8);
    const payloadHash = sha256(body ?? "");
    const signed: Record<string, string> = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value.trim()]));
    Object.assign(signed, { host, "x-amz-content-sha256": payloadHash, "x-amz-date": datetime });
    const names = Object.keys(signed).sort();
    // 路径里每段编码一次（S3 不做二次编码）；桶名不在域名里时放在路径最前面。
    const path = `/${options.virtualHostedStyle ? "" : `${options.bucket}/`}${percentEncode(key ?? "", true)}`;
    const queryString = Object.entries(query).map(([name, value]) => [percentEncode(name), percentEncode(value)] as const)
      .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0).map(([name, value]) => `${name}=${value}`).join("&");
    const canonicalRequest = [method, path, queryString, names.map(name => `${name}:${signed[name]}\n`).join(""), names.join(";"), payloadHash].join("\n");
    const scope = `${date}/${options.region}/s3/aws4_request`;
    const stringToSign = ["AWS4-HMAC-SHA256", datetime, scope, sha256(canonicalRequest)].join("\n");
    const signingKey = hmac(hmac(hmac(hmac(`AWS4${options.secretAccessKey}`, date), options.region), "s3"), "aws4_request");
    const authorization = `AWS4-HMAC-SHA256 Credential=${options.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${createHmac("sha256", signingKey).update(stringToSign).digest("hex")}`;
    const { host: _host, ...sent } = signed;
    return fetch(`${endpoint.protocol}//${host}${path}${queryString ? `?${queryString}` : ""}`, { method, headers: { ...sent, authorization }, body: body as unknown as RequestInit["body"], signal });
  }
  return createObjectStore({
    label, prefix: options.prefix, send,
    // 条件写入：对象已存在时返回 412 PreconditionFailed（同时写同一个对象时也可能是 409）。
    exclusiveHeaders: { "If-None-Match": "*" },
    // ListObjectsV2：截断时用 NextContinuationToken 接着列。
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
}
