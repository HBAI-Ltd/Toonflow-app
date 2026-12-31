import { Router, type Request } from "express";
import { requireAdmin } from "@toonflow/multi-tenant-scaffold/host/control";
import { getCapability } from "@toonflow/multi-tenant-scaffold/host/registry";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

type AssistantCatalog = {
  getAvailableModels?(req: Request, purpose: "providerAssistant"): Promise<{
    providerId: string; modelId: string; providerLabel: string; label: string;
    icon?: string; contextWindow: number; reasoningLevels: string[];
  }[]>;
};

export default Router().get("/", async (req, res) => {
  requireAdmin(req);
  const catalog = getCapability<AssistantCatalog>("models.catalog");
  const models = await catalog?.getAvailableModels?.(req, "providerAssistant") ?? [];
  res.set("Cache-Control", "no-store").json(success(models.map(({ providerId, modelId, providerLabel, label, icon, contextWindow, reasoningLevels }) =>
    ({ providerId, modelId, providerLabel, label, icon, contextWindow, reasoningLevels }))));
});
