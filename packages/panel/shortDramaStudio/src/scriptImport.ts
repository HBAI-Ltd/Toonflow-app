export type ImportedEpisode = { name: string; content: string };
export type ParsedEpisode = ImportedEpisode & { index: number };

const fileLimit = 10 * 1024 * 1024;

function decodeText(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le", { fatal: true }).decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be", { fatal: true }).decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("gb18030", { fatal: true }).decode(bytes);
  }
}

// ACT: 只读取普通 DOCX 的正文，不解包附件、图片和页眉。解压前和解压过程中都限制正文 XML 大小。
async function readDocumentXml(bytes: Uint8Array<ArrayBuffer>) {
  const view = new DataView(bytes.buffer);
  const word = (offset: number) => view.getUint16(offset, true);
  const dword = (offset: number) => view.getUint32(offset, true);
  const invalid = new Error("无法读取 DOCX，请检查文件是否损坏或加密");
  let end = bytes.length - 22;
  const minimum = Math.max(0, end - 65535);
  while (end >= minimum && (dword(end) !== 0x06054b50 || end + 22 + word(end + 20) !== bytes.length)) end--;
  if (end < minimum || dword(end + 4) || word(end + 8) !== word(end + 10)) throw invalid;
  const start = dword(end + 16);
  if (start + dword(end + 12) !== end) throw invalid;

  const decoder = new TextDecoder();
  let offset = start;
  for (let index = 0; index < word(end + 10); index++) {
    if (offset + 46 > end || dword(offset) !== 0x02014b50) throw invalid;
    const entry = offset;
    const nameLength = word(entry + 28);
    offset += 46 + nameLength + word(entry + 30) + word(entry + 32);
    if (offset > end) throw invalid;
    const name = decoder.decode(bytes.subarray(entry + 46, entry + 46 + nameLength));
    if (name !== "word/document.xml") continue;

    const method = word(entry + 10);
    const compressed = dword(entry + 20);
    const size = dword(entry + 24);
    const header = dword(entry + 42);
    if (word(entry + 8) & 1 || ![0, 8].includes(method) || header + 30 > start || dword(header) !== 0x04034b50
      || word(header + 8) !== method || word(header + 26) !== nameLength) throw invalid;
    const data = header + 30 + nameLength + word(header + 28);
    if (data + compressed > start || decoder.decode(bytes.subarray(header + 30, header + 30 + nameLength)) !== name) throw invalid;
    if (size > 20 * 1024 * 1024) throw new Error("DOCX 正文解压后超过 20 MB，请分批导入");
    let xml = bytes.subarray(data, data + compressed);
    if (method === 8) {
      let inflate: DecompressionStream;
      try { inflate = new DecompressionStream("deflate-raw"); }
      catch { throw new Error("当前环境无法解压 DOCX，请使用 TXT 或粘贴剧本"); }
      let remaining = size;
      const stream = new Blob([xml]).stream().pipeThrough(inflate).pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          remaining -= chunk.byteLength;
          if (remaining < 0) throw invalid;
          controller.enqueue(chunk);
        },
      }));
      try { xml = new Uint8Array(await new Response(stream).arrayBuffer()); }
      catch { throw invalid; }
    }
    if (xml.byteLength !== size) throw invalid;
    let crc = -1;
    for (const byte of xml) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    if ((~crc >>> 0) !== dword(entry + 16)) throw invalid;
    try { return new TextDecoder("utf-8", { fatal: true }).decode(xml); }
    catch { throw invalid; }
  }
  throw invalid;
}

function documentText(xml: string) {
  if (/<!DOCTYPE/i.test(xml)) throw new Error("不支持带文档类型声明的 DOCX");
  const document = new DOMParser().parseFromString(xml, "application/xml");
  const body = document.getElementsByTagNameNS("*", "body")[0];
  if (!body || document.getElementsByTagNameNS("*", "parsererror").length) throw new Error("DOCX 正文格式无效");
  const parts: string[] = [];
  for (const node of body.getElementsByTagNameNS(body.namespaceURI, "*")) {
    if (node.localName === "t") parts.push(node.textContent ?? "");
    else if (["p", "br", "cr"].includes(node.localName)) parts.push("\n");
    else if (node.localName === "tab") parts.push("\t");
  }
  return parts.join("").trim();
}

export async function readScript(file: File) {
  if (/\.doc$/i.test(file.name)) throw new Error("不支持旧版 .doc 格式，请转换为 .docx");
  if (!/\.(txt|docx)$/i.test(file.name)) throw new Error("请选择 TXT 或 DOCX 格式的文件");
  if (file.size > fileLimit) throw new Error("剧本文件不能超过 10 MB，请分批导入");
  const buffer = await file.arrayBuffer().catch(() => { throw new Error("文件读取失败，请检查访问权限并重新选择"); });
  const bytes = new Uint8Array(buffer);
  let text: string;
  if (/\.docx$/i.test(file.name)) text = documentText(await readDocumentXml(bytes));
  else {
    try { text = decodeText(bytes); }
    catch { throw new Error("无法识别剧本编码，请另存为 UTF-8 后重试"); }
  }
  if (!text.trim() || text.includes("\0")) throw new Error("未读取到有效正文，请检查文件内容或直接粘贴剧本");
  return text.replace(/\r\n?/g, "\n");
}

