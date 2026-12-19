import { AsyncLocalStorage } from "node:async_hooks";
import { acquireMediaSlot } from "@/utils/media/preview";
import { currentIdentity } from "@/utils/multiTenant/context";
import { isEnabled } from "@/utils/multiTenant/mode";

const mediaJob = new AsyncLocalStorage<string>();

// 只在已授权的媒体任务中执行推理。插件、Agent 拿到的 model.run 不会获得此权限。
export function requireMediaModelAccess() {
  if (!isEnabled()) return;
  const user = currentIdentity();
  if (user?.role !== "user" || mediaJob.getStore() !== user.id) throw Object.assign(new Error("当前账号尚未开放此功能"), { status: 403 });
}

export async function withModelJob<T>(signal: AbortSignal, run: (active: AbortSignal) => Promise<T>) {
  if (!isEnabled()) return run(signal);
  const user = currentIdentity();
  if (user?.role !== "user") throw Object.assign(new Error("当前账号尚未开放此功能"), { status: 403 });
  const release = await acquireMediaSlot(signal, "model");
  const timeout = AbortSignal.timeout(30 * 60_000);
  try {
    return await mediaJob.run(user.id, run, AbortSignal.any([signal, timeout]));
  } catch (cause) {
    if (timeout.aborted && !signal.aborted) throw Object.assign(new Error("本地模型处理超时，请使用较短或较小的素材"), { status: 504 });
    throw cause;
  } finally { release(); }
}
