import { getChannel, type MediaEstimateParams, type ModelPriceData } from "@toonflow/multi-tenant-scaffold/host/utils/channel";
import type { MediaModel } from "@toonflow/multi-tenant-scaffold/host/utils/media/provider";
import { imageRatioSchema } from "@toonflow/multi-tenant-scaffold/host/utils/media/schemas";

type Quote = ModelPriceData["billing"];

// 模型声明的是用户选择的规格，价目表有时只给像素尺寸或省略超分档。只为这些缺档询价。
function missingSpecs(model: MediaModel, quote: Quote) {
  const listed = new Set<string>();
  let checkInput = false;
  for (const plan of quote.rule?.plans ?? []) {
    for (const { field, op, value } of plan.conditions ?? []) {
      if (field.startsWith("billing_input_duration_by_resolution.") && op === "exists") checkInput = true;
      if ((field !== "resolution" && field !== "size") || (op !== "eq" && op !== "in")) continue;
      for (const part of [value].flat()) if (typeof part === "string") listed.add(part);
    }
  }
  const requests: MediaEstimateParams[] = [];
  if (!listed.size) return requests;
  if (model.type === "image") {
    const ratio = imageRatioSchema.safeParse(model.imageRatios?.[0]).data;
    for (const size of new Set(model.imageSizes)) {
      if (!listed.has(size)) requests.push({ type: "image", model: model.id, size, ratio });
    }
  }
  if (model.type === "video") {
    for (const row of model.durationResolutionMap ?? []) {
      const seconds = row.duration.filter(value => Number.isInteger(value) && value > 0 && value <= 3600);
      if (!seconds.length) continue;
      const ratio = imageRatioSchema.safeParse(row.ratio?.[0]).data;
      for (const resolution of new Set(row.resolution)) {
        // 有的价目表只给了含输入视频的条件，不能假定无参考素材时也会命中。
        if (!checkInput && listed.has(resolution)) continue;
        for (const duration of new Set([Math.min(...seconds), Math.max(...seconds)])) {
          requests.push({ type: "video", model: model.id, resolution, duration, ratio });
        }
      }
    }
  }
  return requests;
}

export async function supplementEstimates(models: MediaModel[], quotes: Map<string, Quote>, token: string, signal: AbortSignal) {
  const channel = getChannel();
  if (!channel.getMediaEstimate) return;
  // ACT: 每次同步最多补查 24 个规格样本，最多并行 3 次。超时或不完整时保留原报价，交给管理员定价。
  const jobs: { quote: Quote; request: MediaEstimateParams }[] = [];
  const expected = new Map<Quote, number>();
  for (const model of models) {
    const quote = quotes.get(model.type + ":" + model.id);
    if (quote?.type !== 4 || !quote.rule) continue;
    const requests = missingSpecs(model, quote);
    if (!requests.length || jobs.length + requests.length > 24) continue;
    expected.set(quote, requests.length);
    for (const request of requests) jobs.push({ quote, request });
  }
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(6000)]);
  async function worker() {
    while (jobs.length && !deadline.aborted) {
      const { quote, request } = jobs.shift()!;
      const spec = request.size ?? request.resolution;
      if (!spec) continue;
      try {
        const total = await channel.getMediaEstimate!(request, { token, signal: deadline });
        if (total !== undefined) (quote.specEstimates ??= []).push({ spec, ratio: request.ratio, duration: request.duration, total });
      } catch (cause) {
        const status = (cause as { status?: number }).status;
        if (status === 401 || status === 403 || status === 429) jobs.length = 0;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(jobs.length, 3) }, worker));
  for (const [quote, count] of expected) {
    if (quote.specEstimates?.length !== count) delete quote.specEstimates;
  }
}
