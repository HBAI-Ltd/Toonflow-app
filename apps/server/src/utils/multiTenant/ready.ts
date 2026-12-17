import { probeStorage } from "@toonflow/file";
import { probeDatabase } from "@toonflow/multi-tenant-scaffold";
import { dataDirectory } from "./control";
import { deploymentPaused } from "./deployment";
import { modulePlanPending } from "./release";
import { projectsRoot } from "./mode";
import { modules } from "./modules";

// 两层代理共用探测结果。超时后立即报不可用，底层请求结束前不重复排队。
let pending: Promise<boolean> | undefined;
function probe() {
  return pending ??= new Promise<boolean>(resolve => {
    const timer = setTimeout(() => resolve(false), 1500);
    Promise.allSettled([probeDatabase(dataDirectory), probeStorage(projectsRoot())]).then(results => {
      clearTimeout(timer);
      resolve(results.every(result => result.status === "fulfilled" && result.value));
      setTimeout(() => { pending = undefined; }, 500).unref();
    });
  });
}

export async function isReady() {
  try {
    await modules.fileDriver.assertReady();
    if (deploymentPaused() || modulePlanPending()) return false;
    return await probe() && !deploymentPaused() && !modulePlanPending();
  } catch {
    return false;
  }
}
