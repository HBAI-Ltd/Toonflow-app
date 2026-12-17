import type { MessageDescriptor } from "@toonflow/i18n";
import type { z } from "zod";

export function translateMessage(message: string | MessageDescriptor, values?: Record<string, unknown>): string;
export function t(strings: TemplateStringsArray, ...values: unknown[]): string;
export function validationOptions(): { error: z.core.$ZodErrorMap };
