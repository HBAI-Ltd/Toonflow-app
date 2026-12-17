import { objectError, type StorageBackend, type StorageObject } from "./storage.ts";

/** 发给对象存储的一个请求；key 是对象在桶里的完整键，不给 key 表示对桶本身的请求（如列举）。 */
export type ObjectRequest = {
  method: "GET" | "HEAD" | "PUT" | "DELETE";
  key?: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: Uint8Array;
};
/** 列举的一页；next 是接着列下一页要用的位置，没有更多时不给。 */
export type ObjectListPage = { objects: StorageObject[]; prefixes: string[]; next?: string };
export type ObjectStoreOptions = {
  /** 报错里的服务名称。 */
  label: string;
  /** 桶里的一个前缀，全部对象放在它下面；不填则直接放在桶的根下。 */
  prefix?: string;
  /** 按这家服务的要求拼出地址、签名并发出请求。 */
  send(request: ObjectRequest): Promise<Response>;
  /** 按这家服务的列举接口列一页；prefix 是桶里的完整前缀。 */
  listPage(prefix: string, delimited: boolean, maxKeys: number, next?: string): Promise<ObjectListPage>;
  /** 只允许新建时随写入带上的请求头（这家服务的“禁止覆盖”），对象已存在时服务返回 409 或 412。 */
  exclusiveHeaders: Record<string, string>;
};

/** 按 RFC 3986 编码：只留字母、数字和 -_.~，其余字节（含中文的 UTF-8 字节）写成大写的 %XX；keepSlash 时保留 /（用于路径）。 */
export function percentEncode(text: string, keepSlash = false) {
  const encoded = encodeURIComponent(text).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return keepSlash ? encoded.replace(/%2F/g, "/") : encoded;
}

/** 把失败的响应变成带说明的错误：响应体是 XML 时带上其中的 Code 与 Message，读不到时只报状态码。 */
export async function objectStoreError(label: string, response: Response): Promise<never> {
  const body = await response.text().catch(() => "");
  const detail = ["Code", "Message"].map(tag => xmlElements(body, tag)[0]).filter(Boolean).map(value => decodeXml(value!.trim())).join(" ");
  throw new Error(`${label}请求失败：${response.status}${detail ? ` ${detail}` : ""}`);
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };
/** 还原 XML 里的字符实体。 */
export function decodeXml(text: string) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, name: string) => name[0] !== "#" ? entities[name.toLowerCase()]!
    : String.fromCodePoint(name[1]!.toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1))));
}
/** 取出所有名为 tag 的元素的内容（原样，不还原实体）；自闭合的空元素不算。 */
export function xmlElements(xml: string, tag: string) {
  return [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "g"))].map(match => match[1]!);
}

/**
 * 对象存储后端：在“发出签名请求”和“列一页”这两件按服务各不相同的事之上，实现文件存储要的六个操作。
 * 不认识任何一家云，地址、签名、列举接口都由调用方按那家服务的文档提供。
 */
export function createObjectStore(options: ObjectStoreOptions): StorageBackend {
  const base = options.prefix ? `${options.prefix.replace(/^\/+|\/+$/g, "")}/` : "";
  const failed = (response: Response) => objectStoreError(options.label, response);

  async function head(key: string) {
    const response = await options.send({ method: "HEAD", key: base + key });
    if (response.status === 404) return undefined;
    if (!response.ok) return failed(response);
    return { key, size: Number(response.headers.get("content-length") ?? 0), modifiedAt: Date.parse(response.headers.get("last-modified") ?? "") || 0 };
  }

  async function open(key: string, range?: { start: number; end?: number }) {
    const response = await options.send({
      method: "GET", key: base + key, headers: range ? { Range: `bytes=${range.start}-${range.end === undefined ? "" : range.end - 1}` } : undefined,
    });
    if (response.status === 404) { await response.body?.cancel(); throw objectError("ENOENT", key); }
    if (!response.ok) return failed(response);
    return response;
  }

  // 范围不合要求时有的服务会把整个对象发回来（200 而不是 206），这里读完再截取。
  async function ranged(response: Response, range?: { start: number; end?: number }) {
    return range && response.status !== 206 ? new Uint8Array(await response.arrayBuffer()).subarray(range.start, range.end) : undefined;
  }

  return {
    head,
    async read(key, range) {
      const response = await open(key, range);
      return await ranged(response, range) ?? new Uint8Array(await response.arrayBuffer());
    },
    stream(key, range) {
      // 同步返回一个流，请求到第一次读取时才发。
      let reader: { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(reason?: unknown): Promise<void> } | undefined;
      const start = async () => {
        const response = await open(key, range);
        const slice = await ranged(response, range);
        return (slice ? new Response(slice) : response).body!.getReader();
      };
      return new ReadableStream<Uint8Array>({
        async pull(controller) {
          reader ??= await start();
          const { done, value } = await reader.read();
          if (done || !value) controller.close();
          else controller.enqueue(value);
        },
        async cancel(reason) { await reader?.cancel(reason); },
      });
    },
    async write(key, content, settings) {
      // 先查一次再带上服务自己的“禁止覆盖”写入：桶开了版本控制时禁止覆盖不生效，先查能挡住绝大多数情况。
      if (settings?.exclusive && await head(key)) throw objectError("EEXIST", key);
      const response = await options.send({
        method: "PUT", key: base + key, body: content,
        headers: { "Content-Type": "application/octet-stream", ...(settings?.exclusive ? options.exclusiveHeaders : {}) },
      });
      if (settings?.exclusive && (response.status === 409 || response.status === 412)) { await response.body?.cancel(); throw objectError("EEXIST", key); }
      if (!response.ok) return failed(response);
      await response.body?.cancel();
    },
    async list(prefix, delimited, limit) {
      const objects: StorageObject[] = [];
      const prefixes: string[] = [];
      // 还要再取多少项（对象和目录合计）；没有限量时每页取满。
      const wanted = () => limit === undefined ? 1000 : Math.min(1000, limit - objects.length - prefixes.length);
      let next: string | undefined;
      do {
        const page = await options.listPage(base + prefix, delimited, Math.max(1, wanted()), next);
        for (const item of page.objects) objects.push({ ...item, key: item.key.slice(base.length) });
        for (const item of page.prefixes) prefixes.push(item.slice(base.length));
        next = wanted() > 0 ? page.next : undefined;
      } while (next);
      return { objects, prefixes };
    },
    async remove(key) {
      const response = await options.send({ method: "DELETE", key: base + key });
      if (!response.ok && response.status !== 404) return failed(response);
      await response.body?.cancel();
    },
  };
}
