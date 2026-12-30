import { createPrivateKey, createPublicKey } from "node:crypto";

// 密码输入框粘贴 PEM 时会丢换行。先还原 DER，再按支付接口使用的密钥格式解析。
function keyBytes(value: unknown, label: string, header: RegExp) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`请填写${label}`);
  const input = value.trim().replace(/\\n/g, "");
  const base64 = (input.match(header)?.[2] ?? input).replace(/\s/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new Error(`${label}格式有误，请粘贴完整密钥`);
  return Buffer.from(base64, "base64");
}

export function normalizePrivateKey(value: unknown, label: string): string {
  const key = keyBytes(value, label, /^-----BEGIN ((?:RSA )?PRIVATE KEY)-----([\s\S]+)-----END \1-----$/);
  for (const type of ["pkcs8", "pkcs1"] as const) {
    try {
      const parsed = createPrivateKey({ key, type, format: "der" });
      if (parsed.asymmetricKeyType === "rsa" && parsed.asymmetricKeyDetails?.modulusLength === 2048) {
        return parsed.export({ type: "pkcs8", format: "pem" }).toString();
      }
    } catch { /* 兼容无 PEM 标记的两种私钥，不向调用方暴露底层解析信息。 */ }
  }
  throw new Error(`${label}无效，请填写 2048 位 RSA 私钥`);
}

export function normalizePublicKey(value: unknown, label: string): string {
  const key = keyBytes(value, label, /^-----BEGIN (PUBLIC KEY)-----([\s\S]+)-----END \1-----$/);
  try {
    const parsed = createPublicKey({ key, type: "spki", format: "der" });
    if (parsed.asymmetricKeyType === "rsa" && parsed.asymmetricKeyDetails?.modulusLength === 2048) {
      return parsed.export({ type: "spki", format: "pem" }).toString();
    }
  } catch { /* 统一返回字段说明。 */ }
  throw new Error(`${label}无效，请填写 2048 位 RSA 公钥`);
}
