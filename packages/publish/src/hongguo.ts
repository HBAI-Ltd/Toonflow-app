import { platformMeta, type PublishAdapter, type PublishInput, type PublishResult } from "./types";

// ACT: 红果短剧适配器 —— 阶段一最小子集。
// 真实 API 待确认（百度红果 open platform）。
// 当前版本是 stub，等接真实凭证后替换。

export const hongguoAdapter: PublishAdapter = {
  platform: "hongguo",
  label: platformMeta.hongguo.label,

  async publish(input: PublishInput): Promise<PublishResult> {
    const start = Date.now();
    const platformPostId = `hg_${Date.now().toString(36)}`;

    return {
      input,
      platformPostId,
      publishUrl: `https://hongguo.baidu.com/p/${platformPostId}`,
      status: "simulated",
      simulated: true,
      elapsedMs: Date.now() - start,
      compliance: {
        aigcInjected: !!input.aigcLabel,
        c2paAttached: !!input.c2paManifestPath,
      },
      rawResponse: { stub: true, note: "real API call pending platform credentials" },
    };
  },
};
