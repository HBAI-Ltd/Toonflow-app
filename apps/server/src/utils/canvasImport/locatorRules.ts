import { z } from "zod";
import { canvasViews } from "@toonflow/contracts/canvasImport";
import type { Page } from "@toonflow/tool-browser/host";
import type { GraphSummary } from "./detectGraph";
import type { PlatformRule } from "./ruleStore";

// Puppeteer 的 CSS 查询在当前标签页只读执行。
// 类名和属性名只保留在本机，模型只能通过编号组合候选定位器。
export type Locator = { selector: string; attributes: readonly string[] };

export function makeLocator(className: string | undefined, ...attributes: string[]): Locator {
  if ((className && !/^[a-zA-Z_][\w-]{0,63}$/.test(className))
    || !attributes.every(name => /^(?:id|source|target|aria-label|data-[a-z][a-z0-9_-]{0,55})$/.test(name))) {
    throw Object.assign(new Error("页面中的定位属性无效，请重新检测。"), { status: 422 });
  }
  const selector = (className ? "." + className : "") + [...new Set(attributes)].map(name => "[" + name + "]").join("");
  return { selector, attributes };
}

export type LocatorGroup = { locator: Locator; expected: string[][] };
export type QuerySelection = { nodes: Set<number>; edges: Set<number> };

// 编号仅对一次采集有效。保存可复用的属性和选择器，下次针对新页面重新匹配。
export function platformQueries(summary: GraphSummary, nodes: LocatorGroup[], edges: LocatorGroup[]) {
  function matches(a: Locator, b: Locator) {
    return a.selector === b.selector && a.attributes.length === b.attributes.length && a.attributes.every((key, i) => key === b.attributes[i]);
  }
  function restore(rule?: PlatformRule) {
    const selection: QuerySelection = { nodes: new Set(), edges: new Set() };
    let hit = false;
    nodes.forEach(({ locator }, i) => {
      const group = summary.nodes[i]!;
      const saved = rule?.nodes.find(item => item.kind === group.kind && matches(item, locator));
      if (saved && !saved.exclude) hit = true;
      if (saved ? !saved.exclude : group.known) selection.nodes.add(i);
    });
    edges.forEach(({ locator }, i) => {
      const saved = rule?.edges.find(item => matches(item, locator));
      if (saved ? !saved.exclude : summary.edges[i]?.known) selection.edges.add(i);
    });
    return { selection, hit };
  }
  function serialize(selection: QuerySelection): PlatformRule {
    const copy = ({ locator }: LocatorGroup) => ({ selector: locator.selector, attributes: [...locator.attributes] });
    return {
      nodes: nodes.map((group, i) => ({ ...copy(group), kind: summary.nodes[i]!.kind, exclude: selection.nodes.has(i) ? undefined : true })),
      edges: edges.map((group, i) => ({ ...copy(group), exclude: selection.edges.has(i) ? undefined : true })),
    };
  }
  return { restore, serialize };
}

// 用编号替代站点自定义类名和属性名。模型可以生成 page.$$(...)，不能构造页面脚本、跳转或访问表单。
export function queryHints(summary: GraphSummary) {
  return {
    nodes: summary.nodes.map(group => ({
      ...group, selector: ".node" + group.index + "[" + (group.identity === "custom" ? "data-key" : group.identity) + "]",
    })),
    edges: summary.edges.map(group => {
      const source = group.source === "custom" ? "data-from" : group.source;
      const target = group.target === "custom" ? "data-to" : group.target;
      return { ...group, selector: ".edge" + group.index + "[" + source + "]" + (target === source ? "" : "[" + target + "]") };
    }),
  };
}

const expressions = z.array(z.string().max(180)).max(64);
const querySchema = z.strictObject({
  reply: z.string().trim().min(1).max(1000), nodes: expressions, edges: expressions, view: z.enum(canvasViews).optional(),
});

export function parseQueries(value: unknown, summary: GraphSummary) {
  const result = querySchema.safeParse(value);
  const invalid = () => Object.assign(new Error("AI 生成的查询规则无效，已停止检测。"), { status: 422 });
  if (!result.success || (!result.data.nodes.length && result.data.edges.length)) throw invalid();
  const hints = queryHints(summary);
  function resolve(expressions: string[], candidates: { selector: string }[]) {
    const selected = new Set<number>();
    for (const text of expressions) {
      const match = /^(?:await\s+)?page\.\$\$\(\s*(["'])([^"']+)\1\s*\);?$/.exec(text.trim());
      const index = candidates.findIndex(candidate => candidate.selector === match?.[2]);
      if (index < 0 || selected.has(index)) throw invalid();
      selected.add(index);
    }
    return selected;
  }
  return { reply: result.data.reply, view: result.data.view, nodes: resolve(result.data.nodes, hints.nodes), edges: resolve(result.data.edges, hints.edges) };
}

type Element = { matches(selector: string): boolean; getAttribute(name: string): string | null };

// 用 $$eval 批量读取节点编号和连线两端。只接收首次快照中可见的元素。
export async function runQueries(page: Page, groups: LocatorGroup[]) {
  if (groups.length > 256) throw Object.assign(new Error("页面元素类型过多，请缩小画布范围后再试。"), { status: 413 });
  const selectors = [...new Set(groups.map(group => group.locator.selector))];
  const graph = await page.$$eval(selectors.join(","), (elements: Element[], groups) => {
    if (!elements.length || elements.length > 16000) return;
    const ids: string[] = [];
    const edges: { source: string; target: string }[] = [];
    for (const { locator, expected } of groups) {
      const missing = new Set(expected.map(pair => JSON.stringify(pair)));
      for (const element of elements) {
        if (!element.matches(locator.selector)) continue;
        let values = locator.attributes.map(name => element.getAttribute(name)?.trim() ?? "");
        if (locator.attributes[0] === "aria-label") {
          const match = /^Edge from (\S+) to (\S+)/i.exec(values[0]!);
          if (!match) continue;
          values = [match[1]!, match[2]!];
        }
        if (!missing.delete(JSON.stringify(values))) continue;
        if (values.length === 1) ids.push(values[0]!);
        else edges.push({ source: values[0]!, target: values[1]! });
        if (!missing.size) break;
      }
      if (missing.size) return;
    }
    return { ids, edges };
  }, groups);
  if (!graph) throw Object.assign(new Error("画布内容已变化，请重新检测。"), { status: 409 });
  return graph;
}
