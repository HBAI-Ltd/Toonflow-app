import { platformMeta, type PublishAdapter, type PublishInput, type PublishResult, type PlatformCode } from "./types";

// ACT: 海外平台适配器（stub）。不真实对接 DramaBox 等开放 API（需真实凭据），与现有 douyin/hongguo 一致。
// 重点实现"可降级"（spec 5.10.3）：平台不可用时返回 OVERSEAS_PLATFORM_DOWN + 降级策略（排队重试），而非硬失败。
// 通过 input.platformExtra.simulateDown 触发降级，便于验收降级链路；海外发布同样经 M4 三关卡合规门禁。

function makeOverseasAdapter(platform: PlatformCode): PublishAdapter {
  return {
    platform,
    label: platformMeta[platform].label,
    overseas: true,
    async publish(input: PublishInput): Promise<PublishResult> {
      const start = Date.now();
      const compliance = { aigcInjected: !!input.aigcLabel, c2paAttached: !!input.c2paManifestPath };

      // 平台不可用 → 降级：排队重试 + 可改选其他海外平台（不直接硬失败）
      if (input.platformExtra?.simulateDown) {
        return {
          input, status: "failed", elapsedMs: Date.now() - start, compliance,
          degraded: true,
          error: "OVERSEAS_PLATFORM_DOWN",
          rawResponse: { degraded: true, queued: true, strategy: "平台不可用，已降级：任务进入排队重试，可改选其他海外平台或稍后重试" },
        };
      }

      const platformPostId = `${platform}_${Date.now().toString(36)}`;
      return {
        input, platformPostId,
        publishUrl: `https://${platformMeta[platform].site}/video/${platformPostId}`,
        status: "simulated", elapsedMs: Date.now() - start, compliance,
        simulated: true,
        rawResponse: { stub: true, note: "real API call pending platform credentials" },
      };
    },
  };
}

export const dramaboxAdapter = makeOverseasAdapter("dramabox");
export const dramawaveAdapter = makeOverseasAdapter("dramawave");
export const netshortAdapter = makeOverseasAdapter("netshort");
export const reelshortAdapter = makeOverseasAdapter("reelshort");
