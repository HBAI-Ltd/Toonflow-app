// ACT: 此函数也会被序列化到原生壳的预检页面，必须保持自包含，不依赖模块变量。
export function getMissingBrowserFeatures(phase: "preflight" | "app" = "app"): string[] {
  const browser = globalThis as typeof globalThis & {
    ResizeObserver?: unknown;
    CSS?: { supports?: (property: string, value: string) => boolean };
  };
  const features: [string, unknown][] = [
    ["Intl.Segmenter", browser.Intl?.Segmenter],
    ["Array.toSorted", browser.Array.prototype.toSorted],
    ["String.toWellFormed", browser.String.prototype.toWellFormed],
    ["TextDecoderStream", browser.TextDecoderStream],
    ["ReadableStream", browser.ReadableStream],
    ["ResizeObserver", browser.ResizeObserver],
    ["AbortController", browser.AbortController],
    ["AbortSignal.throwIfAborted", browser.AbortSignal?.prototype.throwIfAborted],
    ["AbortSignal.timeout", browser.AbortSignal?.timeout],
    ["structuredClone", browser.structuredClone],
  ];
  // 独立预检页还没加载补丁，先检查补丁的前提。应用入口再验证实际使用的四个方法。
  if (phase === "app") {
    features.push(
      ["Map.groupBy", browser.Map?.groupBy],
      ["URL.canParse", browser.URL?.canParse],
      ["Promise.withResolvers", browser.Promise?.withResolvers],
      ["AbortSignal.any", browser.AbortSignal?.any],
    );
  } else if (typeof browser.AbortSignal?.any !== "function") {
    features.push(["WeakRef", browser.WeakRef], ["FinalizationRegistry", browser.FinalizationRegistry], ["Request", browser.Request]);
  }
  const missing = features.filter(([, method]) => typeof method !== "function").map(([name]) => name);
  if (!browser.CSS?.supports?.("color", "color-mix(in srgb, red, blue)")) missing.push("CSS color-mix");
  return missing;
}
