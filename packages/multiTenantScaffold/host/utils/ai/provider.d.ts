import type { z } from "zod";
import type { ProviderModelPrice } from "@toonflow/providers/model";

type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
type Protocol = "openai-completions" | "openai-responses" | "anthropic-messages";
type TextModel = {
  id: string; label: string; contextWindow?: number; maxOutputTokens?: number;
  reasoningEfforts?: false | Partial<Record<ThinkingLevel, string | null>>;
  upstreamPrice?: ProviderModelPrice;
  tags?: { text: string; style: string }[]; index?: number; icon?: string;
};
export const providerSchema: z.ZodObject<{
  apiUrl: z.ZodURL;
  apiKey: z.ZodString;
  headers: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
  protocol: z.ZodType<Protocol, Protocol>;
  maxRequestImageBytes: z.ZodOptional<z.ZodNumber>;
  maxRequestBytes: z.ZodOptional<z.ZodNumber>;
  models: z.ZodArray<z.ZodType<TextModel, TextModel>>;
}>;
export type TextProvider = z.infer<typeof providerSchema>;
export function getDeclaredModelLimits(model: TextModel): { contextWindow: number; maxTokens: number } | undefined;
export function getModelLimits(providerId: string, model: TextModel): { contextWindow: number; maxTokens: number };
export function getModelReasoning(providerId: string, model: TextModel, provider: Pick<TextProvider, "protocol">): { reasoningLevels: ThinkingLevel[] };
export function getConfiguredProviders(): { id?: unknown; label?: unknown }[];
