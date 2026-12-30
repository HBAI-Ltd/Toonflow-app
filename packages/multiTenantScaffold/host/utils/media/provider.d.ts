import type { ProviderModelFields } from "@toonflow/providers/model";
import type { z } from "zod";
import type { TextProvider } from "../ai/provider";
import type { ProviderSources } from "../channel/types";

type Rule = Record<string, z.core.util.JSONType>;
export type MediaModel = ProviderModelFields & Record<string, z.core.util.JSONType> & {
  rules?: Rule[]; imageSizes?: string[]; imageRatios?: string[];
  durationResolutionMap?: (Rule & { duration: number[]; resolution: string[]; ratio?: string[] })[];
  voices?: (Rule & { title: string; voice: string })[];
  tags?: { text: string; style: string }[]; index?: number; icon?: string;
};
type ProviderMetadata = {
  id: string; label: string; version?: string; icon?: string; readme?: string; modelsUrl?: string; rules: Rule[]; models: MediaModel[];
};
export const mediaModelsSchema: z.ZodType<MediaModel[]>;
export function parseAccountProviderSources(sources: ProviderSources): {
  language: TextProvider & { token?: string }; mediaSource: string; mediaModels: MediaModel[]; mediaToken?: string;
};
export function validateMediaProviderSource(source: string, saving?: boolean, pricing?: boolean): ProviderMetadata;
export function validateTextProviderSource(source: string): ProviderMetadata & { configuration: TextProvider };
export function replaceMediaProviderModels(source: string, models: MediaModel[]): string;
export function normalizeMediaApiKey(value: unknown): string;
export function fetchMediaProviderModels(provider: Pick<ProviderMetadata, "modelsUrl" | "models">, apiKey: string, signal?: AbortSignal): Promise<MediaModel[]>;
export function getMediaProvider(id: string): Promise<{ id: string; label: string; source: string }>;
export function listMediaProviders(): Promise<{ id: string; loadError?: string }[]>;
