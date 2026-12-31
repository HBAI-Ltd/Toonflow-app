import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";
import { fetchMediaProviderModels, mediaModelsSchema, normalizeMediaApiKey } from "@toonflow/multi-tenant-scaffold/host/utils/media/provider";
import { modelRoutingRevisionSchema, providerIdentitySchema } from "../../../config";
import { getModelProviders, inspectModelProvider } from "../../index";

const inputSchema = z.strictObject({ id: providerIdentitySchema.shape.id, expectedRevision: modelRoutingRevisionSchema });

export default Router().post("/", validateFields(inputSchema.shape), async (req, res) => {
  const { id, expectedRevision } = inputSchema.parse(req.body);
  // 仅从当前站点已保存的配置取得地址和密钥，列表中的单机兼容数据必须先显式保存。
  const snapshot = await getModelProviders(req, true);
  if (snapshot.revision !== expectedRevision) throw Object.assign(new Error("供应商配置已变更，请刷新后再获取模型"), { status: 409 });
  if (id.toLowerCase() === "toonflow") throw Object.assign(new Error("请通过 Toonflow 官方供应商同步模型"), { status: 400 });
  const provider = snapshot.providers.find(item => item.kind === "media" && item.id === id);
  if (!provider?.source) throw Object.assign(new Error("未找到已保存的媒体供应商，请先保存供应商配置"), { status: 404 });
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once("close", abort);
  try {
    const models = await fetchMediaProviderModels({
      modelsUrl: provider.modelsUrl, models: mediaModelsSchema.parse(provider.models),
    }, normalizeMediaApiKey(provider.config.apiKey), controller.signal);
    controller.signal.throwIfAborted();
    const result = await inspectModelProvider(req, "media", provider.source, provider.config, models);
    res.set("Cache-Control", "no-store").json(success(result));
  } finally { res.off("close", abort); }
});
