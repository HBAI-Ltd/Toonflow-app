import { douyinAdapter } from "./douyin";
import { hongguoAdapter } from "./hongguo";
import { dramaboxAdapter, dramawaveAdapter, netshortAdapter, reelshortAdapter } from "./overseas";
import { publishSchema, type PlatformCode, type PublishAdapter, type PublishInput, type PublishResult } from "./types";
import { runComplianceGate } from "@toonflow/compliance";
import type { ComplianceGateInput } from "@toonflow/compliance";

// ACT: 适配器注册表 —— 配置驱动。
// 新增平台：实现 PublishAdapter → register → 不需要改 publish 总入口。

const adapters = new Map<PlatformCode, PublishAdapter>();
adapters.set("douyin", douyinAdapter);
adapters.set("hongguo", hongguoAdapter);
adapters.set("dramabox", dramaboxAdapter);
adapters.set("dramawave", dramawaveAdapter);
adapters.set("netshort", netshortAdapter);
adapters.set("reelshort", reelshortAdapter);

export function registerAdapter(adapter: PublishAdapter): void {
  adapters.set(adapter.platform, adapter);
}

export function getAdapter(platform: PlatformCode): PublishAdapter | undefined {
  return adapters.get(platform);
}

export function listPlatforms(): PlatformCode[] {
  return Array.from(adapters.keys());
}

// ========== 总入口：publish ==========

/**
 * 发布总入口 —— schema 校验 → 归一化 → 适配器调度 → 结果返回。
 * 输入缺字段 / 类型错误在 schema 层直接拦截，不进入适配器。
 */
export async function publish(rawInput: unknown): Promise<PublishResult> {
  // 1) schema 校验 + 归一化（经验教训：服务端做输入归一化，避免前端传错参数）
  const parsed = publishSchema.safeParse(rawInput);
  if (!parsed.success) {
    const issues = parsed.error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`发布配置校验失败: ${issues}`);
  }
  const input: PublishInput = parsed.data;

  // 1.5) 三关卡门禁（spec 5.9.1.1 不可绕过）：任一阻断则拒绝发布，不进入适配器。
  const gate = await runComplianceGate(input.compliance as ComplianceGateInput);
  if (!gate.pass) {
    return {
      input,
      status: "failed",
      elapsedMs: 0,
      compliance: { aigcInjected: !!input.aigcLabel, c2paAttached: !!input.c2paManifestPath },
      error: `合规门禁阻断：${gate.blocks.map(b => `${b.code} ${b.reason}`).join("；")}`,
    };
  }

  // 2) 查找适配器
  const adapter = adapters.get(input.platform);
  if (!adapter) {
    throw new Error(`未找到平台适配器: ${input.platform}`);
  }

  // 3) 执行发布
  try {
    return await adapter.publish(input);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      input,
      status: "failed",
      elapsedMs: 0,
      compliance: { aigcInjected: !!input.aigcLabel, c2paAttached: !!input.c2paManifestPath },
      error: message,
    };
  }
}
