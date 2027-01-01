import type { Page } from "@toonflow/tool-browser/host";
import { flowEdges, flowPosition, kind, num } from "../parse";
import type { Adapter, SourceNode } from "../types";

type NodeHandle = Awaited<ReturnType<Page["$$"]>>[number];
const nodeIdPattern = /^[\w-]{1,128}$/;

// 选中节点时 Seko 只修改 nodeId。保留画布、其他查询参数、顺序和哈希的校验。
function viewKey(url: URL) {
  if (url.origin !== "https://seko.sensetime.com" || url.username || url.password || url.pathname !== "/infinite-canvas") return;
  const copy = new URL(url.href);
  const query = copy.searchParams;
  if (new Set(query.keys()).size !== query.size || !/^[1-9]\d{0,19}$/.test(query.get("canvasId") ?? "")) return;
  if (query.has("nodeId") && !nodeIdPattern.test(query.get("nodeId")!)) return;
  query.delete("nodeId");
  return copy.href;
}

function sameView(previous: URL, current: URL) {
  const key = viewKey(previous);
  return key !== undefined && key === viewKey(current);
}

// 节点编辑器挂在画布外。只选中根节点，不点击播放器、生成按钮或其他子控件。
function readPrompt(element: NodeHandle, id: string, href: string, key: string) {
  return element.evaluate(async (el, id, href, key) => {
    const doc = el.ownerDocument;
    const view = doc.defaultView;
    const current = () => el.isConnected && el.getAttribute("data-id") === id;
    const selected = () => doc.querySelectorAll(".react-flow__node.selected");
    const editor = () => {
      let found;
      for (const field of doc.querySelectorAll('[data-slate-editor="true"][contenteditable="true"][role="textbox"]')) {
        if (field.closest("footer,aside,[hidden],[aria-hidden=true]") || !field.getClientRects().length
          || !field.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        if (found) return;
        found = field;
      }
      return found;
    };
    if (!view || !current() || doc.location.href !== href || !el.matches("div.react-flow__node")
      || !el.getClientRects().length || selected().length > 1) return;
    const active = selected()[0] === el;
    const previous = active ? undefined : editor();
    // 切换选择后旧编辑器可能继续显示一段时间。复用同一个编辑器时等待正文更新。
    let refreshed = false;
    const observer = new view.MutationObserver(() => { refreshed = true; });
    if (previous) observer.observe(previous, { childList: true, characterData: true, subtree: true });
    try {
      if (!active) el.click();
      let last: string | undefined;
      for (let attempt = 0; attempt < 10; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 120));
        if (!current()) return;
        const url = new URL(doc.location.href);
        const ids = url.searchParams.getAll("nodeId");
        url.searchParams.delete("nodeId");
        if (url.href !== key || ids.length > 1) return;
        const selection = selected();
        if (ids[0] !== id || selection.length !== 1 || selection[0] !== el) {
          if (selection.length > 1 || last !== undefined) return;
          continue;
        }
        const field = editor();
        if (!field || (field === previous && !refreshed)) continue;
        const lines: string[] = [];
        for (const block of field.children) {
          let line = "";
          for (const span of block.querySelectorAll("[data-slate-string]")) {
            if (!span.closest("[data-slate-placeholder],[data-slate-zero-width]")) line += span.textContent ?? "";
          }
          lines.push(line);
        }
        const text = lines.join("\n").trim();
        if (!text && !field.querySelector("[data-slate-zero-width],[data-slate-placeholder]")) continue;
        if (text === last) return text;
        last = text;
      }
    } finally {
      observer.disconnect();
    }
  }, id, href, key);
}

async function readPlayer(element: NodeHandle, id: string, href: string, type: "video" | "audio") {
  // 后台页可能收不到浏览器指针事件，仅在目标节点内通知播放器悬停，不激活标签页。
  const hidden = await element.evaluate((el, id, href) => {
    const doc = el.ownerDocument;
    const view = doc.defaultView;
    if (!view || !el.isConnected || doc.location.href !== href || el.getAttribute("data-id") !== id) return;
    if (!doc.hidden) return false;
    const box = el.getBoundingClientRect();
    const child = doc.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    const target = child && el.contains(child) && !child.closest("button,a,input,textarea,[contenteditable=true]") ? child : el;
    target.dispatchEvent(new view.MouseEvent("mouseover", { bubbles: true, view }));
    target.dispatchEvent(new view.MouseEvent("mouseenter", { view }));
    return true;
  }, id, href);
  if (hidden === undefined) return;
  if (!hidden) await element.hover().catch(() => undefined);
  const selector = `${type}[src]:not([src=""]), ${type} source[src]:not([src=""])`;
  const player = await element.waitForSelector(selector, { timeout: 2500 }).catch(() => null);
  if (!player) return;
  try {
    return await player.evaluate(el => el.currentSrc || el.src);
  } finally {
    await player.dispose();
  }
}

