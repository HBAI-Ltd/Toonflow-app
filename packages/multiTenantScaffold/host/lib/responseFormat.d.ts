import type { MessageDescriptor } from "@toonflow/i18n";

export function success<T = unknown>(data?: T | null, message?: string | MessageDescriptor): { code: number; data: T | null; message: string };
