import { z } from "zod";
import type { EventData, EventHook } from "./bus";
import type { eventGrant } from "@toonflow/multi-tenant-scaffold/extension";

// 由发布者单独审批的服务级事件。接口授权不隐含事件授权，反之亦然。
type Grant = z.infer<typeof eventGrant>;
type EventRequest = Readonly<{ name: string; phase: "before" | "committed" | "failed"; data: EventData }>;
export type EventHandler = (event: EventRequest) => unknown;
const decision = z.strictObject({ allow: z.boolean(), message: z.string().trim().max(180).optional() });
const safeFields = new Set([
  "userId", "projectId", "action", "teamId", "count", "bytes", "extension", "requestId",
  "routeId", "modelType", "platformFunded", "outcome", "status", "orderId", "amount", "credited", "driver", "credit",
]);
function project(data: EventData) {
  return Object.freeze(Object.fromEntries(Object.entries(data).filter(([key, value]) =>
    safeFields.has(key) && ["string", "number", "boolean"].includes(typeof value))));
}

export function eventHooks(grants: Grant[], handler?: EventHandler): EventHook[] {
  if (!!grants.length !== !!handler) throw new Error("服务端事件入口与部署审批不一致");
  return grants.map(({ name, order, mode }) => {
    async function invoke(data: EventData, phase: EventRequest["phase"]) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("事件处理超时")), 3000); });
      try {
        return await Promise.race([handler!(Object.freeze({ name, phase, data: project(data) })), timeout]);
      } finally { clearTimeout(timer); }
    }
    if (mode === "observe") return { event: name, order, observe: async (data, phase) => { await invoke(data, phase); } };
    return {
      event: name, order,
      async before(data) {
        let result: z.infer<typeof decision>;
        try { result = decision.parse(await invoke(data, "before")); }
        catch { throw Object.assign(new Error("模块检查未完成，请稍后再试"), { status: 503 }); }
        if (!result.allow) throw Object.assign(new Error(result.message || "操作未通过模块检查"), { status: 403 });
      },
    };
  });
}
