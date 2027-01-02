import { findNodeModel } from "@toonflow/nodes-scaffold/nodeAi";
import type { ThinkingLevel } from "@toonflow/server/modelReasoning";

export type TextModelEntryState = "auto" | "manual" | "fixed" | "empty" | "unavailable";

export type TextModelCatalogStatus = "idle" | "loading" | "ready" | "empty" | "failed" | "timeout";

export type TextModelCatalogReason =
  | "notConfigured" | "accountUnavailable" | "tenantUnavailable"
  | "networkFailed" | "timedOut" | "invalidResponse" | "identityUnavailable";

export type TextModelCatalogState = Readonly<{
  status: TextModelCatalogStatus;
  reason?: TextModelCatalogReason;
  updatedAt?: number;
  hasSnapshot: boolean;
}>;

export type TextModelIdentityContext = {
  publicWeb: boolean;
  multiTenantEnabled: boolean;
  loggedIn: boolean;
  role?: "user" | "admin";
  accountProviderLoading: boolean;
  accountProviderInstalled: boolean;
  personalProviderCount: number;
};

export const textModelCatalogReasonMessages: Record<TextModelCatalogReason, string> = {
  notConfigured: "请先在设置中添加文本模型",
  accountUnavailable: "账号未登录或账号供应商未安装",
  tenantUnavailable: "当前身份暂无可用平台文本模型，请联系管理员发布文本模型",
  networkFailed: "模型目录读取失败，可重试",
  timedOut: "模型目录读取超时，可重试",
  invalidResponse: "模型目录数据异常，可重试",
  identityUnavailable: "暂无可用文本模型，请检查登录与模型配置",
};

export const textModelReasoningLabels: Record<ThinkingLevel, string> = {
  off: "关闭", minimal: "最小", low: "低", medium: "中", high: "高", xhigh: "极高", max: "最高",
};

// ACT: accountProviderLoading 为真时调用方应保持 loading，不进入空目录判定。
export function resolveTextModelCatalogReason(
  context: TextModelIdentityContext,
  failure?: "network" | "timeout" | "invalid",
): TextModelCatalogReason {
  if (failure === "timeout") return "timedOut";
  if (failure === "network") return "networkFailed";
  if (failure === "invalid") return "invalidResponse";
  if (context.multiTenantEnabled) return context.loggedIn ? "tenantUnavailable" : "identityUnavailable";
  if (!context.accountProviderInstalled && context.personalProviderCount === 0) {
    return context.loggedIn ? "accountUnavailable" : "notConfigured";
  }
  return "notConfigured";
}

export const textModelErrorCodes = {
  empty: "textModel.empty",
  unavailable: "textModel.unavailable",
  directoryFailed: "textModel.directoryFailed",
  locked: "textModel.locked",
  inheritedMissing: "textModel.inheritedMissing",
  autoUnavailable: "textModel.autoUnavailable",
} as const;

export type TextModelErrorCode = (typeof textModelErrorCodes)[keyof typeof textModelErrorCodes];

// 新增文案中文直写，多语言为遗留项（2.7-8）
export const textModelErrorMessages: Record<TextModelErrorCode, string> = {
  "textModel.empty": "请先选择模型",
  "textModel.unavailable": "当前模型不可用，请重新选择",
  "textModel.directoryFailed": "模型目录读取失败，可重试",
  "textModel.locked": "当前任务进行中，暂时不能切换模型",
  "textModel.inheritedMissing": "继承模型不可用，请重新选择",
  "textModel.autoUnavailable": "自动选优暂不可用，请选择模型",
};

export type TextModelCandidate = {
  providerId: string;
  providerLabel: string;
  modelId: string;
  routeId?: string;
  label: string;
  reasoningLevels?: ThinkingLevel[];
};

export type TextModelSelectionInput = {
  models: readonly TextModelCandidate[];
  selection: string;
  reasoningEffort: string;
  autoAvailable: boolean;
  manual: boolean;
  fixed?: boolean;
};

