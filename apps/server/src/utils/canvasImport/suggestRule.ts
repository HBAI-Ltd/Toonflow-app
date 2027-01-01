import { raceWithAbortSignal } from "@earendil-works/pi-ai/utils/abort";
import type { DetectionInstruction, ImportCanvas } from "@toonflow/contracts/canvasImport";
import { getConfiguredModel, listAiModels, requireDirectModelAccess, streamAi } from "@/utils/ai";
import { graphSummarySchema, type GraphSummary } from "./detectGraph";
import { queryHints } from "./locatorRules";

const systemPrompt = `根据结构统计生成 Puppeteer 的画布节点和连线查询。selector 是本次页面的匿名 CSS 定位器，必须原样使用。
count 为元素总数。known 表示已确认的类型。节点的 positioned、media、text、connected 分别统计有定位、含媒体、含文字、被连线引用的数量。连线的 connected 统计两端均匹配候选节点的数量。
selected 表示当前脚本已选择的定位器。previous 是上次实际预览的统计，project 是平台直接提供的统计，二者与页面候选可能重叠，不可相加。调整时结合最近对话、已选定位器和上次结果，返回完整集合。优先保留已确认的类型及有效连线，排除工具栏、装饰和重复容器。平台项目数据会独立保留。
只输出 JSON 对象，例如 {"reply":"我会按节点编号匹配连线两端。","nodes":["page.$$('.node0[data-id]')"],"edges":["page.$$('.edge0[data-from][data-to]')"]}。
reply 用简短的中文解释调整内容。不要声称已经执行或保存，不要虚构页面内容或统计。纯提问和查看已有内容时返回两个空数组，不改脚本。
用户要求查看、列出或提取具体内容时，额外返回 view，由本机展示真实数据。取值 nodes 全部节点、edges 连线、text 文本、prompts 提示词、assets 素材、image 图片、video 视频、audio 音频。例如 {"reply":"下面是画布中的提示词。","nodes":[],"edges":[],"view":"prompts"}。只有未选中的候选才有目标内容时，同时调整查询。没有页面候选但有平台数据时可以查看内容，不能编造脚本。
每条表达式只允许 page.$$('对应的selector')，不能添加操作、编造定位器或重复选择。没有可信候选时保留空数组。不要输出 Markdown 或解释。`;

export type ConversationTurn = { instruction: string; reply: string; nodes?: number; edges?: number };

export function canvasStats(canvas: ImportCanvas) {
  const kinds = { text: 0, image: 0, video: 0, audio: 0, group: 0 };
  let prompts = 0;
  let assets = 0;
  for (const node of canvas.nodes) {
    kinds[node.kind]++;
    if (node.prompt?.trim()) prompts++;
    assets += Number(!!node.asset) + (node.history?.length ?? 0);
  }
  return { nodes: canvas.nodes.length, edges: canvas.edges.length, kinds, prompts, assets };
}

type RuleContext = { history: ConversationTurn[]; previous?: ReturnType<typeof canvasStats>; project?: ReturnType<typeof canvasStats> };

export async function suggestRule(sketch: GraphSummary, input: DetectionInstruction, context: RuleContext, signal: AbortSignal): Promise<unknown> {
  signal.throwIfAborted();
  requireDirectModelAccess();
  const summary = graphSummarySchema.safeParse(sketch);
  if (!summary.success) throw Object.assign(new Error("画布结构摘要无效，请重新检测。"), { status: 422 });

  const model = (await listAiModels()).find(item => item.protocol !== "cli"
    && item.providerId === input.providerId && item.modelId === input.modelId);
  const configured = model && await getConfiguredModel(model.providerId, model.modelId);
  if (!configured || configured.provider.protocol === "cli" || configured.execution) {
    throw Object.assign(new Error("所选文本模型不可用，请重新选择或在设置中启用。"), { status: 400 });
  }
  if (input.thinkingLevel !== undefined && !configured.model.reasoningLevels.includes(input.thinkingLevel)) {
    throw Object.assign(new Error("当前文本模型不支持所选思考强度，请重新选择"), { status: 400 });
  }

  const timeout = AbortSignal.timeout(40000);
  const requestSignal = AbortSignal.any([signal, timeout]);
  let text = "";
  try {
    requestSignal.throwIfAborted();
    configured.model.maxOutputTokens = Math.min(configured.model.maxOutputTokens, 4096);
    const content = JSON.stringify({ ...context, instruction: input.instruction.trim(), ...queryHints(summary.data) });
    const stream = streamAi(configured, {
      systemPrompt,
      messages: [{ role: "user", content, timestamp: Date.now() }],
    }, requestSignal, [], input.thinkingLevel);
    const message = await raceWithAbortSignal(stream.result(), requestSignal);
    requestSignal.throwIfAborted();
    if (message.stopReason === "stop" && !message.content.some(part => part.type === "toolCall")) {
      text = message.content.filter(part => part.type === "text").map(part => part.text).join("").trim();
    }
  } catch {
    signal.throwIfAborted();
    if (timeout.aborted) throw Object.assign(new Error("AI 辅助检测超时，请稍后重试。"), { status: 504 });
  }
  if (!text) {
    throw Object.assign(new Error("AI 辅助检测失败，请检查文本模型配置后重试。"), { status: 502 });
  }

  // 交给 parseQueries 按当前匿名定位器解析，严禁执行模型脚本。
  try {
    const json = /^```(?:json)?([\s\S]*)```$/i.exec(text)?.[1] ?? text;
    return JSON.parse(json) as unknown;
  } catch {
    throw Object.assign(new Error("AI 返回的画布规则格式无效，请重新检测。"), { status: 422 });
  }
}
