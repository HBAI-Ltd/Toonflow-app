import type { z } from "zod";
import type { VendorKind } from "../channel/types";

type Kind = z.ZodType<VendorKind>;
export const listSchema: z.ZodObject<{ kind: Kind }>;
export const sourceSchema: z.ZodObject<{ kind: Kind; id: z.ZodString }>;
export function downloadSource(url: string, signal?: AbortSignal): Promise<string>;
export function getSource(id: string, kind: VendorKind, signal?: AbortSignal): Promise<{ source: string; provider: { id: string; label: string } }>;