export type TextModelSelectionState = {
  state: TextModelEntryState;
  choice: TextModelCandidate | undefined;
  reasoningLevel: ThinkingLevel | undefined;
  canSend: boolean;
  error: TextModelErrorCode | undefined;
};

export function resolveTextModelState(input: TextModelSelectionInput): TextModelSelectionState {
  const choice = findNodeModel(input.models, input.selection);
  const reasoningLevel = choice && input.reasoningEffort && choice.reasoningLevels?.includes(input.reasoningEffort as ThinkingLevel)
    ? input.reasoningEffort as ThinkingLevel : undefined;
  if (choice) return { state: input.fixed ? "fixed" : "manual", choice, reasoningLevel, canSend: true, error: undefined };
  if (input.selection) return { state: "unavailable", choice: undefined, reasoningLevel: undefined, canSend: false, error: textModelErrorCodes.unavailable };
  if (input.autoAvailable && !input.manual) return { state: "auto", choice: undefined, reasoningLevel: undefined, canSend: true, error: undefined };
  return { state: "empty", choice: undefined, reasoningLevel: undefined, canSend: false, error: textModelErrorCodes.empty };
}

export function validateTextModelBeforeSend(input: TextModelSelectionInput): TextModelErrorCode | undefined {
  return resolveTextModelState(input).error;
}

export type TextModelEntryKind =
  | "unselected" | "manual" | "fixed" | "auto"
  | "unavailable" | "loading" | "empty" | "failed";

export type TextModelEntryView = Readonly<{
  kind: TextModelEntryKind;
  displayName: string;
  reasoningLabel?: string;
  reason?: TextModelCatalogReason;
  autoUnavailable?: boolean;
  hasSnapshot: boolean;
}>;

export function resolveTextModelEntryView(input: {
  selectedModel: string;
  choice: TextModelCandidate | undefined;
  reasoningEffort: string;
  autoAvailable: boolean;
  fixed: boolean;
  catalog: TextModelCatalogState;
}): TextModelEntryView {
  const { selectedModel, choice, reasoningEffort, autoAvailable, fixed, catalog } = input;
  const reasoningLabel = choice && reasoningEffort && choice.reasoningLevels?.includes(reasoningEffort as ThinkingLevel)
    ? textModelReasoningLabels[reasoningEffort as ThinkingLevel] : undefined;
  if (choice) {
    return { kind: fixed ? "fixed" : "manual", displayName: choice.label, reasoningLabel, hasSnapshot: catalog.hasSnapshot };
  }
  if (selectedModel) {
    if (!catalog.hasSnapshot && (catalog.status === "failed" || catalog.status === "timeout")) {
      return { kind: "failed", displayName: "模型目录读取失败", reason: catalog.reason, hasSnapshot: false };
    }
    if (!catalog.hasSnapshot && catalog.status === "loading") {
      return { kind: "loading", displayName: "正在加载模型", hasSnapshot: false };
    }
    return { kind: "unavailable", displayName: "模型不可用", reason: catalog.reason, hasSnapshot: catalog.hasSnapshot };
  }
  if (catalog.status === "loading" || (catalog.status === "idle" && !catalog.hasSnapshot)) {
    return { kind: "loading", displayName: "正在加载模型", hasSnapshot: false };
  }
  if (catalog.status === "empty") {
    return autoAvailable
      ? { kind: "empty", displayName: "自动选优暂不可用", reason: catalog.reason, autoUnavailable: true, hasSnapshot: false }
      : { kind: "empty", displayName: "暂无可用模型", reason: catalog.reason, hasSnapshot: false };
  }
  if (catalog.status === "failed" || catalog.status === "timeout") {
    return { kind: "failed", displayName: "模型目录读取失败", reason: catalog.reason, hasSnapshot: catalog.hasSnapshot };
  }
  return autoAvailable
    ? { kind: "auto", displayName: "自动（推荐）", hasSnapshot: catalog.hasSnapshot }
    : { kind: "unselected", displayName: "选择模型", hasSnapshot: catalog.hasSnapshot };
}

export function textModelErrorMessage(code: TextModelErrorCode | undefined) {
  return code ? textModelErrorMessages[code] : "";
}