function episodeNumber(value: string) {
  const normalized = value.normalize("NFKC").replace(/两/g, "二").replace(/〇/g, "零");
  const decimal = normalized.replace(/[零一二三四五六七八九]/g, char => String("零一二三四五六七八九".indexOf(char)));
  const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
  let total = 0;
  let section = 0;
  let digits = "";
  for (const char of decimal) {
    if (/\d/.test(char)) digits += char;
    else if (char === "万") {
      total += (section + Number(digits) || 1) * 10000;
      section = 0;
      digits = "";
    } else if (units[char]) {
      section += Number(digits || 1) * units[char];
      digits = "";
    } else return NaN;
  }
  return total + section + Number(digits);
}

type Marker = { start: number; end: number; number: string; title?: string };

// ACT: 自定义和模型返回的规则只作为数据传给独立线程。限制单次解析为 3 秒、5000 处匹配，更长剧本可分批导入。
const ruleWorker = String.raw`
self.onmessage = ({ data: { text, rule } }) => {
  try {
    const literal = rule.match(/^\/(.*)\/([a-z]*)$/i);
    const flags = literal?.[2] || "";
    const expression = new RegExp(literal?.[1] ?? rule, flags.includes("g") ? flags : flags + "g");
    const markers = [];
    for (const match of text.matchAll(expression)) {
      if (!match[0] || !match[1]?.trim() || match[1].length > 32) throw new Error("分集规则的第一个捕获组需要匹配集数");
      if (markers.length >= 5000) throw new Error("匹配超过 5000 处，请调整规则或分批导入");
      const title = match[2]?.trim();
      let end = match.index + match[0].length;
      // 避免空白跨行或贪婪匹配时把正文当成集名，先行断言的捕获不计入已消耗字符。
      const titleOffset = title ? match[0].lastIndexOf(title) : -1;
      const isBody = title && (titleOffset < 0 || /[\r\n]/.test(match[0].trimStart()) || title.length > 80);
      if (isBody && titleOffset >= 0) end = match.index + titleOffset;
      markers.push({ start: match.index, end, number: match[1].trim(), title: isBody ? "" : title });
    }
    self.postMessage({ markers });
  } catch (error) {
    self.postMessage({ error: error instanceof SyntaxError ? "分集正则表达式格式有误" : error.message });
  }
};`;

async function customMarkers(text: string, rule: string, signal: AbortSignal) {
  if (rule.length > 2048) throw new Error("分集规则过长，请简化规则");
  const url = URL.createObjectURL(new Blob([ruleWorker], { type: "text/javascript" }));
  let worker: Worker | undefined;
  let timer: number | undefined;
  let onAbort: (() => void) | undefined;
  try {
    try { worker = new Worker(url); }
    catch { throw new Error("当前环境无法运行自定义分集规则，请使用默认规则"); }
    const parser = worker;
    return await new Promise<Marker[]>((resolve, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
      timer = window.setTimeout(() => reject(new Error("分集规则执行超时，请简化规则或分批导入")), 3000);
      parser.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data.markers);
      parser.onerror = () => reject(new Error("当前环境无法运行自定义分集规则，请使用默认规则"));
      parser.postMessage({ text, rule });
    });
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
    window.clearTimeout(timer);
    worker?.terminate();
    URL.revokeObjectURL(url);
  }
}

export async function splitScript(text: string, rule: string, signal: AbortSignal): Promise<ParsedEpisode[]> {
  signal.throwIfAborted();
  const markers: Marker[] = [];
  if (rule.trim()) {
    const matches = await customMarkers(text, rule.trim(), signal);
    if (!text.trim()) return [];
    if (!matches.length) throw new Error("该规则未匹配到剧集，请修改规则或清空后使用默认分集");
    markers.push(...matches);
  } else {
    if (!text.trim()) return [];
    // 默认只认行首的集标记，避免对白中提及后续集数时提前分集。标记后同一行的内容仍属于正文。
    const headings = /^[ \t\u3000]*(?:#{1,6}[ \t\u3000]+)?[【\[]?第[ \t\u3000]*([0-9０-９零〇一二两三四五六七八九十百千万]+)[ \t\u3000]*集[】\]]?/gm;
    for (const match of text.matchAll(headings)) {
      if (markers.length >= 5000) throw new Error("匹配超过 5000 处，请分批导入");
      markers.push({ start: match.index, end: match.index + match[0].length, number: match[1] });
    }
  }

  // 同一集号再次出现在对白中时保留原文，不把它作为下一集的起点。
  const seen = new Set<number>();
  const unique = markers.flatMap(marker => {
    const index = marker.number.length <= 32 ? episodeNumber(marker.number) : NaN;
    if (!Number.isSafeInteger(index)) throw new Error("无法识别集数，请检查第一个捕获组");
    if (seen.has(index)) return [];
    seen.add(index);
    return [{ ...marker, index }];
  });
  if (!unique.length) return [{ index: 1, name: "第1集", content: text.trim() }];
  return unique.map((marker, position) => {
    const prefix = position === 0 ? text.slice(0, marker.start).trim() : "";
    const body = text.slice(marker.end, unique[position + 1]?.start).trim();
    const name = `第${marker.index}集` + (marker.title ? " " + marker.title : "");
    return { index: marker.index, name, content: [prefix, body].filter(Boolean).join("\n") };
  }).sort((a, b) => a.index - b.index);
}
