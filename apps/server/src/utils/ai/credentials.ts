const maxProviderKeyLength = 8192;
const sensitiveHeaderName = /^(authorization|proxy-authorization|x-api-key|api-key|cookie|set-cookie)$/i;

export type ProviderKeySource = "env" | "settings" | "none";

type ProviderRecord = Record<string, unknown> & { id?: unknown; apiKey?: unknown };

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function providerId(provider: unknown) {
  return isRecord(provider) && typeof provider.id === "string" ? provider.id.trim().toLowerCase() : "";
}

export function normalizeProviderKey(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

// 仅对显式标识为 agnesAi 的供应商读取环境变量，其他供应商保持原密钥来源。
export function isAgnesProvider(id: unknown) {
  return typeof id === "string" && id.trim().toLowerCase() === "agnesai";
}

function agnesEnvKey() {
  const value = process.env.TOONFLOW_AGNES_API_KEY;
  return typeof value === "string" ? value.trim() : "";
}

export function resolveProviderKey(provider: unknown) {
  if (isAgnesProvider(isRecord(provider) ? provider.id : undefined)) {
    const env = agnesEnvKey();
    if (env) return env;
  }
  return normalizeProviderKey(isRecord(provider) ? provider.apiKey : undefined);
}

type MaskedProvider<T extends Record<string, unknown>> = T & {
  apiKey: string;
  apiKeyConfigured: boolean;
  apiKeySource: ProviderKeySource;
};

export function maskProvider<T extends Record<string, unknown>>(provider: T): MaskedProvider<T> {
  const env = isAgnesProvider(provider.id) ? agnesEnvKey() : "";
  const stored = normalizeProviderKey(provider.apiKey);
  const apiKeySource: ProviderKeySource = env ? "env" : stored ? "settings" : "none";
  return { ...provider, apiKey: "", apiKeyConfigured: apiKeySource !== "none", apiKeySource };
}

export function maskSettingsProviders<T extends Record<string, unknown>>(settings: T) {
  const masked: Record<string, unknown> = { ...settings };
  if (Array.isArray(masked.customProviders)) {
    masked.customProviders = masked.customProviders.map(item => isRecord(item) ? maskProvider(item) : item);
  }
  if (isRecord(masked.toonflowProvider)) masked.toonflowProvider = maskProvider(masked.toonflowProvider);
  return masked;
}

// ACT: 合并只发生在服务端唯一写盘点，缺省保留旧密钥，显式清除才置空；超长密钥在此直接拒绝。
export function mergeProviderSecrets(next: unknown, previous: unknown) {
  if (!Array.isArray(next)) return previous ?? next;
  const previousList = Array.isArray(previous) ? previous : [];
  return next.map(item => {
    if (!isRecord(item)) return item;
    const { apiKeyCleared, ...provider } = item;
    const incoming = normalizeProviderKey(provider.apiKey);
    if (incoming.length > maxProviderKeyLength) {
      throw Object.assign(new Error("密钥长度超出允许范围"), { status: 400, errorCode: "AGNES_KEY_TOO_LONG" });
    }
    if (apiKeyCleared === true) return { ...provider, apiKey: "" };
    if (incoming) return { ...provider, apiKey: incoming };
    const previousItem = previousList.find(candidate => providerId(candidate) === providerId(provider));
    const retained = isRecord(previousItem) ? normalizeProviderKey(previousItem.apiKey) : "";
    return { ...provider, apiKey: retained };
  });
}

export function sanitizeProviderHeaders(headers: unknown) {
  if (!isRecord(headers)) return headers;
  const sanitized: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(headers)) {
    sanitized[name] = sensitiveHeaderName.test(name) ? "[redacted]" : value;
  }
  return sanitized;
}