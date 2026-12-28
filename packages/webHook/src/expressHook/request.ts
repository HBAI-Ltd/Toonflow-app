import { Buffer } from "buffer/";
import { parse } from "qs";
import type { BrowserResponse } from "./response";
import type { Handler } from "./router";

// 现有路由只订阅无参数的 aborted、close、finish 和 drain。
export class StreamEvents extends EventTarget {
  destroyed = false;
  on(name: string, listener: () => void) { this.addEventListener(name, listener); return this; }
  once(name: string, listener: () => void) { this.addEventListener(name, listener, { once: true }); return this; }
  off(name: string, listener: () => void) { this.removeEventListener(name, listener); return this; }
  emit(name: string) { this.dispatchEvent(new Event(name)); }
}

// Windows 从磁盘打开时，/api 会解析为 file:///C:/api，盘符不属于路由。
export function requestPath(url: URL) {
  return url.protocol === "file:" ? url.pathname.replace(/^\/[a-z]:\//i, "/") : url.pathname;
}

function fields(params: URLSearchParams) {
  const values: Record<string, string | string[]> = Object.create(null);
  for (const [name, value] of params) {
    const current = values[name];
    if (current === undefined) values[name] = value;
    else if (Array.isArray(current)) current.push(value);
    else values[name] = [current, value];
  }
  return values;
}

export class BrowserRequest extends StreamEvents {
  socket = new StreamEvents();
  aborted = false;
  baseUrl = "";
  params: Record<string, string | string[]> = {};
  body?: unknown;
  res?: BrowserResponse;
  hostname: string;
  protocol: string;
  url: string;
  originalUrl: string;
  headers: Record<string, string>;
  constructor(public source: Request, public app: { locals: Record<string, unknown> }) {
    super();
    const url = new URL(source.url);
    this.hostname = url.hostname;
    this.protocol = url.protocol.slice(0, -1);
    this.originalUrl = this.url = requestPath(url) + url.search;
    this.headers = { ...Object.fromEntries(source.headers), host: url.host };
    // 浏览器在真正发送时才填入 Referer。只对当前页面发起的同源请求补来源，不伪造跨站或匿名请求的身份。
    if (source.referrer && source.referrerPolicy !== "no-referrer" && !this.headers.referer) {
      if (source.referrer !== "about:client") this.headers.referer = source.referrer;
      else if (typeof window !== "undefined" && url.origin === window.location.origin) this.headers.referer = url.origin + "/";
    }
  }
  get method() { return this.source.method; }
  get path() { return this.url.split("?", 1)[0]!; }
  get query() { return fields(new URLSearchParams(this.url.slice(this.path.length))); }
  get(name: string) {
    const key = name.toLowerCase();
    return this.headers[key === "referrer" ? "referer" : key];
  }
  is(type: string) {
    const actual = this.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    return actual && (type === actual || type === "*/*" || (type.endsWith("/*") && actual.startsWith(type.slice(0, -1)))) ? actual : false;
  }
}

type BodyOptions = {
  limit?: string | number;
  type?: string | string[] | ((req: BrowserRequest) => boolean);
  extended?: boolean;
};

function byteLimit(limit: string | number) {
  if (typeof limit === "number" && Number.isSafeInteger(limit) && limit >= 0) return limit;
  const match = /^(\d+(?:\.\d+)?)\s*([kmg]?)b?$/i.exec(String(limit));
  if (!match) throw new TypeError("无效的请求体大小限制");
  const units = ["", "k", "m", "g"];
  const size = Math.floor(Number(match[1]) * 1024 ** units.indexOf(match[2]!.toLowerCase()));
  if (!Number.isSafeInteger(size)) throw new TypeError("无效的请求体大小限制");
  return size;
}

async function readBody(source: Request, limit: number) {
  const tooLarge = () => Object.assign(new Error("请求体过大"), { status: 413, type: "entity.too.large", limit });
  if (Number(source.headers.get("content-length")) > limit) throw tooLarge();
  const reader = source.body!.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  source.signal.addEventListener("abort", cancel, { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        cancel();
        throw tooLarge();
      }
      chunks.push(value);
    }
  } finally {
    source.signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
  source.signal.throwIfAborted();
  const bytes = Buffer.alloc(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export function bodyParser(contentType: string, kind: "json" | "text" | "raw" | "urlencoded") {
  return ({ limit = "100kb", type = contentType, extended = false }: BodyOptions = {}): Handler => {
    const maxBytes = byteLimit(limit);
    return async (req, _res, next) => {
      const { source } = req;
      if (!source.body || source.bodyUsed) return next();
      const matches = typeof type === "function" ? type(req) : [type].flat().some(value => req.is(value));
      if (!matches) return next();
      if ((req.get("content-encoding") ?? "identity") !== "identity") {
        return next(Object.assign(new Error("不支持压缩请求体"), { status: 415, type: "encoding.unsupported" }));
      }
      try {
        const bytes = await readBody(source, maxBytes);
        if (kind === "raw") req.body = bytes;
        else {
          const text = new TextDecoder().decode(bytes);
          if (kind === "text") req.body = text;
          if (kind === "urlencoded") req.body = extended ? parse(text) : fields(new URLSearchParams(text));
          if (kind === "json") {
            if (text && !/^\s*[\[{]/.test(text)) throw new SyntaxError();
            req.body = text ? JSON.parse(text) : {};
          }
        }
      } catch (error) {
        if (error instanceof SyntaxError) return next(Object.assign(new Error("请求内容的格式不正确"), { status: 400, type: "entity.parse.failed" }));
        return next(error);
      }
      next();
    };
  };
}
