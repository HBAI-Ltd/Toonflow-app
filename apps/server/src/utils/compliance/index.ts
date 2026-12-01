import { dirname, resolve } from "node:path";
import { readFile, writeAtomic } from "@toonflow/file";
import { generateDevCa } from "@toonflow/compliance/devCert";
import type { C2paSignCredentials } from "@toonflow/compliance/types";
import conf from "@/utils/conf";

// ACT: C2PA 签名凭据统一入口。优先级：生产环境变量注入 > 数据目录已生成的本地开发 CA > 自动生成开发 CA。
// 私钥仅写入数据目录 complianceSigner.json（0600），不落日志、不进仓库；数据目录由 conf 初始化。

function signerPath(): string {
  return resolve(dirname(conf.path), "complianceSigner.json");
}

export async function getSigningCredentials(): Promise<C2paSignCredentials> {
  // 1) 生产凭据注入（techPlan 7.7：经凭据层注入）
  const envChain = process.env.TOONFLOW_C2PA_CERT_CHAIN;
  const envKey = process.env.TOONFLOW_C2PA_PRIVATE_KEY;
  if (envChain && envKey) return { certChainPem: envChain, privateKeyPem: envKey };

  // 2) 已生成的本地开发 CA
  try {
    const parsed = JSON.parse(await readFile(signerPath(), "utf8"));
    if (parsed?.certChainPem && parsed?.privateKeyPem) {
      return { certChainPem: parsed.certChainPem, privateKeyPem: parsed.privateKeyPem };
    }
  } catch { /* 文件不存在或损坏则重新生成 */ }

  // 3) 自动生成本地开发 CA 并原子持久化（仅开发/验收）
  const material = await generateDevCa();
  const credentials = { certChainPem: material.certChainPem, privateKeyPem: material.privateKeyPem, dev: true };
  await writeAtomic(signerPath(), JSON.stringify(credentials, null, 2), { mode: 0o600 });
  return { certChainPem: credentials.certChainPem, privateKeyPem: credentials.privateKeyPem };
}
