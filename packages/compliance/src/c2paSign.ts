import { Builder, LocalSigner } from "@contentauth/c2pa-node";
import type { AigcIdentity, C2paSignCredentials } from "./types";

// ACT: C2PA 真签名（仅 server 端）。用 @contentauth/c2pa-node 的本地签名器把 AIGC manifest 以真实
// COSE 签名嵌入媒体文件（PNG/JPEG/MP4 等），替代原 buildC2PAManifest 的无签名 JSON 占位。
// 算法 es256（P-256）；私钥须 PKCS#8。Bun 下用同步 builder.sign（signAsync 有 neon downcast 兼容问题）。
// 签名凭据经凭据层注入，本函数不读取/生成证书，也不落任何明文日志。

const digitalSourceAi = "http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia";

export interface SignC2paInput {
  /** 输入媒体字节 */
  buffer: Uint8Array;
  /** 媒体 MIME，如 image/png、video/mp4 */
  mimeType: string;
  /** 签名后写出路径（含扩展名） */
  outputPath: string;
  /** AIGC 身份（写入自定义断言 com.toonflow.aigc） */
  identity: AigcIdentity;
  /** 签名凭据（叶证书链 + 叶私钥） */
  credentials: C2paSignCredentials;
}

export interface SignC2paResult {
  outputPath: string;
  /** manifest 已签名并嵌入媒体 */
  embedded: boolean;
}

export async function signC2PA(input: SignC2paInput): Promise<SignC2paResult> {
  const { buffer, mimeType, outputPath, identity, credentials } = input;

  const builder = await Builder.withJsonAsync({
    claim_generator_info: [{ name: "Toonflow", version: "10" }],
    title: identity.projectRef.sceneId ? `${identity.projectRef.name}-${identity.projectRef.sceneId}` : identity.projectRef.name,
    format: mimeType,
    // 自定义断言携带 AIGC 身份（模型 / 提示词 hash / 工具链 / 锚定资产）。
    // ACT: 经 definition.assertions 整体 JSON 注入，而非 builder.addAssertion——后者在 Bun 下有 neon downcast 兼容问题。
    assertions: [
      {
        label: "com.toonflow.aigc",
        kind: "Json",
        data: {
          platform: identity.platform,
          generatedAt: new Date(identity.generatedAt).toISOString(),
          modelIds: identity.modelIds,
          promptHash: identity.promptHash,
          nodeChain: identity.nodeChain,
          projectRef: identity.projectRef,
          anchorRefs: identity.anchorRefs,
        },
      },
    ],
  });
  // create + trainedAlgorithmicMedia：自动生成符合 C2PA 的 c2pa.actions（含 digitalSourceType），即 AIGC 标识
  builder.setIntent({ create: digitalSourceAi });

  const signer = LocalSigner.newSigner(Buffer.from(credentials.certChainPem), Buffer.from(credentials.privateKeyPem), "es256");
  builder.sign(signer, { buffer: Buffer.from(buffer), mimeType }, { path: outputPath });
  return { outputPath, embedded: true };
}
