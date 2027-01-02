import type { ComplianceReport, AigcIdentity, WatermarkOptions } from "./types";
import { antiCollisionScan, type ScanInput } from "./antiCollision";
import { buildC2PAManifest, companionManifestPath } from "./c2pa";
import { buildDrawtextFilter } from "./watermark";

// ACT: 合规管道总入口 —— 串起 防撞筛查 → 显式水印参数生成 → C2PA manifest。
// 调用方是 Harness executor 的 complianceScan category。
// 当前版本管道是"声明式 + 参数生成"：
//   - 防撞: antiCollisionScan 直接返回 pass/fail
//   - 水印: buildDrawtextFilter 生成 FFmpeg 参数（调用方拼入命令链）
//   - C2PA: buildC2PAManifest 生成 JSON 对象（调用方落盘为 .c2pa.json）
// 不直接操作文件系统或 FFmpeg —— 保持解耦。

export interface CompliancePipeInput {
  /** 生成场景标识 */
  sceneId: string;
  episode?: number;
  /** 防撞筛查输入 */
  scanInput: ScanInput;
  /** AIGC 身份（用于 C2PA manifest） */
  identity: AigcIdentity;
  /** 输出文件路径（用于生成 C2PA 伴生文件路径） */
  outputFile?: string;
  /** 水印选项（不传用 defaultWatermark） */
  watermark?: Partial<WatermarkOptions>;
}

export interface CompliancePipeResult {
  /** 最终是否放行 —— 防撞 pass 就放行 */
  pass: boolean;
  /** 完整报告 */
  report: ComplianceReport;
  /** 显式水印 FFmpeg 滤镜参数 —— 调用方拼入 -vf */
  drawtextFilter: ReturnType<typeof buildDrawtextFilter>;
  /** C2PA manifest 对象 —— 调用方落盘为 companionManifestPath */
  manifest: ReturnType<typeof buildC2PAManifest>;
  /** 伴生文件路径（由调用方决定是否落盘） */
  companionPath?: string;
}

export async function runCompliancePipe(input: CompliancePipeInput): Promise<CompliancePipeResult> {
  const start = performance.now();
  const warnings: string[] = [];

  // 1) 防撞筛查
  const collision = await antiCollisionScan(input.scanInput);
  if (collision.hits.length > 0) {
    for (const h of collision.hits) {
      warnings.push(`[${h.severity.toUpperCase()}] ${h.reason}（score=${h.score}）`);
    }
  }

  // 2) 显式水印参数生成
  const drawtextFilter = buildDrawtextFilter(input.watermark);

  // 3) C2PA manifest
  const manifest = buildC2PAManifest(input.identity);
  const companionPath = input.outputFile ? companionManifestPath(input.outputFile) : undefined;

  const durationMs = Math.round(performance.now() - start);
  const report: ComplianceReport = {
    pass: collision.pass,
    collision,
    identityInjected: true, // manifest 已生成，注入由调用方执行
    manifestPath: companionPath,
    watermarked: true, // drawtext 参数已生成，注入由 FFmpeg 执行
    durationMs,
    warnings,
  };

  return {
    pass: report.pass,
    report,
    drawtextFilter,
    manifest,
    companionPath,
  };
}
