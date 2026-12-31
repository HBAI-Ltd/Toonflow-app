import type { CanvasDetection, DetectionInstruction, ImportPlatform } from "@toonflow/contracts/canvasImport";
import type { Page } from "@toonflow/tool-browser/host";
import { canvasSite, requirePublicSite } from "./platforms";
import { detectGraph, type GraphSummary } from "./detectGraph";
import { parseQueries } from "./locatorRules";
import { prepareCanvas, type Media } from "./media";
import { loadRule, saveRule, type PlatformRule } from "./ruleStore";
import { canvasStats, suggestRule, type ConversationTurn } from "./suggestRule";
import type { CanvasResponse, ProjectCanvas, SourceCanvas } from "./types";

type DetectionResult = CanvasDetection & { assets?: Map<string, Media> };
const limit = 32 * 1024 * 1024;

// 节点 ID 相交时才合并。保留平台授权的数据及历史版本，补上在编辑器里新出现的节点和连线。
function completeGraph(visible?: SourceCanvas, details?: ProjectCanvas): SourceCanvas | undefined {
  if (!details) return visible;
  const { hidePrompts, ...project } = details;
  if (hidePrompts) {
    for (const node of [...project.nodes, ...(visible?.nodes ?? [])]) {
      delete node.prompt;
      if (node.kind !== "text") delete node.text;
    }
  }
  if (!project.nodes.length) return visible ?? (project.confirmedEmpty ? project : undefined);
  if (!visible?.nodes.length) return project;
  const originals = new Map(project.nodes.map(node => [node.id, node]));
  if (!visible.nodes.some(node => originals.get(node.id)?.kind === node.kind)) {
    project.warnings.push("页面节点与项目数据无法对应，仅保留已核对的项目内容。");
    return project;
  }
  const pairs = new Set(project.edges.map(edge => JSON.stringify([edge.source, edge.target])));
  const extra = visible.nodes.filter(node => !originals.has(node.id));
  const edges = visible.edges.filter(edge => !pairs.has(JSON.stringify([edge.source, edge.target])));
  if (extra.length || edges.length) project.warnings.push(...visible.warnings);
  const rendered = new Map(visible.nodes.map(node => [node.id, node]));
  for (const node of visible.nodes) {
    const original = originals.get(node.id);
    if (original?.kind !== node.kind) continue;
    // 项目中的子节点坐标相对直接父组。DOM 有时把分组和子节点平铺在同一层。
    const parent = original.parentId && !node.parentId ? rendered.get(original.parentId) : undefined;
    if ((original.parentId || "") === (node.parentId || "") || (parent?.kind === "group" && !parent.parentId)) {
      if (!Number.isFinite(original.x)) original.x = node.x - (parent?.x ?? 0);
      if (!Number.isFinite(original.y)) original.y = node.y - (parent?.y ?? 0);
    }
    if (!original.width || original.width < 0) original.width = node.width;
    if (!original.height || original.height < 0) original.height = node.height;
    original.asset ||= node.asset;
    original.name ||= node.name;
    original.text ||= node.text;
    original.prompt ||= node.prompt;
  }
  return { nodes: project.nodes.concat(extra), edges: project.edges.concat(edges), warnings: project.warnings };
}

