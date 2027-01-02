export const agnesErrorCodes = {
  keyMissing: "AGNES_KEY_MISSING",
  keyInvalid: "AGNES_KEY_INVALID",
  keyForbidden: "AGNES_KEY_FORBIDDEN",
  quotaExceeded: "AGNES_QUOTA_EXCEEDED",
  rateLimited: "AGNES_RATE_LIMITED",
  endpointNotFound: "AGNES_ENDPOINT_NOT_FOUND",
  networkFailed: "AGNES_NETWORK_FAILED",
  timeout: "AGNES_TIMEOUT",
  protocolIncompatible: "AGNES_PROTOCOL_INCOMPATIBLE",
  catalogEmpty: "AGNES_CATALOG_EMPTY",
  modelOffline: "AGNES_MODEL_OFFLINE",
  keyLeaked: "AGNES_KEY_LEAKED",
  probeRateLimited: "AGNES_PROBE_RATE_LIMITED",
  keyTooLong: "AGNES_KEY_TOO_LONG",
  recordForbidden: "AGNES_RECORD_FORBIDDEN",
} as const;

export type AgnesErrorCode = (typeof agnesErrorCodes)[keyof typeof agnesErrorCodes];

export type UpstreamFailure = {
  status?: number;
  code?: string;
  type?: string;
  reason?: "timeout" | "network" | "catalogEmpty" | "modelOffline";
};

function mapped(errorCode: AgnesErrorCode, httpStatus: number) {
  return { errorCode, httpStatus };
}

// ACT: 仅按状态码与上游稳定字段归类，不读取、不拼接响应正文。
export function mapUpstreamError(failure: UpstreamFailure = {}) {
  if (failure.reason === "timeout") return mapped(agnesErrorCodes.timeout, 504);
  if (failure.reason === "network") return mapped(agnesErrorCodes.networkFailed, 502);
  if (failure.reason === "catalogEmpty") return mapped(agnesErrorCodes.catalogEmpty, 502);
  if (failure.reason === "modelOffline") return mapped(agnesErrorCodes.modelOffline, 404);
  const detail = `${failure.code ?? ""} ${failure.type ?? ""}`.toLowerCase();
  if (/quota|insufficient|balance|credit|billing/.test(detail)) return mapped(agnesErrorCodes.quotaExceeded, 402);
  if (/rate.?limit/.test(detail) || failure.status === 429) return mapped(agnesErrorCodes.rateLimited, 429);
  if (failure.status === 401) return mapped(agnesErrorCodes.keyInvalid, 401);
  if (failure.status === 403) return mapped(agnesErrorCodes.keyForbidden, 403);
  if (failure.status === 404) return mapped(agnesErrorCodes.endpointNotFound, 404);
  return mapped(agnesErrorCodes.protocolIncompatible, 502);
}