// 仅撤回本次检测产生的单选。若用户已经切换画布或改选其他节点，保留其操作。
async function restoreSelection(page: Page, key: string, previous: string | null, last: { element: NodeHandle; id: string }) {
  const url = new URL(page.url());
  if (previous === last.id || viewKey(url) !== key || url.searchParams.get("nodeId") !== last.id) return;
  await last.element.evaluate((el, href, previous, id) => {
    if (!el.isConnected || el.ownerDocument.location.href !== href || el.getAttribute("data-id") !== id) return;
    const selection = el.ownerDocument.querySelectorAll(".react-flow__node.selected");
    if (selection.length !== 1 || selection[0] !== el) return;
    const root = el.closest(".react-flow");
    const targets = root?.querySelectorAll(previous ? `div.react-flow__node[data-id="${previous}"]` : "div.react-flow__pane");
    if (targets?.length === 1 && targets[0].getClientRects().length) targets[0].click();
  }, url.href, previous, last.id);
}

const adapter: Adapter = {
  mediaDomains: ["sensetime.com", "seko-prod.oss-cn-shenzhen.aliyuncs.com"],
  sameView,
  // 只读取页面已展示的内容，视频节点在悬停后才挂载播放器。
  accept: () => false,
  async read({ page, current: source }) {
    const key = viewKey(source);
    if (!key) return;
    const previous = source.searchParams.get("nodeId");
    const selected = await page.$$eval(".react-flow__node.selected", els => els.map(el => el.getAttribute("data-id")));
    const canSelect = previous ? selected.length === 1 && selected[0] === previous : selected.length === 0;
    let last: { element: NodeHandle; id: string } | undefined;
    const elements = await page.$$(".react-flow__node[data-id]");
    if (!elements.length) return;
    const nodes: SourceNode[] = [];
    const warnings: string[] = [];
    let missed = 0;
    // 为逐个预览和加载播放器留出时间。
    const deadline = Date.now() + 35000;
    try {
      for (const element of elements) {
        if (viewKey(new URL(page.url())) !== key) return;
        if (Date.now() > deadline) {
          throw Object.assign(new Error("Seko 媒体加载超时，请缩小画布范围后重试"), { status: 408 });
        }
        const info = await element.evaluate(el => {
          const image = el.querySelector("img");
          const style = el.ownerDocument.defaultView?.getComputedStyle(el);
          return {
            id: el.getAttribute("data-id") ?? "", type: /react-flow__node-([\w-]+)/.exec(el.className)?.[1],
            transform: el.style.transform || style?.transform || "",
            width: el.style.width || style?.width, height: el.style.height || style?.height,
            name: el.querySelector(".infinite-canvas-node-header")?.textContent?.trim(),
            text: (el.querySelector("textarea")?.value ?? el.querySelector('[contenteditable="true"],.ProseMirror')?.textContent)?.trim(),
            image: image?.currentSrc || image?.src,
          };
        });
        const type = kind(info.type);
        if (!type) {
          warnings.push("已跳过 Seko 中无法识别的节点");
          continue;
        }
        let prompt: string | undefined;
        if (type === "image" || type === "video") {
          const href = page.url();
          if (viewKey(new URL(href)) !== key) return;
          if (canSelect && nodeIdPattern.test(info.id)) {
            last = { element, id: info.id };
            prompt = await readPrompt(element, info.id, href, key);
          }
          if (prompt === undefined) missed++;
        }
        let asset = type === "image" ? info.image : undefined;
        if (type === "video" || type === "audio") {
          const href = page.url();
          if (viewKey(new URL(href)) !== key) return;
          asset = await readPlayer(element, info.id, href, type);
          if (!asset) warnings.push("部分播放器无法预览，请在画布中定位到对应节点后重新读取。");
        }
        nodes.push({
          id: info.id, kind: type, ...flowPosition(info.transform), name: info.name, asset,
          width: num(info.width), height: num(info.height), text: type === "text" ? info.text : undefined, prompt: prompt || undefined,
        });
      }
    } finally {
      if (last && !page.isClosed()) {
        await restoreSelection(page, key, previous, last).catch(() => warnings.push("未能恢复 Seko 画布的原选中状态。"));
      }
      await Promise.allSettled(elements.map(element => element.dispose()));
    }
    if (viewKey(new URL(page.url())) !== key) return;
    const edges = await flowEdges(page, warnings);
    if (missed) warnings.push(`Seko 有 ${missed} 个节点无法确认对应的提示词编辑器，请在画布中单选节点后重新检测。`);
    warnings.push("Seko 只导入页面已加载的节点和连线，未展示的提示词和历史版本不会导入。");
    return { nodes, edges, warnings };
  },
};

export default adapter;
