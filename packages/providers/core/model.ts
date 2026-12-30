/** 供应商明确公布的单价，货币用大写三字母代码，时间为毫秒时间戳。不可由一次请求的估价推算。 */
export type ProviderModelPrice = { currency: string; syncedAt: number } & (
  | { mode: "perRequest" | "perSecond"; amount: string }
  | { mode: "byResolution"; unit: "perRequest" | "perSecond"; rates: { resolution: string; amount: string }[] }
  | { mode: "bySize"; unit: "perRequest"; rates: { size: string; amount: string }[]; referenceImageCost?: string }
  | { mode: "perMillionTokens"; input: string; output: string; cacheRead?: string; cacheWrite?: string }
);

// 各端共享的最小模型描述。配置草稿、能力字段、校验规则由各自的调用场景补充。
export type ProviderModelFields = {
  id: string;
  label: string;
  type: "text" | "image" | "video" | "audio";
  upstreamPrice?: ProviderModelPrice;
};
