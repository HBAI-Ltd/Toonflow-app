import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { ThinkingLevel } from "@/lib/modelReasoning";
import { configureAttempt, getConfiguredModel, getLocalModelAuth, type ConfiguredModel } from "@/utils/ai";
import { streamCli } from "@/utils/ai/cli";
import { currentIdentity } from "@/utils/multiTenant/context";
import { t } from "@/lib/i18n";

export async function getAgentModelConfiguration(providerId: string, modelId: string, thinkingLevel?: ThinkingLevel, purpose?: "providerAssistant") {
  const actor = currentIdentity();
  const configured = await getConfiguredModel(providerId, modelId, purpose);
  if (configured.execution && !actor) throw Object.assign(new Error("请先登录 Toonflow"), { status: 401 });
  // ACT: 旧版用 off 保存默认档位；模型未声明关闭能力时按默认处理，显式支持 off 的模型仍可关闭。
  if (thinkingLevel === "off" && !configured.model.reasoningLevels.includes("off")) thinkingLevel = undefined;
  if (thinkingLevel !== undefined && !configured.model.reasoningLevels.includes(thinkingLevel)) {
    throw Object.assign(new Error(t`模型 ${configured.model.label} 不支持推理等级 ${thinkingLevel}`), { status: 400, code: "UNSUPPORTED_REASONING_EFFORT" });
  }
  return { ...configured, actor, purpose, thinkingLevel, effectiveThinkingLevel: thinkingLevel ?? "off" };
}

const runtimeConfigurations = new WeakMap<ModelRuntime, Awaited<ReturnType<typeof getAgentModelConfiguration>>>();

export function getRuntimeModelConfiguration(runtime: ModelRuntime) {
  return runtimeConfigurations.get(runtime);
}

// 多租户转发目标在运行时里的供应商 ID：与对外的供应商 ID 区分，按目标在路由里的序号编号。
export function attemptProviderId(providerId: string, index: number) {
  return `${providerId}#${index}`;
}

async function registerRuntimeModel(runtime: ModelRuntime, providerId: string, source: ConfiguredModel, configuredThinkingLevel?: ThinkingLevel, purpose?: "providerAssistant") {
  const { provider, model, baseUrl } = source;
  runtime.registerProvider(providerId, {
    api: provider.protocol,
    baseUrl,
    ...(provider.protocol === "cli" ? { streamSimple: streamCli } : {}),
    // SDK 将配置头解析为命令或环境变量；转义后仅按用户填写的字面值发送。
    headers: provider.headers && Object.fromEntries(Object.entries(provider.headers).map(([name, value]) => [
      name, value.replace(/\$/g, () => "$$").replace(/^!/, "$!"),
    ])),
    models: [{
      // ACT: 默认不传推理参数，避免 SDK 把内部 off 升到模型支持的首档。
      id: model.id, name: model.label, reasoning: configuredThinkingLevel === undefined ? false : model.reasoning, thinkingLevelMap: model.thinkingLevelMap,
      compat: configuredThinkingLevel === undefined ? { ...model.compat, supportsMidConvoEffort: false } : model.compat,
      // ACT: 保留图片输入，由实际供应方判断该模型是否支持。
      input: ["text", "image"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: model.contextWindow, maxTokens: model.maxOutputTokens,
    }],
  });
  const localAuth = getLocalModelAuth(source, purpose);
  if (localAuth || (!provider.apiKey && Object.keys(provider.headers ?? {}).length)) {
    // 无密钥时显式指定鉴权方式，避免 SDK 从环境变量读取同名供应商的凭据。
    const registered = runtime.getProvider(providerId)!;
    runtime.registerNativeProvider({
      ...registered,
      auth: { apiKey: { name: "API key", resolve: async ({ signal }) => {
        signal.throwIfAborted();
        return { auth: localAuth ?? { headers: provider.headers }, source: "configured provider" };
      } } },
    });
  // SDK 发起请求前要求密钥非空；cli 协议不使用密钥，给出占位值。
  } else await runtime.setRuntimeApiKey(providerId, provider.protocol === "cli" ? "cli" : provider.apiKey);
}

export async function createAgentModel(providerId: string, modelId: string, thinkingLevel?: ThinkingLevel, purpose?: "providerAssistant") {
  const configured = await getAgentModelConfiguration(providerId, modelId, thinkingLevel, purpose);
  const runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null, refreshOnCreate: false });
  await registerRuntimeModel(runtime, providerId, configured, configured.thinkingLevel, purpose);
  // 多租户路由的每个转发目标各注册一个运行时供应商，失败转移时按目标取模型与凭据，鉴权方式与主目标相同。
  const { execution } = configured;
  for (const [index, item] of (execution?.targets ?? []).entries()) {
    const attempt = configureAttempt(configured, { route: execution!.route, revision: execution!.revision, ...item });
    await registerRuntimeModel(runtime, attemptProviderId(providerId, index), attempt, configured.thinkingLevel, purpose);
  }
  const runtimeModel = runtime.getModel(providerId, configured.model.id);
  if (!runtimeModel) throw Object.assign(new Error("模型运行时初始化失败"), { status: 503 });
  // ACT: 只关联本次运行的凭据快照；持久配置与版本仍由 SQL 管理，子 Agent 共用 runtime 时沿用同一快照。
  runtimeConfigurations.set(runtime, configured);
  return { ...configured, runtime, runtimeModel };
}
