import type { AntiCollisionReport, CollisionHit, CollisionSeverity } from "./types";

// ACT: 防撞筛查骨架。当前版本只做：
// 1) 提示词规则扫描（敏感词/侵权特征）
// 2) 生成输入的本地 hash 指纹化（占位，后续接外部版权库）
// 3) 参考图 hash 比对（占位）
// 外部版权库（如 LAION 去重、商业图片库黑名单）后续接 API。

export interface ScanInput {
  /** 提示词文本 */
  prompt?: string;
  /** 参考图 hash 列表（sha256 前 16 位） */
  referenceHashes?: string[];
  /** 角色名 */
  characterNames?: string[];
  /** 风格关键词 */
  styleKeywords?: string[];
}

// 本地规则：撞即 warn（不是 block）。真正的 block 需要外部库比对。
// ACT: 规则列表后续可扩展；当前只放几个典型敏感特征占位。
const blockPatterns: { regex: RegExp; reason: string }[] = [
  // 明确要求复刻特定有版权的 IP
  { regex: /复刻|临摹|仿造.*?(米老鼠|唐老鸭|白雪公主|哈利波特|蜘蛛侠|蝙蝠侠|龙珠|海贼王|火影|死神)/i, reason: "提示词包含明确复刻知名有版权 IP 的描述" },
  // 要求使用知名画师风格
  { regex: /(模仿|仿照|风格像).*(梵高|毕加索|达芬奇|宫崎骏|新海诚|今敏|细田守|金敏|大友克洋)/i, reason: "提示词要求模仿在世或逝未满 70 年的知名艺术家" },
];

// 本地 hash 撞库（占位）：后续接入外部版权比对服务
// ACT: 上线时替换为外部 API；当前版本始终返回空数组，不 block。
async function scanReferenceHashes(hashes: string[]): Promise<CollisionHit[]> {
  const hits: CollisionHit[] = [];
  // TODO: 接入外部版权比对 API（如 Google Image Match / 商业图片库黑名单）
  return hits;
}

export async function antiCollisionScan(input: ScanInput): Promise<AntiCollisionReport> {
  const start = performance.now();
  const hits: CollisionHit[] = [];

  // 1) 提示词规则扫描
  if (input.prompt) {
    for (const { regex, reason } of blockPatterns) {
      const m = input.prompt.match(regex);
      if (m) {
        hits.push({
          target: "prompt",
          fingerprint: input.prompt.slice(0, 80),
          score: 85,
          source: "local-rules",
          severity: "warn", // ACT: 规则命中只 warn，不 block；block 需外部库确认
          reason,
        });
      }
    }
  }

  // 2) 参考图 hash 扫描（当前占位，始终返回空）
  if (input.referenceHashes?.length) {
    const refHits = await scanReferenceHashes(input.referenceHashes);
    hits.push(...refHits);
  }

  // 3) 角色名扫描（简单占位：空实现）
  // TODO: 接入角色名撞库（如漫威/DC/日漫 IP 黑名单）

  const durationMs = Math.round(performance.now() - start);
  const pass = !hits.some(h => h.severity === "block");

  return { pass, hits, scanned: blockPatterns.length + (input.referenceHashes?.length ?? 0), durationMs };
}

/** 辅助：根据报告决定是否阻断生成 */
export function shouldBlock(report: AntiCollisionReport): boolean {
  return !report.pass;
}

/** 轻量 hash：只取前 16 位摘要，不做加密。供 pipeline 和外部消费 */
export function quickHash(input: string): string {
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (h << 5) - h + input.charCodeAt(i);
    h |= 0;
  }
  return Math.abs(h).toString(16).padStart(16, "0");
}
