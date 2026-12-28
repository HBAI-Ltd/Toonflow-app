import DOMPurify from "dompurify";
import { marked, Renderer } from "marked";
export { loadMarkdownImage, resolveMarkdownPath } from "@toonflow/node-shared/markdownImage";

export interface MarkdownFiles {
  read(path: string): Promise<ArrayBuffer>;
  acquireUrl?(path: string, mimeType?: string): { url: Promise<string>; release(): void };
  mkdir?(path: string): Promise<void>;
  write?(path: string, content: string | Blob | ArrayBuffer, exclusive?: boolean, signal?: AbortSignal): Promise<void>;
}

export interface MarkdownProps {
  modelValue: string;
  path?: string;
  files?: MarkdownFiles;
  active?: boolean;
  readonly?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  openFile?: (path: string) => Promise<void>;
  writeClipboardText?: (text: string) => Promise<void>;
}

function protectHtmlCode(text: string) {
  if (!/<pre\b/i.test(text)) return text;
  const source = text.replace(/\r\n?/g, "\n");
  const segments: string[] = [];
  const closing = /<\/pre\s*>/gi;
  let position = 0;
  let copied = 0;
  for (const token of marked.lexer(source, { gfm: true })) {
    const start = source.indexOf(token.raw, position);
    if (start < 0) continue;
    position = start + token.raw.length;
    if (token.type !== "html") continue;
    for (const opening of token.raw.matchAll(/<pre\b[^>]*>/gi)) {
      const from = start + opening.index;
      if (from < copied) continue;
      closing.lastIndex = from + opening[0].length;
      const end = closing.exec(source);
      if (!end) continue;
      const to = end.index + end[0].length;
      segments.push(source.slice(copied, from), source.slice(from, to).replaceAll("\n", "&#10;"));
      copied = to;
    }
  }
  // ACT: 只保护顶层 HTML token 内开始的 pre；代码围栏及引用代码中的字面 HTML 不参与转换。
  return segments.length ? segments.join("") + source.slice(copied) : text;
}

export function markdownDom(text: string) {
  const renderer = new Renderer();
  const renderCode = renderer.code;
  renderer.code = function(token) { return renderCode.call(this, token).replace("<pre>", `<pre data-markdown-trim="${!token.text.endsWith("\n")}">`); };
  const dom = DOMPurify.sanitize(marked.parse(protectHtmlCode(text), { async: false, gfm: true, renderer }), {
    RETURN_DOM: true, USE_PROFILES: { html: true }, FORBID_TAGS: ["style", "form"],
  }) as HTMLElement;
  for (const element of dom.querySelectorAll<HTMLElement>("[style]")) {
    const alignment = element.style.textAlign;
    element.removeAttribute("style");
    if (["left", "center", "right", "justify"].includes(alignment)) element.style.textAlign = alignment;
  }
  for (const link of dom.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    link.rel = "noopener noreferrer";
    if (/^https?:/i.test(link.getAttribute("href") || "")) link.target = "_blank";
  }
  return dom;
}
