import { parse } from "@babel/parser";
import { z } from "zod";

export const panelNameSchema = z.string().regex(/^[a-z][a-zA-Z0-9]{0,89}$/)
  .refine(name => !Object.hasOwn(Object.prototype, name) && !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(name));

export const panelMetadataSchema = z.object({
  name: panelNameSchema,
  displayName: z.string().trim().min(1),
  version: z.string().trim().min(1).max(256),
  author: z.string().default(""),
  readme: z.string().default(""),
  github: z.string().refine(value => {
    if (!value) return true;
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return url.origin === "https://github.com" && !url.username && !url.password;
  }).default(""),
});

export function panelNameFromFile(fileName: string) {
  if (!fileName.endsWith(".panel.js")) return;
  return panelNameSchema.safeParse(fileName.slice(0, -9)).data;
}

export function parsePanel(source: string, name: string) {
  const header = /^\/\*! toonflowPanel:([^\r\n]*) \*\/(?:\r?\n|$)/.exec(source);
  try {
    const panel = panelMetadataSchema.parse(JSON.parse(header?.[1] ?? ""));
    if (panel.name === name) return panel;
  } catch (cause) {
    throw Object.assign(new Error("面板声明无效，请使用面板脚手架重新构建", { cause }), { status: 400 });
  }
  throw Object.assign(new Error("面板名称与文件名不一致"), { status: 400 });
}

export function validatePanelSource(source: string, name: string) {
  const panel = parsePanel(source, name);
  let syntax: ReturnType<typeof parse>;
  try { syntax = parse(source, { sourceType: "script", attachComment: false }); }
  catch (cause) { throw Object.assign(new Error("面板脚本语法无效", { cause }), { status: 400 }); }
  // 脚手架输出 toonflowPanels.<名称> 赋值。静态检查语法树，安装时不执行插件代码。
  const pending: unknown[] = [syntax.program];
  while (pending.length) {
    const value = pending.pop();
    if (!value || typeof value !== "object") continue;
    const node = value as Record<string, unknown>;
    if (node.type === "AssignmentExpression" && node.operator === "=") {
      const left = node.left as { type: string; computed?: boolean; property?: { name?: string }; object?: typeof node };
      const parent = left.object;
      if (left.type === "MemberExpression" && !left.computed && left.property?.name === name
        && parent?.type === "MemberExpression" && !parent.computed && (parent.property as { name?: string }).name === "toonflowPanels") return panel;
    }
    for (const [key, child] of Object.entries(node)) {
      if (key !== "loc" && key !== "extra" && child && typeof child === "object") pending.push(child);
    }
  }
  throw Object.assign(new Error("面板脚本未导出对应的组件，请使用面板脚手架重新构建"), { status: 400 });
}
