export type MarkdownBlockState = {
  partialLine: string;
  activeStart: number;
  scanPosition: number;
  inFence?: FenceState;
  mathStart?: number;
  inHtmlComment?: boolean;
  htmlTags: string[];
  complexStructure?: ComplexStructure;
  pendingBoundary?: number;
};

type ComplexStructure = "list" | "quote" | "indent";

export type FenceState = {
  marker: "`" | "~";
  length: number;
};

export type MarkdownBlockResult = {
  ranges: [start: number, end: number][];
  activeStart: number;
  activeEnd: number;
  done: boolean;
};

function fenceMarker(line: string): FenceState | undefined {
  const match = /^ {0,3}(`{3,}|~{3,})/.exec(line);
  return match ? { marker: match[1]![0] as FenceState["marker"], length: match[1]!.length } : undefined;
}

function isFenceClose(line: string, fence: FenceState) {
  const match = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
  return !!match && match[1]![0] === fence.marker && match[1]!.length >= fence.length;
}

function getComplexStructure(line: string): ComplexStructure | undefined {
  if (/^ {0,3}(?:[-+*]|\d+[.)])(?:\s+|$)/.test(line)) return "list";
  if (/^ {0,3}>/.test(line)) return "quote";
  if (/^ {4}/.test(line)) return "indent";
}

const voidHtmlTags = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

function updateHtmlTags(line: string, htmlTags: string[]) {
  // ACT: 只从独占一行的块标签开始跟踪，正文、行内代码和 Promise<T> 不开启 HTML 块。
  if (!htmlTags.length && !/^ {0,3}<(?:[a-z]|[A-Za-z][A-Za-z0-9-]+)(?:\s[^<>]*)?>\s*$/.test(line)) return;
  if (htmlTags.length && !/^\s*</.test(line) && !/<\/[a-z][\w-]*>\s*$/i.test(line)) return;
  const tagPattern = /<\/?([A-Za-z][A-Za-z0-9-]*)(?:\s[^<>]*?)?\/?>/g;
  for (const match of line.matchAll(tagPattern)) {
    const tag = match[1]!.toLowerCase();
    const closing = match[0]!.startsWith("</");
    if (closing) {
      const index = htmlTags.lastIndexOf(tag);
      if (index >= 0) htmlTags.length = index;
    } else if (!match[0]!.endsWith("/>") && !voidHtmlTags.has(tag)) {
      htmlTags.push(tag);
    }
  }
}

export function createMarkdownBlockState(): MarkdownBlockState {
  return { partialLine: "", activeStart: 0, scanPosition: 0, htmlTags: [] };
}

export function appendMarkdownBlocks(state: MarkdownBlockState, delta: string, done = false): MarkdownBlockResult {
  // 主线程保留原文，切块只需保留上次未读完的行和相对于原文的位置。
  const activeEnd = state.scanPosition + state.partialLine.length + delta.length;
  const ranges: MarkdownBlockResult["ranges"] = [];
  let cursor = 0;
  let lineStart = state.scanPosition;
  let fence = state.inFence;
  const htmlTags = state.htmlTags;
  let complexStructure = state.complexStructure;
  // 空行先暂存，等下一行确认是否真的开始了新的段落。
  let pendingBoundary = state.pendingBoundary;

  const flushBoundary = (boundary: number) => {
    ranges.push([state.activeStart, boundary]);
    state.activeStart = boundary;
    complexStructure = undefined;
  };

  while (lineStart < activeEnd) {
    const newline = delta.indexOf("\n", cursor);
    if (newline < 0 && !done) {
      state.partialLine += delta.slice(cursor);
      break;
    }
    const next = newline < 0 ? delta.length : newline + 1;
    const line = state.partialLine + delta.slice(cursor, next);
    state.partialLine = "";
    cursor = next;
    const end = lineStart + line.length;
    const marker = fenceMarker(line);
    if (fence) {
      if (isFenceClose(line, fence)) fence = undefined;
    } else if (state.inHtmlComment) {
      if (line.includes("-->")) state.inHtmlComment = false;
    } else if (state.mathStart !== undefined) {
      if (/^ {0,3}\$\$\s*$/.test(line)) state.mathStart = undefined;
      // 紧跟空行的独立标记视为正文；已有公式内容时保留内部空行。
      else if (lineStart === state.mathStart && !line.trim()) {
        state.mathStart = undefined;
        pendingBoundary = end;
      }
    } else if (marker && !htmlTags.length) {
      if (pendingBoundary !== undefined) {
        flushBoundary(pendingBoundary);
        pendingBoundary = undefined;
      }
      fence = marker;
    } else {
      if (!line.trim()) {
        if (!htmlTags.length) pendingBoundary = end;
        lineStart = end;
        continue;
      }
      const lineStructure = getComplexStructure(line);
      if (pendingBoundary !== undefined) {
        const continuesComplex = complexStructure === lineStructure
          || (complexStructure === "list" && /^\s/.test(line));
        if (!complexStructure || !continuesComplex) flushBoundary(pendingBoundary);
        pendingBoundary = undefined;
      }
      if (!htmlTags.length && /^ {0,3}\$\$\s*$/.test(line)) state.mathStart = end;
      else if (/^ {0,3}<!--/.test(line)) state.inHtmlComment = !line.includes("-->");
      else updateHtmlTags(line, htmlTags);
      if (lineStructure) complexStructure ??= lineStructure;
    }
    lineStart = end;
  }

  if (done) {
    if (activeEnd > state.activeStart) flushBoundary(activeEnd);
    pendingBoundary = undefined;
  }
  state.scanPosition = lineStart;
  state.inFence = fence;
  state.complexStructure = complexStructure;
  state.pendingBoundary = pendingBoundary;
  return { ranges, activeStart: state.activeStart, activeEnd, done };
}
