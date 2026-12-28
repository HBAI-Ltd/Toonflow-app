import type { PanelPromptPart } from "@toonflow/panel-scaffold/runtime";

export const referenceLimit = 9;

export function hasMention(html: string, matches: (id: string) => boolean) {
  if (!html) return false;
  const template = document.createElement("template");
  template.innerHTML = html;
  return Array.from(template.content.querySelectorAll("m")).some(item => matches(item.id));
}

export function promptParts(html: string) {
  // 仅在隔离的模板内容中解析，不挂载模型生成的标签或加载其中的资源。
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const item of template.content.querySelectorAll("m, br, p")) {
    if (item.tagName === "M") item.replaceChildren();
    else if (item.tagName === "BR") item.replaceWith("\n");
    else item.append("\n");
  }
  const parts: PanelPromptPart[] = [];
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) text += node.nodeValue;
    else if (node.nodeName === "M") {
      if (text) parts.push(text);
      text = "";
      parts.push({ referenceId: (node as Element).id });
    }
  }
  if (text) parts.push(text);
  return parts;
}

export function replaceMentions(html: string, resolve: (id: string) => string) {
  return promptParts(html).map(part => typeof part === "string" ? part : resolve(part.referenceId)).join("").trim();
}

