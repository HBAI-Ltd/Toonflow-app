export const runtimeErrorIds = [
  "runtime.localServerUnavailable",
  "runtime.proxyTargetMismatch",
  "runtime.proxyUnavailable",
  "runtime.pageBuildMissing",
  "runtime.upstreamUnreachable",
  "runtime.upstreamTimeout",
  "runtime.upstreamTls",
  "runtime.upstreamProxyAuth",
  "runtime.upstreamResponseInvalid",
  "runtime.authRequired",
  "runtime.authRejected",
  "runtime.catalogEmptyNotConfigured",
  "runtime.catalogEmptyNotLoggedIn",
  "runtime.catalogEmptyTenantUnpublished",
  "runtime.catalogFailed",
  "runtime.providerUnreachable",
  "runtime.providerAuthRejected",
  "runtime.diagnosticUnavailable",
] as const;

export type RuntimeErrorId = (typeof runtimeErrorIds)[number];
export type RuntimeErrorLayer = "local" | "proxy" | "auth" | "catalog" | "upstream" | "provider";

export const runtimeErrorLayers: Record<RuntimeErrorId, RuntimeErrorLayer> = {
  "runtime.localServerUnavailable": "local",
  "runtime.proxyTargetMismatch": "proxy",
  "runtime.proxyUnavailable": "proxy",
  "runtime.pageBuildMissing": "local",
  "runtime.upstreamUnreachable": "upstream",
  "runtime.upstreamTimeout": "upstream",
  "runtime.upstreamTls": "upstream",
  "runtime.upstreamProxyAuth": "upstream",
  "runtime.upstreamResponseInvalid": "upstream",
  "runtime.authRequired": "auth",
  "runtime.authRejected": "auth",
  "runtime.catalogEmptyNotConfigured": "catalog",
  "runtime.catalogEmptyNotLoggedIn": "catalog",
  "runtime.catalogEmptyTenantUnpublished": "catalog",
  "runtime.catalogFailed": "catalog",
  "runtime.providerUnreachable": "provider",
  "runtime.providerAuthRejected": "provider",
  "runtime.diagnosticUnavailable": "local",
};

export type RuntimeFailure = {
  errorId?: RuntimeErrorId;
  at: number;
  host?: string;
  port?: number;
};

export type LocalRuntimeInfo = {
  hostKind: "server" | "desktop" | "mobile";
  development: boolean;
  port: number | null;
  address: string | null;
  startedAt: number;
  uptimeMs: number;
  dataDirectoryLabel: string;
  webRootExists: boolean;
};

export type UpstreamProbeStatus = "unprobed" | "reachable" | "unreachable" | "timeout" | "tls" | "proxyAuth" | "httpError";

export type UpstreamProbe = {
  status: UpstreamProbeStatus;
  checkedAt?: number;
  latencyMs?: number;
  httpStatus?: number;
  host: string;
};

export type CatalogSummary = {
  state: "ok" | "failed";
  localProviderCount: number;
  localModelCount: number;
  officialProviderInstalled: boolean;
  tenantModelCount: number;
  total: number;
  errorId?: RuntimeErrorId;
};

export type AuthSummary = { loggedIn: boolean };

export type RuntimeDiagnostics = {
  local: LocalRuntimeInfo;
  upstream: UpstreamProbe;
  catalog: CatalogSummary;
  auth: AuthSummary;
  recentFailure?: RuntimeFailure;
};