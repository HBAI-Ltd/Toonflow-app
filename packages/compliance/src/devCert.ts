import "reflect-metadata";
import {
  X509CertificateGenerator,
  BasicConstraintsExtension,
  KeyUsagesExtension,
  KeyUsageFlags,
  ExtendedKeyUsageExtension,
  SubjectKeyIdentifierExtension,
  AuthorityKeyIdentifierExtension,
} from "@peculiar/x509";
import type { C2paSignCredentials } from "./types";

// ACT: 开发/验收用本地 CA 自动生成。纯 JS（WebCrypto + @peculiar/x509），不依赖 openssl。
// c2pa-rs 拒绝自签叶证书，故生成"自签根 CA + 根 CA 签发的叶证书（非自签）"两层结构。
// 扩展必须对齐 c2pa 校验：critical BasicConstraints / KeyUsage / EKU(emailProtection) + SKI + AKI。
// 生产环境不使用本函数，改用凭据注入的真实 CA 证书。

export interface DevCaMaterial extends C2paSignCredentials {
  rootCertPem: string;
  leafCertPem: string;
}

function toPem(der: ArrayBuffer, label: string): string {
  const b64 = Buffer.from(der).toString("base64").match(/.{1,64}/g)!.join("\n");
  return `-----BEGIN ${label}-----\n${b64}\n-----END ${label}-----\n`;
}

/** 生成开发用本地 CA 与叶证书，返回可直接用于 signC2PA 的签名凭据。 */
export async function generateDevCa(commonName = "Toonflow Dev"): Promise<DevCaMaterial> {
  const keyAlg = { name: "ECDSA", namedCurve: "P-256" };
  const signAlg = { name: "ECDSA", hash: "SHA-256" };
  const now = Date.now();

  // 根 CA（自签，CA:TRUE）
  const rootKeys = await crypto.subtle.generateKey(keyAlg, true, ["sign", "verify"]);
  const rootCert = await X509CertificateGenerator.createSelfSigned({
    serialNumber: "01",
    name: `CN=${commonName} Root CA`,
    notBefore: new Date(),
    notAfter: new Date(now + 3650 * 864e5),
    keys: rootKeys,
    signingAlgorithm: signAlg,
    extensions: [
      new BasicConstraintsExtension(true, undefined, true),
      new KeyUsagesExtension(KeyUsageFlags.keyCertSign | KeyUsageFlags.cRLSign, true),
      await SubjectKeyIdentifierExtension.create(rootKeys.publicKey),
    ],
  });

  // 叶证书（根 CA 签发，CA:FALSE，非自签）
  const leafKeys = await crypto.subtle.generateKey(keyAlg, true, ["sign", "verify"]);
  const leafCert = await X509CertificateGenerator.create({
    serialNumber: "02",
    subject: `CN=${commonName} Signer`,
    issuer: rootCert.subject,
    notBefore: new Date(),
    notAfter: new Date(now + 365 * 864e5),
    publicKey: leafKeys.publicKey,
    signingKey: rootKeys.privateKey,
    signingAlgorithm: signAlg,
    extensions: [
      new BasicConstraintsExtension(false, undefined, true),
      new KeyUsagesExtension(KeyUsageFlags.digitalSignature | KeyUsageFlags.nonRepudiation, true),
      new ExtendedKeyUsageExtension(["1.3.6.1.5.5.7.3.4"], true),
      await SubjectKeyIdentifierExtension.create(leafKeys.publicKey),
      await AuthorityKeyIdentifierExtension.create(rootCert),
    ],
  });

  const rootCertPem = rootCert.toString("pem");
  const leafCertPem = leafCert.toString("pem");
  const privateKeyPem = toPem(await crypto.subtle.exportKey("pkcs8", leafKeys.privateKey), "PRIVATE KEY");
  return { rootCertPem, leafCertPem, certChainPem: `${leafCertPem}\n${rootCertPem}`, privateKeyPem };
}