export function captureCanvas(page: Page, platform: ImportPlatform) {
  function target() {
    const url = new URL(page.url() || "about:blank");
    const site = canvasSite(platform, url);
    const project = site?.project?.(url);
    const collectMedia = !!site && !site.adapter?.mediaDomains && project !== false;
    return { url, site, adapter: project ? site?.adapter : undefined, collectMedia };
  }
  const conversations = new Map<string, ConversationTurn[]>();
  let previous: ReturnType<typeof canvasStats> | undefined;
  let currentRule: PlatformRule | undefined;
  const pending = new Set<Promise<void>>();
  let requests = new WeakSet<object>();
  let responses: CanvasResponse[] = [];
  let bytes = 0;
  let overflow = false;
  let revision = 0;
  let currentPage = target();
  let navigating = false;
  const media = new Set<string>();
  page.on("framenavigated", frame => {
    if (frame !== page.mainFrame()) return;
    const before = currentPage;
    currentPage = target();
    // 同一份文档内选中节点可以继续检测。刷新、换项目和跨站导航仍须丢弃旧快照。
    const selection = !navigating && before.adapter === currentPage.adapter && before.url.href !== currentPage.url.href
      && before.adapter?.sameView?.(before.url, currentPage.url);
    navigating = false;
    if (selection) return;
    revision++;
    conversations.clear();
    previous = undefined;
    currentRule = undefined;
    media.clear();
    requests = new WeakSet();
    responses = [];
    pending.clear();
    bytes = 0;
    overflow = false;
  });
  // 请求必须在本次导航后发出，防止上一张画布的迟到响应或刷新前的权限进入新快照。
  page.on("request", request => {
    if (request.frame() !== page.mainFrame()) return;
    if (request.isNavigationRequest()) navigating = true;
    if (!request.url().startsWith("https://")) return;
    if (currentPage.adapter?.accept(new URL(request.url()))
      || (currentPage.collectMedia && ["image", "media"].includes(request.resourceType()))) requests.add(request);
  });
  page.on("response", response => {
    if (!requests.has(response.request()) || ![200, 206].includes(response.status())) return;
    const url = new URL(response.url());
    if (currentPage.collectMedia && ["image", "media"].includes(response.request().resourceType())) {
      // 通用检测只允许当前页面实际加载过的 HTTPS 素材，不读取响应正文或保存登录信息。
      if (media.size < 2000 && url.href.length <= 8192 && /^(image|video|audio)\//i.test(response.headers()["content-type"] ?? "")) media.add(url.href);
      return;
    }
    if (overflow || response.status() !== 200 || !currentPage.adapter?.accept(url)) return;
    if (Number(response.headers()["content-length"]) > limit || responses.length + pending.size >= 1024) {
      overflow = true;
      return;
    }
    const batch = responses;
    const task = response.content().then(content => {
      if (batch !== responses || overflow) return;
      bytes += content.byteLength;
      if (bytes > limit) {
        overflow = true;
        return;
      }
      batch.push({ url, body: JSON.parse(new TextDecoder().decode(content)) });
    }).catch(() => {
      // 登录重定向、刷新中断或平台返回的非 JSON 页面不能作为画布数据。
    }).finally(() => pending.delete(task));
    pending.add(task);
  });

  async function read(signal: AbortSignal, assistant: DetectionInstruction | null, active: () => boolean): Promise<DetectionResult> {
    const { url: current, site, adapter } = currentPage;
    if (!site) {
      const message = platform === "other" ? "请先进入平台网站，打开要导入的画布。" : "请先完成登录，再打开所选平台的目标画布。";
      throw Object.assign(new Error(message), { status: 409 });
    }
    if (site.projectOnly && !adapter) {
      throw Object.assign(new Error("请先打开要导入的画布，再点击「检测画布」。"), { status: 409 });
    }
    const allowedMedia = site.adapter?.mediaDomains ?? media;
    const start = revision;
    function ensureCurrent() {
      signal.throwIfAborted();
      if (start !== revision || page.isClosed() || page.url() !== currentPage.url.href || !active()) {
        throw Object.assign(new Error("页面已切换，请重新检测当前画布。"), { status: 409 });
      }
    }
    if (!site.adapter?.mediaDomains) await requirePublicSite(current, signal);
    await Promise.all([...pending]);
    ensureCurrent();
    if (overflow) throw Object.assign(new Error("画布数据超过 32 MB 或 1024 条响应，请拆分后导入"), { status: 413 });
    // 先核对项目和权限。预设平台与其他平台共用 Puppeteer 查询和 AI 规则。
    const project = await adapter?.read({ current, responses: responses.slice(), page });
    ensureCurrent();
    const key = assistant && JSON.stringify([assistant.providerId, assistant.modelId]);
    const history = key ? conversations.get(key) ?? [] : [];
    let readWarning = "";
    const saved = currentRule ?? await loadRule(current.origin).catch(() => {
      readWarning = "无法读取已保存的规则，请检查本机数据目录权限。";
      return undefined;
    });
    ensureCurrent();
    const ask = assistant ? async (summary: GraphSummary) => {
      ensureCurrent();
      const queries = await suggestRule(summary, assistant, { history, previous, project: project && canvasStats(project) }, signal);
      ensureCurrent();
      return queries;
    } : undefined;
    const hasPreview = !!assistant?.hasPreview && !!previous;
    let result = await detectGraph(page, { saved, suggest: ask, preferSaved: assistant?.preferSaved, hasPreview });
    ensureCurrent();
    // 有些平台用单个画布元素绘制内容。仍可在对话中查阅授权的项目数据，但没有可改写的页面定位器。
    const projectOnly = !result && !!project;
    if (!result && (project || hasPreview) && ask && !assistant?.preferSaved) {
      const empty = { nodes: [], edges: [] };
      const { reply, view } = parseQueries(await ask(empty), empty);
      result = { reply, view };
    }

    const remember = (canvas?: SourceCanvas) => {
      if (!key || !assistant || !result?.reply) return;
      const turn = { instruction: assistant.instruction.trim(), reply: result.reply, nodes: canvas?.nodes.length, edges: canvas?.edges.length };
      conversations.set(key, [...history.slice(-5), turn]);
    };
    if (result?.reply && !result.rule && (hasPreview || (!result.view && !projectOnly))) {
      remember();
      return { source: "ai", message: result.reply, view: result.view };
    }
    const visible = result?.canvas;
    const canvas = completeGraph(visible, project);
    if (!canvas) {
      const message = result ? "现有规则未匹配到可导入的内容。可在右侧选择模型，让 AI 调整规则。"
        : "未找到画布元素，请打开具体画布并等待加载完成。";
      throw Object.assign(new Error(message), { status: 422 });
    }
    const prepared = prepareCanvas(allowedMedia, canvas);
    if (readWarning) prepared.canvas.warnings.push(readWarning);
    if (visible && (result?.rule || result?.reused)) {
      const types = new Map(prepared.canvas.nodes.map(node => [node.id, node.kind]));
      const matched = visible.nodes.some(node => types.get(node.id) === node.kind);
      if (!matched || (visible.edges.length && !prepared.canvas.edges.length)) {
        if (result.rule) {
          throw Object.assign(new Error("新规则的节点或连线未能通过导入校验，已保留原规则。请调整后重试。"), { status: 422 });
        }
        previous = canvasStats(prepared.canvas);
        currentRule = undefined;
        return { ...prepared, source: "default", message: "已保存的规则与当前画布不匹配，可让 AI 重新检测。" };
      }
    }
    let notice = "";
    if (result?.rule) {
      ensureCurrent();
      try {
        await saveRule(current.origin, result.rule);
        notice = " 已保存此平台的规则。";
      } catch (error) {
        const reason = error instanceof Error ? error.message : "无法保存本机规则。";
        prepared.canvas.warnings.push(reason);
        notice = " 此次结果可预览，规则未保存。";
      }
      ensureCurrent();
      currentRule = result.rule;
    }
    previous = canvasStats(prepared.canvas);
    if (result?.reply) {
      remember(prepared.canvas);
      return { ...prepared, source: "ai", message: result.reply + notice, view: result.view };
    }
    if (result?.reused) return { ...prepared, source: "saved", message: "已复用平台规则，未调用 AI。" };
    const message = assistant ? "页面未提供可供 AI 调整的元素，已使用平台数据，未调用模型。"
      : saved ? "已保存的规则未能识别当前画布，已用常规检测。可在右侧让 AI 调整规则。" : "已完成常规检测。";
    return { ...prepared, source: "default", message };
  }
  return { read };
}
