import { getBrowserFile } from "../fileHook";
import { getMediaMimeType } from "@toonflow/node-shared/mediaTypes";
import { StreamEvents, type BrowserRequest } from "./request";

const encoder = new TextEncoder();
type Chunk = string | Uint8Array | ArrayBuffer;
type FileOptions = { root?: string; dotfiles?: "allow" | "deny" | "ignore" };

function filePath(path: string, options: FileOptions) {
  const { root } = options;
  const target = root === undefined ? path : `${root.replace(/\/+$/, "")}/${path}`;
  if (!target.startsWith("/") || (root !== undefined && (!root || path.startsWith("/"))) ||
    /[\\:\0]/.test(target) || target.split("/").includes("..")) {
    throw Object.assign(new Error("文件路径无效"), { status: 403 });
  }
  if (options.dotfiles !== "allow" && path.split("/").some(part => part.startsWith("."))) {
    throw Object.assign(new Error("无法访问隐藏文件"), { status: options.dotfiles === "deny" ? 403 : 404 });
  }
  return target;
}

export class BrowserResponse extends StreamEvents {
  locals = Object.create(null);
  statusCode = 200;
  headersSent = false;
  writableEnded = false;
  writableNeedDrain = false;
  private headers = new Headers();
  private stream?: ReadableStreamDefaultController<Uint8Array>;
  private result = Promise.withResolvers<Response>();

  constructor(public req: BrowserRequest) {
    super();
    req.res = this;
    req.source.signal.addEventListener("abort", this.abort, { once: true });
  }

  get response() { return this.result.promise; }
  get socket() { return this.req.socket; }
  get writableFinished() { return this.writableEnded; }
  status(code: number) {
    if (!Number.isInteger(code) || code < 200 || code > 599) throw new RangeError("无效的响应状态码");
    this.statusCode = code;
    return this;
  }
  set(name: string | Record<string, string>, value?: string) {
    if (this.headersSent) throw new Error("响应头已经发送");
    if (typeof name === "string") this.headers.set(name, String(value));
    else for (const [key, item] of Object.entries(name)) this.headers.set(key, item);
    return this;
  }
  setHeader(name: string, value: string) { return this.set(name, value); }
  getHeader(name: string) { return this.headers.get(name) ?? undefined; }
  get(name: string) { return this.getHeader(name); }
  type(value: string) { return this.set("Content-Type", value); }
  vary(name: string) { this.headers.append("Vary", name); return this; }
  json(value: unknown) {
    if (!this.headers.has("Content-Type")) this.type("application/json; charset=utf-8");
    return this.end(JSON.stringify(value));
  }
  sendStatus(code: number) { return this.status(code).type("text/plain; charset=utf-8").send(String(code)); }
  send(value?: unknown): this {
    if (value === undefined || value === null) return this.end();
    if (typeof value !== "string" && !(value instanceof Uint8Array) && !(value instanceof ArrayBuffer)) return this.json(value);
    if (!this.headers.has("Content-Type")) this.type(typeof value === "string" ? "text/html; charset=utf-8" : "application/octet-stream");
    return this.end(value);
  }
  async sendFile(path: string, options: FileOptions = {}, callback?: (error?: Error) => void) {
    try {
      // fileHttp 已持有读锁，直到响应发送完毕或读取中断。
      const file = await getBrowserFile(filePath(path, options));
      if (this.destroyed) throw new DOMException("请求已中止", "AbortError");
      if (!this.headers.has("Content-Type")) this.type(getMediaMimeType(file) || "application/octet-stream");
      if (!this.headers.has("Last-Modified")) this.set("Last-Modified", new Date(file.lastModified).toUTCString());
      this.set("Accept-Ranges", "bytes");
      // ACT: 只处理单段字节范围。多段请求或无法验证的 If-Range 按完整文件返回。
      const range = !this.req.get("if-range") && /^bytes=(\d*)-(\d*)$/i.exec(this.req.get("range")?.trim() ?? "");
      let body: Blob = file;
      if (range && (range[1] || range[2])) {
        const start = range[1] ? Number(range[1]) : Math.max(0, file.size - Number(range[2]));
        const end = range[1] && range[2] ? Math.min(file.size, Number(range[2]) + 1) : file.size;
        if (start >= end) this.status(416).set("Content-Range", `bytes */${file.size}`);
        else this.status(206).set("Content-Range", `bytes ${start}-${end - 1}/${file.size}`);
        body = file.slice(Math.min(start, end), end);
      }
      this.set("Content-Length", String(body.size));
      if (body.size && this.req.method !== "HEAD") {
        const transfer = new TransformStream<Uint8Array, Uint8Array>();
        const controller = new AbortController();
        this.once("close", () => controller.abort());
        this.result.resolve(new Response(transfer.readable, { status: this.statusCode, headers: this.headers }));
        this.headersSent = true;
        await body.stream().pipeTo(transfer.writable, { signal: controller.signal });
      }
      this.end();
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error(String(cause));
      if (this.headersSent) this.destroy(error);
      if (!callback) throw error;
      return callback(error);
    }
    callback?.();
  }
  flushHeaders() {
    if (this.headersSent || this.destroyed) return;
    const empty = this.req.method === "HEAD" || [204, 205, 304].includes(this.statusCode);
    const body = empty ? null : new ReadableStream<Uint8Array>({
      start: controller => { this.stream = controller; },
      pull: () => {
        if (!this.writableNeedDrain || this.writableEnded) return;
        this.writableNeedDrain = false;
        this.emit("drain");
      },
      cancel: () => this.close(true),
    }, new ByteLengthQueuingStrategy({ highWaterMark: 65536 }));
    this.result.resolve(new Response(body, { status: this.statusCode, headers: this.headers }));
    this.headersSent = true;
  }
  write(chunk: Chunk) {
    if (this.destroyed || this.writableEnded) return false;
    this.flushHeaders();
    if (!this.stream) return true;
    this.stream.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : new Uint8Array(chunk));
    this.writableNeedDrain = (this.stream.desiredSize ?? 0) <= 0;
    return !this.writableNeedDrain;
  }
  end(chunk?: Chunk): this {
    if (this.destroyed) return this;
    if (chunk !== undefined) this.write(chunk);
    this.flushHeaders();
    this.writableEnded = true;
    this.stream?.close();
    this.emit("finish");
    this.close(false);
    return this;
  }
  destroy(error: unknown = new DOMException("请求已中止", "AbortError")) {
    if (this.destroyed) return;
    if (this.headersSent) this.stream?.error(error);
    else this.result.reject(error);
    this.close(true);
  }
  private abort = () => this.destroy(this.req.source.signal.reason);
  private close(aborted: boolean) {
    if (this.destroyed) return;
    this.req.source.signal.removeEventListener("abort", this.abort);
    this.destroyed = this.socket.destroyed = this.req.destroyed = true;
    this.req.aborted = aborted;
    if (aborted) this.req.emit("aborted");
    this.emit("close");
    this.socket.emit("close");
  }
}
