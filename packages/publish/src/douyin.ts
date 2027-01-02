import { platformMeta, type PublishAdapter, type PublishInput, type PublishResult } from "./types";

// ACT: 抖音适配器 —— 阶段一最小子集。
// 真实 API: https://developer.open-douyin.com/docs/resource/zh-CN/mini-app/develop/server/video/publish-video
// 当前版本是 stub（不调真实 API，只产出合规的 PublishResult 结构），等接真实凭证后替换。

export const douyinAdapter: PublishAdapter = {
  platform: "douyin",
  label: platformMeta.douyin.label,

  async publish(input: PublishInput): Promise<PublishResult> {
    const start = Date.now();

    // 输入已在 registry 层经过 publishSchema.safeParse 归一化
    // 这里做 stub 执行，真实实现替换下面的 try 块即可

    const platformPostId = `dy_${Date.now().toString(36)}`;

    return {
      input,
      platformPostId,
      publishUrl: `https://www.douyin.com/video/${platformPostId}`,
      status: "simulated",
      simulated: true,
      elapsedMs: Date.now() - start,
      compliance: {
        aigcInjected: !!input.aigcLabel,
        c2paAttached: !!input.c2paManifestPath,
      },
      // ACT: 真实 API 替换点 —— 打开这段注释调用
      // rawResponse: await fetch(`${platformMeta.douyin.baseApi}/video/publish`, { ... }),
      rawResponse: { stub: true, note: "real API call pending platform credentials" },
    };
  },
};
