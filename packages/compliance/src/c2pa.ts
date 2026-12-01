import type { AigcIdentity, C2PAAssertion, C2PAManifest } from "./types";

// ACT: C2PA Content Credentials manifest 生成器。
// 规范：https://c2pa.org/specifications/specifications/
// 当前版本输出符合规范 JSON 结构的 manifest（无签名），
// 落盘为 .c2pa.json 伴生文件。后续接 c2pa-rs SDK 做真正的 COSE 签名和 embed 到 MP4/PNG。

const MANIFEST_VERSION = "2.0";
const GENERATOR = "Toonflow v10";

/**
 * 从 AIGC 身份生成 C2PA assertions 列表。
 * 覆盖：c2pa.ingredient（输入）、c2pa.generated（生成元数据）、c2pa.aiGenerated（AI 声明）。
 */
function buildAssertions(identity: AigcIdentity): C2PAAssertion[] {
  const assertions: C2PAAssertion[] = [];

  // 1) c2pa.aiGenerated —— 核心 AI 生成声明
  assertions.push({
    claimType: "c2pa.aiGenerated",
    label: "AI Generated",
    data: {
      aiModel: identity.modelIds,
      platform: identity.platform,
      toolChain: identity.nodeChain,
      generatedAt: new Date(identity.generatedAt).toISOString(),
    },
  });

  // 2) c2pa.generated —— 生产元数据
  assertions.push({
    claimType: "c2pa.generated",
    data: {
      project: identity.projectRef.name,
      sceneId: identity.projectRef.sceneId,
      episode: identity.projectRef.episode,
      promptHash: identity.promptHash,
    },
  });

  // 3) c2pa.ingredient —— 输入素材（锚定资产）
  if (identity.anchorRefs && identity.anchorRefs.length > 0) {
    assertions.push({
      claimType: "c2pa.ingredient",
      label: "Input Anchors",
      data: {
        anchors: identity.anchorRefs.map(a => ({
          characterId: a.characterId,
          assetType: a.assetType,
          assetHash: a.assetHash,
        })),
      },
    });
  }

  return assertions;
}

/**
 * 生成完整 C2PA manifest JSON 对象。
 * 当前版本不签名 —— signature 字段为空。
 * 上线时接 c2pa-rs：先 build manifest → 用密钥对 COSE 签名 → embed 到媒体文件。
 */
export function buildC2PAManifest(identity: AigcIdentity): C2PAManifest {
  return {
    version: MANIFEST_VERSION,
    generator: GENERATOR,
    assertions: buildAssertions(identity),
    // ACT: 签名占位，后续接 c2pa-rs 填充
    aigcIdentity: identity,
  };
}

/**
 * 给文件路径加 .c2pa.json 伴生后缀。
 * 例："/output/ep1-scene3.mp4" → "/output/ep1-scene3.c2pa.json"
 */
export function companionManifestPath(outputFile: string): string {
  const dot = outputFile.lastIndexOf(".");
  if (dot === -1) return `${outputFile}.c2pa.json`;
  return `${outputFile.slice(0, dot)}.c2pa.json`;
}

// ========== Server 端集成占位 ==========
// 后续 server routes/compliance/ 下实现：
// POST /api/compliance/generate → 接收 AigcIdentity → buildC2PAManifest → 签名 → 保存
// POST /api/compliance/embed    → 接收媒体文件路径 + manifest → c2pa-rs embed → 输出带签名的文件
// GET  /api/compliance/verify   → 验证文件的 C2PA manifest 是否有效（客户端扫码调用）
