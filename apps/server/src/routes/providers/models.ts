import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";
import { providerHeadersSchema } from "@/utils/ai/provider";

const router = Router();

export default router.post("/", validateFields({
  apiUrl: z.url().refine(value => {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
  }, "请填写不含查询参数的 HTTP API 基础地址"),
  protocol: z.enum(["openai-completions", "openai-responses", "anthropic-messages"]),
  apiKey: z.string().max(8192),
  headers: providerHeadersSchema.optional(),
}), async (req, res) => {
  if (u.multiTenant.isEnabled()) u.multiTenant.requireAdmin(req);
  const { apiUrl, protocol, apiKey, headers } = req.body as { apiUrl: string; protocol: string; apiKey: string; headers?: Record<string, string> };
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once("close", abort);
  try {
    res.set("Cache-Control", "no-store").json(success(await u.ai.fetchProviderModels({ apiUrl, protocol, apiKey, headers, signal: controller.signal })));
  } finally { res.off("close", abort); }
});
