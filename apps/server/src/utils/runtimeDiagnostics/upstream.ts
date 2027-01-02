import type { UpstreamProbe, UpstreamProbeStatus } from "@toonflow/contracts";
import { requestNetwork } from "@/utils/network/transport";

const upstreamHost = "api.toonflow.net";
const upstreamUrl = "https://api.toonflow.net/";
const probeLifetime = 60000;
let cached: UpstreamProbe = { status: "unprobed", host: upstreamHost };
let pending: Promise<UpstreamProbe> | undefined;

function classify(error: unknown): UpstreamProbeStatus {
  const text = [
    error instanceof Error ? error.message : "",
    error instanceof Error && error.cause instanceof Error ? error.cause.message : "",
    typeof error === "string" ? error : "",
  ].join(" ");
  if (/cert|tls|ssl|self-signed|unable_to_verify_leaf_signature|证书/i.test(text)) return "tls";
  if (/proxy authentication required|proxy auth|407/i.test(text)) return "proxyAuth";
  if (error instanceof Error && (error.name === "TimeoutError" || /timeout|timed out|超时/i.test(text))) return "timeout";
  return "unreachable";
}

async function probe(): Promise<UpstreamProbe> {
  const startedAt = Date.now();
  try {
    const response = await requestNetwork(upstreamUrl, {
      method: "HEAD",
      signal: AbortSignal.timeout(5000),
      redirect: "manual",
    });
    await response.body?.cancel();
    cached = {
      status: response.status >= 500 ? "httpError" : "reachable",
      checkedAt: Date.now(),
      latencyMs: Date.now() - startedAt,
      httpStatus: response.status,
      host: upstreamHost,
    };
  } catch (error) {
    cached = { status: classify(error), checkedAt: Date.now(), latencyMs: Date.now() - startedAt, host: upstreamHost };
  }
  return cached;
}

function startProbe() {
  if (pending) return pending;
  const task = probe().finally(() => { if (pending === task) pending = undefined; });
  pending = task;
  return task;
}

// ACT: 默认读取缓存并在后台刷新，不等待网络；只有显式 refresh 才等待一次新探测。
export async function readUpstreamProbe(refresh = false): Promise<UpstreamProbe> {
  const fresh = cached.status !== "unprobed" && cached.checkedAt !== undefined && Date.now() - cached.checkedAt < probeLifetime;
  if (!refresh && fresh) return cached;
  if (refresh) return startProbe();
  if (!pending) void startProbe();
  return cached;
}