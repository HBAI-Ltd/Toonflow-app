// ACT: Agent 意图契约。只保存分类结果、实体与规则依据，不保存用户原文。
// 低置信或多义时返回 clarify，写动作默认需要人工确认。

export type IntentCategory =
  | "create"
  | "generate"
  | "edit"
  | "export"
  | "publish"
  | "ops"
  | "feedback"
  | "query"
  | "unknown";

export type IntentGate = "allow" | "confirm" | "deny";

export interface IntentAction {
  id: string;
  label: string;
  kind: "read" | "write";
}

export interface IntentClarify {
  question: string;
  candidates: string[];
}

export interface IntentContract {
  intentId: string;
  runId: string;
  sessionHash: string;
  category: IntentCategory;
  confidence: number;
  entities: Record<string, string[]>;
  context?: { panel?: string; recentAction?: string };
  suggestedActions: IntentAction[];
  clarify?: IntentClarify;
  basis: string[];
  createdAt: number;
}

interface Rule {
  category: IntentCategory;
  keywords: string[];
  label: string;
  write: boolean;
}

const rules: Rule[] = [
  { category: "create", keywords: ["创建", "新建", "立项", "开新项目"], label: "创建项目", write: true },
  { category: "generate", keywords: ["生成", "分镜", "剧本", "配音", "画面", "出图", "出片"], label: "生成内容", write: true },
  { category: "edit", keywords: ["编辑", "修改", "改一下", "调整", "替换", "重写"], label: "编辑内容", write: true },
  { category: "export", keywords: ["导出", "打包", "下载", "物料包", "成片"], label: "导出交付", write: true },
  { category: "publish", keywords: ["发布", "上线", "投稿", "抖音", "红果", "reelshort"], label: "发布上线", write: true },
  { category: "ops", keywords: ["运营", "投流", "粉丝", "账号", "排播", "分发"], label: "运营动作", write: true },
  { category: "feedback", keywords: ["反馈", "复盘", "指标", "消费", "播放", "完播", "留存", "roi"], label: "数据反馈", write: false },
  { category: "query", keywords: ["查看", "看看", "查询", "多少", "什么", "列出"], label: "查询信息", write: false },
];

const writeCategories = new Set<IntentCategory>(["create", "generate", "edit", "export", "publish", "ops"]);
const highConfidence = 0.8;
const minConfidence = 0.6;

function extractEntities(text: string): Record<string, string[]> {
  const entities: Record<string, string[]> = {};
  const episode = text.match(/第\s*(\d+)\s*[集话]/);
  if (episode?.[1]) entities.episode = [`第${episode[1]}集`];
  const platforms = ["抖音", "红果", "快手", "番茄", "B站", "小红书", "视频号", "微博", "YouTube", "DramaBox", "ReelShort"];
  const hitPlatforms = platforms.filter(item => text.includes(item));
  if (hitPlatforms.length) entities.platform = hitPlatforms;
  const quoted = text.match(/[《"“]([^》"”]{1,40})[》"”]/);
  if (quoted?.[1]) entities.title = [quoted[1]];
  const formats = ["mp4", "zip", "json", "csv", "物料包"];
  const hitFormats = formats.filter(item => text.toLowerCase().includes(item.toLowerCase()));
  if (hitFormats.length) entities.format = hitFormats;
  return entities;
}

interface ClassifiedIntent {
  category: IntentCategory;
  confidence: number;
  entities: Record<string, string[]>;
  basis: string[];
  clarify?: IntentClarify;
  suggestedActions?: IntentAction[];
  context?: { panel?: string; recentAction?: string };
}

export function classifyIntent(text: string, context?: { panel?: string; recentAction?: string }): ClassifiedIntent {
  const normalized = text.toLowerCase();
  const hits = rules.filter(rule => rule.keywords.some(keyword => normalized.includes(keyword.toLowerCase())));
  const entities = extractEntities(text);
  if (!hits.length) {
    return {
      category: "unknown" as IntentCategory,
      confidence: 0.2,
      entities,
      basis: ["未命中任何规则关键词"],
      clarify: {
        question: "需要我做什么？请补充目标，例如生成分镜、导出物料包或查看消费数据。",
        candidates: rules.map(rule => rule.label),
      },
    };
  }
  const primary = hits[0]!;
  // 多类命中时降低置信度，避免把「发布前先导出」误判成单一写动作。
  const confidence = hits.length === 1 ? 0.9 : Math.max(minConfidence, 0.9 - (hits.length - 1) * 0.2);
  const suggestedActions = hits.slice(0, 3).map(rule => ({
    id: rule.category,
    label: rule.label,
    kind: rule.write ? "write" as const : "read" as const,
  }));
  return {
    category: primary.category,
    confidence,
    entities,
    basis: [`命中 ${hits.map(hit => hit.label).join("、")}`],
    ...(confidence < highConfidence ? {
      clarify: {
        question: "这条请求可能包含多个动作，请确认先执行哪一步。",
        candidates: hits.map(hit => hit.label),
      },
    } : {}),
    suggestedActions,
    ...(context?.panel ? { context } : {}),
  };
}

export function evaluateIntentGate(
  contract: IntentContract,
  action: { kind: "read" | "write"; id?: string },
): IntentGate {
  if (action.kind === "read") return "allow";
  if (contract.category === "unknown" || contract.clarify || contract.confidence < minConfidence) return "deny";
  // 写动作即使高置信也要求人工确认，不允许自动执行。
  return "confirm";
}

export function buildIntentContract(input: {
  text: string;
  runId: string;
  sessionHash: string;
  context?: { panel?: string; recentAction?: string };
}): IntentContract {
  const classified = classifyIntent(input.text, input.context);
  return {
    intentId: crypto.randomUUID(),
    runId: input.runId,
    sessionHash: input.sessionHash,
    category: classified.category,
    confidence: classified.confidence,
    entities: classified.entities,
    ...(classified.context ? { context: classified.context } : {}),
    suggestedActions: classified.suggestedActions ?? [],
    ...(classified.clarify ? { clarify: classified.clarify } : {}),
    basis: classified.basis,
    createdAt: Date.now(),
  };
}

export function isWriteCategory(category: IntentCategory) {
  return writeCategories.has(category);
}